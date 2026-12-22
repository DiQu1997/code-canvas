#!/usr/bin/env python3
"""
scope_gate.py --work <工作目录> --repo <仓库根> [--model claude-opus-5-5] [--timeout-h 72]

范围检查点：调研做完、呈现开始之前，停下来等读者本人确认这张图讲什么、不讲什么。

"讲干净的参考实现，还是讲线上默认跑的那份"这类决定是读者的，不是 agent 的。没人拍板，后面每一轮检查都会重新追问它。

  1. 写下 scope.wait，等 hub 页面交回 scope.decision：{"decision": "ok" | "cancel", "note": "读者想改的话"}
  2. cancel → 退出 9
  3. ok 且没写话 → 在 research.json 里记下 scope.confirmed = true，退出 0
  4. ok 且写了话 → 一个调研 agent 按这句裁决改调研（过 check_research，改坏了回滚），裁决原话记进 scope.rulings，
     然后回到第 1 步，让读者看改过的范围
没人理 → 超时退出 8。research.json 的 scope 已经确认过（复用的调研）→ 直接退出 0。
"""
import argparse
import functools
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

import agent_cli

HERE = Path(__file__).resolve().parent
print = functools.partial(print, flush=True)
POLL_S = 3

REVISE = """阅读 {skill}/research-spec.md。你是调研方。调研文件是 {work}/research.json（已经通过过机械核对），仓库在当前目录。
读者的提问是：

  {ask}

读者本人看了你的范围声明（scope：讲哪份代码、线上默认实际运行的是什么、不讲什么），给了裁决：

  {note}

按这句裁决改调研。它是读者的决定，不要和它商量：
- 他要你讲别的东西（比如改讲线上默认运行的那份实现）：回到代码里把那部分真的读完，重写 scope、modules、mechanisms、functions、
  handoffs、walkthrough，让整份调研以它为主线。
- 他要你不讲某件事：写进 scope.not_covered，并把调研里建立在它上面的内容删掉。
- 他只是补充了读者的背景或关注点：改 audience / background，并检查主线是不是还对得上。
改完跑 python3 {skill}/check_research.py {work}/research.json --repo . 到 0 ERROR。完成后打印 DONE。"""


def load(p: Path) -> dict:
    return json.loads(p.read_text(encoding="utf-8"))


def save(p: Path, d: dict) -> None:
    p.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")


def gate_ok(rj: Path, repo: Path) -> bool:
    r = subprocess.run([sys.executable, str(HERE / "check_research.py"), str(rj), "--repo", str(repo)],
                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, universal_newlines=True)
    if r.returncode != 0:
        print("  " + r.stdout.strip().replace("\n", "\n  ")[-900:])
    return r.returncode == 0


def revise(rj: Path, repo: Path, work: Path, ask: str, note: str, model: str) -> bool:
    """Have a research agent apply the reader's ruling. A revision that fails the gate is rolled back."""
    bak = rj.with_name("research.json.before-ruling")
    shutil.copyfile(str(rj), str(bak))
    ok = False
    try:
        agent_cli.run(REVISE.format(skill=HERE, work=work, ask=ask, note=note), repo, model,
                      tools=None, add_dirs=[work, HERE], timeout=3000)
        ok = gate_ok(rj, repo)
    except (RuntimeError, ValueError, subprocess.SubprocessError) as e:
        print("  revision failed:", str(e)[:300])
    if not ok:
        shutil.copyfile(str(bak), str(rj))
    bak.unlink()
    return ok


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", type=Path, required=True)
    ap.add_argument("--repo", type=Path, required=True)
    ap.add_argument("--model", default="claude-opus-5-5")
    ap.add_argument("--timeout-h", type=float, default=72)
    a = ap.parse_args()
    work, repo = a.work.resolve(), a.repo.resolve()
    rj, wait, dec = work / "research.json", work / "scope.wait", work / "scope.decision"
    if (load(rj).get("scope") or {}).get("confirmed"):
        print("scope: already confirmed by the reader")
        return 0
    deadline = time.time() + a.timeout_h * 3600
    n = 0
    while True:
        n += 1
        if dec.exists():
            dec.unlink()   # a decision left from an earlier look at an older scope does not count
        save(wait, {"since": time.strftime("%Y-%m-%dT%H:%M:%S"), "round": n})
        print("scope: waiting for the reader to confirm (round {})".format(n))
        while not dec.exists():
            if time.time() > deadline:
                wait.unlink()
                print("scope: nobody confirmed in {} h".format(a.timeout_h))
                return 8
            time.sleep(POLL_S)
        try:
            d = load(dec)
        except (OSError, ValueError):
            d = {}
        wait.unlink()   # the wait goes first: with the decision gone and the wait still there, a reader would answer a round that is already over
        dec.unlink()
        if d.get("decision") == "cancel":
            print("scope: the reader cancelled")
            return 9
        note = str(d.get("note") or "").strip()
        r = load(rj)
        sc = r.setdefault("scope", {})
        if not note:
            sc["confirmed"] = True
            save(rj, r)
            print("scope: confirmed")
            return 0
        print("scope: the reader ruled: " + note[:200])
        good = revise(rj, repo, work, str(r.get("question") or ""), note, a.model)
        r = load(rj)   # the agent rewrote it (or it was rolled back)
        r.setdefault("scope", {}).setdefault("rulings", [])
        if note not in r["scope"]["rulings"]:
            r["scope"]["rulings"].append(note)
        if not good:
            r["scope"]["revision_failed"] = "上一条裁决没能改进调研（改完没过机械核对，已恢复原样）"
        else:
            r["scope"].pop("revision_failed", None)
        save(rj, r)


if __name__ == "__main__":
    sys.exit(main())
