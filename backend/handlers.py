"""AWS Lambda entry points.

  api            -> every HTTP route (plans, share, solve)
  sfn_check      -> Step Functions state 1
  sfn_solve      -> Step Functions state 2
  sfn_verify     -> Step Functions state 3
"""
import json
import os
from decimal import Decimal

import plans_api
import solver

_store = None


def _get_store():
    global _store
    if _store is None:
        _store = plans_api.DynamoStore(os.environ["PLANS_TABLE"])
    return _store


def _number(o):
    """DynamoDB hands numbers back as Decimal, which json.dumps cannot write."""
    if isinstance(o, Decimal):
        return int(o) if o == o.to_integral_value() else float(o)
    raise TypeError(f"Cannot serialise {type(o)}")


def _reply(status, body):
    return {"statusCode": status, "headers": {"Content-Type": "application/json"},
            "body": json.dumps(body, default=_number)}


def _solve_via_step_functions(body):
    import boto3
    r = boto3.client("stepfunctions").start_sync_execution(
        stateMachineArn=os.environ["STATE_MACHINE_ARN"], input=json.dumps(body))
    if r["status"] != "SUCCEEDED":
        return {"error": "The seating service failed. Please try again."}
    return json.loads(r["output"])


def api(event, context):
    method = event["requestContext"]["http"]["method"]
    path = event["rawPath"]
    stage = event["requestContext"].get("stage", "")
    if stage and stage != "$default" and path.startswith("/" + stage + "/"):
        path = path[len(stage) + 1:]
    raw = event.get("body") or ""
    if len(raw) > plans_api.MAX_BODY_BYTES:
        return _reply(413, {"error": "That plan is too large."})
    try:
        body = json.loads(raw) if raw else {}
    except ValueError:
        return _reply(400, {"error": "Invalid JSON."})
    claims = (event["requestContext"].get("authorizer") or {}).get("jwt", {}).get("claims", {})
    user = claims.get("sub")

    if method == "POST" and path == "/solve" and os.environ.get("STATE_MACHINE_ARN"):
        return _reply(200, _solve_via_step_functions(body))
    status, out = plans_api.route(method, path, user, body, _get_store())
    return _reply(status, out)


# --- Step Functions tasks: each receives and returns the same JSON document ---
def sfn_check(event, context):
    tables, groups, apart, previous, error = solver.clean_input(event)
    if not error:
        error = solver.check(tables, groups)
    if error:
        return {"error": error}
    return {"tables": tables, "groups": groups, "apart": apart, "previous": previous}


def sfn_solve(event, context):
    result = solver.solve(event["tables"], event["groups"], event["apart"], event["previous"])
    return {**event, **result}


def sfn_verify(event, context):
    plan = event["plan"]
    problems = solver.verify(event["tables"], event["groups"], event["apart"], plan)
    return {"plan": plan, "problems": problems,
            "summary": solver.summarise(event["tables"], event["groups"], plan)}
