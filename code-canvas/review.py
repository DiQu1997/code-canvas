#!/usr/bin/env python3
"""
review.py --work <工作目录> --repo <仓库根> --ask "读者的原话" [--model claude-opus-5-5]

独立检查一张缩放图，并把问题派回去改。工作目录里要有 research.json、zoom.json（和 scene.json）。

  0. 画布超出卡片预算（30 张）：先裁回主线，范围之外的支线删掉并写明不讲          → trim.json
  1. 读者（看不到仓库，带着提问）交问题清单                    → findings.json
  2. 核查者（能看仓库）把读者只能怀疑的那几条对着代码判定真假     → 每条的 check
  3. 归调研方的问题：一个调研 agent 回到代码里查清，更新 research.json（过 check_research）
  4. 归呈现方的问题 + 核查判定画布错了的：一个呈现 agent 改 zoom.json / scene.json（过 build_zoom）
  5. 读者复核：上一轮每条是否真的解决，再列新问题                → findings2.json
  6. 还有没改干净的、或者新的严重问题：再走一遍 2–5（最多两轮）。只剩小瑕疵就停  → review.json

每条问题都有下落（resolution）：fixed 改了 / rebutted 用代码依据反驳 / wontfix 说明理由不改 /
descoped 明确不讲并删掉相关说法 / unaddressed 没人管。
读者追问范围之外的事，由调研方决定：查清，或者明确不讲——不靠往画布上补卡来应付。修改不许让卡片数越过预算。
改坏了（闸门或构建不过）就恢复改之前的文件。每个 agent 都是新起的，只读交接文件和它需要的那几行代码。
exit 0：检查跑完（不管发现多少问题）；1：参数错或读者没交回清单。
"""
import argparse
import functools
import json
import shutil
import subprocess
import sys
from pathlib import Path

import agent_cli
import reader_check
from check_refs import ref_ok

HERE = Path(__file__).resolve().parent
print = functools.partial(print, flush=True)   # progress goes to the job log as it happens
VERDICTS = ("canvas_wrong", "canvas_right", "cannot_tell")
STATUSES = ("fixed", "rebutted", "wontfix", "descoped")
CARD_BUDGET = 30   # zoom-spec：全图 10–30 张卡。修改不许让画布越过它；已经越过的，不许再长
MAX_ROUNDS = 2   # 改一轮、复核；还有严重问题或没改干净的，再改一轮

CHECK = """你是核查者。当前目录是仓库。一位只看得到画布、看不到仓库的读者，对画布里的几处说法起了疑心；
你的任务是对着真实代码，逐条判定谁对。画布的数据在 {canvas}（cards[].code 是它收录的源码）。

{items}

每条去读相关的代码（画布收录的那几行不够就读文件的其余部分），然后判定：
- canvas_wrong：画布说错了。fact 写代码实际是怎么做的。
- canvas_right：画布没错，是读者看不到全貌。fact 写清楚为什么没错（这句话会被补进画布）。
- cannot_tell：代码里判定不了（比如取决于运行时）。fact 写卡在哪。
canvas_wrong 和 canvas_right 必须带依据 refs：[文件（相对仓库根）, 行号, 该行 ±3 行内出现的一段原文]。

只输出一个 JSON 代码块：

```json
{{"checks": [{{"id": "", "verdict": "", "fact": "", "refs": [["path/to/file", 123, "symbol"]]}}]}}
```
"""

FIX_RESEARCH = """阅读 {skill}/research-spec.md。你是调研方。调研文件是 {work}/research.json（已经通过过机械核对），
仓库在当前目录。呈现方照它做了一张画布；读者和核查者交回了问题，其中下面几条是事实层面的——调研里缺了或错了：

{items}

读者的提问是：

  {ask}
{scope}
每条先判断：**把它查清，是不是回答这个提问所必需的？**
- 是 → 回到代码里查清，更新 research.json：补函数、补机制、补预测、改掉错的地方、把核查者查到的事实写进去。
  只有真的读完了相关代码才算查清；读了一半就把结论写成事实，比不写更糟。
- 不是（它问的是提问范围之外的另一份实现 / 另一条路径 / 另一种配置，或者查清它要通读的代码量远超它对这个提问的价值）→
  **明确不讲**：写进 research.json 的 scope.not_covered（一句话：不讲什么、为什么），并把 research.json 里建立在它上面的
  断言删掉或改成"没核对"。不要为了让读者不再追问，去补一点半懂不懂的内容。
只动和这些问题有关的部分。改完跑 python3 {skill}/check_research.py {work}/research.json --repo . 到 0 ERROR。

然后把每条的下落写进 {work}/resolutions.research.json：
[{{"id": "", "status": "fixed / rebutted / descoped", "note": "查到了什么、写在 research.json 的哪里", "refs": [["文件", 行号, "符号"]]}}]
fixed：查清并写进了调研。rebutted：问题不成立，note 写理由，必须带 refs。
descoped：明确不讲。note 写清楚**画布上哪些说法因此站不住、应该删掉**——呈现方会照这份清单删。
完成后打印 DONE。"""

TRIM = """阅读 {skill}/zoom-spec.md 和 {skill}/scene-spec.md。你是呈现方。画布是 {work}/zoom.json 和 {work}/scene.json，
调研是 {work}/research.json，仓库在当前目录。读者的提问是：

  {ask}
{scope}
这张画布有 {cards} 张卡，预算是 {budget} 张。它太大了：读者要读的东西越多，越找不到他问的那件事。把它裁到 {budget} 张以内。

先定主线：回答这个提问**必须**有的卡是哪些——主角经过的、做决定或改状态的函数。然后按这个顺序裁：
1. 提问范围之外的另一份实现 / 另一条路径 / 另一种配置：整条支线删掉（卡、只为它存在的模块、提到它的步骤和说明），
   在 meta.scope_note 里用一句话写明"这张图不讲 X"。它如果是线上默认实现，保留"默认实际运行的是什么"这一句事实和出处，不保留它的内部。
2. 纯转发、胶水、只为证明某句话而收录的卡：删掉，在原来引用它的地方留一句说明 + 出处（文件:行）。
3. 相邻的小卡能并成一张的：并（用 ranges）。
不要动主线上的卡的内容。每张留下的卡仍要恰好挂一次；scene 里落在被删卡上的步骤，改落到主线的卡上，或者删掉这一步。
裁完跑 python3 {skill}/build_zoom.py {work}/zoom.json --repo . --out {work}/zoom.html 到 0 ERROR，卡片数 ≤ {budget}。

把裁了什么写进 {work}/trim.json：{{"removed_cards": ["id", …], "removed_modules": ["id", …], "merged": [["并入谁", "被并的"], …], "not_covered": ["这张图不讲的事，各一句"]}}
完成后打印 DONE。"""

FIX_PRESENT = """阅读 {skill}/zoom-spec.md 和 {skill}/scene-spec.md。你是呈现方。画布是 {work}/zoom.json 和 {work}/scene.json，
调研是 {work}/research.json（调研方刚按问题清单补过，以它为准），仓库在当前目录。读者的提问是：

  {ask}
{scope}
读者和核查者交回了问题。下面是要你处理的：

{items}

逐条改画布：
- 核查者判定 canvas_wrong 的：按它给的事实改。
- 核查者判定 canvas_right 的：在原处补**一句理由 + 出处（文件:行）**，让下一个读者不再起疑。不要为它新开一张卡。
- 调研方的下落是 descoped（明确不讲）的：**删**。把它 note 里列的那些说法从画布上删掉——说明文字、伪代码 note、故事里的步骤，
  以及只为那件事存在的卡和模块——并在 meta.scope_note 里用一句话写明这张图不讲它。读者追问范围之外的事，答案是"这张图不讲"，
  不是再补几张卡。
- 调研的 open_questions 里列着没查清的事：画布不能把它们当事实写。发现有这样的说法，改成"没核对"或删掉。
故事里前后矛盾的地方，对着代码把顺序和数值重新理一遍，不要只改措辞。

**画布有预算**：现在 {cards} 张卡，改完不得超过 {cap} 张（zoom-spec 的上限是 {budget}）。补一句说明、在已有的卡里多收几行，
都好过新开一张卡；真要新开，先删掉或并掉一张最不重要的。超了，这一轮的修改会被整体退回。
**同一个说法在画布里通常不止出现一次**：overview、模块的 oneliner / info（role、not、fields、methods、pitfalls）、anatomy 里部件的
label 和 sub、channels 的 label、卡的 blocks 和伪代码 steps、scene 的 intro 和每一步的 text / value，都可能写着同一句话。
每改一条之前，先在 zoom.json 和 scene.json 里把这个说法的所有出现位置搜出来（按关键词 grep，不要只找被点名的那一处），一起改掉；
下落的 note 里列出你改了哪几处。只动和这些问题有关的部分。
改完跑 python3 {skill}/build_zoom.py {work}/zoom.json --repo . --out {work}/zoom.html 到 0 ERROR；改过画面的步骤，
用 node {skill}/zoom_shot.js {work}/zoom.html {work}/shots 截图看一眼。

然后把每条的下落写进 {work}/resolutions.present.json：
[{{"id": "", "status": "fixed / rebutted / wontfix / descoped", "note": "改了哪里（卡 id / 第几步）；descoped 写删了哪些", "refs": []}}]
rebutted 必须带代码依据 refs。完成后打印 DONE。"""


def item_text(f: dict) -> str:
    s = "- {}（{} · {}）\n  原话：{}\n  问题：{}\n  需要：{}".format(
        f["id"], f.get("where", ""), f.get("kind", ""), f.get("quote") or "（无）", f.get("problem", ""), f.get("needs", ""))
    c = f.get("check")
    if c:
        s += "\n  核查者的判定：{} —— {}".format(c["verdict"], c.get("fact", ""))
    r = f.get("resolution")
    if r:
        s += "\n  调研方的下落：{} —— {}".format(r["status"], r.get("note", ""))
    if f.get("reopened"):
        s += "\n  上一轮改过，但读者复核说没解决：{}".format(f["reopened"])
    return s


def run_check(findings: list, canvas: Path, repo: Path, model: str) -> float:
    """Ask the checker about the findings a reader cannot settle; attach each verdict as finding['check']."""
    todo = [f for f in findings if f["kind"] in reader_check.NEEDS_CHECK]
    if not todo:
        return 0.0
    repo = repo.resolve()
    prompt = CHECK.format(canvas=canvas, items="\n".join(item_text(f) for f in todo))
    text, cost = agent_cli.run(prompt, repo, model, add_dirs=[canvas.parent])
    got = {c.get("id"): c for c in agent_cli.last_json(text, "checks")["checks"] if isinstance(c, dict)}
    for f in todo:
        c = got.get(f["id"])
        if not c or c.get("verdict") not in VERDICTS:
            continue
        refs = [r for r in c.get("refs") or [] if ref_ok(repo, r) is None]
        verdict = c["verdict"]
        if verdict != "cannot_tell" and not refs:   # a verdict with no ref that holds is only an opinion
            verdict = "cannot_tell"
        f["check"] = {"verdict": verdict, "fact": str(c.get("fact") or ""), "refs": refs}
    return cost


def load_resolutions(path: Path, repo: Path) -> dict:
    repo = repo.resolve()
    try:
        rows = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    out = {}
    for r in rows if isinstance(rows, list) else []:
        if not isinstance(r, dict) or r.get("status") not in STATUSES:
            continue
        refs = [x for x in r.get("refs") or [] if ref_ok(repo, x) is None]
        status = r["status"]
        if status == "rebutted" and not refs:   # a rebuttal has to point at code
            continue
        out[r.get("id")] = {"status": status, "note": str(r.get("note") or ""), "refs": refs}
    return out


def guarded(files, run, ok) -> bool:
    """Run an edit; if `ok()` is false afterwards (or the edit raised), put the files back."""
    backups = [(f, f.with_name(f.name + ".before-review")) for f in files if f.exists()]
    for f, b in backups:
        shutil.copyfile(str(f), str(b))
    good = False
    try:
        run()
        good = ok()
    except (RuntimeError, ValueError, subprocess.SubprocessError) as e:
        print("  edit failed:", str(e)[:300])
    if not good:
        for f, b in backups:
            shutil.copyfile(str(b), str(f))
    for _, b in backups:
        b.unlink()
    return good


def confirmed_scope(research_json: Path) -> str:
    """The scope as the reader confirmed it at the checkpoint, as text for the reader and the fixers; '' if nobody confirmed."""
    try:
        sc = json.loads(research_json.read_text(encoding="utf-8")).get("scope") or {}
    except (OSError, ValueError):
        return ""
    if not sc.get("confirmed"):
        return ""
    L = ["  讲：" + str(sc.get("covers") or "")]
    L += ["  不讲：" + str(x) for x in sc.get("not_covered") or []]
    L += ["  他的原话：" + str(x) for x in sc.get("rulings") or []]
    return "\n".join(L)


def card_count(zoom_json: Path) -> int:
    try:
        return len(json.loads(zoom_json.read_text(encoding="utf-8")).get("cards") or [])
    except (OSError, ValueError):
        return 0


NOTE_MAX, PARA_MAX = 300, 450


def mechanical(zoom_json: Path, n: int) -> list:
    """Findings a script can see without reading: text that has grown past what a reader takes in on the first screen.
    Cards have a budget; without one for the text, what is cut from the cards moves into the scope note."""
    try:
        meta = json.loads(zoom_json.read_text(encoding="utf-8")).get("meta") or {}
    except (OSError, ValueError):
        return []
    out = []
    note = str(meta.get("scope_note") or "")
    if len(note) > NOTE_MAX:
        out.append({"where": "meta.scope_note", "kind": "scope", "quote": note[:60] + "…", "owner": "presentation", "severity": "blocks",
                    "problem": "范围说明有 {} 字。它是读者最先看到的一段，应该一两句话说完：这张图讲哪份代码、线上默认实际运行的是什么、不讲什么。".format(len(note)),
                    "needs": "压到 {} 字以内。细节（哪些配置下用哪个实现、各自的差别）挪到对应模块的说明里；和读者的提问无关的，删掉。".format(NOTE_MAX)})
    ov = meta.get("overview") or []
    for i, p in enumerate(ov if isinstance(ov, list) else [ov]):
        if len(str(p)) > PARA_MAX and not str(p).startswith("【范围】"):
            out.append({"where": "meta.overview 第 {} 段".format(i + 1), "kind": "gap", "quote": str(p)[:60] + "…", "owner": "presentation", "severity": "blocks",
                        "problem": "这一段有 {} 字，读者在第一屏读不完。".format(len(str(p))),
                        "needs": "压到 {} 字以内，或拆成两段；细节挪到对应的模块或卡。".format(PARA_MAX)})
    for k, f in enumerate(out, 1):
        f["id"] = "m{}-{}".format(n, k)
    return out


def tool_ok(args, cwd) -> bool:
    r = subprocess.run([sys.executable] + [str(x) for x in args], cwd=str(cwd), stdout=subprocess.PIPE,
                       stderr=subprocess.STDOUT, universal_newlines=True)
    if r.returncode != 0:
        print("  " + r.stdout.strip().replace("\n", "\n  ")[-900:])
    return r.returncode == 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", type=Path, required=True)
    ap.add_argument("--repo", type=Path, required=True)
    ap.add_argument("--ask", required=True)
    ap.add_argument("--model", default="claude-opus-5-5")
    ap.add_argument("--rounds", type=int, default=MAX_ROUNDS, help="how many rounds of fixes at most")
    a = ap.parse_args()
    work, repo = a.work.resolve(), a.repo.resolve()
    rj, zj, sj, data = work / "research.json", work / "zoom.json", work / "scene.json", work / "zoom.data.json"
    build = [HERE / "build_zoom.py", zj, "--repo", repo, "--out", work / "zoom.html"]
    if not (rj.exists() and zj.exists()):
        print("需要 research.json 和 zoom.json")
        return 1
    if not tool_ok(build, repo):
        print("画布构建不过，没法检查")
        return 1
    audience = str(json.loads(rj.read_text(encoding="utf-8")).get("audience") or "有经验的工程师")
    confirmed = confirmed_scope(rj)          # what the reader himself agreed the canvas covers and does not
    for_agents = ("\n范围是读者本人确认过的，照它办——落在“不讲”里的追问一律答“这张图不讲”（descoped / 删掉），不要补：\n\n"
                  + confirmed + "\n") if confirmed else ""
    costs = {}

    # a canvas over its budget is cut back to the main line before anyone reads it: a smaller canvas answers
    # the question better, and every later reading costs less
    trim = None
    n0 = card_count(zj)
    if n0 > CARD_BUDGET:
        tp = work / "trim.json"
        if tp.exists():
            tp.unlink()

        def cut():
            _, costs["trim"] = agent_cli.run(TRIM.format(skill=HERE, work=work, ask=a.ask, scope=for_agents, cards=n0, budget=CARD_BUDGET),
                                             repo, a.model, tools=None, add_dirs=[work, HERE], timeout=3000)
        if guarded([zj, sj], cut, lambda: tool_ok(build, repo) and card_count(zj) <= CARD_BUDGET):
            trim = {"cards": [n0, card_count(zj)]}
            try:
                trim.update(json.loads(tp.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                pass
        else:
            tool_ok(build, repo)
            trim = {"cards": [n0, n0], "failed": True}
        print("trim: {} → {} cards{}".format(n0, card_count(zj), "（没裁成，按原样检查）" if trim.get("failed") else ""))

    # the reader
    try:
        d, costs["reader"] = reader_check.read(data, a.ask, audience, a.model, zoom=True, scope=confirmed)
    except (ValueError, RuntimeError) as e:
        print("读者没交回清单：", e)
        return 1
    (work / "findings.json").write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    fresh, carried, rounds = d["findings"], [], []
    serious = lambda f: f["severity"] != "minor" or (f.get("check") or {}).get("verdict") in ("canvas_wrong", "canvas_right")
    sev = lambda fs: {s: sum(1 for f in fs if f["severity"] == s) for s in reader_check.SEVERITY}

    for n in range(1, a.rounds + 1):
        mech = mechanical(zj, n)
        if mech:
            fresh = fresh + mech
            if n == 1:
                d["findings"] = fresh
        # the checker rules on what the reader could only suspect
        try:
            costs["checker%d" % n] = run_check(fresh, data, repo, a.model)
        except (ValueError, RuntimeError) as e:
            print("checker failed:", str(e)[:300])
        for f in fresh:
            if (f.get("check") or {}).get("verdict") == "canvas_wrong":   # a confirmed error is never a nit
                f["severity"] = "misleads"
        R = {"round": n, "new_findings": len(fresh), "severity": sev(fresh), "carried_over": len(carried),
             "checked": {v: sum(1 for f in fresh if (f.get("check") or {}).get("verdict") == v) for v in VERDICTS}}
        rounds.append(R)
        print("round {}: {} new findings {}, {} carried over, checker {}".format(n, len(fresh), R["severity"], len(carried), R["checked"]))

        # what has to be dealt with: what the last reading says is still open, everything that is not a nit,
        # and everything the checker ruled on
        todo = carried + [f for f in fresh if serious(f)]
        R["todo"] = len(todo)
        if not todo:
            break
        for f in todo:
            f.pop("resolution", None)

        # research: facts that are missing or wrong, unless the checker has already supplied the fact
        for_research = [f for f in todo if f["owner"] == "research" and (f.get("check") or {}).get("verdict") not in ("canvas_wrong", "canvas_right")]
        if for_research:
            rp = work / "resolutions.research.json"
            if rp.exists():
                rp.unlink()

            def edit():
                _, costs["research_fix%d" % n] = agent_cli.run(
                    FIX_RESEARCH.format(skill=HERE, work=work, ask=a.ask, scope=for_agents, items="\n".join(item_text(f) for f in for_research)),
                    repo, a.model, tools=None, add_dirs=[work, HERE], timeout=2400)
            if guarded([rj], edit, lambda: tool_ok([HERE / "check_research.py", rj, "--repo", repo], repo)):
                res = load_resolutions(rp, repo)
                for f in for_research:
                    if f["id"] in res:
                        f["resolution"] = res[f["id"]]

        # presentation: everything in todo ends up on the canvas, including what research just found.
        # The canvas may not grow past its budget; one that is already past it may not grow at all.
        before = card_count(zj)
        cap = max(before, CARD_BUDGET)

        def within(limit):
            n_ = card_count(zj)
            if n_ > limit:
                print("  the fix left {} cards, over the limit of {}: rolled back".format(n_, limit))
            return n_ <= limit
        pp = work / "resolutions.present.json"
        if pp.exists():
            pp.unlink()

        def edit():
            _, costs["present_fix%d" % n] = agent_cli.run(
                FIX_PRESENT.format(skill=HERE, work=work, ask=a.ask, scope=for_agents, cards=before, cap=cap, budget=CARD_BUDGET,
                                   items="\n".join(item_text(f) for f in todo)),
                repo, a.model, tools=None, add_dirs=[work, HERE], timeout=3000)
        if guarded([zj, sj], edit, lambda: tool_ok(build, repo) and within(cap)):
            pres = load_resolutions(pp, repo)
            for f in todo:
                if f["id"] in pres:
                    f["resolution"] = pres[f["id"]]
        else:
            tool_ok(build, repo)   # rebuild the restored canvas so zoom.data.json matches zoom.json again
        for f in todo:
            f.setdefault("resolution", {"status": "unaddressed", "note": "", "refs": []})
        R["resolutions"] = {s: sum(1 for f in todo if f["resolution"]["status"] == s) for s in STATUSES + ("unaddressed",)}
        R["cards"] = [before, card_count(zj)]
        (work / "findings.json").write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")

        # the reader again: was each one really solved, and what is new
        try:
            nxt, costs["reader%d" % (n + 1)] = reader_check.read(data, a.ask, audience, a.model, zoom=True, previous=todo, round_no=n + 1, scope=confirmed)
        except (ValueError, RuntimeError) as e:
            print("reading after round {} failed: {}".format(n, str(e)[:300]))
            break
        out = work / "findings{}.json".format(n + 1)
        out.write_text(json.dumps(nxt, ensure_ascii=False, indent=1), encoding="utf-8")
        out.with_suffix(".md").write_text(reader_check.to_md(nxt, a.ask), encoding="utf-8")
        verdict = {p["id"]: p for p in nxt.get("previous") or []}
        carried = [f for f in todo if not verdict.get(f["id"], {}).get("resolved")]
        for f in carried:
            f["reopened"] = str(verdict.get(f["id"], {}).get("note") or "")
        fresh = nxt["findings"]
        R["resolved"], R["still_open"] = len(todo) - len(carried), [f["id"] for f in carried]
        print("round {}: {} of {} resolved; still open {}".format(n, R["resolved"], len(todo), R["still_open"]))
    else:
        # ran out of rounds: say what is left rather than pretend it is clean
        left = [f for f in fresh if f["severity"] != "minor"]
        rounds.append({"round": "left", "still_open": [f["id"] for f in carried], "new_findings": len(fresh),
                       "severity": sev(fresh), "serious": [f["id"] for f in left]})

    (work / "findings.md").write_text(reader_check.to_md(d, a.ask), encoding="utf-8")
    summary = {"ask": a.ask, "audience": audience, "costs": costs, "cost_usd": round(sum(costs.values()), 4), "rounds": rounds}
    if trim:
        summary["trim"] = trim
    (work / "review.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
