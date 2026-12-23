#!/usr/bin/env python3
"""动画场景的词汇契约：实体、Item 和操作只认 toolbox.md 里的名字；场景重放时每个操作都得对得上。"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build_zoom  # noqa: E402

GOOD = json.loads((ROOT / "tests/fixtures/zoom-radix.json").read_text(encoding="utf-8"))
results = []


def errors(spec):
    R = build_zoom.Report()
    build_zoom.validate_scene(spec, R)
    return [e for e in R.err if e.startswith("scene")]


def ent(v, typ):
    return next(e for e in v["scene"]["entities"] if e["type"] == typ)


def first_op(v, pred):
    for s in v["scene"]["steps"]:
        for b in s.get("beats") or []:
            for o in (b if isinstance(b, list) else [b]):
                if pred(o):
                    return o
    raise AssertionError("fixture has no such op")


def case(name, mutate, expect):
    v = copy.deepcopy(GOOD)
    mutate(v)
    E = errors(v)
    ok = (not E) if expect is None else any(expect in e for e in E)
    results.append(("PASS " if ok else "FAIL ") + name + ("" if ok else "  → " + "; ".join(E[:3])))


case("a scene in the unified names replays clean", lambda v: None, None)
case("the fixture uses the unified types", lambda v: [ent(v, t) for t in ("external", "map", "array", "queue", "thread", "tree")], None)
for old, new in (("ext", "external"), ("store", "map"), ("grid", "array")):
    case("the old entity name %r is refused" % old, lambda v, old=old, new=new: ent(v, new).update(type=old), "type must be one of")
case("the old entity name 'bar' is refused", lambda v: ent(v, "array").update(type="bar"), "type must be one of")
case("the old op name 'tok' is refused", lambda v: first_op(v, lambda o: o.get("op") == "set").update(op="tok"), "unknown op tok")
case("'mark' is not an item op (it belongs to graph)", lambda v: first_op(v, lambda o: o.get("op") == "set").update(op="mark"), "mark needs ent")
case("an op that names an item nobody declared", lambda v: first_op(v, lambda o: o.get("op") == "move").update(item="ghost"), "unknown item ghost")
case("an item cannot sit in an array", lambda v: first_op(v, lambda o: o.get("op") == "move").update(to=[ent(v, "array")["id"]]), "items cannot sit in a array")
case("a map location needs a row", lambda v: first_op(v, lambda o: o.get("op") == "move").update(to=[ent(v, "map")["id"]]), "needs a row id")


def old_tokens_key(v):
    v["scene"]["tokens"] = v["scene"].pop("items")


case("declaring items under the old key 'tokens' leaves every item unknown", old_tokens_key, "unknown item")

print("\n".join(results))
sys.exit(1 if any(r.startswith("FAIL") for r in results) else 0)
