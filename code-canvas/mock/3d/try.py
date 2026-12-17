#!/usr/bin/env python3
"""单独预览一个零件模型并截图。

    python3 try.py projects/leveldb memtable            # 尺寸、颜色、名字取自 scene.json 里第一个用这个模型的零件
    python3 try.py projects/leveldb memtable --deep     # 零件内部场景，每一小步一张图

模型文件里导出的 demo（状态列表）每个各摆一份。产出 .try/<模型>.near.png 和 .try/<模型>.far.png。
需要环境变量 CANVAS_THREE / CANVAS_ESBUILD / CANVAS_TEST_CHROMIUM / NODE_PATH（含 playwright）。
"""
import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PAGE = """<!DOCTYPE html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;background:#f4ecdd}canvas{width:100%;height:100%;display:block}
#labels div{position:absolute;bottom:6px;transform:translateX(-50%);font:12px/1.3 ui-monospace,Menlo,monospace;color:#6b6458;white-space:nowrap}
</style><canvas id="gl"></canvas><div id="labels"></div><script>__JS__</script>"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project")
    ap.add_argument("model")
    ap.add_argument("--w", type=float)
    ap.add_argument("--d", type=float)
    ap.add_argument("--deep", action="store_true", help="预览零件内部场景：每一小步截一张 .try/<模型>.deep-<n>.png")
    args = ap.parse_args()
    proj = Path(args.project).resolve()
    data = json.loads((proj / "scene.json").read_text(encoding="utf-8"))
    part = next((p for p in data["parts"] if p.get("model") == args.model), None)
    if part is None:
        sys.exit("scene.json 里没有零件用模型 " + args.model)
    cfg = {"w": args.w or part["w"], "d": args.d or part["d"], "color": part["color"], "label": part.get("label"),
           "sub": part.get("sub"), "on": part["on"], "threads": {k: v["color"] for k, v in data["threads"].items()}}
    out = proj / ".try"
    out.mkdir(exist_ok=True)
    tag = args.model + (".deep" if args.deep else "")
    entry = out / (tag + ".entry.js")
    entry.write_text("import * as mod from '../models/%s.js';\nimport { run, runDeep } from %s;\n%s(mod, %s);\n"
                     % (args.model, json.dumps(str(HERE / "preview.js")), "runDeep" if args.deep else "run", json.dumps(cfg, ensure_ascii=False)), encoding="utf-8")
    three = Path(os.environ["CANVAS_THREE"]) / "build" / "three.module.js"
    js = subprocess.check_output([os.environ["CANVAS_ESBUILD"], str(entry), "--bundle", "--format=iife", "--target=es2020",
                                  "--alias:three=" + str(three), "--log-level=warning"], text=True)
    html = out / (tag + ".html")
    html.write_text(PAGE.replace("__JS__", js.replace("</script", "<\\/script")), encoding="utf-8")
    r = subprocess.run(["node", str(HERE / "try_shot.cjs"), str(html), str(out / args.model)] + (["deep"] if args.deep else []))
    if args.deep:
        print("截图: %s.deep-<步号>.png（每一小步一张）" % (out / args.model))
    else:
        print("截图: %s.near.png  %s.far.png" % (out / args.model, out / args.model))
    sys.exit(r.returncode)


if __name__ == "__main__":
    main()
