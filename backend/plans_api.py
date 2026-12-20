"""Plan storage + routing. Pure Python so the local server and AWS Lambda share it.

route(method, path, user, body, store) -> (status, json_body)
  user  = Cognito `sub` (or local dev user id); None means anonymous.
"""
from __future__ import annotations

import json
import re
import secrets
import time
import uuid

import solver

MAX_BODY_BYTES = 350_000


class Conflict(Exception):
    pass


# ------------------------------------------------------------------ stores --
class MemoryStore:
    """Dict-backed store (tests). FileStore extends it with a JSON file."""

    def __init__(self):
        self.items = {}  # (user, id) -> item

    def _flush(self):
        pass

    def list(self, user):
        return [i for (u, _), i in self.items.items() if u == user]

    def get(self, user, plan_id):
        return self.items.get((user, plan_id))

    def put(self, item, expected_version=None):
        key = (item["userId"], item["planId"])
        cur = self.items.get(key)
        if expected_version is None and cur is not None:
            raise Conflict()
        if expected_version is not None and (cur is None or cur["version"] != expected_version):
            raise Conflict()
        self.items[key] = item
        self._flush()

    def delete(self, user, plan_id):
        self.items.pop((user, plan_id), None)
        self._flush()

    def find_by_token(self, token):
        return next((i for i in self.items.values() if i.get("shareToken") == token), None)


class FileStore(MemoryStore):
    def __init__(self, path):
        super().__init__()
        self.path = path
        try:
            with open(path, encoding="utf-8") as f:
                for i in json.load(f):
                    self.items[(i["userId"], i["planId"])] = i
        except FileNotFoundError:
            pass

    def _flush(self):
        with open(self.path, "w", encoding="utf-8") as f:
            json.dump(list(self.items.values()), f)


class DynamoStore:
    """DynamoDB table: PK userId, SK planId, GSI ShareIndex on shareToken."""

    def __init__(self, table_name):
        self.table_name = table_name
        self._table = None

    @property
    def table(self):                       # connect on first use (keeps /solve cold starts fast)
        if self._table is None:
            import boto3
            self._table = boto3.resource("dynamodb").Table(self.table_name)
        return self._table

    def list(self, user):
        from boto3.dynamodb.conditions import Key
        names = {"#n": "name", "#v": "version"}
        out, kw = [], dict(
            KeyConditionExpression=Key("userId").eq(user),
            ProjectionExpression="planId, #n, eventDate, updatedAt, guestCount, tableCount, seated, shareToken, #v",
            ExpressionAttributeNames=names)
        while True:
            r = self.table.query(**kw)
            out += r["Items"]
            if "LastEvaluatedKey" not in r:
                return out
            kw["ExclusiveStartKey"] = r["LastEvaluatedKey"]

    def get(self, user, plan_id):
        return self.table.get_item(Key={"userId": user, "planId": plan_id}).get("Item")

    def put(self, item, expected_version=None):
        from botocore.exceptions import ClientError
        kw = {}
        if expected_version is None:
            kw["ConditionExpression"] = "attribute_not_exists(planId)"
        else:
            kw["ConditionExpression"] = "#v = :v"
            kw["ExpressionAttributeNames"] = {"#v": "version"}
            kw["ExpressionAttributeValues"] = {":v": expected_version}
        try:
            self.table.put_item(Item=item, **kw)
        except ClientError as e:
            if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
                raise Conflict() from e
            raise

    def delete(self, user, plan_id):
        self.table.delete_item(Key={"userId": user, "planId": plan_id})

    def find_by_token(self, token):
        from boto3.dynamodb.conditions import Key
        r = self.table.query(IndexName="ShareIndex", KeyConditionExpression=Key("shareToken").eq(token))
        return r["Items"][0] if r["Items"] else None


# ------------------------------------------------------------------ helpers --
def _now():
    return int(time.time() * 1000)


def _summary(item):
    return {k: item.get(k) for k in
            ("planId", "name", "eventDate", "updatedAt", "guestCount", "tableCount", "seated", "shareToken", "version")}


def _public_view(item):
    return {"name": item["name"], "eventDate": item.get("eventDate", ""), "updatedAt": item["updatedAt"],
            "tables": item["tables"], "groups": item["groups"], "plan": item.get("plan") or {}}


def _build(body, existing=None):
    """Validate a plan document from the client. Returns (fields, error)."""
    tables, groups, apart, plan, error = solver.clean_input(
        {"tables": body.get("tables", []), "groups": body.get("groups", []),
         "apart": body.get("apart", []), "previous": body.get("plan") or {}})
    if error:
        return None, error
    name = str(body.get("name") or "Untitled plan").strip()[:80] or "Untitled plan"
    date = str(body.get("eventDate") or "")[:10]
    if date and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
        return None, "The event date should look like 2027-01-24."
    names = {g["name"] for g in groups}
    plan = {k: v for k, v in plan.items() if k in names and 0 <= v < len(tables)}
    return {"name": name, "eventDate": date, "tables": tables, "groups": groups, "apart": apart,
            "plan": plan or None,
            "guestCount": sum(g["size"] for g in groups), "tableCount": len(tables),
            "seated": bool(plan) and len(plan) == len(groups)}, None


def _plan_id(path):
    m = re.fullmatch(r"/plans/([A-Za-z0-9-]{8,40})(/share)?", path)
    return (m.group(1), bool(m.group(2))) if m else (None, False)


# ------------------------------------------------------------------- router --
def route(method, path, user, body, store):
    path = path.rstrip("/") or "/"
    body = body or {}

    if method == "POST" and path == "/solve":
        return 200, solver.pipeline(body)

    m = re.fullmatch(r"/shared/([A-Za-z0-9_-]{6,60})", path)
    if method == "GET" and m:
        item = store.find_by_token(m.group(1))
        return (200, _public_view(item)) if item else (404, {"error": "This link is no longer shared."})

    if not user:
        return 401, {"error": "Sign in to use saved plans."}

    if path == "/plans":
        if method == "GET":
            items = sorted(store.list(user), key=lambda i: -i.get("updatedAt", 0))
            return 200, {"plans": [_summary(i) for i in items]}
        if method == "POST":
            if len(store.list(user)) >= 100:
                return 400, {"error": "You have reached the limit of 100 plans. Delete one first."}
            fields, error = _build(body)
            if error:
                return 400, {"error": error}
            now = _now()
            item = {"userId": user, "planId": str(uuid.uuid4()), "createdAt": now, "updatedAt": now,
                    "version": 1, **fields}
            store.put(item)
            return 201, {**_summary(item), **_public_view(item), "apart": item["apart"]}

    plan_id, is_share = _plan_id(path)
    if not plan_id:
        return 404, {"error": "Not found."}
    item = store.get(user, plan_id)
    if not item:
        return 404, {"error": "Plan not found."}

    if is_share:
        if method == "POST":
            item = {**item, "shareToken": item.get("shareToken") or secrets.token_urlsafe(9)}
        elif method == "DELETE":
            item = {k: v for k, v in item.items() if k != "shareToken"}
        else:
            return 405, {"error": "Method not allowed."}
        item["version"] = item["version"] + 1
        try:
            store.put(item, expected_version=item["version"] - 1)
        except Conflict:
            return 409, {"error": "This plan changed elsewhere. Reload and try again."}
        return 200, {"shareToken": item.get("shareToken"), "version": item["version"]}

    if method == "GET":
        return 200, {**_summary(item), **_public_view(item), "apart": item["apart"]}
    if method == "PUT":
        fields, error = _build(body)
        if error:
            return 400, {"error": error}
        new = {**item, **fields, "updatedAt": _now(), "version": item["version"] + 1}
        try:
            store.put(new, expected_version=body.get("version", item["version"]))
        except Conflict:
            return 409, {"error": "This plan was changed in another tab or device. Reload to see the latest."}
        return 200, {"version": new["version"], "updatedAt": new["updatedAt"]}
    if method == "DELETE":
        store.delete(user, plan_id)
        return 200, {"deleted": plan_id}
    return 405, {"error": "Method not allowed."}
