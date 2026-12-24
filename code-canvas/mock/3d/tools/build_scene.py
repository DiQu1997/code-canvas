#!/usr/bin/env python3
"""把一份 2D 场景脚本（scenes/*.json）变成 3D 播放器的数据，再装进页面。由 tools/build_scene.sh 调用。

  build_scene.py data <场景.json> <数据.json>            重放场景，写出 {scene, states, events}
  build_scene.py page <数据.json> <打包好的.js> <输出.html>  把数据和代码嵌进 scene_page.html

states[0] 是开场（setup 之后），之后每一拍一个。events[k] 是走到 states[k] 的那一拍里规矩决定了什么（scene-core.md），op 是这一拍里的第几个操作。规矩一条也不在这里实现，只用 2D 已有的那两份：
  - build_zoom.replay_scene：合不合规矩由它说了算（有 ERROR 就构建失败）；它返回线程状态、计数、栈、Item 在哪个实体。
  - template/zoom.html 里的 sceneCore（用 node scene_core.mjs 取，tests/toolbox_parity.mjs 用的也是它）：完整的状态，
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


def read(path):
    with io.open(path, encoding="utf-8") as f:
        return f.read()


def write(path, text):
    with io.open(path, "w", encoding="utf-8") as f:
        f.write(text)


def embed(value):
    return json.dumps(value, ensure_ascii=False).replace("</", "<\\/")


def core_trace(scene):
    """每个 step 之后的完整状态和这一步的事件，由 2D 渲染器用的那份规矩算。"""
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, "scene.json")
        write(src, json.dumps(scene))
        return json.loads(subprocess.run(["node", os.path.join(ROOT, "scene_core.mjs"), src, "--trace"], check=True, stdout=subprocess.PIPE).stdout.decode("utf-8"))


def differences(scene, py, js):
    """replay_scene 给的每一样，和 sceneCore 算的是不是同一个。"""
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
    traced = core_trace(single)
    states = traced["states"]
    if len(states) != len(beats) + 1:
        sys.exit("ERROR sceneCore 重放出 %d 个状态，应当是 %d 个" % (len(states), len(beats) + 1))
    for k, state in enumerate(states):
        bad = differences(scene, json.loads(json.dumps(build_zoom.replay_scene(single, build_zoom.Report(), upto=k))), state)
        if bad:
            sys.exit("ERROR 第 %d 拍之后，replay_scene 和 sceneCore 的状态不同（前者 / 后者）：\n%s" % (k, "\n".join(bad)))
    for m in warnings(scene):
        print("WARN " + m)
    write(out, json.dumps({"scene": scene, "states": states, "events": traced["events"]}, ensure_ascii=False))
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
