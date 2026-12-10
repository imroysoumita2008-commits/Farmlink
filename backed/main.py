"""main.py - the front door (file 3 of 3). Every request from the frontend arrives here.

1. Guard (core.py) wraps everything: size limit, content type, throttling, security headers.
2. The Firebase login token is checked once per request (auth_user).
3. The request goes to the function in logic.py for that route.

Run locally: uvicorn main:app --reload
"""
import os

from fastapi import Body, Depends, FastAPI, File, Header, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as HTTPError

import core
import logic

# No docs/openapi pages: they would show attackers every route.
app = FastAPI(title="FarmLink API", docs_url=None, redoc_url=None, openapi_url=None)

app.add_middleware(core.Guard)
# Only needed if the frontend is hosted on another address: list it in ALLOWED_ORIGINS.
# Added last = outermost, so even Guard's error replies carry the CORS headers.
origins = [o.strip().rstrip("/") for o in os.environ.get("ALLOWED_ORIGINS", "").split(",")
           if o.strip() and o.strip() != "*"]
# localhost / 127.0.0.1 on any port is always allowed, so you can open the frontend locally
# against a deployed backend. Logins use Bearer tokens (no cookies), so this is safe.
app.add_middleware(CORSMiddleware, allow_origins=origins,
                   allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
                   allow_methods=["GET", "POST", "DELETE"],
                   allow_headers=["Authorization", "Content-Type"], max_age=600)


def auth_user(authorization: str = Header(default=None)):
    user = core.verify_token(authorization)
    core.hit(core.get_store(), user["uid"], "any")      # total calls per user
    return user


def _limit(user, bucket):
    core.hit(core.get_store(), user["uid"], bucket)


def _query(request):
    """Only the paging parameters are accepted from the query string."""
    return {k: v for k, v in request.query_params.items() if k in ("limit", "before")}


def _public(fn, bucket):
    def endpoint(request: Request):
        # Public listings carry no private data, so a short shared cache is safe.
        return JSONResponse(fn(core.get_store(), None, _query(request)),
                            headers={"Cache-Control": "public, max-age=15, stale-while-revalidate=30"})
    return endpoint


def _public_by_id(fn, bucket):
    def endpoint(item_id: str):
        return JSONResponse(fn(core.get_store(), None, {"id": item_id}),
                            headers={"Cache-Control": "public, max-age=15, stale-while-revalidate=30"})
    return endpoint


def _get(fn, bucket):
    def endpoint(request: Request, user: dict = Depends(auth_user)):
        _limit(user, bucket)
        return fn(core.get_store(), user, _query(request))
    return endpoint


def _post(fn, bucket):
    def endpoint(data: dict = Body(...), user: dict = Depends(auth_user)):
        _limit(user, bucket)
        return fn(core.get_store(), user, data)
    return endpoint


def _by_id(fn, bucket):
    def endpoint(request: Request, item_id: str, user: dict = Depends(auth_user)):
        _limit(user, bucket)
        return fn(core.get_store(), user, {**_query(request), "id": item_id})
    return endpoint


# (kind, method, path, function, rate-limit bucket)
ROUTES = [
    ("public", "GET",    "/api/equipment",                              logic.equipment_list,        None),
    ("get",    "GET",    "/api/equipment/mine",                         logic.equipment_mine,        "read"),
    ("post",   "POST",   "/api/equipment/create",                       logic.equipment_create,      "post"),
    ("post",   "POST",   "/api/equipment/edit",                         logic.equipment_edit,        "edit"),
    ("pid",    "GET",    "/api/equipment/{item_id}",                    logic.equipment_get,         None),
    ("id",     "DELETE", "/api/equipment/{item_id}",                    logic.equipment_delete,      "delete"),
    ("get",    "GET",    "/api/needs",                                  logic.needs_list,            "read"),
    ("post",   "POST",   "/api/needs/create",                           logic.needs_create,          "post"),
    ("id",     "DELETE", "/api/needs/{item_id}",                        logic.needs_delete,          "delete"),
    ("post",   "POST",   "/api/profile/create",                         logic.profile_create,        "profile"),
    ("get",    "GET",    "/api/profile/me",                             logic.profile_me,            "read"),
    ("get",    "GET",    "/api/bookings",                               logic.bookings_list,         "read"),
    ("post",   "POST",   "/api/bookings/request",                       logic.booking_request,       "booking"),
    ("post",   "POST",   "/api/bookings/respond",                       logic.booking_respond,       "respond"),
    ("post",   "POST",   "/api/bookings/cancel",                        logic.booking_cancel,        "respond"),
    ("get",    "GET",    "/api/messages/conversations",                 logic.conversations_list,    "read"),
    ("post",   "POST",   "/api/messages/conversations/open",            logic.conversation_open,     "open"),
    ("id",     "GET",    "/api/messages/conversations/{item_id}/messages", logic.conversation_messages, "read"),
    ("post",   "POST",   "/api/messages/send",                          logic.send_message,          "message"),
]
KINDS = {"public": _public, "pid": _public_by_id, "get": _get, "post": _post, "id": _by_id}
for kind, method, path, fn, bucket in ROUTES:
    app.add_api_route(path, KINDS[kind](fn, bucket), methods=[method])


@app.post(core.UPLOAD_PATH)
def upload(file: UploadFile = File(...), user: dict = Depends(auth_user)):
    _limit(user, "upload")
    raw = file.file.read(core.UPLOAD_MAX + 1)
    return logic.upload_image(core.get_store(), user, raw, file.content_type or "")


@app.get("/api/health")
def health():
    return {"status": "ok"}


# ---- every error becomes clean JSON: {"detail": "one clear sentence"} ----
@app.exception_handler(core.ApiError)
async def api_error(request, exc):
    return JSONResponse({"detail": exc.message}, status_code=exc.status, headers=exc.headers)


@app.exception_handler(RequestValidationError)
async def bad_request(request, exc):
    return JSONResponse({"detail": "Invalid request."}, status_code=400)


@app.exception_handler(HTTPError)
async def http_error(request, exc):
    msgs = {404: "Not found.", 405: "Method not allowed.", 413: "Request is too large."}
    return JSONResponse({"detail": msgs.get(exc.status_code, "Invalid request.")},
                        status_code=exc.status_code)
# Unexpected crashes are caught by Guard: logged with a reference id, the user sees a generic message.
