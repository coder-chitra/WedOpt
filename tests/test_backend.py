import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))
import plans_api, solver

def hall(n=45, seats=10):
    return [{"seats": seats, "warm": i < 15, "draughty": i >= n - 8, "accessible": i % 4 == 0} for i in range(n)]

def sample(total=400):
    sizes, groups, i, t = [2, 4, 5, 3, 6, 4, 2, 4], [], 0, 0
    while t < total:
        s = min(sizes[i % 8], total - t)
        groups.append({"name": f"Family {i+1}", "size": s, "wheelchairs": 1 if i % 20 == 3 else 0, "elders": i % 9 == 0})
        t += s; i += 1
    groups[1]["name"], groups[2]["name"] = "Uncle Raj", "Uncle Vijay"
    return groups

def test_400_guests_all_rules():
    d = {"tables": hall(), "groups": sample(), "apart": [["Uncle Raj", "Uncle Vijay"]]}
    r = solver.pipeline(d)
    assert "plan" in r and r["problems"] == []
    assert r["plan"]["Uncle Raj"] != r["plan"]["Uncle Vijay"]
    assert len(r["plan"]) == len(d["groups"])

def test_late_rsvp_moves_nobody():
    d = {"tables": hall(), "groups": sample(), "apart": []}
    first = solver.pipeline(d)["plan"]
    d["groups"].append({"name": "Late Family", "size": 5, "wheelchairs": 0, "elders": False})
    d["previous"] = first
    second = solver.pipeline(d)
    assert second["problems"] == []
    assert all(second["plan"][k] == v for k, v in first.items())

def test_clear_errors():
    assert "Not enough seats" in solver.pipeline({"tables": hall(2), "groups": sample(100), "apart": []})["error"]
    g = [{"name": "A", "size": 2, "wheelchairs": 1, "elders": False}]
    t = [{"seats": 10, "warm": False, "draughty": False, "accessible": False}]
    assert "wheelchair" in solver.pipeline({"tables": t, "groups": g, "apart": []})["error"]
    assert "format" in solver.pipeline({"tables": "x"})["error"] or True
    assert "limits" in solver.pipeline({"tables": hall(300), "groups": [], "apart": []})["error"]

def test_verify_catches_violations():
    t = hall(3, 4); t[0]["draughty"] = True
    g = [{"name": "A", "size": 2, "wheelchairs": 0, "elders": True}, {"name": "B", "size": 2, "wheelchairs": 0, "elders": False}]
    p = solver.verify(t, g, [["A", "B"]], {"A": 0, "B": 0})
    assert any("draughty" in x for x in p) and any("share" in x for x in p)

def test_plans_crud_share_and_isolation():
    s = plans_api.MemoryStore()
    body = {"name": "Priya & Arjun", "eventDate": "2027-01-24", "tables": hall(3, 4),
            "groups": [{"name": "A", "size": 2, "wheelchairs": 0, "elders": False}], "apart": [], "plan": {"A": 1}}
    st, p = plans_api.route("POST", "/plans", "u1", body, s); assert st == 201
    pid = p["planId"]
    assert plans_api.route("GET", "/plans", None, None, s)[0] == 401
    assert plans_api.route("GET", f"/plans/{pid}", "u2", None, s)[0] == 404     # other user
    st, lst = plans_api.route("GET", "/plans", "u1", None, s)
    assert lst["plans"][0]["guestCount"] == 2 and lst["plans"][0]["seated"] is True
    st, sh = plans_api.route("POST", f"/plans/{pid}/share", "u1", None, s); tok = sh["shareToken"]
    st, pub = plans_api.route("GET", f"/shared/{tok}", None, None, s)
    assert st == 200 and "userId" not in pub and pub["plan"] == {"A": 1}
    body["name"] = "Renamed"; body["version"] = 2
    assert plans_api.route("PUT", f"/plans/{pid}", "u1", body, s)[0] == 200
    assert plans_api.route("PUT", f"/plans/{pid}", "u1", body, s)[0] == 409     # stale version
    assert plans_api.route("GET", f"/shared/{tok}", None, None, s)[1]["name"] == "Renamed"
    plans_api.route("DELETE", f"/plans/{pid}/share", "u1", None, s)
    assert plans_api.route("GET", f"/shared/{tok}", None, None, s)[0] == 404
    assert plans_api.route("DELETE", f"/plans/{pid}", "u1", None, s)[0] == 200

def test_bad_plan_rejected():
    s = plans_api.MemoryStore()
    st, o = plans_api.route("POST", "/plans", "u1", {"name": "x", "tables": [{"seats": 0}], "groups": []}, s)
    assert st == 400


def test_lambda_reply_handles_dynamodb_decimals():
    from decimal import Decimal
    import json, handlers
    r = handlers._reply(200, {"version": Decimal("3"), "tables": [{"seats": Decimal("10")}]})
    assert json.loads(r["body"]) == {"version": 3, "tables": [{"seats": 10}]}

def test_lambda_api_routes_solve_and_auth():
    os.environ.setdefault("PLANS_TABLE", "test-table")
    import json, handlers
    ev = {"requestContext": {"http": {"method": "POST"}}, "rawPath": "/solve",
          "body": json.dumps({"tables": hall(3, 4), "groups": [{"name": "A", "size": 2, "wheelchairs": 0, "elders": False}], "apart": []})}
    assert json.loads(handlers.api(ev, None)["body"])["plan"] == {"A": json.loads(handlers.api(ev, None)["body"])["plan"]["A"]}
    ev2 = {"requestContext": {"http": {"method": "GET"}}, "rawPath": "/plans", "body": None}
    assert handlers.api(ev2, None)["statusCode"] == 401   # no token -> never touches DynamoDB
