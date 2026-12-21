#!/usr/bin/env python3
"""把预先算好的轨迹、讲解模板的出处和页面拼成一个自包含的 3D 探索页。

    source ../3d/tools/env.sh && python3 build.py            →  ../3d-play.html

轨迹（sim/traces.json）由 sim/trace.py 用 SGLang 自己的调度循环跑出来；这里不跑任何模拟，只做三件事：
  1. 出处：refs.json 里每条 [文件, 起, 止, 必须出现的一句] 从 SGLang 仓库逐字取出，那一句不在就报错；
  2. 关卡的答案从轨迹里数出来，并核对讲解里引用的每个数（对不上就报错，不出页面）；
  3. 用引擎同一套 three.js / esbuild 把页面打成一个文件。
引擎目录（../3d）只读：用它的 kit.js、build.py 里的 excerpt()、SGLang 项目里的 admit 模型。
"""
import ast
import json
import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ENGINE = HERE.parent / "3d"
SGLANG = ENGINE / "projects" / "sglang"
REPO = SGLANG / ".src"
sys.path.insert(0, str(ENGINE))
from build import excerpt  # noqa: E402  逐字取行 + 语法高亮，和已交付页面同一个函数


def die(msg):
    sys.exit("构建中止：" + msg)


def constants():
    """PROMPT / OUT / MAX_NEW 只在 sim/trace.py 里写一次，这里读出来。"""
    tree = ast.parse((HERE / "sim" / "trace.py").read_text(encoding="utf-8"))
    out = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and node.targets[0].id in ("PROMPT", "OUT", "MAX_NEW"):
            out[node.targets[0].id] = ast.literal_eval(node.value)
    return out


def events(tr, kind):
    return [dict(e, n=r["n"]) for r in tr["rounds"] for e in r["events"] if e["t"] == kind]


def facts(tr):
    arrive = events(tr, "arrive")
    outs = {e["rid"]: e["outputs"] for e in events(tr, "release")}
    admit = {e["rid"]: e["n"] for e in events(tr, "verdict") if e["admitted"]}
    return {
        "refused": all(e["refused"] for e in arrive),
        "outs": outs,
        "c_wait": admit["C"] - admit["B"] if "B" in admit and "C" in admit else None,
        "evictions": [e for e in events(tr, "evict") if e["evicted"]],
        "admit": admit,
        "c_prices": [e for e in events(tr, "price") if e["rid"] == "C"],
    }


def levels(T, asked):
    """三个关卡。答案是数出来的；why 里每个带数的说法下面都有一条 assert 守着。"""
    F = {p: facts(tr) for p, tr in T.items()}
    pools = sorted(T)
    full = [p for p in pools if not F[p]["refused"] and F[p]["outs"].get("A") == asked]

    a1 = min(full)
    assert a1 == 20 and F[19]["outs"]["A"] == 7 and F[15]["refused"] and not F[16]["refused"], "第 1 关的说法和轨迹对不上"
    assert all(events(T[p], "arrive")[0]["max_new"] == p - 12 for p in range(16, 20)), "裁剪公式 池子 − 提示 − 2 对不上"

    a2 = min(p for p in full if F[p]["c_wait"] == 0)
    assert a2 == 31 and [p for p in full if F[p]["c_wait"] == 1] == [27, 28, 29, 30], "第 2 关的说法和轨迹对不上"
    assert all(F[p]["c_wait"] > 1 for p in range(20, 27))
    first = F[30]["c_prices"][0]
    assert (first["charge"], first["remaining"], first["ok"]) == (11, 11, False)
    assert all(F[p]["c_prices"][0]["remaining"] == p - 19 for p in full)
    second = F[27]["c_prices"][1]
    assert second["ok"] and abs(second["total_offset"] - 5.6) < 1e-9

    a3 = min(p for p in full if not F[p]["evictions"])
    last = T[a3]["rounds"][-1]["stops"][-1]["state"]
    assert a3 == 35 and sum(len(n["slots"]) for n in last["tree"]) == 35 and not last["free"], "第 3 关的说法和轨迹对不上"
    ev34 = F[34]["evictions"]
    assert len(ev34) == 1 and ev34[0]["nodes"][0]["slots"] == list(range(11, 18)), "34 槽时被逐出的不是 A 的输出"
    busy35 = max(r["n"] for r in T[35]["rounds"] if not r["idle"])

    return [
        {"id": "full", "title": "A 能出满 8 个吗", "options": [17, 18, 20, 26], "answer": a1,
         "question": "先只看 A：提示 10 个 token，想出 8 个。池子至少要多少个槽，它才能真的出满 8 个？",
         "why": ["A 实际只占 17 个槽：提示 10 个，加上 7 个算过 K/V 的输出。可是进门时输出上限是按“池子 − 提示 − 2”裁的：20 − 10 − 2 = 8。",
                 "19 个槽时上限是 7，A 出 7 个就按长度结束；不到 16 个槽，10 个 token 的提示本身就超过了允许的最长提示（池子 − 6）。"],
         "see": [{"pool": 19, "round": 1, "stop": "arrive", "what": "A 的上限被裁成 7"}, {"pool": 15, "round": 1, "stop": "arrive", "what": "提示太长，记为失败"},
                 {"pool": 20, "round": 1, "stop": "arrive", "what": "上限没被裁"}]},
        {"id": "batch", "title": "C 能和 B 同批吗", "options": [22, 27, 31, 35], "answer": a2,
         "question": "A 结束后，B、C 同时到，前 8 个 token 和 A 相同。池子至少要多少个槽，C 才能和 B 在同一轮一起 prefill？",
         "why": ["同一轮里先给 B 记了账：要新算的 2 + 1 页余量 + 将来最多出的 8 = 11。轮到 C 时余额 = 池子 − 19，而 C 的要价 11 必须严格小于余额，所以池子至少 31。",
                 "27–30 个槽时 C 只晚一轮：下一轮 B 已经在跑，新账本只替它预留 8 × 0.7 = 5.6，余额就够了。26 个槽及以下，C 要等 B 结束。"],
         "see": [{"pool": 30, "round": first["n"], "stop": "price:C", "what": "11 对 11，C 被拒"},
                 {"pool": 27, "round": F[27]["admit"]["C"], "stop": "price:C", "what": "C 晚一轮就进"},
                 {"pool": 26, "round": F[26]["admit"]["C"], "stop": "price:C", "what": "C 等到 B 结束"}]},
        {"id": "evict", "title": "一次逐出都不发生", "options": [28, 32, 35, 40], "answer": a3,
         "question": "三条请求全部跑完。池子至少要多少个槽，全程一次逐出都不发生？",
         "why": ["三条请求跑完后都留在树里：共享的 8 个 token，加上每条自己的 2 个提示 token 和 7 个输出，一共 8 + 3 × 9 = 35 个。都留着就要 35 个槽。",
                 "少一个槽，排 decode 前就会不够，于是从没上锁的叶子里摘掉最久没用的那片——先轮到的是 A 的输出。"],
         "see": [{"pool": 34, "round": ev34[0]["n"], "stop": "evict", "what": "只差 1 个槽，A 的输出被摘掉"},
                 {"pool": 35, "round": busy35, "stop": "last", "what": "35 个槽正好占满"}]},
    ]


def main():
    scene = json.loads((SGLANG / "scene.json").read_text(encoding="utf-8"))
    head = subprocess.check_output(["git", "-C", str(REPO), "rev-parse", "HEAD"], text=True).strip()
    if not head.startswith(scene["commit"]):
        die("SGLang 仓库在 %s，引擎的数据写的是 %s" % (head[:10], scene["commit"]))

    T = {int(p): tr for p, tr in json.loads((HERE / "sim" / "traces.json").read_text(encoding="utf-8")).items()}
    for p, tr in T.items():
        if tr["outcome"]["error"] or tr["outcome"]["phase"] != "done":
            die("池子 %d 的轨迹没跑完：%r" % (p, tr["outcome"]))
        del tr["outcome"]["config_reads"]
    C = constants()

    refs = {}
    for name, (f, a, b, needle) in json.loads((HERE / "page" / "refs.json").read_text(encoding="utf-8")).items():
        raw = (REPO / f).read_text(encoding="utf-8").split("\n")[a - 1:b]
        if needle not in "\n".join(raw):
            die("出处 %s（%s:%d-%d）里没有这一句：%s" % (name, f, a, b, needle))
        refs[name] = {"file": f, "a": a, "b": b, "lines": excerpt(REPO, [f, a, b])}
    used = set(re.findall(r"'([a-z_]+)'", (HERE / "page" / "templates.js").read_text(encoding="utf-8"))) & set(refs)
    print("出处 %d 条，逐字取自 %s@%s，每条都含它要说明的那一句；模板用到 %d 条" % (len(refs), scene["repo"], head[:10], len(used)))

    tok = json.loads((HERE / "page" / "tokens.json").read_text(encoding="utf-8"))["text"]
    data = {
        "meta": {"repo": scene["repo"], "commit": head[:10], "prompt": C["PROMPT"], "out": C["OUT"], "asked": C["MAX_NEW"],
                 "tokText": {int(k): v for k, v in tok.items()}},
        "traces": T, "refs": refs, "levels": levels(T, C["MAX_NEW"]),
    }
    for L in data["levels"]:  # "去看"指到的那一站必须存在
        for see in L["see"]:
            kinds = [sp["kind"] for sp in T[see["pool"]]["rounds"][see["round"] - 1]["stops"]]
            if see["stop"] != "last" and see["stop"] not in kinds:
                die("关卡 %s 的“去看”指到不存在的一站：%r，那一轮只有 %r" % (L["id"], see, kinds))
    blob = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    (HERE / "page" / ".data.json").write_text(blob, encoding="utf-8")  # tools/cards.mjs 用它把所有卡片过一遍

    # 每个池子大小的每一轮都过一遍讲解模板：缺模板、缺出处，或画面数出来的槽数和树自己的账对不上，就不出页面
    subprocess.run(["node", str(HERE / "tools" / "cards.mjs")], check=True)

    three = Path(os.environ["CANVAS_THREE"]) / "build" / "three.module.js"
    js = subprocess.check_output([
        os.environ["CANVAS_ESBUILD"], str(HERE / "page" / "play.js"), "--bundle", "--minify", "--format=iife", "--target=es2020",
        "--alias:three=" + str(three), "--alias:@kit=" + str(ENGINE / "kit.js"), "--alias:@sglang=" + str(SGLANG / "models"), "--log-level=warning",
    ], text=True)
    page = (HERE / "page" / "shell.html").read_text(encoding="utf-8")
    page = page.replace("__DATA__", blob.replace("</", "<\\/")).replace("__JS__", js.replace("</script", "<\\/script"))
    out = HERE.parent / "3d-play.html"
    out.write_text(page, encoding="utf-8")
    rounds = sum(len(t["rounds"]) for t in T.values())
    stops = sum(len(r["stops"]) for t in T.values() for r in t["rounds"])
    print("%s：%d 个池子大小、%d 轮、%d 个小站，页面 %d KB" % (out.name, len(T), rounds, stops, len(page.encode()) // 1024))


if __name__ == "__main__":
    main()
