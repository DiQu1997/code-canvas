#!/usr/bin/env python3
"""把一份场景数据拼成一个自包含的 3D 页面。

    python3 build.py projects/leveldb --repo /path/to/leveldb --out ../3d-leveldb.html

一个项目目录里有：scene.json（板子、零件、几课）、models/（每个零件一个造型文件）、story.md（示例数据，给人和 agent 看）。

每一步引用的代码按 [文件, 起, 止] 从 --repo 逐字截取，不手抄；提交对不上就报错。
three.js 和 esbuild 用本机已有的：CANVAS_THREE 指到 three 包目录，CANVAS_ESBUILD 指到 esbuild。
"""
import argparse
import html
import json
import os
import re
import subprocess
import sys
import textwrap
from pathlib import Path

from pygments.lexers import TextLexer, get_lexer_for_filename
from pygments.token import Token
from pygments.util import ClassNotFound

HERE = Path(__file__).resolve().parent


# 语法高亮：Pygments 的记号类型归成几组，每组一个 class（颜色在 page.html 的 .code pre 下）。
HL = [(Token.Comment, "c"), (Token.Literal.String.Doc, "c"), (Token.Literal.String, "s"), (Token.Literal.Number, "m"),
      (Token.Keyword, "k"), (Token.Operator.Word, "k"), (Token.Name.Function, "f"), (Token.Name.Class, "f"),
      (Token.Name.Decorator, "d"), (Token.Name.Builtin, "b"), (Token.Name.Exception, "b")]
_files = {}


def tokens_by_line(repo, f):
    """整个文件交给 Pygments 分词，再按行切开：一行是一串 (class, 文字)。
    整个文件一起分词，代码框从 docstring 或多行字符串中间起头时颜色才对。"""
    if f not in _files:
        text = (repo / f).read_text(encoding="utf-8")
        try:
            lexer = get_lexer_for_filename(f, stripnl=False, ensurenl=False)
        except ClassNotFound:
            lexer = TextLexer(stripnl=False, ensurenl=False)
        rows = [[]]
        for ttype, value in lexer.get_tokens(text):
            cls = next((c for t, c in HL if ttype in t), "")
            for i, piece in enumerate(value.split("\n")):
                if i:
                    rows.append([])
                if piece:
                    rows[-1].append((cls, piece))
        if ["".join(v for _, v in r) for r in rows] != text.split("\n"):  # 高亮不许改动一个字
            sys.exit("高亮后的文字和原文件对不上: " + f)
        _files[f] = rows
    return _files[f]


def excerpt(repo, ref):
    """按 [文件, 起, 止] 逐字取出那几行，去掉公共缩进，每行是一段带高亮 span 的 HTML。"""
    f, a, b = ref
    rows = tokens_by_line(repo, f)
    if not (1 <= a <= b <= len(rows)):
        sys.exit("行号超出文件范围: %s:%d-%d" % (f, a, b))
    rows = rows[a - 1:b]
    plain = ["".join(v for _, v in r) for r in rows]
    margin = min((len(ln) - len(ln.lstrip()) for ln in plain if ln.strip()), default=0)
    out = []
    for r, ln in zip(rows, plain):
        cut, html_line = (margin if ln.strip() else len(ln)), ""
        for cls, v in r:
            v, cut = v[cut:], max(0, cut - len(v))
            if v:
                html_line += '<span class="%s">%s</span>' % (cls, html.escape(v, quote=False)) if cls else html.escape(v, quote=False)
        out.append(html_line)
    if [html.unescape(re.sub(r"<[^>]+>", "", ln)) for ln in out] != textwrap.dedent("\n".join(plain)).split("\n"):
        sys.exit("高亮后的那几行和原文对不上: %s:%d-%d" % (f, a, b))
    return out


def layered(data):
    """把 scene.json 里的 layers 变成引擎认识的课程树：每个节点一课，带 parent；
    一个节点合着的时候画成一块盖板（lid），打开了才看得到它里面的零件（members）和下一层的盖板。

    layers = { snapshot: [旧课号, 步号],  always: [一直看得到的零件],  lids: [盖板零件…],  nodes: [节点…] }
    节点   = { id, parent?, lid?: 合着时代表它的盖板, part?: 代表它的零件（模块这一层）, members?: 打开后露出的零件,
               title, intro, take?, frame?: 镜头框住哪些零件（'all' = 全景）, steps: [{ thread?, at, title, text, fx? }],
               items?: 开头摆在板子上的 Item, itemScale?: Item 画多大, init?: 开头把哪些零件摆成别的状态 }
    """
    L = data["layers"]
    nodes = {n["id"]: n for n in L["nodes"]}
    kids = {i: [n["id"] for n in L["nodes"] if n.get("parent") == i] for i in nodes}
    # 旧时间线上某一刻的零件状态，给打开后的零件一个"正在跑"的样子
    li, si = L["snapshot"]
    old = data["lessons"][li]
    snap = {p["id"]: dict(p.get("state") or {}, **(old.get("state") or {}).get(p["id"], {})) for p in data["parts"]}
    for st in old["steps"][:si]:
        for fx in st.get("fx", []):
            if fx[0] == "set":
                snap[fx[1]].update(fx[2])
    for lid in L["lids"]:
        data["parts"].append(dict(lid, kind="lid", model="slab"))
    for n in L["nodes"]:  # 点盖板 / 点零件进入哪个节点
        for p in data["parts"]:
            if p["id"] in (n.get("lid"), n.get("part")):
                p["opens"] = n["id"]
    all_ids = [p["id"] for p in data["parts"]]

    def chain(i):
        return chain(nodes[i]["parent"]) + [i] if nodes[i].get("parent") else [i]

    def under(i):  # 这个节点连同它下面所有节点的零件
        out = set(nodes[i].get("members", []))
        for k in kids[i]:
            out |= under(k) | {nodes[k].get("lid"), nodes[k].get("part")}
        return out - {None}

    threaded = any(st.get("thread") for n in L["nodes"] for st in n["steps"])  # 整棵树都不用线程：小人一个也不画
    lessons = []
    for n in L["nodes"]:  # layers.nodes 已经是先根遍历的顺序
        path = chain(n["id"])
        visible = set(L.get("always", []))
        for i in path:
            visible |= set(nodes[i].get("members", []))
            visible |= {nodes[k]["lid"] for k in kids[i] if k not in path and nodes[k].get("lid")}
        homes = {}
        for t, th in data["threads"].items():  # 线程的家被盖住时，站到盖着它的那块盖板上
            if not threaded:
                homes[t] = None
            elif th["home"] not in visible:
                cover = [nodes[k]["lid"] for i in path for k in kids[i] if k not in path and th["home"] in under(k) and nodes[k].get("lid")]
                homes[t] = cover[0] if cover else None
        lessons.append({
            "id": n["id"], "parent": n.get("parent"), "part": n.get("part"), "title": n["title"], "intro": n["intro"], "about": n.get("about"), "take": n.get("take"),
            "frame": n.get("frame"), "steps": n["steps"], "items": n.get("items"), "itemScale": n.get("itemScale"),
            "state": {pid: dict(v, **(n.get("init") or {}).get(pid, {})) for pid, v in snap.items()},  # init：这一层开头把哪些零件摆成别的样子
            "absent": [i for i in all_ids if i not in visible] + ["@" + t for t, h in homes.items() if h is None],
            "homes": {t: h for t, h in homes.items() if h},
        })
    data["lessons"] = lessons
    for k in ("subtitle", "footnote"):  # 分层的页面可以有自己的副标题和脚注
        if L.get(k):
            data[k] = L[k]
    del data["layers"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project")
    ap.add_argument("--repo", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--layers", action="store_true", help="用 scene.json 里的 layers（分层的课程树）代替 lessons")
    args = ap.parse_args()

    proj = Path(args.project).resolve()
    models = proj / "models"
    data = json.loads((proj / "scene.json").read_text(encoding="utf-8"))
    repo = Path(args.repo).resolve()
    head = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
    if not head.startswith(data["commit"]):
        sys.exit("仓库在 %s，数据写的是 %s" % (head[:7], data["commit"]))

    if args.layers:
        layered(data)
    data.pop("layers", None)  # 平铺的页面用不到分层的数据
    ids = {p["id"] for p in data["parts"]}
    n = 0
    src = data["src"] = {}  # "文件:起-止" → 逐字取出的那几行，每行已是带高亮的 HTML
    for lesson in data["lessons"]:
        for c in lesson.get("callouts", []):
            if c["at"][0] != "@" and c["at"] not in ids:
                sys.exit("标注指向不存在的零件: " + c["at"])
        for a in lesson.get("absent", []) + list(lesson.get("state", {})):
            if (a[1:] not in data["threads"]) if a[0] == "@" else a not in ids:
                sys.exit("课的开头状态指向不存在的零件或线程: " + a)
        for st in lesson["steps"]:
            for mv in [st] + st.get("also", []):
                if mv.get("thread") and mv["thread"] not in data["threads"]:
                    sys.exit("步骤里有不存在的线程: " + mv["thread"])
                for at in mv["at"] if isinstance(mv["at"], list) else [mv["at"]]:
                    if at not in ids:
                        sys.exit("步骤落在不存在的零件上: " + at)
            for fx in st.get("fx", []):
                if fx[0] == "item":  # 板子上走的 Item：它提到的零件（在哪、从哪来、途经哪）都得存在
                    if any(x not in ids for x in [fx[2].get("at"), fx[2].get("from")] + (fx[2].get("via") or []) if x):
                        sys.exit("步骤里的 Item 指向不存在的零件: %r" % (fx,))
                elif fx[0] not in ("show", "hide", "set") or fx[1] not in ids:
                    sys.exit("步骤里有看不懂的改动: %r" % (fx,))
            for pid, title in st.get("cards", []):
                model = next((p.get("model") for p in data["parts"] if p["id"] == pid), None)
                text = (models / ("%s.js" % model)).read_text(encoding="utf-8") if model else ""
                if title not in re.findall(r"title:\s*['\"]([^'\"]+)['\"]", text):
                    sys.exit("步骤点名了不存在的图例: %s「%s」" % (pid, title))
            for sid in st.get("ds", []):
                if sid not in data.get("structs", {}):
                    sys.exit("步骤点名了没登记的数据结构: " + sid)
            if st.get("code"):  # 分层的课里，上面几层的步只有一句话，没有代码；代码在最底下的内部场景里
                src["%s:%d-%d" % tuple(st["code"])] = excerpt(repo, st["code"])
                n += 1

    data.setdefault("structs", {})
    for sid, d in data["structs"].items():  # 数据结构登记表：全页共用一份，步里按 id 点名；定义它的那几行照样逐字取
        if not all(d.get(k) for k in ("name", "kind", "type", "read")):
            sys.exit("数据结构 %s 要写全 name / kind / type / read" % sid)
        if d.get("ref"):  # 出处可以不写：贴不出"一眼看得出类型和形状"的那一两行，就不贴
            src["%s:%d-%d" % tuple(d["ref"])] = excerpt(repo, d["ref"])
        if d.get("ref2"):  # 一样东西的定义分在两处时（比如字段在另一个类里），再贴一段
            src["%s:%d-%d" % tuple(d["ref2"])] = excerpt(repo, d["ref2"])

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
