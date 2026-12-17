#!/usr/bin/env python3
"""把一份场景数据拼成一个自包含的 3D 页面。

    python3 build.py projects/leveldb --repo /path/to/leveldb --out ../3d-leveldb.html

一个项目目录里有：scene.json（板子、零件、几课）、models/（每个零件一个造型文件）、story.md（示例数据，给人和 agent 看）。

每一步引用的代码按 [文件, 起, 止] 从 --repo 逐字截取，不手抄；提交对不上就报错。
three.js 和 esbuild 用本机已有的：CANVAS_THREE 指到 three 包目录，CANVAS_ESBUILD 指到 esbuild。
"""
import argparse
import json
import os
import re
import subprocess
import sys
import textwrap
from pathlib import Path

HERE = Path(__file__).resolve().parent


def excerpt(repo, ref):
    f, a, b = ref
    lines = (repo / f).read_text(encoding="utf-8").split("\n")
    if not (1 <= a <= b <= len(lines)):
        sys.exit("行号超出文件范围: %s:%d-%d" % (f, a, b))
    return textwrap.dedent("\n".join(lines[a - 1:b])).split("\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project")
    ap.add_argument("--repo", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    proj = Path(args.project).resolve()
    models = proj / "models"
    data = json.loads((proj / "scene.json").read_text(encoding="utf-8"))
    repo = Path(args.repo).resolve()
    head = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
    if not head.startswith(data["commit"]):
        sys.exit("仓库在 %s，数据写的是 %s" % (head[:7], data["commit"]))

    ids = {p["id"] for p in data["parts"]}
    n = 0
    src = data["src"] = {}  # "文件:起-止" → 逐字取出的那几行
    for lesson in data["lessons"]:
        for c in lesson.get("callouts", []):
            if c["at"][0] != "@" and c["at"] not in ids:
                sys.exit("标注指向不存在的零件: " + c["at"])
        for a in lesson.get("absent", []) + list(lesson.get("state", {})):
            if (a[1:] not in data["threads"]) if a[0] == "@" else a not in ids:
                sys.exit("课的开头状态指向不存在的零件或线程: " + a)
        for st in lesson["steps"]:
            for mv in [st] + st.get("also", []):
                if mv["thread"] not in data["threads"]:
                    sys.exit("步骤里有不存在的线程: " + mv["thread"])
                for at in mv["at"] if isinstance(mv["at"], list) else [mv["at"]]:
                    if at not in ids:
                        sys.exit("步骤落在不存在的零件上: " + at)
            for fx in st.get("fx", []):
                if fx[0] not in ("show", "hide", "set") or fx[1] not in ids:
                    sys.exit("步骤里有看不懂的改动: %r" % (fx,))
            for pid, title in st.get("cards", []):
                model = next((p.get("model") for p in data["parts"] if p["id"] == pid), None)
                text = (models / ("%s.js" % model)).read_text(encoding="utf-8") if model else ""
                if title not in re.findall(r"title:\s*['\"]([^'\"]+)['\"]", text):
                    sys.exit("步骤点名了不存在的图例: %s「%s」" % (pid, title))
            src["%s:%d-%d" % tuple(st["code"])] = excerpt(repo, st["code"])
            n += 1

    # 零件模型目录：models/ 下每个文件一个模型，文件名就是模型名
    names = sorted(p.stem for p in models.glob("*.js") if not p.stem.startswith("_"))
    index = models / "_index.js"  # 引擎自带的 slab 是兜底造型，项目里的模型可以同名覆盖它
    index.write_text(
        "import * as slab from %s;\n" % json.dumps(str(HERE / "slab.js"))
        + "".join("import * as m%d from './%s.js';\n" % (i, n) for i, n in enumerate(names))
        + "export default { slab, %s };\n" % ", ".join("'%s': m%d" % (n, i) for i, n in enumerate(names)), encoding="utf-8")
    wanted = {p["model"] for p in data["parts"] if p.get("model")}
    if wanted - set(names) - {"slab"}:
        print("还没有模型（先用方块顶着）: " + ", ".join(sorted(wanted - set(names))))

    # 图例里的出处 ref: ['文件', 起, 止] 必须在仓库里存在（只核"有这几行"，不核"说得对不对"）
    refs = 0
    for name in names:
        text = (models / (name + ".js")).read_text(encoding="utf-8")
        found = re.findall(r"ref:\s*\[\s*['\"]([^'\"]+)['\"]\s*,\s*(\d+)\s*(?:,\s*(\d+))?\s*\]", text)
        if len(found) != len(re.findall(r"\bref:", text)):  # 写成常量或别的样子就读不到；读不到不许放行
            sys.exit("models/%s.js 里有 %d 条出处，只读懂了 %d 条：出处必须写成 ref: ['文件', 起, 止] 的字面量"
                     % (name, len(re.findall(r"\bref:", text)), len(found)))
        for f, a, b in found:
            a, b = int(a), int(b or a)
            path = repo / f
            if not path.is_file() or not (1 <= a <= b <= len(path.read_text(encoding="utf-8").split("\n"))):
                sys.exit("图例出处不存在: models/%s.js → %s:%d-%d" % (name, f, a, b))
            refs += 1
    print("图例出处 %d 条，都能在仓库里找到" % refs)
    # 零件内部的小步骤引用的代码 code: ['文件', 起, 止]，同样逐字取出；读不懂的写法不放行
    deep_n = 0
    for name in names:
        text = (models / (name + ".js")).read_text(encoding="utf-8")
        found = re.findall(r"\bcode:\s*\[\s*['\"]([^'\"]+)['\"]\s*,\s*(\d+)\s*,\s*(\d+)\s*\]", text)
        if len(found) != len(re.findall(r"\bcode:\s*\[", text)):
            sys.exit("models/%s.js 里有读不懂的 code 引用：必须写成 code: ['文件', 起, 止] 的字面量" % name)
        for f, a, c in found:
            src["%s:%s-%s" % (f, a, c)] = excerpt(repo, [f, int(a), int(c)])
            deep_n += 1
    if deep_n:
        print("零件内部的步骤 %d 步，代码逐字取自仓库" % deep_n)

    three = Path(os.environ["CANVAS_THREE"]) / "build" / "three.module.js"
    js = subprocess.check_output([
        os.environ["CANVAS_ESBUILD"], str(HERE / "stage.js"), "--bundle", "--minify",
        "--format=iife", "--target=es2020", "--alias:three=" + str(three), "--alias:@models=" + str(index), "--log-level=warning",
    ], text=True)

    page = (HERE / "page.html").read_text(encoding="utf-8")
    page = page.replace("__TITLE__", data["title"])
    page = page.replace("__DATA__", json.dumps(data, ensure_ascii=False).replace("</", "<\\/"))
    page = page.replace("__JS__", js.replace("</script", "<\\/script"))
    Path(args.out).write_text(page, encoding="utf-8")
    print("%s: %d 步代码逐字取自 %s@%s，页面 %d KB" % (args.out, n, data["repo"], head[:7], len(page.encode()) // 1024))


if __name__ == "__main__":
    main()
