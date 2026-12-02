#!/usr/bin/env python3
"""The scope checkpoint: research is done, and nothing is presented until the reader says what the canvas covers.
Confirm, cancel, rule (the research is revised and shown again), a revision that fails the gate, a scope already
confirmed, and nobody answering."""
import contextlib
import io
import json
import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
import agent_cli   # noqa: E402
import scope_gate  # noqa: E402

FAILS = 0
scope_gate.POLL_S = 0.02


def check(name, ok):
    global FAILS
    print(("PASS " if ok else "FAIL ") + name)
    FAILS += 0 if ok else 1


def run(decisions, research=None, gate=True, timeout_h=1, agent=None):
    """Run the gate in a work dir while a 'reader' answers each wait with the next decision. Returns (rc, research, agent calls)."""
    with tempfile.TemporaryDirectory() as td:
        work = Path(td)
        (work / "research.json").write_text(json.dumps(research or {"question": "树怎么工作", "scope": {"covers": "参考实现"}}), encoding="utf-8")
        seen = {"waits": 0, "agent": []}

        def reader():
            for d in decisions:
                for _ in range(400):
                    if (work / "scope.wait").exists() and not (work / "scope.decision").exists():
                        break
                    time.sleep(0.01)
                else:
                    return
                seen["waits"] += 1
                (work / "scope.decision").write_text(json.dumps(d), encoding="utf-8")
                for _ in range(400):   # until the gate has taken it
                    if not (work / "scope.decision").exists():
                        break
                    time.sleep(0.01)

        def fake_agent(prompt, cwd, model, tools=None, add_dirs=(), timeout=0, cli=None):
            seen["agent"].append(prompt)
            if agent:
                agent(work)
            return "DONE", 1.0
        saved = (agent_cli.run, scope_gate.gate_ok, sys.argv)
        agent_cli.run, scope_gate.gate_ok = fake_agent, lambda *x: gate
        sys.argv = ["scope_gate.py", "--work", str(work), "--repo", str(work), "--timeout-h", str(timeout_h)]
        t = threading.Thread(target=reader, daemon=True)
        t.start()
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                rc = scope_gate.main()
        finally:
            agent_cli.run, scope_gate.gate_ok, sys.argv = saved
        t.join(2)
        left = [p.name for p in work.iterdir() if p.name.startswith("scope.")]
        return rc, json.loads((work / "research.json").read_text(encoding="utf-8")), seen, left


rc, r, seen, left = run([{"decision": "ok", "note": ""}])
check("confirming as is marks the scope confirmed and lets the job go on", rc == 0 and r["scope"]["confirmed"] is True and seen["agent"] == [] and left == [])

rc, r, seen, left = run([{"decision": "cancel"}])
check("cancelling stops the job", rc == 9 and not r["scope"].get("confirmed") and left == [])


def rewrite(work):
    d = json.loads((work / "research.json").read_text(encoding="utf-8"))
    d["scope"]["covers"] = "线上默认实现"
    (work / "research.json").write_text(json.dumps(d), encoding="utf-8")


rc, r, seen, left = run([{"decision": "ok", "note": "改讲线上默认运行的那份"}, {"decision": "ok", "note": ""}], agent=rewrite)
check("a ruling goes to a research agent, and the revised scope is shown to the reader again",
      rc == 0 and seen["waits"] == 2 and len(seen["agent"]) == 1 and "改讲线上默认运行的那份" in seen["agent"][0])
check("the ruling is kept in the reader's own words and the revision stands",
      r["scope"]["rulings"] == ["改讲线上默认运行的那份"] and r["scope"]["covers"] == "线上默认实现" and r["scope"]["confirmed"] is True)

rc, r, seen, left = run([{"decision": "ok", "note": "不要讲 X"}, {"decision": "ok", "note": ""}], agent=rewrite, gate=False)
check("a revision that fails the gate is rolled back, the ruling is still recorded, and the reader is told",
      rc == 0 and r["scope"]["covers"] == "参考实现" and r["scope"]["rulings"] == ["不要讲 X"] and "revision_failed" in r["scope"])

rc, r, seen, left = run([], research={"scope": {"covers": "x", "confirmed": True}})
check("a research whose scope was already confirmed does not ask again", rc == 0 and seen["waits"] == 0)

rc, r, seen, left = run([], timeout_h=0.00002)
check("nobody answering ends the job instead of presenting an unconfirmed scope", rc == 8 and not r["scope"].get("confirmed") and left == [])

sys.exit(1 if FAILS else 0)
