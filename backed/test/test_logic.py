"""Business-logic tests: validation, ownership, bookings (incl. races), messaging, paging."""
import threading
from datetime import date, timedelta

import pytest

import core
import logic
from core import ApiError

FUTURE = (date.today() + timedelta(days=3)).isoformat()
PAST = (date.today() - timedelta(days=1)).isoformat()


def status_of(exc):
    return exc.value.status


# ---------------- equipment ----------------
def test_create_listing_ignores_client_owner_fields(store, alice):
    r = logic.equipment_create(store, alice, {"title": " Tractor ", "category": "Tractors", "price": "850.50",
                                              "location": "Pune", "owner_id": "evil", "id": "x"})["equipment"]
    assert r["owner_id"] == alice["uid"] and r["title"] == "Tractor" and r["price"] == 850.5 and r["id"] != "x"


@pytest.mark.parametrize("bad", [
    {"title": "", "category": "Tractors", "price": 1, "location": "x"},
    {"title": "T", "category": "Spaceships", "price": 1, "location": "x"},
    {"title": "T", "category": "Tractors", "price": -5, "location": "x"},
    {"title": "T", "category": "Tractors", "price": "1e9", "location": "x"},
    {"title": "T", "category": "Tractors", "price": True, "location": "x"},
    {"title": "T", "category": "Tractors", "price": 1, "location": ""},
    {"title": "T" * 101, "category": "Tractors", "price": 1, "location": "x"},
    {"title": "T", "category": "Tractors", "price": 1, "location": "x", "image": "http://insecure/x.png"},
    {"title": "T", "category": "Tractors", "price": 1, "location": "x", "image": "javascript:alert(1)"},
])
def test_create_listing_rejects_invalid_input(store, alice, bad):
    with pytest.raises(ApiError) as e:
        logic.equipment_create(store, alice, bad)
    assert status_of(e) == 400


def test_edit_requires_ownership(store, listing, bob):
    with pytest.raises(ApiError) as e:
        logic.equipment_edit(store, bob, {"id": listing["id"], "title": "Hacked", "category": "Tractors",
                                          "price": 1, "location": "x"})
    assert status_of(e) == 403
    assert store.get(f"equipment/{listing['id']}/title") == "Tractor"


def test_edit_and_delete_by_owner(store, listing, alice):
    out = logic.equipment_edit(store, alice, {"id": listing["id"], "title": "New", "category": "Tractors",
                                              "price": 5, "location": "Goa", "available": False})
    assert out["equipment"]["title"] == "New" and out["equipment"]["available"] is False
    assert logic.equipment_delete(store, alice, {"id": listing["id"]})["deleted"] is True
    with pytest.raises(ApiError) as e:
        logic.equipment_get(store, None, {"id": listing["id"]})
    assert status_of(e) == 404


def test_delete_requires_ownership_and_existence(store, listing, bob):
    with pytest.raises(ApiError) as e:
        logic.equipment_delete(store, bob, {"id": listing["id"]})
    assert status_of(e) == 403
    with pytest.raises(ApiError) as e:
        logic.equipment_delete(store, bob, {"id": "nope"})
    assert status_of(e) == 404


def test_path_injection_ids_rejected(store, bob):
    for bad in ["../users", "a/b", "", None, 5, "x" * 200]:
        with pytest.raises(ApiError) as e:
            logic.equipment_get(store, None, {"id": bad})
        assert status_of(e) == 400


def test_equipment_list_paginates_newest_first(store, alice):
    for i in range(5):
        store.set(f"equipment/e{i}", {"title": f"T{i}", "created_at": 1000 + i, "owner_id": alice["uid"]})
    first = logic.equipment_list(store, None, {"limit": "2"})
    assert [r["id"] for r in first["equipment"]] == ["e4", "e3"] and first["next_before"] == 1003
    second = logic.equipment_list(store, None, {"limit": "2", "before": str(first["next_before"])})
    assert [r["id"] for r in second["equipment"]] == ["e2", "e1"]
    last = logic.equipment_list(store, None, {"limit": "2", "before": str(second["next_before"])})
    assert [r["id"] for r in last["equipment"]] == ["e0"] and last["next_before"] is None


@pytest.mark.parametrize("data", [{"limit": "abc"}, {"limit": "-1"}, {"before": "x1"}, {"before": "1.5"}])
def test_list_rejects_bad_paging_params(store, data):
    with pytest.raises(ApiError) as e:
        logic.equipment_list(store, None, data)
    assert status_of(e) == 400


def test_mine_only_returns_own(store, listing, alice, bob):
    assert len(logic.equipment_mine(store, alice, {})["equipment"]) == 1
    assert logic.equipment_mine(store, bob, {})["equipment"] == []


# ---------------- needs / profile ----------------
def test_needs_are_private_and_owner_deletable(store, alice, bob):
    n = logic.needs_create(store, alice, {"title": "Need pump", "location": "Pune"})["need"]
    assert logic.needs_list(store, bob, {})["needs"] == []
    with pytest.raises(ApiError) as e:
        logic.needs_delete(store, bob, {"id": n["id"]})
    assert status_of(e) == 403
    assert logic.needs_delete(store, alice, {"id": n["id"]})["deleted"]


def test_profile_rejects_bad_role_and_heals(store, alice):
    with pytest.raises(ApiError) as e:
        logic.profile_create(store, alice, {"name": "A", "role": "admin"})
    assert status_of(e) == 400
    assert logic.profile_me(store, alice, {})["profile"]["name"] == "Alice"      # auto-created


# ---------------- bookings ----------------
def book(store, user, listing, **kw):
    return logic.booking_request(store, user, {"equipment_id": listing["id"], "date": FUTURE, "duration": 2, **kw})


def test_booking_happy_path_and_listing(store, listing, alice, bob):
    b = book(store, bob, listing)["booking"]
    assert b["status"] == "pending" and b["farmer_id"] == bob["uid"] and b["owner_id"] == alice["uid"]
    assert logic.bookings_list(store, bob, {})["bookings"][0]["direction"] == "sent"
    assert logic.bookings_list(store, alice, {})["bookings"][0]["direction"] == "received"


@pytest.mark.parametrize("kw,code", [({"date": PAST}, 400), ({"date": "2030-13-45"}, 400), ({"date": "tomorrow"}, 400),
                                     ({"duration": 0}, 400), ({"duration": 366}, 400), ({"duration": "²"}, 400),
                                     ({"duration": True}, 400)])
def test_booking_validation(store, listing, bob, kw, code):
    with pytest.raises(ApiError) as e:
        book(store, bob, listing, **kw)
    assert status_of(e) == code


def test_regression_unicode_digit_duration_is_400_not_crash(store, listing, bob):
    """Bug found by testing: '²'.isdigit() is True but int('²') raised ValueError -> HTTP 500."""
    with pytest.raises(ApiError) as e:
        book(store, bob, listing, duration="²")
    assert status_of(e) == 400


def test_cannot_book_own_missing_or_unavailable(store, listing, alice, bob):
    with pytest.raises(ApiError) as e:
        book(store, alice, listing)
    assert status_of(e) == 400
    with pytest.raises(ApiError) as e:
        logic.booking_request(store, bob, {"equipment_id": "ghost", "date": FUTURE, "duration": 1})
    assert status_of(e) == 404
    store.set(f"equipment/{listing['id']}/available", False)
    with pytest.raises(ApiError) as e:
        book(store, bob, listing)
    assert status_of(e) == 409


def test_duplicate_pending_request_blocked(store, listing, bob):
    book(store, bob, listing)
    with pytest.raises(ApiError) as e:
        book(store, bob, listing)
    assert status_of(e) == 409


def test_accept_reject_and_reuse_slot(store, listing, alice, bob, carol):
    b = book(store, bob, listing)["booking"]
    out = logic.booking_respond(store, alice, {"booking_id": b["id"], "status": "accepted"})["booking"]
    assert out["status"] == "accepted" and "resp_token" not in out
    assert "resp_token" not in logic.bookings_list(store, alice, {})["bookings"][0]
    book(store, bob, listing)                                       # slot released, may request again
    b2 = book(store, carol, listing)["booking"]
    assert logic.booking_respond(store, alice, {"booking_id": b2["id"], "status": "declined"})["booking"]["status"] == "declined"


def test_respond_authorization(store, listing, alice, bob, carol):
    b = book(store, bob, listing)["booking"]
    for who in (bob, carol):                                        # farmer and strangers cannot respond
        with pytest.raises(ApiError) as e:
            logic.booking_respond(store, who, {"booking_id": b["id"], "status": "accepted"})
        assert status_of(e) == 403
    with pytest.raises(ApiError) as e:
        logic.booking_respond(store, alice, {"booking_id": b["id"], "status": "pending"})
    assert status_of(e) == 400
    with pytest.raises(ApiError) as e:
        logic.booking_respond(store, alice, {"booking_id": "ghost", "status": "accepted"})
    assert status_of(e) == 404


def test_cannot_respond_twice(store, listing, alice, bob):
    b = book(store, bob, listing)["booking"]
    logic.booking_respond(store, alice, {"booking_id": b["id"], "status": "accepted"})
    with pytest.raises(ApiError) as e:
        logic.booking_respond(store, alice, {"booking_id": b["id"], "status": "declined"})
    assert status_of(e) == 409


def test_cancel_by_farmer_only(store, listing, alice, bob, carol):
    b = book(store, bob, listing)["booking"]
    for who in (alice, carol):
        with pytest.raises(ApiError) as e:
            logic.booking_cancel(store, who, {"booking_id": b["id"]})
        assert status_of(e) == 403
    assert logic.booking_cancel(store, bob, {"booking_id": b["id"]})["booking"]["status"] == "cancelled"
    with pytest.raises(ApiError) as e:                              # already cancelled
        logic.booking_cancel(store, bob, {"booking_id": b["id"]})
    assert status_of(e) == 409
    book(store, bob, listing)                                       # slot was released


def test_cannot_respond_to_cancelled(store, listing, alice, bob):
    b = book(store, bob, listing)["booking"]
    logic.booking_cancel(store, bob, {"booking_id": b["id"]})
    with pytest.raises(ApiError) as e:
        logic.booking_respond(store, alice, {"booking_id": b["id"], "status": "accepted"})
    assert status_of(e) == 409


def run_threads(n, fn):
    results, barrier = [], threading.Barrier(n)

    def work():
        barrier.wait()
        try:
            results.append(("ok", fn()))
        except ApiError as e:
            results.append(("err", e.status))
    ts = [threading.Thread(target=work) for _ in range(n)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    return results


def test_concurrent_duplicate_booking_requests_only_one_wins(store, listing, bob):
    res = run_threads(8, lambda: book(store, bob, listing))
    assert [r[0] for r in res].count("ok") == 1
    assert all(r[1] == 409 for r in res if r[0] == "err")
    assert len(logic.bookings_list(store, bob, {})["bookings"]) == 1


def test_concurrent_accept_and_decline_only_one_wins(store, listing, alice, bob):
    b = book(store, bob, listing)["booking"]
    statuses = ["accepted", "declined"] * 4
    it = iter(statuses)
    lock = threading.Lock()

    def respond():
        with lock:
            s = next(it)
        return logic.booking_respond(store, alice, {"booking_id": b["id"], "status": s})
    res = run_threads(8, respond)
    wins = [r for r in res if r[0] == "ok"]
    assert len(wins) == 1
    assert store.get(f"bookings/{b['id']}/status") == wins[0][1]["booking"]["status"]


def test_concurrent_cancel_and_decline_only_one_wins(store, listing, alice, bob):
    b = book(store, bob, listing)["booking"]
    fns = [lambda: logic.booking_respond(store, alice, {"booking_id": b["id"], "status": "declined"}),
           lambda: logic.booking_cancel(store, bob, {"booking_id": b["id"]})]
    idx = iter(range(2))
    lock = threading.Lock()

    def go():
        with lock:
            f = fns[next(idx)]
        return f()
    res = run_threads(2, go)
    assert [r[0] for r in res].count("ok") == 1


def test_bookings_list_uses_batch_read_not_n_plus_one(store, listing, alice, bob, carol):
    book(store, bob, listing); book(store, carol, listing)
    calls = []
    orig = store.multi_get
    store.multi_get = lambda paths: (calls.append(list(paths)), orig(paths))[1]
    out = logic.bookings_list(store, alice, {})["bookings"]
    assert len(out) == 2 and len(calls) == 1 and len(calls[0]) == 2


# ---------------- messaging ----------------
def open_chat(store, a, b):
    return logic.conversation_open(store, a, {"user_id": b["uid"]})["conversation"]


def test_open_conversation_rules(store, alice, bob):
    c = open_chat(store, alice, bob)
    assert c["other_user_name"] == "Bob" and open_chat(store, bob, alice)["id"] == c["id"]
    with pytest.raises(ApiError) as e:
        logic.conversation_open(store, alice, {"user_id": alice["uid"]})
    assert status_of(e) == 400
    with pytest.raises(ApiError) as e:
        logic.conversation_open(store, alice, {"user_id": "ghostUser12345"})
    assert status_of(e) == 404


def test_send_and_read_messages_with_unread_counts(store, alice, bob):
    c = open_chat(store, alice, bob)
    logic.send_message(store, alice, {"conversation_id": c["id"], "message": "hello"})
    assert logic.conversations_list(store, bob, {})["conversations"][0]["unread_count"] == 1
    msgs = logic.conversation_messages(store, bob, {"id": c["id"]})["messages"]
    assert [m["message"] for m in msgs] == ["hello"]
    assert logic.conversations_list(store, bob, {})["conversations"][0]["unread_count"] == 0


def test_non_members_cannot_read_or_send(store, alice, bob, carol):
    c = open_chat(store, alice, bob)
    with pytest.raises(ApiError) as e:
        logic.conversation_messages(store, carol, {"id": c["id"]})
    assert status_of(e) == 404
    with pytest.raises(ApiError) as e:
        logic.send_message(store, carol, {"conversation_id": c["id"], "message": "hi"})
    assert status_of(e) == 404
    assert logic.conversations_list(store, carol, {})["conversations"] == []
    assert store.get(f"messages/{c['id']}") is None


@pytest.mark.parametrize("msg", ["", "   ", "x" * 1001, 123, None])
def test_message_validation(store, alice, bob, msg):
    c = open_chat(store, alice, bob)
    with pytest.raises(ApiError) as e:
        logic.send_message(store, alice, {"conversation_id": c["id"], "message": msg})
    assert status_of(e) == 400


def test_messages_paginate_and_read_flag_skips_needless_write(store, alice, bob):
    c = open_chat(store, alice, bob)
    for i in range(7):
        store.set(f"messages/{c['id']}/m{i}", {"sender_id": alice["uid"], "message": f"m{i}", "created_at": 100 + i})
    p1 = logic.conversation_messages(store, bob, {"id": c["id"], "limit": "3"})
    assert [m["message"] for m in p1["messages"]] == ["m4", "m5", "m6"] and p1["next_before"] == 104
    p2 = logic.conversation_messages(store, bob, {"id": c["id"], "limit": "3", "before": "104"})
    assert [m["message"] for m in p2["messages"]] == ["m1", "m2", "m3"]
    writes = []
    orig = store.set
    store.set = lambda p, v: (writes.append(p), orig(p, v))[1]
    logic.conversation_messages(store, bob, {"id": c["id"]})        # unread already 0 -> no write
    assert writes == []


def test_conversations_list_uses_batch_read(store, alice, bob, carol):
    open_chat(store, alice, bob); open_chat(store, alice, carol)
    calls = []
    orig = store.multi_get
    store.multi_get = lambda paths: (calls.append(1), orig(paths))[1]
    assert len(logic.conversations_list(store, alice, {})["conversations"]) == 2 and len(calls) == 1


def test_per_recipient_message_rate_limit(store, alice, bob):
    c = open_chat(store, alice, bob)
    with pytest.raises(ApiError) as e:
        for _ in range(20):
            logic.send_message(store, alice, {"conversation_id": c["id"], "message": "spam"})
    assert status_of(e) == 429


# ---------------- uploads ----------------
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 20


def test_image_validation(store, alice):
    core.validate_image(PNG, "image/png")
    core.validate_image(b"\xff\xd8\xff" + b"0" * 9, "image/jpeg")
    for raw, ct, code in [(b"", "image/png", 400), (b"MZ" + b"0" * 30, "image/png", 400),
                          (PNG, "text/plain", 400), (PNG, "", 400),
                          (PNG + b"0" * core.UPLOAD_MAX, "image/png", 413),
                          (b"<svg onload=alert(1)>", "image/svg+xml", 400)]:
        with pytest.raises(ApiError) as e:
            core.validate_image(raw, ct)
        assert status_of(e) == code


def test_upload_needs_server_key_and_hides_failures(store, alice, monkeypatch):
    monkeypatch.delenv("IMGBB_API_KEY", raising=False)
    with pytest.raises(ApiError) as e:
        logic.upload_image(store, alice, PNG, "image/png")
    assert status_of(e) == 503
    monkeypatch.setenv("IMGBB_API_KEY", "SECRETKEY")
    import requests

    def boom(*a, **k): raise requests.ConnectionError("SECRETKEY leaked")
    monkeypatch.setattr(requests, "post", boom)
    with pytest.raises(ApiError) as e:
        logic.upload_image(store, alice, PNG, "image/png")
    assert status_of(e) == 502 and "SECRETKEY" not in e.value.message


def test_upload_success_returns_url(store, alice, monkeypatch):
    monkeypatch.setenv("IMGBB_API_KEY", "k")
    import requests

    class R:
        def raise_for_status(self): pass
        def json(self): return {"data": {"url": "https://i.ibb.co/a.png"}}
    monkeypatch.setattr(requests, "post", lambda *a, **k: R())
    assert logic.upload_image(store, alice, PNG, "image/png") == {"url": "https://i.ibb.co/a.png"}
