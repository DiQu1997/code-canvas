#!/usr/bin/env python3
"""Login check before a job starts: an expired login is refused with a message that says how to log in again;
a working login is remembered for a while; a stub or a probe that cannot run does not block a job;
a job that already failed on login is labelled as such in the job list."""
import json
import os
import stat
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
import serve  # noqa: E402

FAILS = 0


def check(name, ok):
    global FAILS
    print(("PASS " if ok else "FAIL ") + name)
    FAILS += 0 if ok else 1


def fake(td, body):
    p = Path(td) / ("cli%d" % len(os.listdir(td)))
    p.write_text("#!/bin/sh\n" + body + "\n")
    p.chmod(p.stat().st_mode | stat.S_IEXEC)
    return str(p)


EXPIRED = json.dumps({"type": "result", "is_error": True, "result": "Failed to authenticate: OAuth session expired and could not be refreshed"})
WORKS = json.dumps({"type": "result", "is_error": False, "result": "ok"})
OTHER = json.dumps({"type": "result", "is_error": True, "result": "Overloaded"})

with tempfile.TemporaryDirectory() as td:
    serve._auth_ok.clear()
    msg = serve.auth_check("claude", fake(td, "echo '%s'" % EXPIRED), None)
    check("an expired claude login is refused, and the message says how to log in again", msg and "/login" in msg and "ssh -t" in msg)
    check("a refusal is not remembered", "claude" not in serve._auth_ok)

    ok = fake(td, "echo '%s'" % WORKS)
    check("a working login lets the job start", serve.auth_check("claude", ok, None, now=1000) is None)
    calls = fake(td, "echo x >> %s/count; echo '%s'" % (td, WORKS))
    serve._auth_ok.clear()
    serve.auth_check("claude", calls, None, now=1000)
    serve.auth_check("claude", calls, None, now=1000 + serve.AUTH_OK_TTL - 1)
    n1 = len(Path(td, "count").read_text().split())
    serve.auth_check("claude", calls, None, now=1000 + serve.AUTH_OK_TTL + 1)
    n2 = len(Path(td, "count").read_text().split())
    check("a working login is probed once per window, then again after it", (n1, n2) == (1, 2))

    serve._auth_ok.clear()
    check("an error that is not about login does not block a job", serve.auth_check("claude", fake(td, "echo '%s'" % OTHER), None) is None)
    serve._auth_ok.clear()
    check("a stub that prints plain text does not block a job", serve.auth_check("claude", "/bin/echo", None) is None)
    serve._auth_ok.clear()
    check("a probe that cannot run does not block a job", serve.auth_check("claude", str(Path(td, "missing")), None) is None)
    serve._auth_ok.clear()
    check("an expired codex login is refused", (serve.auth_check("codex", None, fake(td, "echo 'Not logged in'")) or "").count("codex") >= 1)
    serve._auth_ok.clear()
    check("a codex login that works lets the job start", serve.auth_check("codex", None, fake(td, "echo 'Logged in using ChatGPT'")) is None)

# a job that already failed on login carries the reason
with tempfile.TemporaryDirectory() as td:
    class A:
        hub = Path(td)
    serve.ARGS = A()
    jd = serve.jobs_dir()
    for jid, code, res in (("j20260101-000000-001", "1", EXPIRED), ("j20260101-000000-002", "1", OTHER), ("j20260101-000000-003", "0", WORKS)):
        (jd / (jid + ".meta.json")).write_text(json.dumps({"id": jid, "name": "x", "engine": "claude"}))
        (jd / (jid + ".status")).write_text(code)
        (jd / (jid + ".result.json")).write_text(res)
    st = {j["id"]: j for j in serve.list_jobs()}
    check("a job that failed on login is labelled and says how to fix it",
          st["j20260101-000000-001"]["status"] == "failed(登录过期)" and "/login" in st["j20260101-000000-001"]["error"])
    check("other failures and finished jobs keep their status",
          st["j20260101-000000-002"]["status"] == "failed(1)" and "error" not in st["j20260101-000000-002"]
          and st["j20260101-000000-003"]["status"] == "done")

sys.exit(1 if FAILS else 0)
