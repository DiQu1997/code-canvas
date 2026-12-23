#!/usr/bin/env python3
"""把一份 2D 场景脚本（scenes/*.json）变成 3D 播放器的数据，再装进页面。由 tools/build_scene.sh 调用。

  build_scene.py data <场景.json> <数据.json>            重放场景，写出 {scene, states}
  build_scene.py page <数据.json> <打包好的.js> <输出.html>  把数据和代码嵌进 scene_page.html

states[0] 是开场（setup 之后），之后每一拍一个。规矩一条也不在这里实现，只用 2D 已有的那两份：
  - build_zoom.replay_scene：合不合规矩由它说了算（有 ERROR 就构建失败）；它返回线程状态、计数、栈、Item 在哪个实体。
  - template/zoom.html 的 init / apply（页面上的 __zoom.replay，tests/toolbox_parity.mjs 用的就是它）：完整的状态，
    包括 replay_scene 不返回的格子里的值、归属、游标、区间、指针、连线、行、节点、队列里的先后。
两份都给的那几样逐拍对一遍，对不上就构建失败。
"""
import glob
import io
import json
import os
import re
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
MOCK3D = os.path.dirname(HERE)
ROOT = os.path.dirname(os.path.dirname(MOCK3D))
sys.path.insert(0, ROOT)
import build_zoom  # noqa: E402

# 用 2D 渲染器自己的 init / apply 重放：打开模板页，把场景交给 __zoom.replay
REPLAY_JS = r"""
const { chromium } = require('playwright'), fs = require('fs');
(async () => {
  const [page_, scene, out] = process.argv.slice(2);
  const b = await chromium.launch({ executablePath: process.env.CANVAS_TEST_CHROMIUM });
  try {
    const p = await b.newPage();
    await p.goto('file://' + page_);
    await p.waitForFunction(() => window.__zoom);
    fs.writeFileSync(out, JSON.stringify(await p.evaluate((sc) => __zoom.replay(sc), JSON.parse(fs.readFileSync(scene, 'utf8')))));
  } finally { await b.close(); }
})().catch((e) => { console.error(e.message); process.exit(1); });
"""


def read(path):
    with io.open(path, encoding="utf-8") as f:
        return f.read()


def write(path, text):
    with io.open(path, "w", encoding="utf-8") as f:
        f.write(text)


def embed(value):
    return json.dumps(value, ensure_ascii=False).replace("</", "<\\/")


def page_states(scene):
    """每个 step 之后的完整状态，由 2D 渲染器算。"""
    with tempfile.TemporaryDirectory() as tmp:
        at = lambda name: os.path.join(tmp, name)
        host = read(os.path.join(ROOT, "tests", "fixtures", "zoom-toolbox.json"))   # 模板要有一份画布数据才能启动，用哪份都行
        write(at("page.html"), read(os.path.join(ROOT, "template", "zoom.html")).replace("/*ZOOM_DATA*/null", host.replace("</", "<\\/")))
        write(at("scene.json"), json.dumps(scene))
        write(at("replay.cjs"), REPLAY_JS)
        subprocess.run(["node", at("replay.cjs"), at("page.html"), at("scene.json"), at("states.json")], check=True)
        return json.loads(read(at("states.json")))


def differences(scene, py, js):
    """replay_scene 给的每一样，和页面算的是不是同一个。"""
    hand = {i: k.split("/")[0] for k, ids in js["loc"].items() for i in ids}
    out = [] if hand == py["hand"] else ["Item 的位置：%s / %s" % (py["hand"], hand)]
    for e in scene["entities"]:
        i, a, b = e["id"], py["ent"][e["id"]], js["ent"][e["id"]]
        pairs = [("状态", [a["state"], a["on"]], [b["state"], b["on"]])]
        if i in py["counts"]:
            pairs.append(("计数", py["counts"][i], b["n"]))
        if i in py["stacks"]:
            pairs.append(("栈", py["stacks"][i], js["loc"].get(i + "/hand", [])))
        out += ["%s 的%s：%s / %s" % (i, name, x, y) for name, x, y in pairs if x != y]
    return out


def warnings(scene):
    srcs = [os.path.join(MOCK3D, "scene_views.js")] + sorted(glob.glob(os.path.join(MOCK3D, "views", "*.js")))
    code = "\n".join(read(f) for f in srcs)   # 视图分在几个文件里，各自登记
    views = set(re.findall(r"^VIEWS\.(\w+) =", code, re.M))
    caps = set(re.findall(r"^CAPS\.(\w+) = true", code, re.M))
    ops = [o for o in build_zoom.scene_ops(scene)]
    for e in scene["entities"]:
        if e["type"] not in views:
            yield "%s：%s 还没有 3D 视图，画成灰色占位块" % (e["id"], e["type"])
        if e["type"] == "log" and "logRecords" not in caps and any(o["op"] == "append" and o["ent"] == e["id"] for o in ops):
            yield "%s：log 的记录（append）还没有 3D 画法，只画轴、游标和区间" % e["id"]
    for i, d in (scene.get("items") or {}).items():
        if d.get("kind") == "future" and "future" not in caps:
            yield "%s：Future 还没有 3D 画法，画成普通 Item（看不出有没有值、谁在等）" % i


def data(src, out):
    scene = json.loads(read(src))
    scene = scene.get("scene", scene)
    beats = [b for st in scene["steps"] for b in st.get("beats") or []]
    single = dict(scene, steps=[{"beats": [b]} for b in beats])   # 一拍一步：重放到第 k 步 = 第 k 拍之后
    report = build_zoom.Report()
    build_zoom.replay_scene(scene, report)
    if report.err:
        sys.exit("场景重放报错：\n" + "\n".join("ERROR " + m for m in report.err))
    states = page_states(single)
    if len(states) != len(beats) + 1:
        sys.exit("ERROR 2D 页面重放出 %d 个状态，应当是 %d 个" % (len(states), len(beats) + 1))
    for k, state in enumerate(states):
        bad = differences(scene, json.loads(json.dumps(build_zoom.replay_scene(single, build_zoom.Report(), upto=k))), state)
        if bad:
            sys.exit("ERROR 第 %d 拍之后，replay_scene 和 2D 页面的状态不同（前者 / 后者）：\n%s" % (k, "\n".join(bad)))
    for m in warnings(scene):
        print("WARN " + m)
    write(out, json.dumps({"scene": scene, "states": states}, ensure_ascii=False))
    print("%d 步 %d 拍，%d 个状态，两份重放一致" % (len(scene["steps"]), len(beats), len(states)))


def page(src, bundle, out):
    d = json.loads(read(src))
    html = read(os.path.join(MOCK3D, "scene_page.html"))
    for mark, text in (("__TITLE__", d["scene"]["title"].replace("&", "&amp;").replace("<", "&lt;")), ("__DATA__", embed(d)), ("__JS__", read(bundle).replace("</script", "<\\/script"))):
        html = html.replace(mark, text, 1)
    write(out, html)
    print(out, len(html.encode("utf-8")) // 1024, "KB")


if __name__ == "__main__":
    {"data": data, "page": page}[sys.argv[1]](*sys.argv[2:])
