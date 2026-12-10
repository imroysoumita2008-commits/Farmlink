"""logic.py - what each request does (file 2 of 3). Every function is (store, user, data) -> dict.
The server decides uid, owner, status and timestamps; extra fields from the browser are ignored."""
import base64
import os
import secrets
import time

import core
from core import ApiError

ROLES = ("farmer", "owner")


def now_ms():
    return int(time.time() * 1000)


def _name(store, user):
    return store.get(f"users/{user['uid']}/name") or user["name"]


# ------------------------------ profile ------------------------------
def profile_create(store, user, data):
    old = store.get(f"users/{user['uid']}") or {}
    p = {"uid": user["uid"], "name": core.text(data, "name", 60, True, "Name"),
         "role": core.choice(data, "role", ROLES, "farmer", "Role"),
         "email": user["email"], "created_at": old.get("created_at") or now_ms()}
    store.set(f"users/{user['uid']}", p)
    return {"profile": p}


def profile_me(store, user, data):
    p = store.get(f"users/{user['uid']}")
    if not p:  # heals a signup whose profile sync failed
        return profile_create(store, user, {"name": user["name"], "role": "farmer"})
    return {"profile": p}


# ------------------------------ equipment ------------------------------
def _equipment_view(eid, e):
    v = dict(e)
    v["id"] = eid
    v["owner"] = e.get("owner_name") or "FarmLink member"
    for k, d in (("unit", "day"), ("available", True), ("image", "")):      # real fields only, no made-up data
        v.setdefault(k, d)
    return v


def equipment_list(store, user, data):
    """Newest first. Optional ?limit= (default and max 200) and ?before=<created_at> to get the next page."""
    limit, before = core.page(data, 200, 200)
    rows = [_equipment_view(k, v) for k, v in store.recent("equipment", "created_at", limit, before).items()
            if isinstance(v, dict)]
    rows.sort(key=lambda r: r.get("created_at", 0), reverse=True)
    more = len(rows) >= limit
    return {"equipment": rows, "next_before": rows[-1].get("created_at") if more and rows else None}


def equipment_get(store, user, data):
    """One listing by id (public). Lets the detail page work no matter how many listings exist."""
    eid = core.ident(data.get("id"), "listing id")
    e = store.get(f"equipment/{eid}")
    if not isinstance(e, dict):
        raise ApiError(404, "Listing not found.")
    return {"equipment": _equipment_view(eid, e)}


def equipment_mine(store, user, data):
    """Every listing of the logged-in user (not capped like the public list, so nothing goes missing)."""
    rows = [_equipment_view(k, v) for k, v in store.where("equipment", "owner_id", user["uid"]).items()
            if isinstance(v, dict)]
    return {"equipment": sorted(rows, key=lambda r: r.get("created_at", 0), reverse=True)}


def equipment_create(store, user, data):
    eid = store.new_key("equipment")
    rec = {"id": eid, "title": core.text(data, "title", 100, True, "Title"),
           "category": core.choice(data, "category", core.CATEGORIES, None, "Category"),
           "price": core.price(data), "unit": "day",
           "location": core.text(data, "location", 100, True, "Location"),
           "condition": core.choice(data, "condition", core.CONDITIONS, "Good", "Condition"),
           "description": core.text(data, "description", 1000, multiline=True),
           "image": core.https_url(data, "image"), "available": True,
           "owner_id": user["uid"], "owner_name": _name(store, user), "created_at": now_ms()}
    store.set(f"equipment/{eid}", rec)
    return {"equipment": _equipment_view(eid, rec)}


def equipment_edit(store, user, data):
    eid = core.ident(data.get("id"), "listing id")
    old = store.get(f"equipment/{eid}")
    if not old:
        raise ApiError(404, "Listing not found.")
    if old.get("owner_id") != user["uid"]:
        raise ApiError(403, "You can only edit your own listings.")
    avail = data.get("available", old.get("available", True))
    if not isinstance(avail, bool):
        raise ApiError(400, "Available must be true or false.")
    upd = {"title": core.text(data, "title", 100, True, "Title"),
           "category": core.choice(data, "category", core.CATEGORIES, None, "Category"),
           "price": core.price(data),
           "location": core.text(data, "location", 100, True, "Location"),
           "condition": core.choice(data, "condition", core.CONDITIONS, old.get("condition", "Good"), "Condition"),
           "description": core.text(data, "description", 1000, multiline=True),
           "available": avail, "updated_at": now_ms()}
    image = core.https_url(data, "image")
    if image:
        upd["image"] = image
    store.update({f"equipment/{eid}/{k}": v for k, v in upd.items()})
    return {"equipment": _equipment_view(eid, {**old, **upd})}


def _delete_own(store, user, kind, data):
    pid = core.ident(data.get("id"), "post id")
    post = store.get(f"{kind}/{pid}")
    if not post:
        raise ApiError(404, "Post not found.")
    if post.get("owner_id") != user["uid"]:
        raise ApiError(403, "You can only delete your own posts.")
    store.delete(f"{kind}/{pid}")
    return {"deleted": True, "id": pid}


def equipment_delete(store, user, data):
    return _delete_own(store, user, "equipment", data)


# ------------------------------ needs ------------------------------
def needs_list(store, user, data):
    rows = [{**v, "id": k} for k, v in store.where("needs", "owner_id", user["uid"]).items()]
    return {"needs": sorted(rows, key=lambda r: r.get("created_at", 0), reverse=True)}


def needs_create(store, user, data):
    nid = store.new_key("needs")
    name = _name(store, user)
    rec = {"id": nid, "title": core.text(data, "title", 100, True, "Title"),
           "location": core.text(data, "location", 100, True, "Location"),
           "date": core.text(data, "date", 20), "duration": core.text(data, "duration", 50),
           "description": core.text(data, "description", 1000, multiline=True), "status": "open",
           "owner_id": user["uid"], "owner_name": name, "owner": name, "created_at": now_ms()}
    store.set(f"needs/{nid}", rec)
    return {"need": rec}


def needs_delete(store, user, data):
    return _delete_own(store, user, "needs", data)


# ------------------------------ bookings ------------------------------
def booking_request(store, user, data):
    uid = user["uid"]
    eid = core.ident(data.get("equipment_id"), "equipment id")
    start = core.future_date(data, "date", "Start date")
    days = core.integer(data, "duration", 1, 365, "Duration")
    eq = store.get(f"equipment/{eid}")
    if not eq:
        raise ApiError(404, "This equipment no longer exists.")
    if not eq.get("available", True):
        raise ApiError(409, "This equipment is currently unavailable.")
    if eq.get("owner_id") == uid:
        raise ApiError(400, "You cannot book your own equipment.")
    bid = store.new_key("bookings")
    # Claim the "one pending request per item" slot atomically: two simultaneous requests cannot both win.
    if store.transaction(f"pending_bookings/{uid}/{eid}", lambda cur: cur or bid) != bid:
        raise ApiError(409, "You already have a pending request for this equipment.")
    rec = {"id": bid, "equipment_id": eid, "title": eq["title"], "price": eq["price"],
           "owner_id": eq["owner_id"], "owner": eq.get("owner_name", ""),
           "farmer_id": uid, "farmer_name": _name(store, user),
           "date": start, "duration": days, "status": "pending", "created_at": now_ms()}
    try:
        store.update({f"bookings/{bid}": rec, f"user_bookings/{uid}/{bid}": True,
                      f"user_bookings/{eq['owner_id']}/{bid}": True})
    except Exception:
        store.delete(f"pending_bookings/{uid}/{eid}")      # do not leave the slot locked
        raise
    return {"booking": {**rec, "direction": "sent"}}


def bookings_list(store, user, data):
    """Sent + received bookings. One parallel batch read instead of one-by-one; newest `limit` (default 100)."""
    uid, out = user["uid"], []
    limit, _ = core.page(data, 100, 200)
    ids = sorted(store.get(f"user_bookings/{uid}") or {})[-limit:]       # push ids sort oldest -> newest
    rows = store.multi_get([f"bookings/{bid}" for bid in ids])
    for bid in ids:
        b = rows.get(f"bookings/{bid}")
        if isinstance(b, dict):
            b.pop("resp_token", None)
            out.append({**b, "id": bid, "direction": "sent" if b.get("farmer_id") == uid else "received"})
    return {"bookings": sorted(out, key=lambda r: r.get("created_at", 0), reverse=True)}


def _transition(store, bid, allowed_from, new_status):
    """Change a booking's status atomically. Exactly one of several simultaneous callers wins;
    the others get a 409. Returns the updated booking."""
    token = secrets.token_hex(8)

    def change(cur):
        if isinstance(cur, dict) and cur.get("status") in allowed_from:
            return {**cur, "status": new_status, "updated_at": now_ms(), "resp_token": token}
        return cur

    result = store.transaction(f"bookings/{bid}", change)
    if not isinstance(result, dict) or result.get("resp_token") != token:
        status = result.get("status") if isinstance(result, dict) else "changed"
        raise ApiError(409, f"This request was already {status}.")
    store.delete(f"bookings/{bid}/resp_token")              # internal marker, never stored for long
    return {k: v for k, v in result.items() if k != "resp_token"}


def booking_respond(store, user, data):
    bid = core.ident(data.get("booking_id"), "booking id")
    status = core.choice(data, "status", ("accepted", "declined"), None, "Status")
    b = store.get(f"bookings/{bid}")
    if not isinstance(b, dict):
        raise ApiError(404, "Booking not found.")
    if b.get("owner_id") != user["uid"]:
        raise ApiError(403, "Only the equipment owner can respond to this request.")
    if b.get("status") != "pending":
        raise ApiError(409, f"This request was already {b.get('status')}.")
    done = _transition(store, bid, ("pending",), status)
    store.delete(f"pending_bookings/{b['farmer_id']}/{b['equipment_id']}")
    return {"booking": {**done, "id": bid, "direction": "received"}}


def booking_cancel(store, user, data):
    """The farmer who asked can withdraw a pending or accepted booking."""
    bid = core.ident(data.get("booking_id"), "booking id")
    b = store.get(f"bookings/{bid}")
    if not isinstance(b, dict):
        raise ApiError(404, "Booking not found.")
    if b.get("farmer_id") != user["uid"]:
        raise ApiError(403, "Only the person who requested this booking can cancel it.")
    if b.get("status") not in ("pending", "accepted"):
        raise ApiError(409, f"This request was already {b.get('status')}.")
    done = _transition(store, bid, ("pending", "accepted"), "cancelled")
    store.delete(f"pending_bookings/{user['uid']}/{b['equipment_id']}")
    return {"booking": {**done, "id": bid, "direction": "sent"}}


# ------------------------------ messages ------------------------------
def _conv_view(cid, c, uid):
    other = next((u for u in c.get("participants", {}) if u != uid), "")
    return {"id": cid, "other_user_id": other,
            "other_user_name": (c.get("names") or {}).get(other, "FarmLink user"),
            "last_message": c.get("last_message", ""), "updated_at": c.get("updated_at", 0),
            "unread_count": (c.get("unread") or {}).get(uid, 0), "post_title": c.get("post_title", "")}


def _member(store, uid, cid):
    c = store.get(f"conversations/{cid}")
    if not c or uid not in (c.get("participants") or {}):
        raise ApiError(404, "Conversation not found.")
    return c


def conversation_open(store, user, data):
    uid = user["uid"]
    other = core.uid(data.get("user_id"), "user id")
    if other == uid:
        raise ApiError(400, "You cannot message yourself.")
    account = core.lookup_user(other)            # must be a real, enabled account
    if account is None:
        raise ApiError(404, "That user does not exist.")
    other_name = (store.get(f"users/{other}/name") or account["name"] or "FarmLink user")
    post_id = data.get("post_id")
    post_type = data.get("post_type")
    title = ""
    if post_id and post_type in ("equipment", "needs"):
        title = (store.get(f"{post_type}/{core.ident(post_id, 'post id')}") or {}).get("title", "")
    cid = "_".join(sorted([uid, other]))
    c = store.get(f"conversations/{cid}")
    if not c:
        c = {"participants": {uid: True, other: True},
             "names": {uid: _name(store, user), other: other_name},
             "last_message": "", "updated_at": now_ms(), "post_title": title}
        store.update({f"conversations/{cid}": c, f"user_conversations/{uid}/{cid}": True,
                      f"user_conversations/{other}/{cid}": True})
    elif title:
        store.set(f"conversations/{cid}/post_title", title)
        c["post_title"] = title
    return {"conversation": _conv_view(cid, c, uid)}


def conversations_list(store, user, data):
    rows = []
    ids = list(store.get(f"user_conversations/{user['uid']}") or {})[:200]
    found = store.multi_get([f"conversations/{cid}" for cid in ids])       # one parallel batch, not N reads
    for cid in ids:
        c = found.get(f"conversations/{cid}")
        if isinstance(c, dict):
            rows.append(_conv_view(cid, c, user["uid"]))
    return {"conversations": sorted(rows, key=lambda r: r["updated_at"], reverse=True)}


def conversation_messages(store, user, data):
    cid = core.ident(data.get("id"), "conversation id", 300)
    c = _member(store, user["uid"], cid)
    limit, before = core.page(data, 50, 100)
    msgs = store.recent(f"messages/{cid}", "created_at", limit, before)    # newest page only, not the whole chat
    if (c.get("unread") or {}).get(user["uid"], 0):                        # skip the write when already read
        store.set(f"conversations/{cid}/unread/{user['uid']}", 0)
    rows = sorted(({"id": k, **v} for k, v in msgs.items() if isinstance(v, dict)),
                  key=lambda r: r.get("created_at", 0))
    more = len(rows) >= limit
    return {"messages": rows, "next_before": rows[0].get("created_at") if more and rows else None}


def send_message(store, user, data):
    uid = user["uid"]
    cid = core.ident(data.get("conversation_id"), "conversation id", 300)
    msg = core.text(data, "message", 1000, True, "Message", multiline=True)
    c = _member(store, uid, cid)
    other = next(u for u in c["participants"] if u != uid)
    core.hit(store, uid, f"pair_{other}", core.LIMITS["pair"])   # per recipient
    mid, t = store.new_key(f"messages/{cid}"), now_ms()
    out = {"sender_id": uid, "message": msg, "created_at": t}
    store.update({f"messages/{cid}/{mid}": out, f"conversations/{cid}/last_message": msg[:120],
                  f"conversations/{cid}/updated_at": t})
    store.incr(f"conversations/{cid}/unread/{other}")
    return {"message": {"id": mid, **out}}


# ------------------------------ image upload (ImgBB) ------------------------------
def upload_image(store, user, raw, content_type):
    core.validate_image(raw, content_type)
    key = os.environ.get("IMGBB_API_KEY")
    if not key:
        raise ApiError(503, "Image upload is not configured on the server.")
    import requests
    try:
        r = requests.post("https://api.imgbb.com/1/upload", params={"key": key},
                          data={"image": base64.b64encode(raw).decode()}, timeout=25)
        r.raise_for_status()
        info = r.json()["data"]
        return {"url": info.get("url") or info["display_url"]}
    except Exception:  # never put the key in an error message
        raise ApiError(502, "Image upload failed. Please try again.")
