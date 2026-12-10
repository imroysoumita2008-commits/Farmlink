"""core.py - shared tools (file 1 of 3): settings, errors, input checks, rate limits, the Firebase
connection, the login-token check, and the Guard that wraps every request.
Rule of thumb: the browser is never trusted. Every value is checked here."""
import json
import logging
import math
import os
import re
import secrets
import threading
import time
import unicodedata
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from datetime import date

log = logging.getLogger("farmlink")

# ------------------------------ settings ------------------------------
CHECK_REVOKED = os.environ.get("CHECK_REVOKED", "1") != "0"   # reject tokens of logged-out/disabled users
JSON_MAX = 16 * 1024                 # JSON bodies: 16 KB
UPLOAD_MAX = 4 * 1024 * 1024         # image upload: 4 MB (Vercel allows about 4.5 MB)
UPLOAD_PATH = "/api/uploads/image"
IP_LIMIT = (240, 60)                 # per IP per minute (best effort: memory is per serverless instance)

# Same list as CATEGORIES in frontend/common.js (create + edit forms) and the Home / Explore pages.
CATEGORIES = (
    "Tractors", "Trucks", "Vans", "Trailers",
    "Harvesters", "Seed Drills", "Tillers", "Threshers", "Water Pumps", "Irrigation Equipment",
    "Wood", "Fertilizer", "Seeds", "Pesticides", "Animal Feed",
    "Sprayers", "Rotavators", "Ploughs", "Attachments", "Hand Tools", "Other Tools", "Other",
)
CONDITIONS = ("Excellent", "Very good", "Good", "Fair")

# action -> [(max requests, per how many seconds), ...] counted per user; ALL windows must pass
LIMITS = {
    "any": [(240, 60)],                 # every call a logged-in user makes
    "read": [(120, 60)],
    "post": [(10, 600), (40, 86400)],   # new listings / needs
    "delete": [(30, 3600)],
    "edit": [(30, 3600)],
    "profile": [(20, 3600)],
    "booking": [(20, 600), (60, 86400)],
    "respond": [(60, 3600)],
    "open": [(30, 3600)],
    "message": [(40, 60), (600, 86400)],
    "pair": [(15, 60)],                 # messages to one single person
    "upload": [(10, 600), (40, 86400)],
}


class ApiError(Exception):
    def __init__(self, status, message, headers=None):
        self.status, self.message, self.headers = status, message, headers or {}


# ------------------------------ Firebase connection ------------------------------
_PATH = re.compile(r"[-_A-Za-z0-9]+(/[-_A-Za-z0-9]+)*")
_UID = re.compile(r"[A-Za-z0-9]{6,128}")
_ID = re.compile(r"[-_A-Za-z0-9]+")


def safe_path(path):
    """Defence in depth: only plain a-z 0-9 - _ segments ever reach the database."""
    if not isinstance(path, str) or len(path) > 600 or not (path == "" or _PATH.fullmatch(path)):
        raise ApiError(400, "Invalid request.")
    return path


class Store:
    """The only door to the database (Firebase Realtime DB, Admin SDK). Any Firebase failure becomes
    a clean 503. Tests swap this for a fake."""

    def _run(self, fn):
        try:
            return fn()
        except ApiError:
            raise
        except Exception:
            log.exception("Firebase error")
            raise ApiError(503, "The database is temporarily unavailable. Please try again.")

    @staticmethod
    def _ref(path=""):
        from firebase_admin import db
        return db.reference("/" + safe_path(path))

    def get(self, path):
        return self._run(lambda: self._ref(path).get())

    def set(self, path, value):
        return self._run(lambda: self._ref(path).set(value))

    def update(self, changes):            # many paths at once, all-or-nothing; None deletes
        for p in changes:
            safe_path(p)
        return self._run(lambda: self._ref().update(changes))

    def delete(self, path):
        return self._run(lambda: self._ref(path).delete())

    def new_key(self, path):
        return self._run(lambda: self._ref(path).push().key)

    def transaction(self, path, fn):
        return self._run(lambda: self._ref(path).transaction(fn))

    def incr(self, path):
        return int(self.transaction(path, lambda cur: (cur or 0) + 1))

    def _scan(self, path):
        """Read the whole node (used when the database has no .indexOn rule for a query)."""
        data = self._run(lambda: self._ref(path).get())
        return data if isinstance(data, dict) else {}

    def multi_get(self, paths):
        """Read several paths in parallel (replaces one-by-one N+1 reads). Returns {path: value}."""
        paths = list(paths)
        if len(paths) <= 1:
            return {p: self.get(p) for p in paths}
        with ThreadPoolExecutor(max_workers=min(8, len(paths))) as pool:
            return dict(zip(paths, pool.map(self.get, paths)))

    def recent(self, path, child, n, before=None):
        """Newest `n` rows ordered by `child`; `before` = only rows with child < before (page cursor).
        Needs \".indexOn\" in the Firebase rules (see database.rules.json); otherwise falls back to a scan."""
        try:
            q = self._ref(path).order_by_child(child)
            if before is not None:
                q = q.end_at(before - 1)
            return q.limit_to_last(n).get() or {}
        except ApiError:
            raise
        except Exception:
            log.warning("No index on %s/%s - scanning instead (add .indexOn in Firebase rules)", path, child)
            rows = self._scan(path)
            keep = sorted(((k, v) for k, v in rows.items() if isinstance(v, dict)
                           and (before is None or (v.get(child, 0) or 0) < before)),
                          key=lambda kv: kv[1].get(child, 0) or 0)[-n:]
            return dict(keep)

    def where(self, path, child, value):
        try:
            return self._ref(path).order_by_child(child).equal_to(value).get() or {}
        except ApiError:
            raise
        except Exception:
            log.warning("No index on %s/%s - scanning instead (add .indexOn in Firebase rules)", path, child)
            return {k: v for k, v in self._scan(path).items()
                    if isinstance(v, dict) and v.get(child) == value}


_store = None
_lock = threading.Lock()


def _connect():
    import firebase_admin
    from firebase_admin import credentials
    if firebase_admin._apps:
        return
    raw = os.environ.get("FIREBASE_SERVICE_ACCOUNT")            # Vercel: the whole JSON
    path = os.environ.get("FIREBASE_SERVICE_ACCOUNT_FILE")      # local: path to the file
    try:
        if raw:
            cred = credentials.Certificate(json.loads(raw))
        elif path:
            cred = credentials.Certificate(path)
        else:
            raise RuntimeError("FIREBASE_SERVICE_ACCOUNT is not set")
        firebase_admin.initialize_app(cred, {"databaseURL": os.environ["FIREBASE_DATABASE_URL"]})
    except Exception:
        log.exception("Firebase setup failed")
        raise ApiError(503, "The server is not configured yet.")


def get_store():
    global _store
    if _store is None:
        with _lock:
            if _store is None:
                _connect()
                _store = Store()
    return _store


def verify_token(header):
    """Who is calling? Checks the Firebase login token from 'Authorization: Bearer <token>'."""
    if not isinstance(header, str) or len(header) > 4096:
        raise ApiError(401, "Please log in first.")
    parts = header.split(" ")
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1]:
        raise ApiError(401, "Please log in first.")
    get_store()
    from firebase_admin import auth
    try:
        d = auth.verify_id_token(parts[1], check_revoked=CHECK_REVOKED)
    except auth.RevokedIdTokenError:
        raise ApiError(401, "Your session ended. Please log in again.")
    except auth.UserDisabledError:
        raise ApiError(403, "This account has been disabled.")
    except (auth.ExpiredIdTokenError, auth.InvalidIdTokenError, ValueError):
        raise ApiError(401, "Your login has expired. Please log in again.")
    except auth.CertificateFetchError:
        log.exception("Could not fetch Google certificates")
        raise ApiError(503, "Service is busy. Please try again in a moment.")
    except Exception:
        log.exception("Token check failed")
        raise ApiError(401, "Your login has expired. Please log in again.")
    uid_ = d.get("uid")
    if not isinstance(uid_, str) or not _UID.fullmatch(uid_):
        raise ApiError(401, "Your login has expired. Please log in again.")
    email = str(d.get("email") or "")[:200]
    return {"uid": uid_, "email": email,
            "name": str(d.get("name") or "")[:100] or (email.split("@")[0] if email else "") or "FarmLink Member"}


def lookup_user(user_id):
    """Does this account exist (and is it enabled)? Returns its name, or None."""
    get_store()
    from firebase_admin import auth
    try:
        rec = auth.get_user(uid(user_id))
    except auth.UserNotFoundError:
        return None
    except ApiError:
        raise
    except Exception:
        log.exception("User lookup failed")
        raise ApiError(503, "Service is busy. Please try again in a moment.")
    return None if rec.disabled else {"name": rec.display_name or ""}


# ------------------------------ input checks ------------------------------
_INVISIBLE = dict.fromkeys([0x200B, 0x200E, 0x200F, 0x2060, 0xFEFF, *range(0x202A, 0x202F), *range(0x2066, 0x206A)])
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
_PRICE = re.compile(r"\d{1,12}(\.\d{1,2})?")


def _clean(value, multiline):
    value = unicodedata.normalize("NFC", value).translate(_INVISIBLE)
    keep = {"\n", "\t"} if multiline else set()
    value = "".join(c for c in value                      # drop control, surrogate, private-use, unassigned
                    if c in keep or unicodedata.category(c) not in ("Cc", "Cs", "Co", "Cn"))
    if multiline:
        value = value.replace("\r", "")
        value = re.sub(r"[ \t]+", " ", value)
        value = re.sub(r" ?\n ?", "\n", value)
        value = re.sub(r"\n{3,}", "\n\n", value)
    else:
        value = re.sub(r"\s+", " ", value)
    return value.strip()


def text(data, key, max_len, required=False, label=None, multiline=False):
    label = label or key.replace("_", " ").capitalize()
    v = data.get(key)
    if v is None or v == "":
        if required:
            raise ApiError(400, f"{label} is required.")
        return ""
    if not isinstance(v, str):
        raise ApiError(400, f"{label} must be text.")
    if len(v) > max_len * 4:                      # cheap check before any heavy work
        raise ApiError(400, f"{label} is too long (max {max_len} characters).")
    v = _clean(v, multiline)
    if required and not v:
        raise ApiError(400, f"{label} is required.")
    if len(v) > max_len:
        raise ApiError(400, f"{label} is too long (max {max_len} characters).")
    return v


def ident(value, label="id", max_len=128):
    if not isinstance(value, str) or not value or len(value) > max_len or not _ID.fullmatch(value):
        raise ApiError(400, f"Invalid {label}.")
    return value


def uid(value, label="user"):
    if not isinstance(value, str) or not _UID.fullmatch(value):
        raise ApiError(400, f"Invalid {label}.")
    return value


def choice(data, key, allowed, default=None, label=None):
    v = data.get(key, default)
    if not isinstance(v, str) or v not in allowed:
        raise ApiError(400, f"{label or key.capitalize()} must be one of: {', '.join(allowed)}.")
    return v


def price(data, key="price"):
    v = data.get(key)
    if isinstance(v, bool) or not isinstance(v, (int, float, str)):
        raise ApiError(400, "Price must be a number.")
    s = str(v).strip()
    if not _PRICE.fullmatch(s):
        raise ApiError(400, "Price must be a plain number, like 850 or 850.50.")
    n = float(s)
    if not math.isfinite(n) or n <= 0 or n > 10_000_000:
        raise ApiError(400, "Price must be between 1 and 10,000,000.")
    return int(n) if n == int(n) else round(n, 2)


def integer(data, key, lo, hi, label):
    v = data.get(key)
    if isinstance(v, bool) or not (isinstance(v, int) or (isinstance(v, str) and v.isascii() and v.isdigit() and len(v) < 8)):
        raise ApiError(400, f"{label} must be a whole number.")
    n = int(v)
    if not lo <= n <= hi:
        raise ApiError(400, f"{label} must be between {lo} and {hi}.")
    return n


def page(data, default, maximum):
    """Optional ?limit= and ?before= (a created_at cursor) for list endpoints."""
    raw = data.get("limit")
    limit = default
    if raw not in (None, ""):
        if not (isinstance(raw, str) and raw.isascii() and raw.isdigit() and len(raw) < 6) and not (isinstance(raw, int) and not isinstance(raw, bool)):
            raise ApiError(400, "Limit must be a whole number.")
        limit = max(1, min(int(raw), maximum))
    before = data.get("before")
    if before in (None, ""):
        return limit, None
    if not (isinstance(before, str) and before.isascii() and before.isdigit() and len(before) < 16):
        raise ApiError(400, "Invalid page cursor.")
    return limit, int(before)


def future_date(data, key, label):
    v = data.get(key)
    if not isinstance(v, str) or not _DATE.fullmatch(v):
        raise ApiError(400, f"{label} must look like YYYY-MM-DD.")
    try:
        d = date.fromisoformat(v)
    except ValueError:
        raise ApiError(400, f"{label} is not a real date.")
    if d < date.today():
        raise ApiError(400, f"{label} cannot be in the past.")
    return v


def https_url(data, key):
    v = text(data, key, 500)
    if v and not (v.startswith("https://") and " " not in v):
        raise ApiError(400, "Image link must start with https://")
    return v


def validate_image(raw, content_type):
    if not raw:
        raise ApiError(400, "The image file is empty.")
    if len(raw) > UPLOAD_MAX:
        raise ApiError(413, "Image is too large (max 4 MB).")
    ok = (raw.startswith(b"\xff\xd8\xff") or raw.startswith(b"\x89PNG\r\n\x1a\n")
          or raw.startswith(b"GIF8") or (raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"))
    if not ok or not (content_type or "").startswith("image/"):
        raise ApiError(400, "Only JPG, PNG, GIF or WEBP images are allowed.")


# ------------------------------ rate limit (stored in the database, works on Vercel) ------------------------------
def hit(store, user_id, name, rules=None):
    """Count one request in every window of `name`. Raises 429 when too fast."""
    now = int(time.time())
    for limit, window in rules or LIMITS[name]:
        def bump(current, window=window):
            current = current if isinstance(current, dict) else {}
            if now - int(current.get("start", 0) or 0) >= window:
                current = {"start": now, "count": 0}
            current["count"] = int(current.get("count", 0) or 0) + 1
            return current

        result = store.transaction(f"rateLimits/{user_id}/{name}/{window}", bump)
        if not isinstance(result, dict):
            raise ApiError(503, "Service is busy. Please try again in a moment.")
        if result["count"] > limit:
            wait = max(1, window - (now - result["start"]))
            raise ApiError(429, f"Too many requests. Please wait {wait} seconds and try again.",
                           {"Retry-After": str(wait)})


# ------------------------------ Guard (wraps every request) ------------------------------
SECURITY_HEADERS = [
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"no-referrer"),
    (b"cache-control", b"no-store"),
    (b"strict-transport-security", b"max-age=63072000; includeSubDomains"),
    (b"content-security-policy", b"default-src 'none'; frame-ancestors 'none'"),
]
_SEC_NAMES = {k for k, _ in SECURITY_HEADERS}


class _TooLarge(Exception):
    pass


class Guard:
    """Size limit (also for chunked bodies), content-type check, per-IP throttle, security headers,
    a request id on every reply, and crashes turned into a generic error with a reference."""

    def __init__(self, app):
        self.app = app
        self.hits = defaultdict(deque)
        self.lock = threading.Lock()

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        rid = secrets.token_hex(6)
        started = False

        async def safe_send(msg):
            nonlocal started
            if msg["type"] == "http.response.start":
                started = True
                hs = msg.get("headers", [])
                public = any(k.lower() == b"cache-control" and v.startswith(b"public,") for k, v in hs)
                skip = _SEC_NAMES - {b"cache-control"} if public else _SEC_NAMES
                kept = [h for h in hs if h[0].lower() not in skip]
                sec = [h for h in SECURITY_HEADERS if not (public and h[0] == b"cache-control")]
                msg = {**msg, "headers": kept + sec + [(b"x-request-id", rid.encode())]}
            await send(msg)

        try:
            await self._guard(scope, receive, safe_send)
        except _TooLarge:
            if not started:
                await self._reply(safe_send, 413, "Request is too large.")
        except ApiError as e:
            if not started:
                await self._reply(safe_send, e.status, e.message, e.headers)
        except Exception:
            log.exception("Unhandled error (request %s)", rid)
            if not started:
                await self._reply(safe_send, 500, f"Something went wrong on our side. Please try again. (ref {rid})")

    async def _guard(self, scope, receive, send):
        method, path = scope["method"], scope["path"]
        h = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        if method == "OPTIONS":
            return await self.app(scope, receive, send)
        self._throttle(h, scope)
        is_upload = path == UPLOAD_PATH
        limit = UPLOAD_MAX + 4096 if is_upload else JSON_MAX
        if method in ("POST", "PUT", "PATCH"):
            need = "multipart/form-data" if is_upload else "application/json"
            if h.get("content-type", "").split(";")[0].strip().lower() != need:
                raise ApiError(415, "Unsupported content type.")
        length = h.get("content-length")
        if length is not None:
            if not length.isdigit():
                raise ApiError(400, "Invalid request.")
            if int(length) > limit:
                raise _TooLarge()
        received = 0

        async def counted():
            nonlocal received
            msg = await receive()
            if msg["type"] == "http.request":
                received += len(msg.get("body", b""))
                if received > limit:
                    raise _TooLarge()
            return msg

        await self.app(scope, counted, send)

    def _throttle(self, h, scope):
        ip = (h.get("x-real-ip") or h.get("x-forwarded-for", "").split(",")[0]).strip()[:64] \
            or (scope.get("client") or ("unknown",))[0]
        limit, window = IP_LIMIT
        now = time.monotonic()
        with self.lock:
            q = self.hits[ip]
            while q and now - q[0] > window:
                q.popleft()
            if len(q) >= limit:
                raise ApiError(429, "Too many requests. Please slow down.",
                               {"Retry-After": str(int(window - (now - q[0])) + 1)})
            q.append(now)
            if len(self.hits) > 5000:
                for k in [k for k, v in self.hits.items() if not v or now - v[-1] > window]:
                    del self.hits[k]

    @staticmethod
    async def _reply(send, status, message, headers=None):
        body = json.dumps({"detail": message}).encode()
        hdrs = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]
        hdrs += [(k.lower().encode(), str(v).encode()) for k, v in (headers or {}).items()]
        await send({"type": "http.response.start", "status": status, "headers": hdrs})
        await send({"type": "http.response.body", "body": body})
