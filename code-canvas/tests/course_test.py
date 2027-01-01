#!/usr/bin/env python3
"""每个模块自己的场景，构建这一侧的契约：场景写在文件里，实体挂函数卡；哪里不合规矩，报错里写明是哪个模块。"""
import ast
import copy
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build_zoom  # noqa: E402

GOOD = json.loads((ROOT / "tests/fixtures/zoom-course.json").read_text(encoding="utf-8"))
results = []


def check(name, ok, detail=""):
    results.append(("PASS " if ok else "FAIL ") + name + ("" if ok else "  → " + str(detail)))


def errors(change=lambda d: None):
    d = copy.deepcopy(GOOD)
    change(d)
    R = build_zoom.Report()
    build_zoom.validate(d, R)
    build_zoom.validate_scene(d, R)
    return R.err


def refuses(name, change, *words):
    got = errors(change)
    check(name, any(all(w in e for w in words) for e in got), got)


def own(d, mid):
    return next(m for m in d["modules"] if m["id"] == mid)["scene"]


check("the fixture has no errors", not errors(), errors())
refuses("a module has a scene of its own or an anatomy, not both", lambda d: d["modules"][0].update(anatomy={"primitive": "grid", "items": [{"id": "x", "label": "x"}]}), "module desk", "no anatomy")
refuses("nor a card of its own beside the scene", lambda d: d["modules"][0].update(card="put"), "module desk", "no card")
refuses("a scene of its own needs the one on top to come in from", lambda d: d.pop("scene"), "module desk", "scene.json")
refuses("the scene on top opens modules, not cards", lambda d: d["scene"]["entities"][1].update(card="put"), "desk", "opens a module, not a card")
refuses("a module's scene opens cards, not modules", lambda d: own(d, "desk")["entities"][0].update(module="kitchen"), "module desk:", "opens cards, not a module")
refuses("a module's scene with nothing to zoom into", lambda d: [e.pop("card", None) for e in own(d, "kitchen")["entities"]], "module kitchen:", "no entity has a card")
refuses("a card hung on two entities", lambda d: own(d, "kitchen")["entities"][1].update(card="put"), "card 'put' attached twice", "desk/q", "kitchen/fire")
refuses("a card hung on none", lambda d: own(d, "desk")["entities"][0].update(card="put"), "card 'take' not attached")
refuses("a card that is not there", lambda d: own(d, "desk")["entities"][0].update(card=["put", "take", "give"]), "desk/q", "card 'give' not defined")
refuses("a step of a module's scene points at code that exists", lambda d: own(d, "desk")["steps"][0]["at"].update(line=9), "module desk:", "step 1", "line 9 not in card put")
refuses("and so does the end of its lines", lambda d: own(d, "desk")["steps"][0]["at"].update(line2=9), "module desk:", "step 1", "line2 9 not in card put")
refuses("the same for the scene on top", lambda d: d["scene"]["steps"][1]["at"].update(line2=9), "scene step 2", "line2 9")
refuses("a module's scene is replayed by the rules", lambda d: own(d, "desk")["steps"][2]["beats"][0][0].update(item="c"), "module desk:", "step 3", "c")

# scenes in files beside the spec
with tempfile.TemporaryDirectory() as tmp:
    tmp, d = Path(tmp), copy.deepcopy(GOOD)
    (tmp / "scenes").mkdir()
    (tmp / "scene.json").write_text(json.dumps(d.pop("scene")), encoding="utf-8")
    for m in d["modules"]:
        if m.get("scene"):
            (tmp / "scenes" / (m["id"] + ".json")).write_text(json.dumps(m["scene"]), encoding="utf-8")
            m["scene"] = "scenes/" + m["id"] + ".json"
    (tmp / "zoom.json").write_text(json.dumps(d), encoding="utf-8")
    run = lambda: subprocess.run([sys.executable, str(ROOT / "build_zoom.py"), str(tmp / "zoom.json")], capture_output=True, text=True)
    r = run()
    built = json.loads((tmp / "zoom.data.json").read_text(encoding="utf-8")) if r.returncode == 0 else {}
    check("scene files beside the spec end up in the page's data", built.get("scene") == GOOD["scene"] and [m.get("scene") for m in built["modules"]] == [m.get("scene") for m in GOOD["modules"]], r.stdout + r.stderr)
    (tmp / "scenes" / "desk.json").unlink()
    r = run()
    check("a scene file that is not there stops the build, by name", r.returncode != 0 and "module desk" in r.stderr and "desk.json" in r.stderr, r.stdout + r.stderr)

check("the builder still reads as Python 3.8", bool(ast.parse((ROOT / "build_zoom.py").read_text(encoding="utf-8"), feature_version=(3, 8))))
print("\n".join(results))
sys.exit(any(r.startswith("FAIL") for r in results))
