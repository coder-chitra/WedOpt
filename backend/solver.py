"""The seating algorithm: validate -> solve -> verify.

Used by the local server and by the AWS Lambda / Step Functions workflow.
"""
from __future__ import annotations

MAX_TABLES, MAX_GROUPS, MAX_APART, MAX_SEATS = 200, 1000, 500, 30


def need(g):
    """Seat spaces a family needs: each wheelchair takes one extra space."""
    return g["size"] + g["wheelchairs"]


def allowed(g, t):
    if need(g) > t["seats"]:
        return False
    if g["wheelchairs"] and not t["accessible"]:
        return False
    if g["elders"] and t["draughty"]:
        return False
    return True


# ---------------------------------------------------------------- input ----
def clean_input(data):
    """Validate and normalise untrusted input. Returns (tables, groups, apart, previous, error)."""
    try:
        tables = [{"seats": int(t["seats"]), "warm": bool(t.get("warm")),
                   "draughty": bool(t.get("draughty")), "accessible": bool(t.get("accessible"))}
                  for t in data.get("tables", [])]
        groups = [{"name": str(g["name"]).strip()[:80], "size": int(g["size"]),
                   "wheelchairs": int(g.get("wheelchairs", 0)), "elders": bool(g.get("elders"))}
                  for g in data.get("groups", [])]
        apart = [[str(a)[:80], str(b)[:80]] for a, b in data.get("apart", [])]
        previous = {str(k): int(v) for k, v in (data.get("previous") or {}).items()}
    except (KeyError, TypeError, ValueError):
        return None, None, None, None, "The plan data is not in the expected format."
    if len(tables) > MAX_TABLES or len(groups) > MAX_GROUPS or len(apart) > MAX_APART:
        return None, None, None, None, "This plan is larger than the supported limits."
    if any(not 1 <= t["seats"] <= MAX_SEATS for t in tables):
        return None, None, None, None, f"Each table needs between 1 and {MAX_SEATS} seats."
    for g in groups:
        if not g["name"] or g["size"] < 1 or g["wheelchairs"] < 0 or g["wheelchairs"] > g["size"]:
            return None, None, None, None, f"Check the numbers for '{g['name'] or 'a family'}'."
    return tables, groups, apart, previous, None


def check(tables, groups):
    """Simple checks first, so the user gets a clear message."""
    if not tables:
        return "Add at least one table."
    names = [g["name"] for g in groups]
    if len(names) != len(set(names)):
        return "Two families have the same name. Make each name different."
    free = sum(t["seats"] for t in tables) - sum(need(g) for g in groups)
    if free < 0:
        return f"Not enough seats: {-free} more needed. Add a table or more seats per table."
    for g in groups:
        if not any(allowed(g, t) for t in tables):
            why = []
            if need(g) > max(t["seats"] for t in tables):
                why.append("it is larger than any table (split the family)")
            if g["wheelchairs"] and not any(t["accessible"] for t in tables):
                why.append("no table is marked wheelchair accessible")
            if g["elders"] and all(t["draughty"] for t in tables):
                why.append("every table is draughty")
            return f"No table suits {g['name']}: " + (", ".join(why) or
                   "check wheelchair, draught and size settings") + "."
    return None


# ---------------------------------------------------------------- solve ----
def solve(tables, groups, apart, previous=None, seconds=12):
    from ortools.sat.python import cp_model

    error = check(tables, groups)
    if error:
        return {"error": error}
    previous = previous or {}
    if not groups:
        return {"plan": {}}

    m = cp_model.CpModel()
    x = {}  # x[g, t] = 1 means family g sits at table t
    for gi, g in enumerate(groups):
        for ti, t in enumerate(tables):
            if allowed(g, t):
                x[gi, ti] = m.NewBoolVar(f"x{gi}_{ti}")

    for gi in range(len(groups)):                      # one table per family
        m.AddExactlyOne(v for (a, _), v in x.items() if a == gi)
    for ti, t in enumerate(tables):                    # no overfilled table
        m.Add(sum(need(groups[a]) * v for (a, b), v in x.items() if b == ti) <= t["seats"])

    index = {g["name"]: i for i, g in enumerate(groups)}
    for a, b in apart:                                 # keep some families apart
        if a in index and b in index and a != b:
            for ti in range(len(tables)):
                if (index[a], ti) in x and (index[b], ti) in x:
                    m.AddBoolOr([x[index[a], ti].Not(), x[index[b], ti].Not()])

    score = []                                         # wishes
    for (gi, ti), v in x.items():
        g = groups[gi]
        if tables[ti]["warm"]:
            score.append((5 if g["elders"] else 1) * g["size"] * v)
        if g["name"] in previous:
            stay = previous[g["name"]] == ti
            m.AddHint(v, stay)
            if stay:
                score.append(10 * g["size"] * v)
    m.Maximize(sum(score))

    s = cp_model.CpSolver()
    s.parameters.max_time_in_seconds = seconds
    s.parameters.relative_gap_limit = 0.01
    status = s.Solve(m)
    if status == cp_model.INFEASIBLE:
        return {"error": "No plan can satisfy all the rules. Remove a 'keep apart' "
                         "pair, split a family, or add a table."}
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {"error": "No plan found in time. Try again or add a table."}
    return {"plan": {groups[gi]["name"]: ti for (gi, ti), v in x.items() if s.Value(v)}}


# --------------------------------------------------------------- verify ----
def verify(tables, groups, apart, plan):
    """Independent check of a finished plan. Returns a list of plain-language problems."""
    problems = []
    load = {}
    by_name = {g["name"]: g for g in groups}
    for g in groups:
        ti = plan.get(g["name"])
        if ti is None:
            problems.append(f"{g['name']} has no table.")
            continue
        if not 0 <= ti < len(tables):
            problems.append(f"{g['name']} is at a table that does not exist.")
            continue
        t = tables[ti]
        load[ti] = load.get(ti, 0) + need(g)
        if g["wheelchairs"] and not t["accessible"]:
            problems.append(f"{g['name']} needs a wheelchair-accessible table (Table {ti + 1} is not).")
        if g["elders"] and t["draughty"]:
            problems.append(f"{g['name']} has grandparents at a draughty table (Table {ti + 1}).")
    for ti, n in load.items():
        if n > tables[ti]["seats"]:
            problems.append(f"Table {ti + 1} is over-filled ({n}/{tables[ti]['seats']}).")
    for a, b in apart:
        if a in by_name and b in by_name and a in plan and b in plan and plan[a] == plan[b]:
            problems.append(f"{a} and {b} share Table {plan[a] + 1}.")
    return problems


def summarise(tables, groups, plan):
    warm_elders = sum(1 for g in groups if g["elders"] and plan.get(g["name"]) is not None
                      and tables[plan[g["name"]]]["warm"])
    return {"seated": sum(g["size"] for g in groups if g["name"] in plan),
            "elderFamilies": sum(1 for g in groups if g["elders"]),
            "elderFamiliesWarm": warm_elders}


# ------------------------------------------------------------- pipeline ----
def pipeline(data, seconds=12):
    """check -> solve -> verify, in one process (local server, or Lambda without Step Functions)."""
    tables, groups, apart, previous, error = clean_input(data)
    if error:
        return {"error": error}
    result = solve(tables, groups, apart, previous, seconds)
    if "error" in result:
        return result
    problems = verify(tables, groups, apart, result["plan"])
    return {"plan": result["plan"], "problems": problems,
            "summary": summarise(tables, groups, result["plan"])}
