"""HTTP-level tests through FastAPI's TestClient: auth, status codes, headers, body limits, caching."""
from datetime import date, timedelta

import pytest

from conftest import ALICE, BOB, CAROL, auth

FUTURE = (date.today() + timedelta(days=3)).isoformat()
EQ = {"title": "Tractor", "category": "Tractors", "price": 900, "location": "Pune"}


def test_health_and_security_headers(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["cache-control"] == "no-store"
    assert r.headers["x-request-id"]


@pytest.mark.parametrize("method,path", [
    ("get", "/api/equipment/mine"), ("get", "/api/needs"), ("get", "/api/profile/me"), ("get", "/api/bookings"),
    ("get", "/api/messages/conversations"), ("post", "/api/equipment/create"), ("post", "/api/bookings/request"),
    ("post", "/api/bookings/respond"), ("post", "/api/bookings/cancel"), ("post", "/api/messages/send"),
    ("delete", "/api/equipment/abc"), ("get", "/api/messages/conversations/abc/messages")])
def test_protected_routes_require_login(client, method, path):
    kw = {"json": {}} if method == "post" else {}
    assert getattr(client, method)(path, **kw).status_code == 401
    assert getattr(client, method)(path, headers={"Authorization": "Bearer nobody"}, **kw).status_code == 401
    assert getattr(client, method)(path, headers={"Authorization": "Token abc"}, **kw).status_code == 401


def test_public_list_is_cacheable_private_is_not(client):
    pub = client.get("/api/equipment")
    assert pub.status_code == 200 and pub.headers["cache-control"].startswith("public,")
    assert "no-store" not in pub.headers["cache-control"]
    private = client.get("/api/bookings", headers=auth(ALICE))
    assert private.headers["cache-control"] == "no-store"


def test_listing_lifecycle_over_http(client):
    r = client.post("/api/equipment/create", json=EQ, headers=auth(ALICE))
    assert r.status_code == 200
    eid = r.json()["equipment"]["id"]
    assert client.get(f"/api/equipment/{eid}").json()["equipment"]["title"] == "Tractor"
    assert client.get("/api/equipment?limit=1").json()["equipment"][0]["id"] == eid
    assert client.delete(f"/api/equipment/{eid}", headers=auth(BOB)).status_code == 403
    assert client.delete(f"/api/equipment/{eid}", headers=auth(ALICE)).status_code == 200
    assert client.get(f"/api/equipment/{eid}").status_code == 404


def test_invalid_input_and_content_type(client):
    assert client.post("/api/equipment/create", json={**EQ, "price": "abc"}, headers=auth(ALICE)).status_code == 400
    assert client.post("/api/equipment/create", content="x", headers={**auth(ALICE), "Content-Type": "text/plain"}).status_code == 415
    assert client.get("/api/equipment?limit=zzz").status_code == 400
    assert client.post("/api/equipment/create", content="[1,2]", headers={**auth(ALICE), "Content-Type": "application/json"}).status_code == 400


def test_oversized_json_body_rejected(client):
    r = client.post("/api/equipment/create", json={**EQ, "description": "x" * 20000}, headers=auth(ALICE))
    assert r.status_code == 413


def test_unknown_route_and_method(client):
    assert client.get("/api/nope").json() == {"detail": "Not found."}
    assert client.put("/api/equipment/create").status_code in (405, 415)


def test_booking_flow_over_http(client):
    eid = client.post("/api/equipment/create", json=EQ, headers=auth(ALICE)).json()["equipment"]["id"]
    body = {"equipment_id": eid, "date": FUTURE, "duration": 2}
    b = client.post("/api/bookings/request", json=body, headers=auth(BOB))
    assert b.status_code == 200
    bid = b.json()["booking"]["id"]
    assert client.post("/api/bookings/request", json=body, headers=auth(BOB)).status_code == 409
    assert client.post("/api/bookings/respond", json={"booking_id": bid, "status": "accepted"}, headers=auth(CAROL)).status_code == 403
    assert client.post("/api/bookings/respond", json={"booking_id": bid, "status": "accepted"}, headers=auth(ALICE)).status_code == 200
    assert client.post("/api/bookings/respond", json={"booking_id": bid, "status": "declined"}, headers=auth(ALICE)).status_code == 409
    assert client.post("/api/bookings/cancel", json={"booking_id": bid}, headers=auth(ALICE)).status_code == 403
    assert client.post("/api/bookings/cancel", json={"booking_id": bid}, headers=auth(BOB)).json()["booking"]["status"] == "cancelled"


def test_messaging_permissions_over_http(client):
    c = client.post("/api/messages/conversations/open", json={"user_id": BOB["uid"]}, headers=auth(ALICE)).json()["conversation"]
    cid = c["id"]
    assert client.post("/api/messages/send", json={"conversation_id": cid, "message": "hi"}, headers=auth(ALICE)).status_code == 200
    assert client.get(f"/api/messages/conversations/{cid}/messages", headers=auth(CAROL)).status_code == 404
    assert client.post("/api/messages/send", json={"conversation_id": cid, "message": "hi"}, headers=auth(CAROL)).status_code == 404
    got = client.get(f"/api/messages/conversations/{cid}/messages?limit=1", headers=auth(BOB)).json()
    assert got["messages"][0]["message"] == "hi"


def test_image_upload_over_http(client, monkeypatch):
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 20
    files = lambda data, ct: {"file": ("a.png", data, ct)}
    assert client.post("/api/uploads/image", files=files(png, "image/png")).status_code == 401
    r = client.post("/api/uploads/image", files=files(b"not an image", "image/png"), headers=auth(ALICE))
    assert r.status_code == 400 and "Only JPG" in r.json()["detail"]
    assert client.post("/api/uploads/image", files=files(png, "text/plain"), headers=auth(ALICE)).status_code == 400
    assert client.post("/api/uploads/image", files=files(b"", "image/png"), headers=auth(ALICE)).status_code == 400
    big = b"\x89PNG\r\n\x1a\n" + b"0" * (4 * 1024 * 1024 + 8192)
    assert client.post("/api/uploads/image", files=files(big, "image/png"), headers=auth(ALICE)).status_code == 413
    monkeypatch.delenv("IMGBB_API_KEY", raising=False)
    assert client.post("/api/uploads/image", files=files(png, "image/png"), headers=auth(ALICE)).status_code == 503


def test_ip_rate_limit(client, monkeypatch):
    import core
    monkeypatch.setattr(core, "IP_LIMIT", (3, 60))
    import main
    from fastapi.testclient import TestClient
    codes = [TestClient(main.app).get("/api/health", headers={"x-real-ip": "9.9.9.9"}).status_code for _ in range(5)]
    assert codes[:3] == [200, 200, 200] and codes[-1] == 429
