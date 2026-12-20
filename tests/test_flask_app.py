import json
import os
import sys
from decimal import Decimal

import pytest

pytest.importorskip("flask")

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))
import app as flask_app_mod  # noqa: E402
import plans_api  # noqa: E402


def _make_client(tmp_path):
    store = plans_api.MemoryStore()
    auth = flask_app_mod._LocalAuth(tmp_path)
    app = flask_app_mod.create_app(store=store, auth=auth)
    app.config["TESTING"] = True
    return app.test_client(), store


def test_health_and_static_assets(tmp_path):
    client, _ = _make_client(tmp_path)
    r = client.get("/health")
    assert r.status_code == 200
    assert r.get_json() == {"status": "ok", "store": "file", "auth": "local"}
    assert r.headers["X-Content-Type-Options"] == "nosniff"
    assert r.headers["Cache-Control"] == "no-store"

    idx = client.get("/")
    assert idx.status_code == 200
    assert b"Material+Icons+Outlined" in idx.data

    assert client.get("/../backend/app.py").status_code == 404
    assert client.get("/plans/missing-route/extra").status_code == 404


def test_auth_and_plans_crud_isolation(tmp_path):
    client, _ = _make_client(tmp_path)
    assert client.get("/plans").status_code == 401

    s1 = client.post("/auth/signup", data=json.dumps({"email": "a@example.com", "password": "password1"}))
    assert s1.status_code == 200
    d1 = s1.get_json()
    assert d1["needsConfirm"] is False
    h1 = {"Authorization": f"Bearer {d1['token']}"}

    s2 = client.post("/auth/signup", data=json.dumps({"email": "b@example.com", "password": "password2"}))
    h2 = {"Authorization": f"Bearer {s2.get_json()['token']}"}

    plan_body = {
        "name": "Priya & Arjun",
        "eventDate": "2027-01-24",
        "tables": [{"seats": 10, "warm": True, "draughty": False, "accessible": True}],
        "groups": [{"name": "Sharma", "size": 4, "wheelchairs": 0, "elders": True}],
        "apart": [],
        "plan": {"Sharma": 0},
    }
    created = client.post("/plans", json=plan_body, headers=h1)
    assert created.status_code == 201
    pid = created.get_json()["planId"]

    assert client.get(f"/plans/{pid}", headers=h2).status_code == 404
    assert client.get(f"/plans/{pid}", headers=h1).status_code == 200
    assert client.delete(f"/plans/{pid}", headers=h1).status_code == 200


def test_decimal_json_serialization():
    resp = flask_app_mod._json_response(200, {"version": Decimal("2"), "ratio": Decimal("1.5")})
    assert json.loads(resp.get_data(as_text=True)) == {"version": 2, "ratio": 1.5}
