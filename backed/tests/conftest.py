"""Shared test setup: an in-memory fake of the Firebase Store, fake users, and an API client.
Nothing here talks to Firebase, ImgBB or the network."""
import copy
import os
import sys
import threading

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import core  # noqa: E402


class FakeStore:
    """Same public methods as core.Store, backed by a dict. transaction() is serialised by a lock,
    like Firebase's, so concurrency tests are meaningful."""

    def __init__(self):
        self.data, self.lock, self.counter = {}, threading.RLock(), 0
        self.gets = 0                                     # lets tests assert on read counts

    def _parts(self, path):
        core.safe_path(path)
        return [p for p in path.split("/") if p]

    def get(self, path):
        with self.lock:
            self.gets += 1
            node = self.data
            for p in self._parts(path):
                if not isinstance(node, dict) or p not in node:
                    return None
                node = node[p]
            return copy.deepcopy(node)

    def set(self, path, value):
        with self.lock:
            parts = self._parts(path)
            node = self.data
            for p in parts[:-1]:
                node = node.setdefault(p, {})
            if value is None:
                node.pop(parts[-1], None)
            else:
                node[parts[-1]] = copy.deepcopy(value)

    def update(self, changes):
        with self.lock:
            for p, v in changes.items():
                self.set(p, v)

    def delete(self, path):
        self.set(path, None)

    def new_key(self, path):
        with self.lock:
            self.counter += 1
            return f"key{self.counter:08d}"

    def transaction(self, path, fn):
        with self.lock:
            new = fn(self.get(path))
            self.set(path, new)
            return copy.deepcopy(new)

    def incr(self, path):
        return int(self.transaction(path, lambda cur: (cur or 0) + 1))

    def multi_get(self, paths):
        return {p: self.get(p) for p in paths}

    def recent(self, path, child, n, before=None):
        rows = self.get(path) or {}
        rows = [(k, v) for k, v in rows.items() if isinstance(v, dict)
                and (before is None or (v.get(child, 0) or 0) < before)]
        rows.sort(key=lambda kv: kv[1].get(child, 0) or 0)
        return dict(rows[-n:])

    def where(self, path, child, value):
        return {k: v for k, v in (self.get(path) or {}).items() if isinstance(v, dict) and v.get(child) == value}


ALICE = {"uid": "aliceOwner001", "email": "alice@example.com", "name": "Alice"}
BOB = {"uid": "bobFarmer0002", "email": "bob@example.com", "name": "Bob"}
CAROL = {"uid": "carolOther003", "email": "carol@example.com", "name": "Carol"}
USERS = {u["uid"]: u for u in (ALICE, BOB, CAROL)}


@pytest.fixture
def store(monkeypatch):
    s = FakeStore()
    monkeypatch.setattr(core, "get_store", lambda: s)
    monkeypatch.setattr(core, "lookup_user", lambda uid: ({"name": USERS[uid]["name"]} if uid in USERS else None))
    return s


@pytest.fixture
def alice(): return dict(ALICE)
@pytest.fixture
def bob(): return dict(BOB)
@pytest.fixture
def carol(): return dict(CAROL)


@pytest.fixture
def listing(store, alice):
    """One equipment listing owned by Alice."""
    import logic
    return logic.equipment_create(store, alice, {"title": "Tractor", "category": "Tractors", "price": 900,
                                                 "location": "Pune"})["equipment"]


@pytest.fixture
def client(store, monkeypatch):
    """HTTP client with a fake login: send `Authorization: Bearer <uid>`."""
    pytest.importorskip("httpx")
    from fastapi.testclient import TestClient

    def fake_verify(header):
        if not isinstance(header, str) or not header.startswith("Bearer "):
            raise core.ApiError(401, "Please log in first.")
        user = USERS.get(header[7:])
        if not user:
            raise core.ApiError(401, "Your login has expired. Please log in again.")
        return dict(user)

    monkeypatch.setattr(core, "verify_token", fake_verify)
    monkeypatch.setattr(core, "IP_LIMIT", (100000, 60))
    import main
    return TestClient(main.app)


def auth(user):
    return {"Authorization": "Bearer " + user["uid"]}
