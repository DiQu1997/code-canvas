#!/usr/bin/env python3
"""serve.py — Code Canvas 问答服务，单画布模式或 hub 模式。

单画布（原有形态，serve 一个 HTML + 块级问答桥）：
    python3 serve.py canvas.html [--port 8340] [--cli claude|codex]
                     [--model <id>] [--repo <path>] [--cli-bin <path>]

hub（常驻服务，首页 = 生成入口，库 = 生成历史）：
    python3 serve.py --hub <画布库目录> [--host 100.x.y.z] [--port 8340] ...

hub 路由：
    GET  /                     生成表单 + 任务状态 + 画布库 +「示例」区
                               （示例 = <hub>/examples/ 子目录，不冒充产物）
    GET  /c/<name>/            某画布页（库优先，其次示例；页面内
                               __alive/ask 相对解析到本画布）
    GET  /c/<name>/download    下载离线版 HTML
    GET  /c/<name>/src         画布的代码来源（git_url/repo，深潜点单用）
    POST /c/<name>/ask         块级问答（桥 CLI，以仓库为 cwd 只读查证），
                               历史存 <name>.html.qa.json；回答可带 canvas-patch
    POST /c/<name>/unpatch     撤销一次问答补丁（单画布模式为 POST /unpatch）
    POST /c/<name>/run         块沙盘真跑（单画布模式为 POST /run）：
                               {"code": "…", "lang": "py"} → 隔离解释器 8s 超时
    POST /c/<name>/upgrade     把已有画布升级到最新规程（agent 改副本，
                               merge_upgrade.py 锁死事实层后写回）
    POST /generate             三选一喂代码，后台起 claude/codex 按 SKILL.md 管线生成：
                               {"git_url": "https://…"}   共享仓库缓存（同 URL 共用浅克隆）
                               {"repo": "/盒子上的路径"}
                               {"code": "粘贴的代码…"}     落到临时目录
                               + "ask": 主题/关注点（必填）, "name": 画布名（可选）
                               + "preview": true  → 研究型预览地图（preview-spec.md；
                                 仅 git/repo 源——粘贴片段没有"陌生仓库"可预览）
                               + "engine"/"model"：claude（默认 opus-5.5）或 codex
                               agent 只产出工作目录里的 canvas.json；服务端嵌上下文、
                               核依据、过 validate 后才入库（done ⇔ 已入库）
    DELETE /c/<name>           删除画布（连同 json/sidecar）
    GET  /jobs                 生成任务列表（JSON）
    GET  /jobs/<id>/monitor    任务监视：机械阶段进度（工作目录文件推断）+
                               agent 活动流（生成任务用 stream-json 落盘，
                               result.json 是 NDJSON，尾行 type:"result" 是指标信封）

安全：默认只绑 127.0.0.1。部署在有公网 IP 的机器上时用 --host 绑
tailscale 接口地址，不要绑 0.0.0.0——/ask 和 /generate 都会花钱。
兼容 Python 3.8。
"""
import argparse
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

TIMEOUT_S = 300
ERROR_NEEDLES = ("Not logged in", "Please run /login", "API key not", "rate limit", "401 Unauthorized")
NAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")

ARGS = None
SKILL_DIR = Path(__file__).resolve().parent


def parse_claude_metrics(obj: dict) -> dict:
    """claude -p --output-format json 的结果对象 → 统一指标。
    注意：订阅用户 cost 是按 API 价折算的参考值。"""
    u = obj.get("usage") or {}
    return {
        "cost_usd": round(obj.get("total_cost_usd") or 0, 4),
        "dur_s": round((obj.get("duration_ms") or 0) / 1000, 1),
        "api_s": round((obj.get("duration_api_ms") or 0) / 1000, 1),
        "turns": obj.get("num_turns"),
        "in_tok": u.get("input_tokens"),
        "out_tok": u.get("output_tokens"),
        "cache_read": u.get("cache_read_input_tokens"),
        "cache_write": u.get("cache_creation_input_tokens"),
    }


DEFAULT_CLAUDE_MODEL = "claude-opus-5-5"   # claude 引擎默认模型（作者裁决 2026-09-25）


def run_cli(prompt: str, cwd=None) -> dict:
    """问答子进程。cwd 给仓库目录时 agent 可用只读工具去仓库里查证。"""
    if ARGS.cli == "claude":
        # prompt 必须紧跟 -p：--allowedTools 是可变参数，放它后面会被吞成工具名（实案）
        cmd = [ARGS.cli_bin or "claude", "-p", prompt, "--output-format", "json",
               "--model", ARGS.model or DEFAULT_CLAUDE_MODEL,
               "--allowedTools", "Read,Grep,Glob"]
    else:
        cmd = [ARGS.cli_bin or "codex", "exec"]
        if ARGS.model:
            cmd += ["-m", ARGS.model]
        cmd.append(prompt)
    t0 = time.time()
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=TIMEOUT_S,
                              cwd=str(cwd) if cwd else None)
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "CLI 超时"}
    except OSError as e:
        return {"ok": False, "error": "无法启动 {}: {}".format(cmd[0], e)}
    out = (proc.stdout or "").strip()
    err = (proc.stderr or "").strip()
    metrics = None
    if ARGS.cli == "claude":
        try:  # 解析指标信封；stub（echo 等）不产 JSON 时走文本回退
            obj = json.loads(out)
            metrics = parse_claude_metrics(obj)
            out = (obj.get("result") or "").strip()
            if obj.get("is_error"):
                return {"ok": False, "error": out[:2000], "metrics": metrics}
        except ValueError:
            pass
    if proc.returncode != 0 or (out and len(out) < 400 and any(n.lower() in out.lower() for n in ERROR_NEEDLES)):
        return {"ok": False, "error": (err or out)[:2000]}
    if not out:
        return {"ok": False, "error": "CLI 返回为空" + ("（stderr: {}）".format(err[:200]) if err else "")}
    res = {"ok": True, "answer": out, "elapsed_s": round(time.time() - t0, 1)}
    if metrics:
        res["metrics"] = metrics
    return res


# ---------- 问答画布补丁：agent 边答边画（validate 闸门 + 可撤销） ----------

PATCH_RE = re.compile(r"```canvas-patch\s*\n(.*?)```", re.S)
NOTE_KEYS = {"tag", "text", "anchor", "place", "flavor", "step"}


def _validate_and_write(d: dict, jp: Path, html_path: Path):
    """副本过 validate（结构检查，--no-exec）→ 通过才写回并重渲染。"""
    tmp = jp.with_suffix(".qa-tmp.json")
    tmp.write_text(json.dumps(d, ensure_ascii=False, indent=2), encoding="utf-8")
    v = subprocess.run([sys.executable, str(SKILL_DIR / "validate.py"), str(tmp), "--no-exec"],
                       capture_output=True, text=True)
    errs = [l for l in v.stdout.splitlines() if l.startswith("ERROR")]
    if errs:
        tmp.unlink()
        return "补丁未过验证，已拒绝：" + "；".join(errs)[:400]
    tmp.replace(jp)
    subprocess.run([sys.executable, str(SKILL_DIR / "render.py"), str(jp), str(html_path)],
                   capture_output=True, timeout=30)
    return None


def apply_patch(html_path: Path, ops: list) -> dict:
    jp = html_path.with_suffix(".json")
    if not jp.exists():
        return {"ok": False, "error": "画布没有 JSON 源，改不了图"}
    d = json.loads(jp.read_text(encoding="utf-8"))
    pid = time.strftime("qa%m%d-%H%M%S")
    n, prev_layouts = 0, {}
    for o in ops[:3]:                     # 纪律：一次回答最多 3 个操作
        op = o.get("op")
        if op == "add_note" and isinstance(o.get("note"), dict):
            note = {k: v for k, v in o["note"].items() if k in NOTE_KEYS}
            note.setdefault("flavor", "intent")
            note["id"] = "{}-n{}".format(pid, n)
            note["qa"] = pid
            d.setdefault("notes", []).append(note)
        elif op == "add_wire" and isinstance(o.get("wire"), dict):
            w = dict(o["wire"])
            w["id"] = "{}-w{}".format(pid, n)
            w["qa"] = pid
            d.setdefault("wires", []).append(w)
        elif op == "add_card" and isinstance(o.get("card"), dict):
            c = dict(o["card"])
            if not (c.get("code") and c.get("name") and c.get("file")):
                continue                  # 新卡必须带原文与出处
            c["id"] = c.get("id") or "{}-c{}".format(pid, n)
            c["qa"] = pid
            c.setdefault("collapsed", False)
            d.setdefault("cards", []).append(c)
        elif op == "set_layout" and o.get("card") and isinstance(o.get("layout"), dict):
            hitc = next((c for c in d.get("cards", []) if c.get("id") == o["card"]), None)
            if not hitc:
                continue
            prev_layouts[hitc["id"]] = hitc.get("layout")
            hitc["layout"] = o["layout"]
        else:
            continue
        n += 1
    if not n:
        return {"ok": False, "error": "补丁里没有可用操作"}
    e = _validate_and_write(d, jp, html_path)
    if e:
        return {"ok": False, "error": e}
    rec = {"ok": True, "patch_id": pid, "n": n, "ops": [o.get("op") for o in ops[:3]]}
    if prev_layouts:
        rec["prev_layouts"] = prev_layouts
    return rec


def undo_patch(html_path: Path, pid: str) -> dict:
    jp = html_path.with_suffix(".json")
    if not jp.exists() or not re.match(r"^qa[0-9-]+$", pid or ""):
        return {"ok": False, "error": "无效请求"}
    d = json.loads(jp.read_text(encoding="utf-8"))
    for key in ("notes", "wires", "cards"):
        d[key] = [x for x in d.get(key, []) if x.get("qa") != pid]
    # 被移动的卡：从问答 sidecar 里的补丁记录还原原位
    sc = html_path.with_suffix(html_path.suffix + ".qa.json")
    try:
        recs = json.loads(sc.read_text(encoding="utf-8")) if sc.exists() else []
    except Exception:
        recs = []
    for r in recs:
        pl = (r.get("patch") or {}).get("prev_layouts") if (r.get("patch") or {}).get("patch_id") == pid else None
        for cid, lay in (pl or {}).items():
            for c in d.get("cards", []):
                if c.get("id") == cid:
                    if lay is None:
                        c.pop("layout", None)
                    else:
                        c["layout"] = lay
    e = _validate_and_write(d, jp, html_path)
    return {"ok": False, "error": e} if e else {"ok": True, "patch_id": pid}


def persist(html_path: Path, record: dict) -> None:
    path = html_path.with_suffix(html_path.suffix + ".qa.json")
    try:
        data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
    except Exception:
        data = []
    data.append(record)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


# ---------- hub：画布库 ----------

def maybe_rerender(html_path: Path) -> None:
    """画布 html 是模板快照：若旁边有 json 且 html 比模板旧，自动重渲染。"""
    sib = html_path.with_suffix(".json")
    tpl = SKILL_DIR / "template" / "canvas.html"
    try:  # 逻辑线图 / 旧缩放画布：hub 里的 json 已含代码，模板更新后直接重新注入
        mode = (json.loads(sib.read_text(encoding="utf-8")).get("meta") or {}).get("mode") if sib.exists() else None
    except Exception:
        mode = None
    if mode in ("flow", "zoom"):
        ztpl = SKILL_DIR / "template" / (mode + ".html")
        mark = "/*FLOW_DATA*/null" if mode == "flow" else "/*ZOOM_DATA*/null"
        if ztpl.exists() and html_path.stat().st_mtime < ztpl.stat().st_mtime:
            try:
                data = sib.read_text(encoding="utf-8").replace("</", "<\\/")
                html_path.write_text(ztpl.read_text(encoding="utf-8").replace(mark, data, 1), encoding="utf-8")
            except Exception:
                pass
        return
    if not (sib.exists() and tpl.exists()):
        return
    if html_path.stat().st_mtime >= tpl.stat().st_mtime:
        return
    try:
        subprocess.run([sys.executable, str(SKILL_DIR / "render.py"), str(sib), str(html_path)],
                       capture_output=True, timeout=30)
    except Exception:
        pass  # 渲染失败就照旧 serve 旧版本


def canvas_meta(html_path: Path) -> dict:
    """列表页所需元数据：优先读同名 .json 的 meta，缺了退回文件名。"""
    meta = {"name": html_path.stem, "title": html_path.stem, "subtitle": "", "mode": ""}
    sib = html_path.with_suffix(".json")
    if sib.exists():
        try:
            m = json.loads(sib.read_text(encoding="utf-8")).get("meta", {})
            meta["title"] = m.get("title") or meta["title"]
            meta["subtitle"] = m.get("subtitle") or ""
            meta["mode"] = m.get("mode") or ""
        except Exception:
            pass
    meta["mtime"] = time.strftime("%Y-%m-%d %H:%M", time.localtime(html_path.stat().st_mtime))
    return meta


def list_canvases() -> list:
    return sorted(ARGS.hub.glob("*.html"), key=lambda p: p.stat().st_mtime, reverse=True)


def canvas_group(html_path: Path) -> str:
    """库分组键：src sidecar 里的仓库尾名（git_url 或盒子路径都取最后一段）。
    没有 sidecar（粘贴代码/手工放入）归「其他」。"""
    sf = html_path.with_name(html_path.stem + ".src.json")
    if sf.exists():
        try:
            rec = json.loads(sf.read_text(encoding="utf-8"))
            tail = (rec.get("git_url") or rec.get("repo") or "").rstrip("/").split("/")[-1]
            if tail.endswith(".git"):
                tail = tail[:-4]
            if tail:
                return tail
        except Exception:
            pass
    return "其他"


def lib_sections(paths) -> str:
    """画布库按来源仓库分区，各区带标题+数量；区顺序=区内最新画布的时间序。"""
    groups = {}
    order = []  # paths 已按 mtime 降序，首次出现即该区最新时间
    for p in paths:
        g = canvas_group(p)
        if g not in groups:
            groups[g] = []
            order.append(g)
        groups[g].append(p)
    return "".join(
        '<h3 class=grp>{g}<span class=grpn>{n}</span></h3>{rows}'.format(
            g=g.replace("&", "&amp;").replace("<", "&lt;"), n=len(groups[g]),
            rows=canvas_rows(groups[g], deletable=True))
        for g in order)


def list_examples() -> list:
    d = ARGS.hub / "examples"
    if not d.is_dir():
        return []
    return sorted(d.glob("*.html"), key=lambda p: p.stat().st_mtime, reverse=True)


def jobs_dir() -> Path:
    d = ARGS.hub / ".jobs"
    d.mkdir(exist_ok=True)
    return d


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except (ProcessLookupError, OverflowError, ValueError):
        return False


SPAWN_LOCK = threading.Lock()


def repos_dir() -> Path:
    """共享仓库缓存目录（盒子上指到 /mnt/data 大盘，别占 45G 根盘）。"""
    d = ARGS.repos_dir or (ARGS.hub / ".repos")
    d.mkdir(parents=True, exist_ok=True)
    return d


def repo_cache_dir(url: str) -> Path:
    """按 git_url 定缓存位置：尾名可读 + url 哈希防同尾名相撞。"""
    tail = re.sub(r"[^A-Za-z0-9._-]", "", url.rstrip("/").split("/")[-1].replace(".git", "")) or "repo"
    return repos_dir() / (tail + "-" + hashlib.md5(url.encode("utf-8")).hexdigest()[:8])


def _running_git_job(url: str) -> bool:
    """有没有还在跑的、同一 git 来源的任务（决定缓存能否刷新/该不该等）。"""
    jd = jobs_dir()
    for mp in jd.glob("*.meta.json"):
        try:
            m = json.loads(mp.read_text(encoding="utf-8"))
        except Exception:
            continue
        if m.get("source") != url or (jd / (m.get("id", "") + ".status")).exists():
            continue
        if m.get("pid") and _pid_alive(m["pid"]):
            return True
    return False


def _bg_clone(url: str, cache: Path) -> None:
    """后台准备仓库缓存（问答触发）：先 clone 到临时目录再原子改名，
    不和生成任务的 clone 互踩；对方先到就丢弃自己的。"""
    tmp = cache.parent / (cache.name + ".tmp-{}".format(os.getpid()))
    shutil.rmtree(str(tmp), ignore_errors=True)
    rc = subprocess.run([ARGS.git_bin or "git", "clone", "--depth", "1", url, str(tmp)],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode
    try:
        if rc == 0:
            os.rename(str(tmp), str(cache))
            (cache.parent / (cache.name + ".ready")).touch()
    except OSError:
        pass
    shutil.rmtree(str(tmp), ignore_errors=True)


def canvas_repo(html_path: Path):
    """问答要能像 coding agent 一样查仓库：从来源 sidecar 找本地仓库
    （盒子路径直接用；git 来源用共享缓存，没就绪就后台去 clone，这次先无仓库作答）。"""
    sf = html_path.with_name(html_path.stem + ".src.json")
    if not sf.exists():
        return None
    try:
        rec = json.loads(sf.read_text(encoding="utf-8"))
    except Exception:
        return None
    if rec.get("repo"):
        p = Path(rec["repo"])
        return p if p.is_dir() else None
    url = rec.get("git_url")
    if not url:
        return None
    cache = repo_cache_dir(url)
    ready = cache.parent / (cache.name + ".ready")
    if ready.exists():
        ready.touch()   # 问答也算"使用"——否则只被问答用的缓存会被 30 天清扫误删
        return cache
    if not cache.exists() and not list(cache.parent.glob(cache.name + ".tmp-*")):
        threading.Thread(target=_bg_clone, args=(url, cache), daemon=True).start()
    return None


def research_preamble(repo) -> str:
    """问答规程：有仓库就必须去查，禁止"这里看不到"。"""
    if repo:
        return ("【可查仓库】你的工作目录就是这张画布对应的仓库（{}），可用 Read/Grep/Glob 读任何文件。"
                "画布给的上下文只是起点：凡是上下文里没有的——某个字段/值怎么算出来的、谁调用、"
                "定义在哪、默认值是什么——必须到仓库里找到对应代码再回答，并附 文件:行号；"
                "禁止回答\"这里看不到/上下文里没有\"。\n\n").format(repo)
    return "【无仓库】本画布没有可查的仓库（粘贴代码或仓库缓存尚未就绪），只根据给出的内容回答，超出范围直说。\n\n"


def sweep_repo_cache(days: int = 30) -> int:
    """hub 启动时清扫太久没用的仓库缓存（.ready 每次使用都会 touch）。"""
    n, cut = 0, time.time() - days * 86400
    d = ARGS.repos_dir or (ARGS.hub / ".repos")
    if not d.is_dir():
        return 0
    for f in d.glob("*.ready"):
        if f.stat().st_mtime < cut:
            shutil.rmtree(d / f.name[:-len(".ready")], ignore_errors=True)
            f.unlink()
            n += 1
    return n


# ---------- 登录检查：订阅登录会过期（长时间不用 OAuth 刷新不了），过期时任务一启动就失败，页面上只看到 failed(1) ----------

AUTH_MARKS = ("Failed to authenticate", "OAuth session expired", "authentication_failed", "Not logged in",
              "Please run /login", "401 Unauthorized", "Invalid API key")
AUTH_OK_TTL = 900   # 探测成功后 15 分钟内不再探测；失败不缓存，重新登录后马上就能提交
AUTH_FIX = ("盒子上的 {cli} 登录已过期，生成任务会一启动就失败。请在你的终端里重新登录："
            "ssh -t -i ~/.ssh/diqu-oci.key ubuntu@129.146.63.59 {cli}，然后输入 /login，完成后 /exit，再回来提交。")
_auth_ok = {}
_auth_lock = threading.Lock()


def auth_failed_text(text: str) -> bool:
    return any(m.lower() in (text or "").lower() for m in AUTH_MARKS)


def auth_check(engine: str, cli_bin: str, codex_bin: str, now=None):
    """Probe the engine's login before a job starts. Returns None when it works (or cannot be told),
    or the message to show. A probe that times out or prints something unexpected does not block a job."""
    now = time.time() if now is None else now
    with _auth_lock:
        if now - _auth_ok.get(engine, -1e9) < AUTH_OK_TTL:
            return None
        if engine == "codex":
            cmd = [codex_bin or "codex", "login", "status"]
        else:
            cmd = [cli_bin or "claude", "-p", "reply with ok", "--output-format", "json", "--model", "claude-haiku-5-5"]
        try:
            r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True,
                               timeout=90, cwd="/tmp")
        except (OSError, subprocess.SubprocessError):
            return None
        out = (r.stdout or "") + "\n" + (r.stderr or "")
        bad = auth_failed_text(out)
        if engine != "codex":
            try:
                env = json.loads(r.stdout)
                bad = bool(env.get("is_error")) and auth_failed_text(str(env.get("result")) + str(env.get("error")))
            except ValueError:
                pass
        if bad:
            _auth_ok.pop(engine, None)
            return AUTH_FIX.format(cli="codex" if engine == "codex" else "claude")
        _auth_ok[engine] = now
        return None



def list_jobs() -> list:
    out = []
    for mp in sorted(jobs_dir().glob("*.meta.json"), reverse=True):
        try:
            meta = json.loads(mp.read_text(encoding="utf-8"))
        except Exception:
            continue
        sp = mp.with_name(mp.name.replace(".meta.json", ".status"))
        if sp.exists():
            code = sp.read_text().strip()
            meta["status"] = "done" if code == "0" else "failed({})".format(code)
            if code != "0":
                for rf in (mp.with_name(mp.name.replace(".meta.json", ".research.result.json")),
                           mp.with_name(mp.name.replace(".meta.json", ".result.json"))):
                    try:
                        if rf.exists() and auth_failed_text(rf.read_bytes()[-6000:].decode("utf-8", "replace")):
                            meta["status"] = "failed(登录过期)"
                            meta["error"] = AUTH_FIX.format(cli="codex" if meta.get("engine") == "codex" else "claude")
                            break
                    except OSError:
                        pass
        elif meta.get("pid") and not _pid_alive(meta["pid"]):
            meta["status"] = "failed(中断)"  # 进程没了又没留 status：被杀/宕机
        elif (jobs_dir() / meta["id"] / "scope.wait").exists():
            meta["status"] = "waiting"   # 调研做完了，等读者确认范围
        else:
            meta["status"] = "running"
        # 指标：分段计时 + claude 指标信封（token/成本/时长）
        try:
            tm = mp.with_name(mp.name.replace(".meta.json", ".timing.json"))
            if tm.exists():
                meta["timing"] = json.loads(tm.read_text(encoding="utf-8"))
            env = read_result_envelope(mp.with_name(mp.name.replace(".meta.json", ".result.json")))
            if env:
                meta["metrics"] = parse_claude_metrics(env)
            renv = read_result_envelope(mp.with_name(mp.name.replace(".meta.json", ".research.result.json")))
            if renv:
                meta["metrics_research"] = parse_claude_metrics(renv)
            rv = jobs_dir() / meta["id"] / "review.json"
            if rv.exists():
                meta["review"] = json.loads(rv.read_text(encoding="utf-8"))
        except Exception:
            pass
        out.append(meta)
    return out


def read_result_envelope(rf: Path):
    """result.json 两种形态：整文件单 JSON（旧/问答路径）或 stream-json NDJSON
    （生成任务：尾部的 type:"result" 事件才是指标信封）。"""
    if not rf.exists():
        return None
    txt = rf.read_text(encoding="utf-8", errors="replace").strip()
    if not txt:
        return None
    try:
        return json.loads(txt)
    except ValueError:
        pass
    for ln in reversed(txt.splitlines()):
        ln = ln.strip()
        if not ln.startswith("{"):
            continue
        try:
            o = json.loads(ln)
        except ValueError:
            continue
        if o.get("type") == "result":
            return o
    return None


def job_monitor(job_id: str):
    """监视一个生成任务：机械阶段进度（工作目录文件推断，零成本）+
    agent 活动流（stream-json 里的 assistant 事件：轮数、最近工具调用）。"""
    jd = jobs_dir()
    mp = jd / (job_id + ".meta.json")
    if not mp.exists():
        return None
    try:
        meta = json.loads(mp.read_text(encoding="utf-8"))
    except Exception:
        return None
    work = jd / job_id
    t0 = 0
    try:
        t0 = time.mktime(time.strptime(meta.get("started", ""), "%Y-%m-%dT%H:%M:%S"))
    except ValueError:
        pass
    stages = []
    if meta.get("cache"):
        stages.append(("仓库缓存", Path(str(meta["cache"]) + ".ready").exists()))
    if meta.get("mode") == "zoom":
        stages.append(("调研", (work / "research.json").exists()))
    stages += [
        ("结构层", bool(list(work.glob("structure*.json")))),
        ("画布 JSON", (work / "canvas.json").exists()),
        ("渲染 HTML", (work / "canvas.html").exists()),
        ("截图自检", bool(list(work.glob("*.png"))
                      or [p for p in work.glob("*/*.png") if p.parts[-2] != "repo"])),
    ]
    lib = ARGS.hub / (str(meta.get("name", "")) + ".html")
    stages.append(("入库", lib.exists() and lib.stat().st_mtime >= t0 - 1))

    turns, actions = 0, []
    for rf in (jd / (job_id + ".research.result.json"), jd / (job_id + ".result.json")):
        if not rf.exists():
            continue
        try:
            with rf.open(encoding="utf-8", errors="replace") as f:
                for ln in f:
                    ln = ln.strip()
                    if not ln.startswith("{"):
                        continue
                    try:
                        ev = json.loads(ln)
                    except ValueError:
                        continue
                    if ev.get("type") != "assistant":
                        continue
                    turns += 1
                    for blk in (ev.get("message") or {}).get("content") or []:
                        if isinstance(blk, dict) and blk.get("type") == "tool_use":
                            inp = blk.get("input") or {}
                            brief = inp.get("command") or inp.get("file_path") or inp.get("description") or ""
                            actions.append("{} {}".format(blk.get("name"), str(brief)[:90]).strip())
        except OSError:
            pass
    return {"ok": True, "id": job_id, "started": meta.get("started"),
            "stages": [{"t": t, "done": bool(d)} for t, d in stages],
            "turns": turns, "actions": actions[-3:]}


def upgrade_gaps(d: dict) -> list:
    """一张已有画布离最新规程还差哪些层（升级任务的工作清单）。"""
    preview = (d.get("meta") or {}).get("mode") == "preview"
    miss = []
    if not preview and not d.get("overview"):
        miss.append("overview 算法总览板")
    if not d.get("gaps"):
        miss.append("gaps 待核实清单（值得注意的实际行为 / 尚未确认 / 文档与实现不一致）")
    if not d.get("objects"):
        miss.append("objects 业务对象 / 核心数据结构（存在哪、何时创建、谁读谁写、状态怎么变）")
    steps = d.get("steps") or []
    story = [s for s in steps[1:] if (s.get("ask") if preview else s.get("focus"))]
    have = sum(1 for s in story if s.get("trace"))
    if (preview and have < len(story)) or (not preview and have * 2 < len(story)):
        miss.append("steps[].trace 步卡（触发 / 同步异步 / 数据增删改读 / 失败分支 / 依据）"
                    + ("——每条路线步必写" if preview else "——至少一半的步写，信息量大的优先"))
    coded = {c.get("id") for c in d.get("cards") or [] if c.get("code")}
    if not preview and any(not (s.get("read") or {}).get("problem") for s in story
                           if any(f in coded for f in s.get("focus") or [])):
        miss.append("steps[].read 逐段带读（最重要）——每个故事步：一张卡里一段连续代码（≤60 行），"
                    "先写这段代码要解决的问题 problem 与难点 crux（不是考题式提问，见 schema.md）、"
                    "按段首尾相接覆盖每一行的讲解（具体到变量和条件，讲做了什么也讲为什么）、"
                    "最后 solution 说清怎么解决的；一步要读两张卡就把讲解放在主卡上。read 属于叙事层，可以补")
    if not preview and coded and not d.get("boxes"):
        miss.append("boxes 黑盒（4-12 个）——主线上调用了却不展开的函数，只写契约 in/out/effect/why + refs（见 schema.md）")
    if not preview and coded and not d.get("scenarios"):
        miss.append("scenarios 情境推演（2-4 个）——拿具体数字沿 code path 单步走：每跳 ≤12 行、"
                    "写出变量值 vals 与走了哪个分支；一个主路径 + 一两个专走不同分支的；"
                    "按代码逻辑推演，每个值都要算得出来（见 schema.md）")
    miss.append("ev 证据分级：逐个审视分区卡/连线/note，推断的标 infer，没把握的标 unknown + need")
    return miss


def spawn_generate(src: dict, ask: str, name: str, preview: bool = False,
                   engine: str = "claude", model: str = "", upgrade: bool = False, zoom: bool = False,
                   research_from: str = "", confirm_scope: bool = True) -> dict:
    """src: {"kind": "git"|"path"|"code", ...}。返回 job meta。
    入库由服务端做：agent 只在工作目录产出 canvas.json，收尾时服务端嵌上下文、
    核依据、过 validate，全过才写进画布库（任务 done ⇔ 画布已入库）。
    upgrade=True：把已有画布升级到最新规程——agent 改工作目录里的副本，
    merge_upgrade.py 机械锁死事实层再写回。
    zoom=True 分两段：调研 agent 写 research.json → check_research.py 机械核对 → 呈现 agent 只拿这份
    调研去设计画布，之后 review.py 做独立检查并把问题派回去改，问题清单随画布入库。核过的调研存进画布库（<name>.research.json），research_from 指定一张已有画布
    的调研时跳过调研段直接复用。"""
    # 毫秒后缀去重：同一秒下多单会共享 id，prompt/status/workdir 互相踩（实案）
    job_id = time.strftime("j%Y%m%d-%H%M%S") + "-{:03d}".format(int(time.time() * 1000) % 1000)
    jd = jobs_dir()
    prompt_f, log_f, status_f = jd / (job_id + ".prompt"), jd / (job_id + ".log"), jd / (job_id + ".status")
    meta_f = jd / (job_id + ".meta.json")
    workdir = jd / job_id
    workdir.mkdir(exist_ok=True)
    wj = workdir / ("zoom.json" if zoom else "canvas.json")
    hj, hh = ARGS.hub / (name + ".json"), ARGS.hub / (name + ".html")
    if upgrade:
        shutil.copyfile(str(hj), str(wj))

    result_f = jd / (job_id + ".result.json")
    timing_f = jd / (job_id + ".timing.json")
    tool = lambda f: "python3 " + shlex.quote(str(SKILL_DIR / f))
    q = lambda p: shlex.quote(str(p))

    def post_pass(repo_dir) -> str:
        """服务端入库（不信任 agent 守规程）。rc：3 升级被拒 / 4 validate 未过 /
        5 agent 没产出 canvas.json / 6 渲染失败 / 7 调研没过 check_research /
        8 没人确认范围 / 9 读者取消。"""
        lg = q(log_f)
        if zoom:  # 缩放画布（动画场景在最上层）：build_zoom 读代码+校验+重放场景+渲染，填好代码的数据存进库
            rec = ({"git_url": src["git_url"]} if src["kind"] == "git" else {"repo": src["repo"]})
            sidecar = "printf '%s' {j} > {sf}; ".format(j=q(json.dumps(rec, ensure_ascii=False)),
                                                        sf=q(ARGS.hub / (name + ".src.json")))
            sidecar += "".join("cp {a} {b} 2>/dev/null; ".format(a=q(workdir / f), b=q(ARGS.hub / (name + "." + f)))
                               for f in ("findings.json", "findings2.json", "findings3.json", "review.json"))
            return ('if [ "$rc" -eq 0 ]; then if [ -f {w} ]; then '
                    'if {bz} {w} --repo {r} --out {hh} --dump {hj} >> {lg} 2>&1; then {{ {sidecar}:; }}; '
                    'else rc=4; fi; else rc=5; fi; fi; ').format(
                        w=q(wj), bz=tool("build_zoom.py"), r=q(repo_dir), hh=q(hh), hj=q(hj), lg=lg, sidecar=sidecar)
        refs = ("{chk} {w} {r} >> {lg} 2>&1; ".format(chk=tool("check_refs.py"), w=q(wj), r=q(repo_dir), lg=lg)
                if repo_dir else "")
        if upgrade:
            return ('if [ "$rc" -eq 0 ]; then {refs}if {merge} {hj} {w} >> {lg} 2>&1; then '
                    '{render} {hj} {hh} >> {lg} 2>&1 || rc=6; else rc=3; fi; fi; ').format(
                        refs=refs, merge=tool("merge_upgrade.py"), render=tool("render.py"),
                        hj=q(hj), hh=q(hh), w=q(wj), lg=lg)
        embed = ("{emb} {w} {r} >> {lg} 2>&1; ".format(emb=tool("embed_context.py"), w=q(wj), r=q(repo_dir), lg=lg)
                 if repo_dir else "")
        rec = ({"git_url": src["git_url"]} if src["kind"] == "git"
               else {"repo": src["repo"]} if src["kind"] == "path" else None)
        sidecar = ("printf '%s' {j} > {sf}; ".format(j=q(json.dumps(rec, ensure_ascii=False)),
                                                     sf=q(ARGS.hub / (name + ".src.json"))) if rec else "")
        return ('if [ "$rc" -eq 0 ]; then if [ -f {w} ]; then {embed}{refs}'
                'if {val} {w} >> {lg} 2>&1; then cp {w} {hj} && {render} {hj} {hh} >> {lg} 2>&1 && {{ {sidecar}:; }} || rc=6; '
                'else rc=4; fi; else rc=5; fi; fi; ').format(
                    w=q(wj), embed=embed, refs=refs, val=tool("validate.py"), render=tool("render.py"),
                    hj=q(hj), hh=q(hh), sidecar=sidecar, lg=lg)

    # 引擎二选一，都走各自的订阅登录，不走 API：
    #   claude：stream-json 事件流（监视器读活动，尾行 result 事件=指标信封）
    #   codex ：codex exec --json（事件格式不同——指标/轮数解析不适用，只有分段计时）
    mflag_c = " --model " + shlex.quote(model or DEFAULT_CLAUDE_MODEL)

    def agent_cmd(pf) -> str:
        if engine == "codex":
            return "{cx} exec --dangerously-bypass-approvals-and-sandbox{m} --json \"$(cat {pf})\"".format(
                cx=shlex.quote(ARGS.codex_bin or "codex"),
                m=(" -m " + shlex.quote(model)) if model else "", pf=shlex.quote(str(pf)))
        return ("{cli} -p{m} \"$(cat {pf})\" --output-format stream-json --verbose "
                "--dangerously-skip-permissions").format(
                    cli=shlex.quote(ARGS.cli_bin or "claude"), m=mflag_c, pf=shlex.quote(str(pf)))

    core = agent_cmd(prompt_f)
    # 缩放图先调研：{repo} 和 {post} 一样，等确定了仓库目录再填
    rprompt_f, rresult_f = jd / (job_id + ".research.prompt"), jd / (job_id + ".research.result.json")
    wr, lib_r = workdir / "research.json", ARGS.hub / (name + ".research.json")
    gate = "{chk} {wr} --repo {{repo}} >> {lg} 2>&1".format(chk=tool("check_research.py"), wr=q(wr), lg=q(log_f))
    if not zoom:
        research = ""
    elif research_from:
        research = "( cp {src} {wr} && {gate} ) || rc=7; ".format(
            src=q(ARGS.hub / (research_from + ".research.json")), wr=q(wr), gate=gate)
    else:
        research = ('{core} > {res} 2>> {lg}; rc=$?; '
                    'if [ "$rc" -eq 0 ]; then ( {gate} && cp {wr} {lib} ) || rc=7; fi; ').format(
                        core=agent_cmd(rprompt_f), res=q(rresult_f), lg=q(log_f), gate=gate, wr=q(wr), lib=q(lib_r))
    # 范围检查点：调研核过之后停下来，等读者本人确认讲什么、不讲什么（scope_gate.py）；确认过的调研再存一次库，复用时不再问
    scope = ""
    if zoom and confirm_scope:
        scope = ('if [ "$rc" -eq 0 ]; then {sg} --work {w} --repo {{repo}} --model {m} >> {lg} 2>&1; rc=$?; '
                 'if [ "$rc" -eq 0 ]; then cp {wr} {lib}; fi; fi; ').format(
                     sg=tool("scope_gate.py"), w=q(workdir), m=shlex.quote(model or DEFAULT_CLAUDE_MODEL), lg=q(log_f), wr=q(wr), lib=q(lib_r))
    # 独立检查：读者 → 核查 → 派回调研方 / 呈现方改 → 复核。检查自己失败不算任务失败（画布在它之前已经能构建）
    review = ""
    if zoom:
        (workdir / "ask.txt").write_text(ask, encoding="utf-8")
        review = ('if [ "$rc" -eq 0 ]; then {rv} --work {w} --repo {{repo}} --ask "$(cat {af})" --model {m} >> {lg} 2>&1 || true; fi; ').format(
            rv=tool("review.py"), w=q(workdir), af=q(workdir / "ask.txt"), m=shlex.quote(model or DEFAULT_CLAUDE_MODEL), lg=q(log_f))
    gen = ('T1=$(date +%s); rc=0; ' + research + 'TS=$(date +%s); ' + scope + 'TR=$(date +%s); '
           'if [ "$rc" -eq 0 ]; then ' + core + ' > {res} 2>> {log}; rc=$?; fi; TP=$(date +%s); ' + review + 'T2=$(date +%s); '
           'printf \'{{"clone_s": %s, "research_s": %s, "scope_s": %s, "claude_s": %s, "review_s": %s}}\' "$((T1-T0))" "$((TS-T1))" "$((TR-TS))" "$((TP-TR))" "$((T2-TP))" > {tm}; '
           '{post}echo $rc > {st}').format(
               res=shlex.quote(str(result_f)),
               log=shlex.quote(str(log_f)), tm=shlex.quote(str(timing_f)), st=shlex.quote(str(status_f)),
               post="{post}", repo="{repo}")
    has_repo = src["kind"] != "code"
    tail = ("交付：{w}（canvas JSON）。\n"
            "SKILL 第 6 节的交付契约不可商量：validate.py 无 ERROR、"
            + ("check_refs.py <仓库根> 全过、embed_context.py <仓库根> 嵌入上下文、" if has_repo else "")
            + "卡内代码是原文、meta.judgment 写实话（每条判断带理由）。\n"
            "其余怎么做由你判断。完成的标准是 SKILL 第 1 节：一位第一次接触这个代码库的读者只看画布就能做到那六条。"
            "用 render.py 渲染到 {work}/canvas.html、截图自己看，并用 reader_check.py 让新读者挑错，"
            "读者做不到的地方回去改。\n"
            "**不要写入画布库**——入库由服务端完成：收尾时它会嵌上下文、核依据、过 validate，全过才入库。"
            "完成后打印 DONE。").format(skill=SKILL_DIR, w=wj, work=workdir)
    head = ("阅读 {skill}/SKILL.md。它不是一条要逐步执行的管线：它给出判断标准、你必须自己做出的判断、"
            "可用的工具，以及不可商量的交付契约。\n").format(skill=SKILL_DIR)
    if zoom:
        head = ("阅读 {skill}/SKILL.md 的第 1、2 节（判断标准、你必须自己做的判断）、{skill}/zoom-spec.md（缩放画布，含最后的"
                "伪代码一节）和 {skill}/scene-spec.md（动画场景，画布的最上层）。再读一个场景例子：{skill}/scenes/ 下和调研的 shape.kind 最接近的那个（flow / lifecycle → kafka.json，loop → vllm.json，structure → radix.json）。"
                "它们不是逐步执行的管线：给出的是判断标准、可选的表达原语、工具和不可商量的交付契约。\n"
                "**调研已经做完并通过了机械核对：{wr}**（格式见 {skill}/research-spec.md）。你是呈现方：范围、模块、"
                "机制、主路径、例子的数值都以这份调研为准，不要重新调研这个仓库。写行段和伪代码时，读它列出的那些文件和行。"
                "调研缺了你需要的东西才去读别的代码，并把缺了什么记进 meta.judgment.research_gaps。"
                "调研的 scope 是读者本人确认过的（scope.rulings 是他的原话，有的话）：他说不讲的一律不讲，不要因为觉得重要就加回来。"
                "调研的 open_questions 和 scope.not_covered 是没查清、不讲的事：画布不能把它们当事实写，也不要为它们开卡；"
                "需要提到时明说'没核对'或'这张图不讲'。全图不超过 30 张卡（zoom-spec 的预算）：宁可少讲一条支线，也不要超。"
                "把调研的 scope（讲的是哪份代码、线上默认实际运行的是什么）写成一两句（不超过 300 字）放进 meta.scope_note——"
                "它会显示在画布说明的最前面；构建脚本缺这一项报 ERROR。\n").format(skill=SKILL_DIR, wr=wr)
        tail = ("交付（都在 {work}/）：\n"
                "1. zoom.json —— 模块、通道、每个模块的内部结构、函数卡；每张超过 12 行的卡带英文伪代码 steps + omitted。\n"
                "2. scene.json —— 动画场景：最上层。实体带 module，每一步带 at 指向卡和行。\n"
                "契约：python3 {skill}/build_zoom.py {w} --repo <仓库根> --out {work}/zoom.html 0 ERROR（WARN 逐条看）；"
                "代码由脚本从仓库读，你只写 file + 行段，行段必须对准真实函数；伪代码和场景的每一步都要对着真实源码写，"
                "不凭印象；meta.judgment 写实话。\n"
                "自查：node {skill}/zoom_shot.js {work}/zoom.html {work}/shots 截图并逐张看（Read 图片）：场景每一步的画面"
                "（s-step-N.png）、每个模块的结构图、函数卡。有重叠、压线、token 停错地方、文字和画面不一致就改了再构建，至少两轮。\n"
                "完成的标准（按调研的 shape.kind）：一位第一次接触这个代码库的读者，看完动画——flow / loop：能说出主角经过了哪些执行者和队列；"
                "structure：能画出这个数据结构在每次操作前后的样子，并说出每次变化是哪几行代码做的；lifecycle：能说出主角经历了哪些状态、"
                "每次转换由谁触发。读者问的那个东西必须以它自己的样子出现在画面正中。放大任何一个实体能看到它内部怎么运转；"
                "到函数卡能对着伪代码读懂源码。\n"
                "**不要写入画布库**——服务端收尾时重新构建并入库。完成后打印 DONE。").format(
                    skill=SKILL_DIR, w=wj, work=workdir)
    if upgrade:
        cur = json.loads(hj.read_text(encoding="utf-8"))
        spec = "preview-spec.md" if (cur.get("meta") or {}).get("mode") == "preview" else "SKILL.md"
        head = ("阅读 {skill}/{spec} 与 {skill}/schema.md（尤其「证据分级」「待核实清单」「业务对象」"
                "「步卡 trace」「算法总览板」各节）。\n").format(skill=SKILL_DIR, spec=spec)
        tail = ("要补齐的层：\n- " + "\n- ".join(upgrade_gaps(cur)) + "\n"
                "直接在 {w} 上改。**事实层锁死**（服务端逐字段比对，动了整份拒收）：cards 的 id/code/"
                "file/lang/kind/layout/blocks 行段、wires 的 id/kind/from/to/route、steps 的数量与 "
                "focus/lines/wires/unfold/expand/storyline、files、regions 的 id。叙事层（文字、ev、"
                "gaps、objects、trace、overview、note 文字）可改可补；已经准确的不要为改而改。\n"
                "依据写 [文件, 行号, 符号]，跑 python3 {skill}/check_refs.py {w} <仓库根> 核到全过；"
                "python3 {skill}/validate.py {w} 清零 ERROR。不要写入画布库，合并由服务端做。"
                "完成后打印 DONE。").format(w=wj, skill=SKILL_DIR)

    def research_prompt(where: str) -> str:
        return ("阅读 {skill}/research-spec.md。你是调研方：只负责读懂代码，把事实写成 research.json；"
                "不设计画布，不考虑怎么呈现——那是下一位（呈现方）的事，他只拿你这份文件，不重读仓库。\n"
                "任务：调研仓库 {w}，回答读者的问题：{a}\n"
                "交付：{wr}。\n"
                "契约：python3 {skill}/check_research.py {wr} --repo <仓库根> 0 ERROR（WARN 逐条看）；"
                "每条结论带依据 [文件, 行号, 符号]，对着真实源码写，不凭印象；scope.default_path 必须去找实例化的地方核实；"
                "没查清的写进 open_questions，不要用猜测填空。\n"
                "完成后打印 DONE。").format(skill=SKILL_DIR, w=where, a=ask, wr=wr)

    def task_line(where: str) -> str:
        if upgrade:
            return ("任务：把已有画布「{name}」升级到最新规程。先读画布副本 {w}（它的卡/块/步就是你"
                    "全部的合法引用目标），再到仓库 {r} 里读代码核实每一条新写的说法。读者关注点：{a}\n").format(
                        name=name, w=wj, r=where, a=ask)
        if preview:
            return ("任务：为仓库 {w} 生成一张**研究型预览地图**（meta.mode:\"preview\"），"
                    "严格按 {skill}/preview-spec.md 执行：研究先行（读文档 + 每组抽查 2-3 个"
                    "核心文件），分区是逻辑组不是目录，highlights 必须核实真实存在，"
                    "3-6 条故事线路且每条 step 带 ask（深潜点单句）。读者关注点：{a}\n").format(
                        w=where, skill=SKILL_DIR, a=ask)
        if zoom:
            return "任务：为仓库 {w} 生成一张完整的缩放画布（动画场景在最上层），读者关注点：{a}\n".format(w=where, a=ask)
        return "任务：为仓库 {w} 生成一张 Code Canvas，主题/关注点：{a}\n".format(w=where, a=ask)

    if src["kind"] == "git":
        # 共享仓库缓存：同一 git_url 的任务共用一份浅克隆（大仓库一次 2G+，
        # 每单各自 clone 曾攒 21G 写爆磁盘）。任务全程只读缓存，产物写自己的
        # workdir；刷新只在无同仓任务在跑时做，防止把文件从读者脚下抽走。
        cache = repo_cache_dir(src["git_url"])
        ready = cache.parent / (cache.name + ".ready")
        g, d, rd = shlex.quote(ARGS.git_bin or "git"), shlex.quote(str(cache)), shlex.quote(str(ready))
        rev = "HEAD"   # 复用调研：取调研时钉住的那个提交，呈现方读到的才是同一份代码（取不到时闸门会重新核对依据）
        if research_from:
            try:
                sha = (json.loads((ARGS.hub / (research_from + ".research.json")).read_text(encoding="utf-8"))
                       .get("repo") or {}).get("commit", "")
                if re.match(r"^[0-9a-f]{40}$", sha):
                    rev = sha
            except (OSError, ValueError):
                pass
        if ready.exists():
            if _running_git_job(src["git_url"]):
                prep = "touch {rd}".format(rd=rd)  # 有同仓任务在跑：照用，不折腾
            else:
                prep = ("rm -f {rd}; ({g} -C {d} fetch --depth 1 origin {rev} && "
                        "{g} -C {d} reset --hard FETCH_HEAD && {g} -C {d} clean -fdx) "
                        "|| echo '[cache] 刷新失败，用旧缓存'; touch {rd}").format(g=g, d=d, rd=rd, rev=rev)
        elif _running_git_job(src["git_url"]):
            # 别的任务正在 clone 同一仓库：等它的 .ready（最多 30 分钟）
            prep = "for i in $(seq 1 900); do [ -f {rd} ] && break; sleep 2; done; [ -f {rd} ]".format(rd=rd)
        else:
            prep = "rm -rf {d}; {g} clone --depth 1 {u} {d} && touch {rd}".format(
                g=g, d=d, u=shlex.quote(src["git_url"]), rd=rd)
            if rev != "HEAD":
                prep += " && ({g} -C {d} fetch --depth 1 origin {rev} && {g} -C {d} reset --hard FETCH_HEAD || true)".format(
                    g=g, d=d, rev=rev)
        gen = gen.replace("{post}", post_pass(cache)).replace("{repo}", q(cache))
        where = "{d}（共享缓存，clone 自 {u}）".format(d=cache, u=src["git_url"])
        prompt = head + task_line(where) + tail
        if zoom:
            rprompt_f.write_text(research_prompt(where), encoding="utf-8")
        # 缓存取用失败：跳过 claude，status 记非零码，timing 只有 clone 段。
        # gen 是分号串，必须包成 {} 命令组，否则 && 只约束它第一条命令，
        # 取缓存失败后 agent 照样在错误目录开跑（存量 bug，测试抓出）
        script = ('T0=$(date +%s); {{ {prep}; }} >> {log} 2>&1 && cd {d} && {{ {gen}; }}'
                  ' || {{ rc=$?; T1=$(date +%s); '
                  'printf \'{{"clone_s": %s, "claude_s": 0}}\' "$((T1-T0))" > {tm}; '
                  'echo $rc > {st}; }}').format(
                      prep=prep, d=d, log=shlex.quote(str(log_f)), gen=gen,
                      tm=shlex.quote(str(timing_f)), st=shlex.quote(str(status_f)))
        cwd = str(ARGS.hub)
        source_desc = src["git_url"]
    elif src["kind"] == "path":
        gen = gen.replace("{post}", post_pass(src["repo"])).replace("{repo}", q(src["repo"]))
        prompt = head + task_line(src["repo"]) + tail
        if zoom:
            rprompt_f.write_text(research_prompt(src["repo"]), encoding="utf-8")
        script, cwd, source_desc = "T0=$(date +%s); " + gen, src["repo"], src["repo"]
    else:  # code：粘贴的代码片段（无仓库：不嵌上下文、不核依据，照样过 validate 才入库）
        gen = gen.replace("{post}", post_pass(None))
        src_dir = workdir / "src"
        src_dir.mkdir(exist_ok=True)
        (src_dir / "pasted.txt").write_text(src["code"], encoding="utf-8")
        prompt = head + ("任务：为 {p} 里的代码生成一张 Code Canvas（内容可能含多个文件片段，"
                         "file 字段按片段内自述或写 pasted.txt），主题/关注点：{a}\n").format(
                             p=src_dir / "pasted.txt", a=ask) + tail
        script, cwd, source_desc = "T0=$(date +%s); " + gen, str(src_dir), "粘贴代码 {} 字符".format(len(src["code"]))

    prompt_f.write_text(prompt, encoding="utf-8")
    proc = subprocess.Popen(["bash", "-c", script], cwd=cwd, start_new_session=True)
    meta = {"id": job_id, "name": name, "ask": ask, "source": source_desc,
            "mode": "upgrade" if upgrade else "zoom" if zoom else "preview" if preview else "deep", "pid": proc.pid,
            "engine": engine, "model": model or "",
            "started": time.strftime("%Y-%m-%dT%H:%M:%S")}
    if research_from:
        meta["research_from"] = research_from
    if src["kind"] == "git":
        meta["cache"] = str(cache)
    meta_f.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    return meta


LIST_CSS = """
body{margin:0;background:#f6f8fa;color:#1f2328;font:15px/1.6 -apple-system,'PingFang SC',sans-serif}
.wrap{max-width:720px;margin:0 auto;padding:24px 16px}
h1{font-size:20px;margin:0 0 2px}
.sub{color:#57606a;font-size:13px;margin-bottom:18px}
a.card{display:block;background:#ffffff;border:1px solid #d0d7de;border-radius:10px;
  padding:14px 16px;margin-bottom:10px;text-decoration:none;color:inherit;
  box-shadow:0 1px 3px rgba(31,35,40,.06);position:relative}
a.card:active{background:#f3f4f6}
.del{position:absolute;top:10px;right:10px;width:28px;height:28px;line-height:28px;
  text-align:center;border-radius:8px;color:#8c959f;font-size:14px}
.del:hover{color:#cf222e;background:rgba(207,34,46,.08)}
.t{font-weight:600}
.m{color:#57606a;font-size:12.5px;margin-top:2px}
.badge{display:inline-block;font-size:11px;border:1px solid #d0d7de;border-radius:999px;
  padding:0 8px;margin-left:8px;color:#57606a;vertical-align:1px}
.badge.diff{color:#9a6700;border-color:#bf8700}
.badge.plan{color:#1a7f37;border-color:#2da44e}
.badge.preview{color:#0969da;border-color:#0969da}
h2{font-size:15px;color:#57606a;margin:26px 0 8px}
h3.grp{font-size:13px;color:#1f2328;margin:16px 0 6px;padding-bottom:4px;
  border-bottom:1px solid #e4e8ec;font-family:ui-monospace,Menlo,monospace}
.grpn{font-size:11px;color:#8c959f;font-weight:400;margin-left:8px;
  border:1px solid #d0d7de;border-radius:999px;padding:0 7px;vertical-align:1px}
.jobscroll{max-height:300px;overflow-y:auto;border:1px solid #e4e8ec;border-radius:10px;
  padding:0 12px;background:#ffffff;overscroll-behavior:contain}
.job{font-size:13px;color:#57606a;padding:6px 0;border-bottom:1px solid #e4e8ec}
.jobscroll .job:last-child{border-bottom:0}
.job .st-waiting{color:#0969da;font-weight:600}.joberr{color:#cf222e;font-size:12.5px;margin-top:3px}.job .st-running{color:#9a6700}.job .st-done{color:#1a7f37}.job .st-failed{color:#cf222e}
.jobm{font-size:11.5px;color:#8c959f;margin-top:2px;font-family:ui-monospace,Menlo,monospace}
.job{cursor:pointer}
.jobd{margin:6px 0 2px;padding:8px 10px;background:#fbfcfd;border:1px solid #e4e8ec;border-radius:8px}
.jobd[hidden]{display:none}
.stgs{display:flex;flex-wrap:wrap;gap:6px}
.stg{font-size:11px;border:1px solid #d0d7de;border-radius:999px;padding:1px 8px;color:#8c959f}
.stg.on{color:#1a7f37;border-color:#2da44e;background:rgba(45,164,78,.06)}
.acts{font:11px/1.6 ui-monospace,Menlo,monospace;color:#57606a;margin-top:6px;word-break:break-all}
.costnote{font-size:10.5px;color:#8c959f;font-weight:400;margin-left:8px}
#gen{background:#ffffff;border:1px solid #d0d7de;border-radius:12px;padding:16px;margin-bottom:22px;
  box-shadow:0 1px 3px rgba(31,35,40,.06)}
#gen .row{display:flex;gap:14px;margin-bottom:10px;font-size:13.5px;flex-wrap:wrap}
#gen label{color:#24292f}
#gen input[type=text],#gen textarea{width:100%;box-sizing:border-box;background:#ffffff;
  color:#1f2328;border:1px solid #d0d7de;border-radius:8px;padding:9px 11px;font-size:14px;
  margin-bottom:10px;font-family:inherit}
#gen textarea{font-family:ui-monospace,Menlo,monospace;font-size:12.5px;min-height:130px;display:none}
#gen button{background:#1f883d;color:#fff;border:0;border-radius:8px;padding:10px 22px;
  font-size:14.5px;font-weight:600;width:100%}
#gen button:disabled{opacity:.5}
#gen .hintline{color:#57606a;font-size:12px;margin:-4px 0 10px}
#genmsg{font-size:13px;margin-top:8px;color:#9a6700}
"""

GEN_FORM = """
<div id=gen>
  <div class=row>
    <label><input type=radio name=kind value=git checked> git 地址</label>
    <label><input type=radio name=kind value=path> 盒子路径</label>
    <label><input type=radio name=kind value=code> 粘贴代码</label>
  </div>
  <input type=text id=g-src placeholder="https://github.com/owner/repo">
  <textarea id=g-code placeholder="粘贴一段或几个文件的代码…（可用 # file: name.py 注释行分隔）"></textarea>
  <div class=row id=ctype-row>
    <label><input type=radio name=ctype value=deep checked> 深潜画布（代码细讲）</label>
    <label><input type=radio name=ctype value=preview> 预览地图（陌生仓库的第一张图）</label>
    <label><input type=radio name=ctype value=zoom> 动画缩放图（最上层是会动的系统图，每步带代码；放大进到模块结构、函数卡、伪代码对照源码）</label>
  </div>
  <div class=row>
    <label><input type=radio name=eng value=claude checked> Claude（默认 opus-5.5）</label>
    <label><input type=radio name=eng value=codex> Codex（ChatGPT 订阅）</label>
    <input type=text id=g-model placeholder="模型 id（可选，如 gpt-5.6-sol / gpt-6-astra）"
      style="flex:1;min-width:200px;display:none;margin-bottom:0">
  </div>
  <input type=text id=g-ask placeholder="主题 / 关注点（例：讲讲调度器怎么工作）">
  <input type=text id=g-name placeholder="画布名（可选，字母数字-_.）">
  <div class=hintline>生成一张画布约 20-40 分钟，完成后出现在下面的库里；页面会自动刷新任务状态</div>
  <button id=g-go>生成画布</button>
  <div id=genmsg></div>
</div>
<script>
const $=id=>document.getElementById(id);
const srcPH={git:"https://github.com/owner/repo",path:"/home/ubuntu/…（盒子上的仓库路径）"};
document.querySelectorAll('input[name=kind]').forEach(r=>r.onchange=()=>{
  const k=document.querySelector('input[name=kind]:checked').value;
  $('g-src').style.display=k==='code'?'none':'block';
  $('g-code').style.display=k==='code'?'block':'none';
  if(k!=='code')$('g-src').placeholder=srcPH[k];
  // 粘贴片段没有"陌生仓库"可预览
  const pv=document.querySelector('input[name=ctype][value=preview]');
  pv.disabled=k==='code';document.querySelector('input[name=ctype][value=zoom]').disabled=k==='code';
  if(k==='code')document.querySelector('input[name=ctype][value=deep]').checked=true;
});
document.querySelectorAll('input[name=eng]').forEach(r=>r.onchange=()=>{
  $('g-model').style.display=document.querySelector('input[name=eng]:checked').value==='codex'?'block':'none';
});
document.querySelectorAll('input[name=ctype]').forEach(r=>r.onchange=()=>{
  const cv=document.querySelector('input[name=ctype]:checked').value;const p=cv==='preview';
  $('g-ask').placeholder=cv==='zoom'?'你的问题（例：一个请求从进来到返回，中间经过了什么）':p?'关注点（例：第一次接触，想知道推理请求怎么流过整个系统）'
    :'主题 / 关注点（例：讲讲调度器怎么工作）';
});
$('g-go').onclick=async()=>{
  const k=document.querySelector('input[name=kind]:checked').value;
  const body={ask:$('g-ask').value.trim(),name:$('g-name').value.trim()||undefined};
  if(k==='git')body.git_url=$('g-src').value.trim();
  if(k==='path')body.repo=$('g-src').value.trim();
  if(k==='code')body.code=$('g-code').value;
  if(document.querySelector('input[name=ctype]:checked').value==='preview')body.preview=true;
  if(document.querySelector('input[name=ctype]:checked').value==='zoom')body.zoom=true;
  const eng=document.querySelector('input[name=eng]:checked').value;
  if(eng!=='claude')body.engine=eng;
  if($('g-model').value.trim())body.model=$('g-model').value.trim();
  if(!body.ask){$('genmsg').textContent='主题/关注点是必填的——这张图为谁、讲什么';return;}
  $('g-go').disabled=true;$('genmsg').textContent='提交中…';
  try{
    const r=await fetch('/generate',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(body)});
    const j=await r.json();
    $('genmsg').textContent=j.ok?('任务已开始：'+j.job.id+' · '+j.job.name):('出错：'+j.error);
    if(j.ok)setTimeout(()=>location.reload(),1200);
  }catch(e){$('genmsg').textContent='请求失败：'+e}
  $('g-go').disabled=false;
};
document.addEventListener('click',async e=>{
  const d=e.target.closest('.del');
  if(!d)return;
  e.preventDefault();e.stopPropagation();
  const n=d.dataset.name;
  if(!confirm('删除画布「'+n+'」？连同问答记录一起删除，不可恢复。'))return;
  const r=await fetch('/c/'+n,{method:'DELETE'});
  const j=await r.json();
  if(j.ok)location.reload();else alert('删除失败：'+(j.error||''));
});
const fmtTok=n=>n==null?'?':(n>=1e6?(n/1e6).toFixed(1)+'M':n>=1e3?(n/1e3).toFixed(1)+'k':''+n);
function jobMetrics(x){
  if(!x.metrics&&!x.timing)return'';
  const m=x.metrics||{},t=x.timing||{};
  const dur=m.dur_s?(m.dur_s>=60?Math.floor(m.dur_s/60)+'m'+Math.round(m.dur_s%60)+'s':m.dur_s+'s'):'';
  const parts=[];
  if(dur)parts.push('⏱ '+dur+(t.clone_s?`（clone ${t.clone_s}s + claude ${Math.floor((t.claude_s||0)/60)}m${(t.claude_s||0)%60}s）`:''));
  if(m.in_tok!=null)parts.push(`↑${fmtTok(m.in_tok)} ↓${fmtTok(m.out_tok)}${m.cache_read?` ⟳${fmtTok(m.cache_read)}`:''}`);
  if(m.cost_usd)parts.push('$'+m.cost_usd+'*');
  return parts.length?`<div class=jobm>${parts.join(' · ')}</div>`:'';
}
const openJobs=new Set();
const escd=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;');
async function jobDetail(id){
  const el=document.getElementById('jd-'+id);
  if(!el)return;
  try{
    const m=await(await fetch('/jobs/'+id+'/monitor')).json();
    if(!m.ok)return;
    el.innerHTML='<div class=stgs>'+m.stages.map(s=>
        `<span class="stg${s.done?' on':''}">${s.done?'✓':'·'} ${s.t}</span>`).join('')+'</div>'
      +(m.turns?`<div class=acts>agent 第 ${m.turns} 轮${m.actions.length?'，最近动作：<br>'+m.actions.map(escd).join('<br>'):''}</div>`
                :'<div class=acts>agent 活动流尚无记录</div>');
  }catch(e){}
}
document.addEventListener('click',e=>{
  if(e.target.closest('.jobd'))return;
  const r=e.target.closest('.job');
  if(!r)return;
  const id=r.dataset.jid, d=document.getElementById('jd-'+id);
  if(!d)return;
  if(openJobs.has(id)){openJobs.delete(id);d.hidden=true;}
  else{openJobs.add(id);d.hidden=false;jobDetail(id);}
});
async function poll(){
  try{
    const j=await(await fetch('/jobs')).json();
    const el=$('jobs');
    if(el&&j.jobs.length){
      const sc=el.querySelector('.jobscroll'), keepTop=sc?sc.scrollTop:0;
      el.innerHTML='<h2>生成任务 <span class=costnote>*成本为 API 价折算参考（订阅不按量计费）· 点任务行看进度</span></h2><div class=jobscroll>'+j.jobs.map(x=>
        `<div class=job data-jid=${x.id}>${x.id} · ${x.mode==='preview'?'预览 · ':x.mode==='upgrade'?'升级 · ':''}${x.engine==='codex'?'codex'+(x.model?'('+x.model+')':'')+' · ':''}${x.name} · ${x.status==='waiting'?`<a class="jobd st-waiting" href="/jobs/${x.id}/scope">等你确认范围 →</a>`:`<span class="st-${x.status.split('(')[0]}">${x.status}</span>`} · ${(x.source||'')} · ${x.ask.slice(0,50)}${jobMetrics(x)}${x.error?`<div class=joberr>${escd(x.error)}</div>`:''}<div class=jobd id=jd-${x.id} hidden></div></div>`).join('')+'</div>';
      el.querySelector('.jobscroll').scrollTop=keepTop;
      for(const id of openJobs){
        const d=document.getElementById('jd-'+id);
        if(d){d.hidden=false;jobDetail(id);}
      }
      if(j.jobs.some(x=>x.status==='running'||x.status==='waiting'))setTimeout(poll,5000);
    }
  }catch(e){}
}
poll();
</script>
"""


def canvas_rows(paths, url_prefix="/c/", deletable=False) -> str:
    rows = []
    for p in paths:
        m = canvas_meta(p)
        badge = '<span class="badge {mode}">{mode}</span>'.format(mode=m["mode"]) if m["mode"] else ""
        delbtn = '<span class="del" data-name="{}" title="删除画布">✕</span>'.format(p.stem) if deletable else ""
        rows.append(
            '<a class="card" href="{pre}{name}/">{delbtn}<div class="t">{title}{badge}</div>'
            '<div class="m">{subtitle}{sep}{mtime}</div></a>'.format(
                pre=url_prefix, name=p.stem, delbtn=delbtn, title=m["title"], badge=badge,
                subtitle=m["subtitle"], sep=" · " if m["subtitle"] else "", mtime=m["mtime"]))
    return "".join(rows)


SCOPE_CSS = """
body{margin:0;background:#f7f6f2;color:#1f2328;font:16px/1.65 -apple-system,'PingFang SC',sans-serif}
.wrap{max-width:680px;margin:0 auto;padding:20px 16px 40px}
h1{font-size:20px;margin:0 0 4px}.q{color:#5b6470;font-size:14px;margin-bottom:16px}
.box{background:#fff;border:2px solid #d6d3c8;border-radius:14px;padding:14px 16px;margin-bottom:12px}
.box h2{font-size:13px;color:#5b6470;margin:0 0 6px;font-weight:600;letter-spacing:.04em}
.box.def{border-color:#e3a35c;background:#fdf6ec}
ul{margin:0;padding-left:20px}li{margin:3px 0}
textarea{width:100%;box-sizing:border-box;font:inherit;min-height:96px;border:2px solid #d6d3c8;border-radius:12px;padding:10px 12px}
.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}
button{font:inherit;font-weight:600;border-radius:12px;padding:11px 18px;border:2px solid #56b497;background:#56b497;color:#fff;cursor:pointer}
button.alt{background:#fff;color:#1f2328;border-color:#d6d3c8}button.no{background:#fff;color:#cf222e;border-color:#f1c0c0;margin-left:auto}
.msg{margin-top:8px;color:#5b6470;font-size:14px}.rul{color:#9a6700}
.wrap{padding-bottom:240px}
.act{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:2px solid #d6d3c8;padding:10px 16px calc(10px + env(safe-area-inset-bottom,0px))}
.act .in{max-width:680px;margin:0 auto}.act textarea{min-height:54px}
.act .row{gap:8px;flex-wrap:nowrap;margin-top:8px}.act button{padding:10px 12px;font-size:15px;white-space:nowrap}
.fold{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}
.fold.open{display:block}.more{font:inherit;font-size:13px;font-weight:400;color:#0969da;background:none;border:0;padding:4px 0 0;cursor:pointer}
.brief{font-size:17px;font-weight:600}
"""


def scope_page(job_id: str) -> str:
    """调研做完后给读者看的一页：这张图打算讲什么、不讲什么。他确认或改一句，生成才继续。"""
    jd = jobs_dir()
    esc = lambda s: str(s).replace("&", "&amp;").replace("<", "&lt;")
    try:
        meta = json.loads((jd / (job_id + ".meta.json")).read_text(encoding="utf-8"))
        r = json.loads((jd / job_id / "research.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return "<!doctype html><meta charset=utf-8><p>这个任务还没有调研结果。</p>"
    sc = r.get("scope") or {}
    waiting = (jd / job_id / "scope.wait").exists()
    li = lambda xs: "<ul>" + "".join("<li>{}</li>".format(esc(x)) for x in xs) + "</ul>" if xs else "<div class=q>（没有）</div>"
    mods = [m.get("name", "") for m in r.get("modules") or []]
    oq = [q.get("q", "") for q in r.get("open_questions") or []]
    rul = sc.get("rulings") or []
    form = ("""<div class=act><div class=in>
<textarea id=note placeholder="要改就写在这里：改讲 XX / 不要讲 XX / 我更关心 XX（不改就留空）"></textarea>
<div class=row><button id=ok>就按这个范围</button><button id=chg class=alt>按我写的改</button><button id=no class=no>取消任务</button></div>
<div class=msg id=msg></div></div></div>
<script>
document.querySelectorAll('.fold').forEach(e=>{if(e.scrollHeight>e.clientHeight+4){const b=document.createElement('button');b.className='more';b.textContent='展开全文';
  b.onclick=()=>{e.classList.toggle('open');b.textContent=e.classList.contains('open')?'收起':'展开全文'};e.after(b)}});
const send=async(decision,note)=>{const m=document.getElementById('msg');m.textContent='提交中…';
  const r=await(await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({decision,note})})).json();
  m.textContent=r.ok?(decision==='cancel'?'已取消。':note?'收到。调研方正在按你的话改，改完会再请你看一眼（几分钟后刷新本页）。':'已确认，开始生成画布。'):('没提交成功：'+r.error);
  if(r.ok)document.querySelectorAll('button').forEach(b=>b.disabled=true)};
const note=()=>document.getElementById('note').value.trim();
document.getElementById('ok').onclick=()=>send('ok','');
document.getElementById('chg').onclick=()=>note()?send('ok',note()):(document.getElementById('msg').textContent='先写下要怎么改。');
document.getElementById('no').onclick=()=>confirm('取消这个生成任务？')&&send('cancel','');
</script>""" if waiting else
            "<div class=box><div class=q>{}</div></div>".format(
                "范围已经确认。" if sc.get("confirmed") else "这个任务现在不在等你确认（调研方可能正在按你的话修改，稍后刷新）。"))
    return ("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
            "<title>确认范围 · {name}</title><style>{css}</style><div class=wrap>"
            "<h1>这张图打算这样讲，对吗？</h1><div class=q>你问的是：{ask}</div>"
            "{brief}"
            "<div class=box><h2>讲什么</h2><div class=fold>{covers}</div></div>"
            "<div class='box def'><h2>线上默认实际运行的是什么</h2><div class=fold>{default}</div></div>"
            "<div class=box><h2>不讲什么</h2>{notc}</div>"
            "<div class=box><h2>主角和讲法</h2>{prot}<div class=q>{shape}</div></div>"
            "<div class=box><h2>会出现的部件</h2>{mods}</div>"
            "<div class=box><h2>调研没查清的事（画布不会把它们当事实写）</h2>{oq}</div>"
            "{rul}{warn}{form}</div>").format(
                name=esc(meta.get("name", "")), css=SCOPE_CSS, ask=esc(meta.get("ask", "")),
                brief=("<div class=box><h2>一句话</h2><div class=brief>{}</div></div>".format(esc(sc["brief"]))) if sc.get("brief") else "",
                covers=esc(sc.get("covers", "")), default=esc(sc.get("default_path", "")), notc=li(sc.get("not_covered") or []),
                prot=esc((r.get("protagonist") or {}).get("what", "")),
                shape=esc("{} · {}".format((r.get("shape") or {}).get("kind", ""), (r.get("shape") or {}).get("why", ""))),
                mods=esc(" · ".join(mods)), oq=li(oq),
                rul=("<div class=box><h2>你之前的裁决</h2>" + li(rul) + "</div>") if rul else "",
                warn=("<div class='box def'>{}</div>".format(esc(sc["revision_failed"]))) if sc.get("revision_failed") else "",
                form=form)


def render_list_page() -> str:
    lib = list_canvases()
    ex = list_examples()
    lib_html = ("<h2>画布库</h2>" + lib_sections(lib)) if lib else \
        "<h2>画布库</h2><div class='m'>还没有生成过画布——在上面喂一段代码试试</div>"
    ex_html = ("<h2>示例（质量基准，非产物）</h2>" + canvas_rows(ex)) if ex else ""
    return ("<!doctype html><meta charset=utf-8>"
            "<meta name=viewport content='width=device-width,initial-scale=1'>"
            "<title>Canvas Hub</title><style>{css}</style><div class=wrap>"
            "<h1>Canvas Hub</h1><div class=sub>喂一个 repo / 一段代码，生成可问答的 2D 画布</div>"
            "{form}<div id=jobs></div>{lib}{ex}</div>").format(
                css=LIST_CSS, form=GEN_FORM, lib=lib_html, ex=ex_html)


# ---------- HTTP ----------

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write("[serve] " + fmt % args + "\n")

    def _json(self, code: int, obj: dict) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _html(self, body_bytes) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body_bytes)))
        self.end_headers()
        self.wfile.write(body_bytes)

    def _canvas_path(self):
        """/c/<name>/... → (html_path, rest) 或 None。name 白名单校验；库优先，其次示例。"""
        m = re.match(r"^/c/([^/]+)(/.*)?$", self.path)
        if not m or not NAME_RE.match(m.group(1)):
            return None
        for base in (ARGS.hub, ARGS.hub / "examples"):
            p = base / (m.group(1) + ".html")
            if p.exists():
                return (p, m.group(2) or "")
        return None

    def do_GET(self):
        if ARGS.hub:
            if self.path.rstrip("/") in ("", "/index.html"):
                return self._html(render_list_page().encode("utf-8"))
            ms = re.match(r"^/jobs/(j[0-9-]+)/scope$", self.path)
            if ms:
                return self._html(scope_page(ms.group(1)).encode("utf-8"))
            mm = re.match(r"^/jobs/(j[0-9-]+)/monitor$", self.path)
            if mm:
                mon = job_monitor(mm.group(1))
                return self._json(200, mon) if mon else self._json(404, {"ok": False, "error": "no such job"})
            if self.path.startswith("/jobs"):
                return self._json(200, {"ok": True, "jobs": list_jobs()})
            if self.path.startswith("/__alive"):
                return self._json(200, {"ok": True, "hub": True, "cli": ARGS.cli})
            hit = self._canvas_path()
            if hit:
                html_path, rest = hit
                if rest == "":  # /c/<name> → 补斜杠，保证页面内相对路径成立
                    self.send_response(301)
                    self.send_header("Location", self.path + "/")
                    self.end_headers()
                    return
                if rest == "/":
                    maybe_rerender(html_path)
                    return self._html(html_path.read_bytes())
                if rest.startswith("/download"):
                    maybe_rerender(html_path)
                    body = html_path.read_bytes()
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Disposition",
                                     'attachment; filename="{}"'.format(html_path.name))
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    return self.wfile.write(body)
                if rest.startswith("/__alive"):
                    return self._json(200, {"ok": True, "html": html_path.name, "cli": ARGS.cli})
                if rest.startswith("/src"):
                    sf = html_path.with_name(html_path.stem + ".src.json")
                    if sf.exists():
                        try:
                            return self._json(200, json.loads(sf.read_text(encoding="utf-8")))
                        except Exception:
                            pass
                    return self._json(404, {"ok": False, "error": "无来源记录"})
            return self._json(404, {"ok": False, "error": "not found"})
        # 单画布模式
        if self.path.rstrip("/") in ("", "/index.html") or self.path == "/":
            return self._html(ARGS.html.read_bytes())
        if self.path.startswith("/__alive"):
            return self._json(200, {"ok": True, "html": ARGS.html.name, "cli": ARGS.cli})
        self._json(404, {"ok": False, "error": "not found"})

    def _read_body(self) -> dict:
        n = int(self.headers.get("Content-Length", 0))
        return json.loads(self.rfile.read(n).decode("utf-8"))

    def do_POST(self):
        if ARGS.hub:
            ms = re.match(r"^/jobs/(j[0-9-]+)/scope$", self.path)
            if ms:   # 读者对范围的决定：写进工作目录，scope_gate.py 等的就是它
                work = jobs_dir() / ms.group(1)
                try:
                    req = self._read_body()
                except Exception as e:
                    return self._json(400, {"ok": False, "error": "bad request: {}".format(e)})
                if req.get("decision") not in ("ok", "cancel"):
                    return self._json(400, {"ok": False, "error": "decision 只能是 ok 或 cancel"})
                if not (work / "scope.wait").exists():
                    return self._json(409, {"ok": False, "error": "这个任务现在不在等确认"})
                tmp = work / "scope.decision.tmp"
                tmp.write_text(json.dumps({"decision": req["decision"], "note": str(req.get("note") or "")[:2000]},
                                          ensure_ascii=False), encoding="utf-8")
                tmp.replace(work / "scope.decision")
                return self._json(200, {"ok": True})
            hit = self._canvas_path()
            if hit and hit[1].startswith("/ask"):
                return self._ask(hit[0])
            if hit and hit[1].startswith("/run"):
                return self._run_snippet()
            if hit and hit[1].startswith("/unpatch"):
                try:
                    pid = self._read_body().get("patch_id")
                except Exception:
                    return self._json(400, {"ok": False, "error": "bad request"})
                return self._json(200, undo_patch(hit[0], pid))
            if hit and hit[1].startswith("/upgrade"):
                # 把已有画布升级到最新规程：来源沿用 sidecar，事实层由 merge_upgrade 锁死
                html_path = hit[0]
                if html_path.parent != ARGS.hub or not html_path.with_suffix(".json").exists():
                    return self._json(400, {"ok": False, "error": "只有画布库里带 JSON 的画布能升级"})
                sf = html_path.with_name(html_path.stem + ".src.json")
                try:
                    rec = json.loads(sf.read_text(encoding="utf-8"))
                    req = self._read_body()
                except Exception:
                    return self._json(400, {"ok": False, "error": "本画布没有代码来源记录（粘贴代码无法补装）"})
                src = {"kind": "git", "git_url": rec["git_url"]} if rec.get("git_url") else {"kind": "path", "repo": rec.get("repo", "")}
                if src["kind"] == "path" and not Path(src["repo"]).is_dir():
                    return self._json(400, {"ok": False, "error": "来源目录已不存在"})
                engine = (req.get("engine") or "claude").strip()
                model = (req.get("model") or "").strip()
                if engine not in ("claude", "codex") or (model and not re.match(r"^[A-Za-z0-9._-]{1,64}$", model)):
                    return self._json(400, {"ok": False, "error": "engine/model 不合法"})
                auth = auth_check(engine, ARGS.cli_bin, ARGS.codex_bin)
                if auth:
                    return self._json(503, {"ok": False, "error": auth, "auth": False})
                with SPAWN_LOCK:
                    job = spawn_generate(src, (req.get("ask") or "升级到最新规程").strip(), html_path.stem,
                                         False, engine, model, upgrade=True)
                return self._json(200, {"ok": True, "job": job})
            if self.path.startswith("/generate"):
                try:
                    req = self._read_body()
                    ask = (req.get("ask") or "").strip()
                except Exception as e:
                    return self._json(400, {"ok": False, "error": "bad request: {}".format(e)})
                if not ask:
                    return self._json(400, {"ok": False, "error": "ask（主题/关注点）是必填的"})
                # 三选一确定代码来源
                if req.get("git_url"):
                    u = req["git_url"].strip()
                    if not re.match(r"^https?://\S+$", u):
                        return self._json(400, {"ok": False, "error": "git_url 只接受 http(s) 地址"})
                    src = {"kind": "git", "git_url": u}
                    default = re.sub(r"\.git$", "", u.rstrip("/").rsplit("/", 1)[-1])
                elif req.get("repo"):
                    r = req["repo"].strip()
                    if not Path(r).is_dir():
                        return self._json(400, {"ok": False, "error": "盒子上不存在目录 {}".format(r)})
                    src = {"kind": "path", "repo": r}
                    default = Path(r).name
                elif req.get("code"):
                    if not req["code"].strip():
                        return self._json(400, {"ok": False, "error": "code 是空的"})
                    src = {"kind": "code", "code": req["code"]}
                    default = time.strftime("pasted-%m%d-%H%M")
                else:
                    return self._json(400, {"ok": False, "error": "git_url / repo / code 三选一"})
                preview = bool(req.get("preview"))
                zoom = bool(req.get("zoom"))
                if zoom and src["kind"] == "code":
                    return self._json(400, {"ok": False, "error": "动画缩放图需要 git 地址或盒子路径（要从仓库读代码）"})
                if zoom and not req.get("name"):
                    default += "-flow"
                if preview and src["kind"] == "code":
                    return self._json(400, {"ok": False,
                                            "error": "粘贴片段没有\"陌生仓库\"可预览——预览地图需要 git 地址或盒子路径"})
                if preview and not req.get("name"):
                    default += "-map"
                name = req.get("name") or default
                if not NAME_RE.match(name):
                    return self._json(400, {"ok": False, "error": "name 只允许 [A-Za-z0-9._-]"})
                engine = (req.get("engine") or "claude").strip()
                if engine not in ("claude", "codex"):
                    return self._json(400, {"ok": False, "error": "engine 只支持 claude / codex"})
                model = (req.get("model") or "").strip()
                if model and not re.match(r"^[A-Za-z0-9._-]{1,64}$", model):
                    return self._json(400, {"ok": False, "error": "model 只允许 [A-Za-z0-9._-]"})
                research_from = (req.get("research_from") or "").strip()
                if research_from and not (zoom and NAME_RE.match(research_from)
                                          and (ARGS.hub / (research_from + ".research.json")).exists()):
                    return self._json(400, {"ok": False, "error": "research_from：只有缩放图能复用调研，且画布库里要有 {}.research.json".format(research_from)})
                auth = auth_check(engine, ARGS.cli_bin, ARGS.codex_bin)
                if auth:
                    return self._json(503, {"ok": False, "error": auth, "auth": False})
                with SPAWN_LOCK:  # 缓存取用模式的判定+meta 落盘要原子，防同仓并发单互踩
                    job = spawn_generate(src, ask, name, preview and not zoom, engine, model, zoom=zoom,
                                         research_from=research_from, confirm_scope=req.get("confirm_scope") is not False)
                return self._json(200, {"ok": True, "job": job})
            return self._json(404, {"ok": False, "error": "not found"})
        if self.path.startswith("/ask"):
            return self._ask(ARGS.html)
        if self.path.startswith("/run"):
            return self._run_snippet()
        if self.path.startswith("/unpatch"):
            try:
                pid = self._read_body().get("patch_id")
            except Exception:
                return self._json(400, {"ok": False, "error": "bad request"})
            return self._json(200, undo_patch(ARGS.html, pid))
        self._json(404, {"ok": False, "error": "not found"})

    def do_DELETE(self):
        """DELETE /c/<name> —— 删除库里的画布（html+json+qa sidecar）。
        examples/ 是质量基准，不可删。"""
        if not ARGS.hub:
            return self._json(404, {"ok": False, "error": "not found"})
        m = re.match(r"^/c/([^/]+)/?$", self.path)
        if not m or not NAME_RE.match(m.group(1)):
            return self._json(404, {"ok": False, "error": "not found"})
        p = ARGS.hub / (m.group(1) + ".html")
        if not p.exists():
            if (ARGS.hub / "examples" / (m.group(1) + ".html")).exists():
                return self._json(403, {"ok": False, "error": "示例画布是质量基准，不可删除"})
            return self._json(404, {"ok": False, "error": "画布不存在"})
        removed = []
        for f in (p, p.with_suffix(".json"), p.with_suffix(".src.json"), p.with_suffix(".research.json"),
                  p.with_suffix(".findings.json"), p.with_suffix(".findings2.json"), p.with_suffix(".findings3.json"),
                  p.with_suffix(".review.json"),
                  p.with_suffix(p.suffix + ".qa.json")):
            if f.exists():
                f.unlink()
                removed.append(f.name)
        self._json(200, {"ok": True, "removed": removed})

    def _run_snippet(self):
        """块沙盘：跑自包含 python 片段（harness + 用户输入替换后的完整脚本）。
        隔离解释器 -I、8s 超时、输出截断。只在 tailscale/localhost 网内可达。"""
        try:
            req = self._read_body()
            code = req["code"]
        except Exception as e:
            return self._json(400, {"ok": False, "error": "bad request: {}".format(e)})
        if req.get("lang", "py") != "py":
            return self._json(400, {"ok": False, "error": "沙盘 v1 只支持 python"})
        if not isinstance(code, str) or len(code) > 65536:
            return self._json(400, {"ok": False, "error": "code 缺失或超长"})
        t0 = time.time()
        try:
            r = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True,
                               text=True, timeout=8, cwd="/tmp")
        except subprocess.TimeoutExpired:
            return self._json(200, {"ok": False, "error": "运行超时（8s）——沙盘应当小而确定"})
        return self._json(200, {"ok": r.returncode == 0, "out": r.stdout[-10000:],
                                "err": (r.stderr or "")[-2000:], "exit": r.returncode,
                                "ms": int((time.time() - t0) * 1000)})

    def _ask(self, html_path: Path):
        try:
            req = self._read_body()
            prompt = req["prompt"]
        except Exception as e:
            return self._json(400, {"ok": False, "error": "bad request: {}".format(e)})
        repo = ARGS.repo if ARGS.repo else (canvas_repo(html_path) if ARGS.hub else None)
        result = run_cli(research_preamble(repo) + prompt, cwd=repo)
        if result.get("ok"):
            result["researched"] = bool(repo)
            # 回答里可携带画布补丁：show 类回给页面即时执行；持久类过 validate 写回
            m = PATCH_RE.search(result["answer"])
            if m and req.get("kind") != "rewrite":
                result["answer"] = PATCH_RE.sub("", result["answer"]).strip()
                try:
                    ops = json.loads(m.group(1))
                    ops = ops.get("ops", []) if isinstance(ops, dict) else ops
                except ValueError:
                    ops, result["patch_error"] = [], "canvas-patch 不是合法 JSON"
                show = [o for o in ops if o.get("op") == "show"]
                persist_ops = [o for o in ops if o.get("op") != "show"]
                if show:
                    result["show"] = show[0]
                if persist_ops:
                    pr = apply_patch(html_path, persist_ops)
                    if pr.get("ok"):
                        result["patched"] = pr
                    else:
                        result["patch_error"] = pr.get("error")
            rec = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S"), "card": req.get("card"),
                   "block": req.get("block"), "question": req.get("question"),
                   "answer": result["answer"]}
            if result.get("metrics"):
                rec["metrics"] = result["metrics"]
            if result.get("patched"):
                rec["patch"] = result["patched"]
            persist(html_path, rec)
        self._json(200, result)


def main() -> None:
    global ARGS
    p = argparse.ArgumentParser()
    p.add_argument("html", type=Path, nargs="?", help="单画布模式：canvas.html")
    p.add_argument("--hub", type=Path, default=None, help="hub 模式：画布库目录")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8340)
    p.add_argument("--cli", choices=["claude", "codex"], default="claude")
    p.add_argument("--model", default=None)
    p.add_argument("--repo", type=Path, default=None, help="问答 CLI 子进程的工作目录")
    p.add_argument("--cli-bin", default=None, help="CLI 可执行文件路径覆盖（调试用）")
    p.add_argument("--codex-bin", default=None, help="codex 可执行文件路径覆盖（调试用）")
    p.add_argument("--git-bin", default=None, help="git 可执行文件路径覆盖（测试桩用）")
    p.add_argument("--repos-dir", type=Path, default=None,
                   help="共享仓库缓存目录（默认 <hub>/.repos；盒子指到 /mnt/data 大盘）")
    ARGS = p.parse_args()
    if not ARGS.hub and not ARGS.html:
        sys.exit("要么给 canvas.html（单画布），要么 --hub <目录>")
    if ARGS.hub:
        if not ARGS.hub.is_dir():
            sys.exit("{} 不是目录".format(ARGS.hub))
        ARGS.hub = ARGS.hub.resolve()
    elif not ARGS.html.exists():
        sys.exit("{} 不存在——先用 render.py 渲染".format(ARGS.html))
    if not ARGS.cli_bin and not shutil.which(ARGS.cli):
        sys.exit("{} 不在 PATH 上".format(ARGS.cli))
    what = "hub {}".format(ARGS.hub) if ARGS.hub else str(ARGS.html)
    if ARGS.hub:
        if ARGS.repos_dir:
            ARGS.repos_dir = ARGS.repos_dir.resolve()
        swept = sweep_repo_cache()
        if swept:
            print("[serve] 清扫了 {} 个 30 天没用过的仓库缓存".format(swept))
    print("serving {} at http://{}:{}/  (cli: {})".format(what, ARGS.host, ARGS.port, ARGS.cli))
    ThreadingHTTPServer((ARGS.host, ARGS.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
