#!/usr/bin/env python3
"""Build a zoom canvas: spec JSON (+ repo) -> self-contained HTML.

Usage: python3 build_zoom.py zoom.json --repo /path/to/repo [--out zoom.html] [--check]

The spec references code by file + line ranges; this script reads the repo, fills
cards[].code with the real lines (dedented, tabs expanded, ⋯ between ranges),
validates every cross-reference, and injects the data into template/zoom.html.
Exit code 1 if any ERROR. See zoom-spec.md for the format.
"""
import argparse, itertools, json, math, operator, re, sys
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
TEMPLATE = HERE / "template" / "zoom.html"
PRIMS = {"loop", "pipeline", "dispatch", "pool", "statemachine", "flow", "tree", "layers", "grid", "structs"}
SHAPES = {"queue", "list", "stack", "map", "set", "pool", "ring", "tree", "array", "lock", "flag", "scalar"}
KINDS = {"thread", "queue", "component", "store", "external", "loop", "api", "state"}
CH_KINDS = {"flow", "call", "queue", "return", "async", "control", "data", "error"}


class Report:
    def __init__(self):
        self.err, self.warn = [], []

    def e(self, m): self.err.append(m)
    def w(self, m): self.warn.append(m)


def card_ranges(c):
    if c.get("ranges"):
        return [tuple(r) for r in c["ranges"]]
    if c.get("lines"):
        return [tuple(c["lines"])]
    return []


def fill_code(spec, repo, R):
    cache = {}
    for c in spec.get("cards", []):
        cid = c.get("id", "?")
        f = c.get("file")
        rs = card_ranges(c)
        if not f or not rs:
            R.e(f"card {cid}: needs file and lines/ranges")
            continue
        p = (repo / f) if repo else None
        if p is None or not p.is_file():
            if c.get("code"):
                continue
            R.e(f"card {cid}: file not found: {f}")
            continue
        if f not in cache:
            cache[f] = p.read_text(encoding="utf-8", errors="replace").split("\n")
        src = cache[f]
        out = []
        for i, (a, b) in enumerate(rs):
            if a < 1 or b > len(src) or a > b:
                R.e(f"card {cid}: range {a}-{b} outside {f} (1-{len(src)})")
                continue
            if i:
                out.append([0, "⋯"])
            out += [[n, src[n - 1].replace("\t", "    ").rstrip()] for n in range(a, b + 1)]
        body = [t for n, t in out if n and t.strip()]
        ind = min((len(t) - len(t.lstrip()) for t in body), default=0)
        c["code"] = [[n, t[ind:] if n else t] for n, t in out]
        total = sum(1 for n, _ in c["code"] if n)
        if total > 90:
            R.e(f"card {cid}: {total} lines (max 90) — split it or use ranges to elide")
        elif total > 70:
            R.w(f"card {cid}: {total} lines — long; consider eliding")
        wide = sum(1 for n, t in c["code"] if len(t) > 130)
        if wide:
            R.w(f"card {cid}: {wide} lines >130 cols get truncated")
        # signature sanity: the function/class name in the title should appear in the code
        nm = c.get("name") or re.sub(r"\(.*$", "", str(c.get("title", ""))).split(".")[-1].split("::")[-1].strip()
        if nm and len(nm) > 2 and not any(nm in t for _, t in c["code"]):
            R.w(f"card {cid}: name '{nm}' not found in its lines {rs} — wrong range?")


def validate(spec, R):
    meta = spec.get("meta") or {}
    if meta.get("mode") != "zoom":
        R.w("meta.mode should be 'zoom'")
    j = meta.get("judgment")
    if not j:
        R.w("meta.judgment missing (scope/shape/protagonist/parts/cut)")
    mods = spec.get("modules") or []
    if len(spec.get("cards") or []) > 30 and not any(m.get("scene") for m in mods):   # a module with its own scene is a chapter: counted below
        R.w("{} cards — the budget is 10–30; drop a side branch or split the canvas in two".format(len(spec["cards"])))
    if not mods:
        R.e("no modules")
    ids = [m.get("id") for m in mods]
    for d in {i for i in ids if ids.count(i) > 1}:
        R.e(f"duplicate module id {d}")
    MOD = {m.get("id"): m for m in mods}
    cards = {c.get("id"): c for c in spec.get("cards") or []}
    used = {}

    def use(cid, where):
        for x in (cid if isinstance(cid, list) else [cid]):
            if x not in cards:
                R.e(f"{where}: card '{x}' not defined")
            elif x in used:
                R.e(f"card '{x}' attached twice ({used[x]} and {where})")
            else:
                used[x] = where

    boxes = []
    lay = spec.get("layout") or {}
    CW, RH, G = lay.get("colw", 330), lay.get("rowh", 260), lay.get("gap", 44)
    for m in mods:
        mid = m.get("id")
        if m.get("kind") and m["kind"] not in KINDS:
            R.w(f"module {mid}: unknown kind {m['kind']}")
        pos = m.get("pos")
        if not (isinstance(pos, list) and len(pos) == 2):
            R.e(f"module {mid}: pos [col,row] required")
            continue
        own = m.get("scene")
        ext = m.get("kind") == "external" or not (m.get("anatomy") or own)
        sw, sh = m.get("span") or ([.55, .5] if ext else [1, 1])
        boxes.append((mid, pos[0] * CW, pos[1] * RH, sw * CW - G, sh * RH - G))
        if len(str(m.get("title", ""))) > 26:
            R.w(f"module {mid}: title long ({len(m['title'])} chars)")
        if len(str(m.get("oneliner", ""))) > 44 and not ext:
            R.w(f"module {mid}: oneliner >44 chars gets cut at L0")
        if m.get("card"):
            use(m["card"], f"module {mid}")
        A = m.get("anatomy")
        if own:   # a module shows one thing when it is opened: its own animated scene, whose entities hold the cards, or an anatomy
            if A or m.get("card") or m.get("kind") == "external":
                R.e(f"module {mid}: has a scene of its own, so no anatomy, no card and not external; hang the cards on the scene's entities")
            if not spec.get("scene"):
                R.e(f"module {mid}: has a scene of its own, but the canvas has no scene.json to zoom in from")
            hung = [x for e in own.get("entities") or [] if e.get("card") for x in (e["card"] if isinstance(e["card"], list) else [e["card"]])]
            if len(hung) > 8:
                R.w(f"module {mid}: {len(hung)} cards in its scene — one scene explains itself with 8 or fewer")
            for e in own.get("entities") or []:
                if e.get("card"):
                    use(e["card"], f"{mid}/{e.get('id')}")
            continue
        if not A:
            continue
        if A.get("primitive") not in PRIMS:
            R.e(f"module {mid}: anatomy.primitive must be one of {sorted(PRIMS)}")
        its = A.get("items") or []
        anchors = {"center"} if A.get("center") else set()
        for it in its:
            if not it.get("id") or not it.get("label"):
                R.e(f"module {mid}: item needs id+label: {it}")
            anchors.add(it.get("id"))
            if len(str(it.get("label", ""))) > 22:
                R.w(f"module {mid}/{it.get('id')}: label long")
            if it.get("card"):
                use(it["card"], f"{mid}/{it['id']}")
        if A.get("center") and A["center"].get("card"):
            if A.get("primitive") not in ("loop", "dispatch", "pool"):
                R.w(f"module {mid}: center only drawn for loop/dispatch/pool")
            use(A["center"]["card"], f"{mid}/center")
        for f in A.get("fields") or []:
            anchors.add(f.get("name"))
            if f.get("shape") and f["shape"] not in SHAPES:
                R.w(f"module {mid}: field {f.get('name')} unknown shape {f['shape']}")
            if f.get("card"):
                use(f["card"], f"{mid}/field {f.get('name')}")
        for e in A.get("edges") or []:
            a, b = (e[0], e[1]) if isinstance(e, list) else (e.get("from"), e.get("to"))
            if a not in anchors or b not in anchors:
                R.e(f"module {mid}: edge {a}->{b} references unknown item/field")
        n = len(its)
        if A.get("primitive") == "loop" and n > 9:
            R.w(f"module {mid}: loop with {n} stations is crowded (≤8)")
        if n > 12:
            R.w(f"module {mid}: {n} items — consider a sub-split")
        if not its and not A.get("fields"):
            R.e(f"module {mid}: anatomy has no items or fields")
    for i in range(len(boxes)):
        for k in range(i + 1, len(boxes)):
            a, b = boxes[i], boxes[k]
            if a[1] < b[1] + b[3] and b[1] < a[1] + a[3] and a[2] < b[2] + b[4] and b[2] < a[2] + a[4]:
                R.e(f"modules {a[0]} and {b[0]} overlap — fix pos/span")
    for c in spec.get("channels") or []:
        if c.get("from") not in MOD or c.get("to") not in MOD:
            R.e(f"channel {c.get('from')}->{c.get('to')}: unknown module")
        if c.get("kind") and c["kind"] not in CH_KINDS:
            R.w(f"channel {c.get('from')}->{c.get('to')}: unknown kind {c['kind']}")
        if len(str(c.get("label", ""))) > 24:
            R.w(f"channel {c.get('from')}->{c.get('to')}: label long")
    for g in spec.get("groups") or []:
        for x in g.get("modules") or []:
            if x not in MOD:
                R.e(f"group {g.get('title')}: unknown module {x}")
    for cid, c in cards.items():
        if cid not in used:
            R.e(f"card '{cid}' not attached to any module/item/field (unreachable)")
        else:
            c["module_hint"] = used[cid]
        lines = {n for n, _ in c.get("code") or [] if n}
        if lines:
            covered = set()
            for bk in c.get("blocks") or []:
                a, b = (bk[0], bk[1]) if isinstance(bk, list) else bk["lines"]
                if a not in lines or b not in lines:
                    R.e(f"card {cid}: block {a}-{b} not inside card lines")
                covered |= {n for n in lines if a <= n <= b}
            if not c.get("blocks"):
                R.e(f"card {cid}: no blocks (summaries are the function level)")
            elif len(covered) < .6 * len(lines):
                R.w(f"card {cid}: blocks cover {len(covered)}/{len(lines)} lines")
        # ---- pseudo-code: steps + omitted must cover every code line of the card ----
        steps = c.get("steps")
        if steps is not None:
            SK = {"step", "decision", "loop", "write", "wait", "return", "call"}
            txt = {n: t for n, t in c.get("code") or [] if n}
            cov = set()
            if not (3 <= len(steps) <= 26):
                R.w(f"card {cid}: {len(steps)} pseudo-code steps (aim 4-20)")
            last = 0
            for i, st in enumerate(steps):
                sw = f"card {cid} step {i + 1}"
                if not str(st.get("title") or "").strip():
                    R.e(f"{sw}: title missing")
                elif len(st["title"]) > 64:
                    R.w(f"{sw}: title {len(st['title'])} chars (max ~56): {st['title']}")
                elif re.search(r"[\u4e00-\u9fff]", st["title"] + str(st.get("note") or "")):
                    R.w(f"{sw}: pseudo-code is written in English: {st['title']}")
                if st.get("kind") and st["kind"] not in SK:
                    R.e(f"{sw}: kind must be one of {sorted(SK)}")
                if st.get("call") and st["call"] not in cards:
                    R.e(f"{sw}: call '{st['call']}' is not a card id")
                sl = st.get("lines")
                if not (isinstance(sl, list) and len(sl) == 2 and sl[0] <= sl[1]):
                    R.e(f"{sw}: lines [a,b] required"); continue
                if sl[0] not in txt or sl[1] not in txt:
                    R.e(f"{sw}: lines {sl} not inside the card's lines"); continue
                if sl[0] < last:
                    R.w(f"{sw}: lines {sl} go backwards (steps should follow the source order)")
                last = sl[0]
                cov |= set(range(sl[0], sl[1] + 1))
            for o in c.get("omitted") or []:
                if not (isinstance(o, list) and len(o) >= 3 and str(o[2]).strip()):
                    R.e(f"card {cid}: omitted entries are [from, to, reason]"); continue
                cov |= set(range(o[0], o[1] + 1))
            def is_code(t):
                t = t.strip()
                return bool(t) and not t.startswith(("#", "//", "/*", "*", '"""', "'''")) and bool(re.search(r"[A-Za-z0-9]", t))
            missing = [n for n in sorted(txt) if is_code(txt[n]) and n not in cov]
            if missing:
                runs, a0 = [], None
                for n in missing:
                    if a0 is None: a0 = b0 = n
                    elif n == b0 + 1: b0 = n
                    else: runs.append((a0, b0)); a0 = b0 = n
                runs.append((a0, b0))
                R.e(f"card {cid}: {len(missing)} code lines not covered by any step or omitted: " + ", ".join(f"{x}" if x == y else f"{x}-{y}" for x, y in runs))
    stories = spec.get("stories") or ([spec["story"]] if spec.get("story") else [])
    if not stories and not spec.get("scene") and not spec.get("_has_scene"):
        R.w("no story — a protagonist walk is what ties the levels together")
    for s in stories:
        for i, st in enumerate(s.get("steps") or []):
            at = st.get("at") or {}
            where = f"story '{s.get('title', '')}' step {i + 1}"
            if not st.get("text"):
                R.e(f"{where}: text missing")
            if "card" in at:
                c = cards.get(at["card"])
                if not c:
                    R.e(f"{where}: unknown card {at['card']}")
                    continue
                lines = {n for n, _ in c.get("code") or [] if n}
                for key in ("line", "line2"):
                    if key in at and lines and at[key] not in lines:
                        R.e(f"{where}: {key} {at[key]} not in card {at['card']}")
            elif "item" in at:
                m, _, it = str(at["item"]).partition("/")
                A = (MOD.get(m) or {}).get("anatomy") or {}
                names = {x.get("id") for x in A.get("items") or []} | {x.get("name") for x in A.get("fields") or []} | ({"center"} if A.get("center") else set())
                if it not in names:
                    R.e(f"{where}: unknown item {at['item']}")
            elif "module" in at:
                if at["module"] not in MOD:
                    R.e(f"{where}: unknown module {at['module']}")
            else:
                R.e(f"{where}: at needs card/item/module")


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def cell_index(e, at):
    """A cell of an array as a flat index: at is that index, or [row, col]. None when there is no such cell."""
    cols, rows = e.get("cols") or 0, e.get("rowsN") or 0
    if isinstance(at, list):
        ok = len(at) == 2 and all(type(v) is int for v in at) and 0 <= at[0] < rows and 0 <= at[1] < cols
        return at[0] * cols + at[1] if ok else None
    return at if type(at) is int and 0 <= at < cols * rows else None


def place_ok(e, at):
    """A place on an array (a cell), a ring (a position), a record (an offset) or a log (a value on its axis)."""
    if e.get("type") == "array":
        return cell_index(e, at) is not None
    if e.get("type") == "ring":
        return type(at) is int and 0 <= at < e["slots"]
    if e.get("type") == "record":
        return is_num(at) and 0 <= at <= sum(f["size"] for f in e["fields"])
    return bool(e.get("range")) and is_num(at) and e["range"][0] <= at <= e["range"][1]


# waiting and synchronising: op -> the entity type (or types) it works on (None: it works on a future, which is an item)
WAIT_OPS = {"acquire": "lock", "release": "lock", "wait": "bell", "ring": "bell", "reset": ("bell", "gate"),
            "await": None, "then": None, "resolve": None, "reject": None,
            "send": "channel", "recv": "channel", "close": "channel",
            "arm": "timer", "tick": "timer", "fire": "timer", "cancel": "timer"}
WAIT_KINDS = {"lock": ("mutex", "rw", "spin"), "bell": ("cond", "event", "latch"), "channel": ("chan", "pipe", "net"), "timer": ("once", "every")}
WAIT_MIN = {"lock": (160, 92), "bell": (130, 80), "channel": (210, 60), "timer": (100, 100)}   # smaller, and the plates or the dial no longer fit


def as_list(v):
    return v if isinstance(v, (list, tuple)) else [v]


def is_count(v, low):
    return type(v) is int and v >= low


def check_waiting_tool(e, E, R):
    """The fields of a lock, a bell, a channel or a timer."""
    typ, kind = e.get("type"), e.get("kind")
    if typ not in WAIT_KINDS:
        return
    name = f"scene entity {e['id']}: {typ}"
    if kind is not None and kind not in WAIT_KINDS[typ]:
        R.e(f"{name} kind must be one of {list(WAIT_KINDS[typ])}, got {kind}")
    w, h = WAIT_MIN[typ]
    if is_num(e.get("w")) and is_num(e.get("h")) and (e["w"] < w or e["h"] < h):
        R.e(f"{name} needs at least {w} x {h}, got {e['w']} x {e['h']}")
    if "permits" in e and (typ != "lock" or kind not in (None, "mutex") or not is_count(e["permits"], 1)):
        R.e(f"{name}: permits is a whole number >= 1 on a mutex")
    if typ == "bell" and ((kind == "latch") != ("count" in e) or not is_count(e.get("count", 1), 1)):
        R.e(f"{name}: a latch, and only a latch, has a count >= 1")
    if typ == "channel":
        if not is_count(e.get("cap", 0), 0):
            R.e(f"{name}: cap must be a whole number >= 0 (0 = no buffer)")
        for k in ("from", "to"):
            ends = as_list(e.get(k))
            if not ends or any(not isinstance(i, str) or E.get(i, {}).get("type") not in ("thread", "external") for i in ends):
                R.e(f"{name}: {k} must name a thread or an external (or a list of them), got {e.get(k)}")


class Waits:
    """Who holds, who waits and who is woken. The scene only says "W2 goes for the lock"; whether it gets it follows
    from the state here. The page plays the same rules in sceneCore of template/zoom.html: change both together."""

    def __init__(self, E, items, alive):
        self.E, self.items, self.alive = E, items, alive
        self.ent, self.fut, self.hand = {}, {}, {}   # hand: item -> the entity it is in
        self.asleep = {}                             # thread -> what it waits for
        self.says = {}                               # item -> its fields right now: as declared, and what set has changed since
        self.borrows = {}                            # item -> [{"who", "mut"}] in the order they came: it cannot go anywhere until all are given back
        for i, e in E.items():
            x = self.ent[i] = {"state": e.get("state") or "idle", "on": e.get("on") or ""}
            x.update({"lock": {"held": [], "waitq": []},
                      "bell": {"waitq": [], "rung": False, "left": e.get("count") if e.get("kind") == "latch" else None},
                      "channel": {"buf": [], "sendq": [], "recvq": [], "closed": False},
                      "timer": {"armed": False, "left": 0, "for": "", "fired": 0}}.get(e.get("type"), {}))

    def name(self, i):
        return self.E.get(i, {}).get("title") or self.items.get(i, {}).get("label") or i   # a call has nothing but its id

    def is_thread(self, who):
        return self.E.get(who, {}).get("type") == "thread"

    def nobody(self, op, who):
        """What is wrong with who, if it cannot be somebody who does things."""
        if who in self.E and who in self.items:
            return [f"who {who} is both an entity and an item; rename one"]
        if not (who in self.alive or self.E.get(who, {}).get("type") in ("thread", "external")):
            return [f"{op} needs who: a thread, an external or an item that exists at this point, got {who}"]
        return []

    def stuck(self, i, op):
        """Why an item cannot be taken from where it is: somebody still borrows it."""
        L = self.borrows.get(i)
        return [f"{i} is still borrowed by {', '.join(q['who'] for q in L)}; it cannot {op} until they give it back"] if L else []

    def block(self, who, on):
        if self.is_thread(who):
            self.asleep[who] = self.name(on)
            self.ent[who].update(state="blocked", on=self.name(on))

    def wake(self, who):
        if self.is_thread(who):
            self.asleep.pop(who, None)
            self.ent[who].update(state="run", on="")

    def leave(self, o):
        """An item is about to be somewhere else, or nowhere."""
        i, op, out = o["item"], o["op"], []
        for cid, x in self.ent.items():
            if i in x.get("buf", []) or i in [q["item"] for q in x.get("sendq", [])]:
                out.append(f"{i} is in channel {cid}; it can only leave through recv")
        if op == "gone":
            waiters = self.fut.pop(i, {}).get("waiters")
            if waiters:
                out.append(f"future {i} is gone while {', '.join(waiters)} still await it")
            for eid, x in self.ent.items():
                if i in [q["who"] for k in ("held", "waitq", "pins") for q in x.get(k, [])]:
                    out.append(f"{i} is gone while it still holds or waits for {eid}")
            for fid, f in self.fut.items():
                if i in f["waiters"]:
                    out.append(f"{i} is gone while it still awaits {fid}")
            self.hand.pop(i, None)
            self.says.pop(i, None)
            self.borrows.pop(i, None)
            for k in self.borrows:                                 # what it had borrowed is given back
                self.borrows[k] = [q for q in self.borrows[k] if q["who"] != i]
        return out

    def arrive(self, o, loc):
        """spawn / move put an item somewhere."""
        i = o.get("item")
        if o["op"] == "spawn":
            self.says[i] = {**self.items.get(i, {}), **self.says.get(i, {})}
        if self.items.get(i, {}).get("kind") == "future":
            self.fut.setdefault(i, {"s": "wait", "v": "", "waiters": [], "then": []})
        if not (isinstance(loc, list) and loc and loc[0] in self.E):
            return []
        self.hand[i] = loc[0]
        x = self.ent[loc[0]]
        if "buf" not in x:
            return []
        if o["op"] != "spawn":
            return [f"an item enters channel {loc[0]} through send, not {o['op']}"]
        if x["closed"] or x["recvq"] or len(x["buf"]) >= (self.E[loc[0]].get("cap") or 0):
            return [f"channel {loc[0]} has no free place to spawn {i} in (or somebody waits to receive: use send)"]
        x["buf"].append(i)
        return []

    def apply(self, o):
        """One op. Returns what is wrong with it (and then changes nothing)."""
        op, typ = o["op"], WAIT_OPS[o["op"]]
        if typ:
            e = self.E.get(o.get("ent"))
            if e is None:
                return [] if "ent" in o else [f"{op} needs ent"]   # an unknown entity is reported by the caller
            if e.get("type") not in as_list(typ):
                return [f"{op} needs ent to be {typ if isinstance(typ, str) else ' or '.join(typ)}, and {o['ent']} is a {e.get('type')}"]
            x, ent = self.ent[o["ent"]], o["ent"]
        else:
            if self.items.get(o.get("item"), {}).get("kind") != "future":
                return [f"{op} needs item to be a future, and {o.get('item')} is not one"]
            if o["item"] not in self.fut:
                return []                                          # not spawned: reported by the caller
            x, ent = self.fut[o["item"]], o["item"]
        who = o.get("who")
        if op in ("send", "recv"):
            ends = as_list(e.get("from" if op == "send" else "to"))
            if who is None and isinstance(e.get("from" if op == "send" else "to"), list):
                return [f"{op} on {ent} needs who: one of {ends}"]
            who = ends[0] if who is None else who
            if who not in ends:
                return [f"{who} is not at the {'sending' if op == 'send' else 'receiving'} end of {ent} {ends}"]
        if op in ("acquire", "release", "wait", "await", "send", "recv"):
            bad = self.nobody(op, who)
            if bad:
                return bad
            if any(who == (q["who"] if isinstance(q, dict) else q) for k in ("waitq", "sendq", "recvq", "waiters") for q in x.get(k, [])):
                return [f"{who} already waits for {ent}"]
        if op == "release" and who not in [q["who"] for q in x["held"]]:
            return [f"{who} does not hold {ent}, so it cannot release it"]
        if op == "acquire" and who in [q["who"] for q in x["held"]]:
            return [f"{who} already holds {ent}"]
        if op in ("acquire", "release", "wait", "await", "send", "recv") and who in self.asleep:
            return [f"{who} is blocked on {self.asleep[who]}; it cannot {op} until it is let go"]
        return getattr(self, "do_" + op.replace("await", "await_"))(o, x, ent, who) or []

    # lock
    def lock_open(self, ent, x, mode):
        if self.E[ent].get("kind") != "rw":
            return len(x["held"]) < self.E[ent].get("permits", 1)
        return not x["held"] if mode == "w" else all(q["mode"] != "w" for q in x["held"])

    def do_acquire(self, o, x, ent, who):
        mode = o.get("mode")
        if (mode in ("r", "w")) != (self.E[ent].get("kind") == "rw") or mode not in (None, "r", "w"):
            return [f"acquire on {ent}: mode is r or w on a rw lock, and only there; got {mode}"]
        if not x["waitq"] and self.lock_open(ent, x, mode):
            x["held"].append({"who": who, "mode": mode})
            self.wake(who)
        else:
            x["waitq"].append({"who": who, "mode": mode})
            self.block(who, ent)

    def do_release(self, o, x, ent, who):
        x["held"] = [q for q in x["held"] if q["who"] != who]
        while x["waitq"] and self.lock_open(ent, x, x["waitq"][0]["mode"]):
            x["held"].append(x["waitq"].pop(0))
            self.wake(x["held"][-1]["who"])

    # bell
    def do_wait(self, o, x, ent, who):
        if x["rung"] or x["left"] == 0:
            self.wake(who)
        else:
            x["waitq"].append({"who": who})
            self.block(who, ent)

    def do_ring(self, o, x, ent, who):
        kind = self.E[ent].get("kind") or "cond"
        if "all" in o and kind != "cond":
            return [f"ring on {ent}: all is for a cond; {'an' if kind == 'event' else 'a'} {kind} always wakes everybody"]
        if x["left"] == 0:
            return [f"latch {ent} is already at 0"]
        n = len(x["waitq"])
        if kind == "event":
            x["rung"] = True
        elif kind == "latch":
            x["left"] -= 1
            n = 0 if x["left"] else n
        elif not o.get("all"):
            n = 1
        woken, x["waitq"] = x["waitq"][:n], x["waitq"][n:]
        for q in woken:
            self.wake(q["who"])

    def do_reset(self, o, x, ent, who):
        if self.E[ent].get("kind") != "event":
            return [f"reset is for an event, and {ent} is a {self.E[ent].get('kind') or 'cond'}"]
        x["rung"] = False

    # future
    def do_await_(self, o, x, ent, who):
        if x["s"] == "wait":
            x["waiters"].append(who)
            self.block(who, ent)
        else:
            self.wake(who)

    def do_then(self, o, x, ent, who):
        if not str(o.get("label") or "").strip():
            return ["then needs a label"]
        if x["s"] == "wait":
            x["then"].append(o["label"])

    def settle(self, o, x, ent, s):
        if x["s"] != "wait":
            return [f"future {ent} already has its {'value' if x['s'] == 'ok' else 'failure'}; it cannot {o['op']} again"]
        if not str(o.get("v", "")).strip():
            return [f"{o['op']} needs v: the {'value' if s == 'ok' else 'reason'} to show"]
        for w in x["waiters"]:
            self.wake(w)
        x.update(s=s, v=o["v"], waiters=[], then=[])

    def do_resolve(self, o, x, ent, who):
        return self.settle(o, x, ent, "ok")

    def do_reject(self, o, x, ent, who):
        return self.settle(o, x, ent, "err")

    # channel
    def do_send(self, o, x, ent, who):
        i = o.get("item")
        if i not in self.alive:
            return [] if "item" in o else ["send needs an item"]
        if x["closed"]:
            return [f"channel {ent} is closed; nothing can be sent"]
        if any(i in y.get("buf", []) or i in [q["item"] for q in y.get("sendq", [])] for y in self.ent.values()):
            return []                                              # still in a channel: reported by leave()
        if x["recvq"]:
            r = x["recvq"].pop(0)["who"]
            self.hand[i] = r
            self.wake(r)
            self.wake(who)
            return
        self.hand[i] = ent
        if len(x["buf"]) < (self.E[ent].get("cap") or 0):
            x["buf"].append(i)
            self.wake(who)
        else:
            x["sendq"].append({"who": who, "item": i})
            self.block(who, ent)

    def do_recv(self, o, x, ent, who):
        if x["closed"] and not x["buf"]:
            return [f"channel {ent} is closed and empty; nothing will ever arrive"]
        for i in x["buf"][:1] + [q["item"] for q in x["sendq"][:1]]:   # the one taken out, and the one that moves up from the entrance
            if self.stuck(i, "move"):
                return self.stuck(i, "move")
        if x["sendq"]:                                             # the freed place goes to the sender who has waited longest
            q = x["sendq"].pop(0)
            x["buf"].append(q["item"])
            self.wake(q["who"])
        if x["buf"]:
            self.hand[x["buf"].pop(0)] = who
            self.wake(who)
        else:
            x["recvq"].append({"who": who})
            self.block(who, ent)

    def do_close(self, o, x, ent, who):
        if x["closed"]:
            return [f"channel {ent} is already closed"]
        if x["sendq"]:
            return [f"channel {ent} cannot close while {', '.join(q['who'] for q in x['sendq'])} still waits to send"]
        x["closed"] = True
        for q in x["recvq"]:
            self.wake(q["who"])
        x["recvq"] = []

    # timer
    def do_arm(self, o, x, ent, who):
        if not str(o.get("for") or "").strip():
            return ["arm needs for: how long, as text"]
        x.update(armed=True, left=1, **{"for": o["for"]})

    def not_armed(self, o, x, ent):
        return [] if x["armed"] else [f"timer {ent} is not armed; it cannot {o['op']}"]

    def do_tick(self, o, x, ent, who):
        left = o.get("left")
        bad = self.not_armed(o, x, ent)
        if not bad and not (is_num(left) and 0 <= left <= x["left"]):
            bad = [f"tick needs left between 0 and what is left now ({x['left']}), got {left}"]
        if not bad:
            x["left"] = left
        return bad

    def do_fire(self, o, x, ent, who):
        bad = self.not_armed(o, x, ent)
        if not bad:
            every = self.E[ent].get("kind") == "every"
            x.update(armed=every, left=1 if every else 0, fired=x["fired"] + 1)
        return bad

    def do_cancel(self, o, x, ent, who):
        bad = self.not_armed(o, x, ent)
        if not bad:
            x.update(armed=False, left=0)
        return bad


# time, gates and versions: op -> the entity type it works on (reset, shared with the bell, is in WAIT_OPS)
RECORD_OPS = {"fill": "timeline", "unfill": "timeline", "now": "timeline", "msg": "timeline", "check": "gate", "vote": "gate",
              "fork": "version", "edit": "version", "swap": "version", "pin": "version", "unpin": "version", "drop": "version"}
CMP = {"<": operator.lt, "<=": operator.le, "==": operator.eq, "!=": operator.ne, ">=": operator.ge, ">": operator.gt}


def has_text(v):
    return isinstance(v, (str, int, float)) and bool(str(v).strip())


def parts(e, p):
    """A place on a timeline, a column or [column, part], as [first part, one past the last]. None when there is no such place."""
    n, cols = e.get("split", 1), e.get("cols")
    c, k = p if isinstance(p, list) and len(p) == 2 else (p, None)
    if type(c) is not int or not 1 <= c <= cols:
        return None
    if k is None:
        return (c - 1) * n, c * n
    return ((c - 1) * n + k - 1, (c - 1) * n + k) if type(k) is int and 1 <= k <= n else None


def check_record_tool(e, R):
    """The fields of a timeline, a gate or a version. False when it is too broken to replay."""
    typ, before = e.get("type"), len(R.err)
    name = f"scene entity {e['id']}: {typ}"

    def rows(key, need):
        L = e.get(key)
        ok = isinstance(L, list) and L and all(isinstance(q, dict) and all(has_text(q.get(k)) for k in need) for q in L)
        if not ok or len({q["id"] for q in L}) < len(L):
            R.e(f"{name} needs {key}: a list of {{{', '.join(need)}}}, each with its own id")
            return []
        return L

    low = None
    if typ == "timeline":
        lanes = rows("lanes", ("id", "label"))
        if not is_count(e.get("cols"), 1) or not is_count(e.get("split", 1), 1):
            R.e(f"{name}: cols (and split, when given) must be a whole number >= 1")
        elif "colLabels" in e and len(as_list(e["colLabels"])) != e["cols"]:
            R.e(f"{name}: colLabels has {len(as_list(e['colLabels']))} labels for {e['cols']}")
        else:
            low = (120 + 24 * e["cols"] * e.get("split", 1), 20 + 40 * len(lanes))
    elif typ == "gate":
        if ("rules" in e) == ("votes" in e):
            R.e(f"{name} needs either rules or votes, and not both")
        elif "votes" in e:
            v = e["votes"] if isinstance(e["votes"], dict) else {}
            if not is_count(v.get("of"), 1) or not is_count(v.get("need"), 1) or v["need"] > v["of"]:
                R.e(f"{name}: votes needs of and need, whole numbers with 1 <= need <= of")
            low = (200, 100)
        else:
            rules = rows("rules", ("id", "a", "cmp", "b"))
            for q in rules:
                if q["cmp"] not in CMP:
                    R.e(f"{name}: rule {q['id']}: cmp must be one of {list(CMP)}, got {q['cmp']}")
            low = (220, max(90, 56 + 26 * len(rules)))
    elif typ == "version":
        vs = rows("versions", ("id", "label"))
        if vs and e.get("current") not in [v["id"] for v in vs]:
            R.e(f"{name}: current must name one of the versions, got {e.get('current')}")
        low = (200, 130)
    sound = len(R.err) == before
    if low and is_num(e.get("w")) and is_num(e.get("h")) and (e["w"] < low[0] or e["h"] < low[1]):
        R.e(f"{name} needs at least {low[0]} x {low[1]}, got {e['w']} x {e['h']}")
    return sound


class Records:
    """What happened when (timeline), what may pass (gate), what is current and who still looks at the old one (version).
    The scene gives the numbers; whether they pass follows here. Same rules as in sceneCore of template/zoom.html: change both together."""

    def __init__(self, waits):
        self.w, self.E = waits, waits.E
        for i, e in self.E.items():
            waits.ent[i].update({"timeline": {"now": 0, "blocks": {}, "msgs": {}},
                                 "gate": {"res": {}, "votes": [], "verdict": "wait"},
                                 "version": {"vs": {v.get("id"): dict(v, s="cur" if v.get("id") == e.get("current") else "old")
                                                    for v in e.get("versions") or [] if isinstance(v, dict)}, "pins": []}}.get(e.get("type"), {}))

    def apply(self, o):
        """One op. Returns what is wrong with it (and then changes nothing)."""
        op, ent = o["op"], o.get("ent")
        e = self.E.get(ent)
        if e is None:
            return [] if "ent" in o else [f"{op} needs ent"]       # an unknown entity is reported by the caller
        typ = RECORD_OPS.get(op, "gate")
        if e.get("type") != typ:
            return [f"{op} needs ent to be {typ}, and {ent} is a {e.get('type')}"]
        if op in ("vote", "pin", "unpin") or (op == "fill" and "who" in o):
            bad = self.w.nobody(op, o.get("who"))
            if bad:
                return bad
        return getattr(self, "do_" + op)(o, self.w.ent[ent], e) or []

    # timeline
    def do_fill(self, o, x, e):
        if not has_text(o.get("id")):
            return ["fill needs an id"]
        b = dict(x["blocks"].get(o["id"]) or {}, **o)
        if b.get("lane") not in [q["id"] for q in e["lanes"]]:
            return [f"fill {o['id']}: {o['ent']} has no lane {b.get('lane')}"]
        if not has_text(b.get("label")):
            return [f"fill {o['id']} needs a label"]
        a, z = parts(e, b.get("col")), parts(e, b.get("to", b.get("col")))
        if a is None or z is None:
            return [f"fill {o['id']}: {b.get('col')} to {b.get('to', b.get('col'))} is outside the {e['cols']} columns of {o['ent']}"]
        if z[1] <= a[0]:
            return [f"fill {o['id']}: to {b['to']} is before col {b['col']}"]
        for i, q in x["blocks"].items():
            if i != o["id"] and q["lane"] == b["lane"] and q["span"][0] < z[1] and a[0] < q["span"][1]:
                return [f"fill {o['id']} overlaps {i} on lane {b['lane']}"]
        x["blocks"][o["id"]] = dict(b, span=(a[0], z[1]))

    def do_unfill(self, o, x, e):
        if x["blocks"].pop(o.get("id"), None) is None:
            return [f"unfill: {o['ent']} has no block {o.get('id')}"]

    def do_now(self, o, x, e):
        if type(o.get("col")) is not int or parts(e, o["col"]) is None:
            return [f"now: {o.get('col')} is outside the {e['cols']} columns of {o['ent']}"]
        if o["col"] < x["now"]:
            return [f"now only moves forward: it is at {x['now']}, and cannot go back to {o['col']}"]
        x["now"] = o["col"]

    def do_msg(self, o, x, e):
        if not has_text(o.get("id")):
            return ["msg needs an id"]
        if o.get("off"):
            return [] if x["msgs"].pop(o["id"], None) else [f"msg {o['id']} is not on {o['ent']}"]
        m, mid = dict(x["msgs"].get(o["id"]) or {}, **o), {}
        for k in ("from", "to"):
            at = m.get(k)
            if not (isinstance(at, list) and len(at) == 2 and at[0] in [q["id"] for q in e["lanes"]]):
                return [f"msg {o['id']}: {k} must be [lane, column] with a lane of {o['ent']}, got {at}"]
            if parts(e, at[1]) is None:
                return [f"msg {o['id']}: {k} {at[1]} is outside the {e['cols']} columns of {o['ent']}"]
            mid[k] = sum(parts(e, at[1]))
        if m["from"][0] == m["to"][0]:
            return [f"msg {o['id']} starts and ends on the same lane {m['to'][0]}"]
        if mid["to"] < mid["from"]:
            return [f"msg {o['id']} arrives before it is sent: {m['from'][1]} -> {m['to'][1]}"]
        x["msgs"][o["id"]] = m

    # gate
    def verdict(self, x, e):
        if "votes" in e:
            yes = sum(v["yes"] for v in x["votes"])
            left = e["votes"]["of"] - len(x["votes"])
            return "open" if yes >= e["votes"]["need"] else "shut" if yes + left < e["votes"]["need"] else "wait"
        got = [x["res"][q["id"]]["ok"] for q in e["rules"] if q["id"] in x["res"]]
        return "shut" if not all(got) else "open" if len(got) == len(e["rules"]) else "wait"

    def do_check(self, o, x, e):
        if "rules" not in e:
            return [f"check needs a gate with rules, and {o['ent']} counts votes"]
        if "rule" not in o and len(e["rules"]) > 1:
            return [f"check on {o['ent']} needs rule: one of {[q['id'] for q in e['rules']]}"]
        q = next((q for q in e["rules"] if q["id"] == o.get("rule", q["id"])), None)
        if q is None:
            return [f"check: {o['ent']} has no rule {o['rule']}"]
        a, b = o.get("a"), o.get("b")
        if q["cmp"] in ("==", "!="):
            if not all(is_num(v) or (isinstance(v, str) and v.strip()) for v in (a, b)):
                return [f"check {q['id']}: a and b must be numbers or texts, got {a} and {b}"]
        elif not (is_num(a) and is_num(b)):
            return [f"check {q['id']}: both sides of {q['cmp']} must be numbers, got {a} and {b}"]
        ok = CMP[q["cmp"]](a, b)
        if "expect" in o and o["expect"] is not ok:
            return [f"check {q['id']}: {a} {q['cmp']} {b} is {ok}, and the scene expects {o['expect']}"]
        x["res"][q["id"]] = {"a": a, "b": b, "ok": ok}
        x["verdict"] = self.verdict(x, e)

    def do_vote(self, o, x, e):
        if "votes" not in e:
            return [f"vote needs a gate with votes, and {o['ent']} has rules"]
        if not isinstance(o.get("yes"), bool):
            return ["vote needs yes: true or false"]
        if o["who"] in [v["who"] for v in x["votes"]]:
            return [f"{o['who']} already voted on {o['ent']}"]
        if len(x["votes"]) == e["votes"]["of"]:
            return [f"all {e['votes']['of']} votes on {o['ent']} are in"]
        x["votes"].append({"who": o["who"], "yes": o["yes"]})
        x["verdict"] = self.verdict(x, e)

    def do_reset(self, o, x, e):
        x.update(res={}, votes=[], verdict="wait")

    # version
    def missing(self, o, x, key="id"):
        return [] if o.get(key) in x["vs"] else [f"{o['op']}: {o['ent']} has no version {o.get(key)}"]

    def do_fork(self, o, x, e):
        if not has_text(o.get("id")) or not has_text(o.get("label")):
            return ["fork needs id and label"]
        if o["id"] in x["vs"]:
            return [f"fork: {o['ent']} already has a version {o['id']}"]
        bad = self.missing(o, x, "from")
        if not bad:
            x["vs"][o["id"]] = {"id": o["id"], "label": o["label"], "note": o.get("note"), "s": "new"}
        return bad

    def do_edit(self, o, x, e):
        bad = self.missing(o, x)
        if bad:
            return bad
        v, new = x["vs"][o["id"]], {k: o[k] for k in ("label", "note") if k in o}
        if v["s"] != "new":
            return [f"edit: version {o['id']} {'is current' if v['s'] == 'cur' else 'has been current'} and does not change any more; fork a new one"]
        if not new or not has_text(new.get("label", v["label"])):
            return ["edit needs a label or a note"]
        v.update(new)

    def do_swap(self, o, x, e):
        bad = self.missing(o, x, "to")
        if not bad:
            for v in x["vs"].values():
                v["s"] = "cur" if v["id"] == o["to"] else "old" if v["s"] == "cur" else v["s"]
        return bad

    def do_pin(self, o, x, e):
        bad, pin = self.missing(o, x), {"id": o.get("id"), "who": o["who"]}
        if not bad and pin in x["pins"]:
            bad = [f"{o['who']} already pins {o['id']}"]
        if not bad:
            x["pins"].append(pin)
        return bad

    def do_unpin(self, o, x, e):
        pin = {"id": o.get("id"), "who": o["who"]}
        if pin not in x["pins"]:
            return self.missing(o, x) or [f"{o['who']} does not pin {o['id']}"]
        x["pins"].remove(pin)

    def do_drop(self, o, x, e):
        bad, pins = self.missing(o, x), [q["who"] for q in x["pins"] if q["id"] == o.get("id")]
        if not bad and x["vs"][o["id"]]["s"] == "cur":
            bad = [f"drop: version {o['id']} is current"]
        if not bad and pins:
            bad = [f"drop: version {o['id']} is still pinned by {', '.join(pins)}"]
        if not bad:
            del x["vs"][o["id"]]
        return bad


# linked structures and the heap: op -> the entity types it works on (node, shared with the tree, is handled in replay_scene)
STRUCT_OPS = {"insert": ("list", "skiplist", "hashtable"), "remove": ("list", "skiplist", "heap", "hashtable", "buckets"), "find": ("skiplist", "hashtable", "ring", "graph"),
              "tofront": ("list",), "push": ("heap",), "pop": ("heap",), "rekey": ("heap",), "rehash": ("hashtable",)}
STRUCT_MIN = {"list": (200, 110), "skiplist": (200, 140), "heap": (260, 210), "hashtable": (230, 100)}   # smaller, and keys and values can no longer be read
HEAP_MAX = 15


def is_id(v):
    return isinstance(v, str) and bool(v.strip())


def struct_room(e, n):
    """What is wrong with the size of a skip list with n nodes, or of a hash table with n buckets."""
    if e["type"] == "skiplist" and is_num(e.get("w")) and e["w"] < 44 + 28 * (n + 2):
        return [f"{e['id']} is too narrow for {n} nodes: it needs w >= {44 + 28 * (n + 2)}"]
    if e["type"] == "hashtable" and is_num(e.get("h")) and e["h"] < 76 + 18 * n:
        return [f"{e['id']} is too low for {n} buckets: it needs h >= {76 + 18 * n}"]
    return []


def check_struct_tool(e, R):
    """The fields of a list, a skip list, a heap or a hash table. False when it is too broken to replay."""
    typ, before = e.get("type"), len(R.err)
    if typ not in STRUCT_MIN:
        return True
    name = f"scene entity {e['id']}: {typ}"
    key, L = {"heap": "items", "hashtable": "entries"}.get(typ, "nodes"), None
    L = e.get(key, [] if typ == "hashtable" else None)
    ident = "key" if typ == "hashtable" else "id"
    if not isinstance(L, list) or not all(isinstance(q, dict) and is_id(q.get(ident)) for q in L):
        R.e(f"{name} needs {key}: what it starts with, each with its {ident} (a text); [] when empty")
        return False
    if len({q[ident] for q in L}) < len(L):
        R.e(f"{name}: two {key} have the same {ident}")
    n = 0
    if typ == "list":
        if not all(has_text(q.get("label")) for q in L):
            R.e(f"{name}: every node needs a label")
        if not isinstance(e.get("double", False), bool):
            R.e(f"{name}: double is true or false")
    elif typ == "skiplist":
        n = len(L)
        if not is_count(e.get("levels"), 1):
            R.e(f"{name} needs levels, a whole number >= 1")
        elif not all(is_num(q.get("key")) and is_count(q.get("h"), 1) and q["h"] <= e["levels"] for q in L):
            R.e(f"{name}: every node needs a key (a number) and h, from 1 to levels")
        elif any(p["key"] >= q["key"] for p, q in zip(L, L[1:])):
            R.e(f"{name}: nodes must be sorted by key, without repeats")
    elif typ == "heap":
        if e.get("kind", "min") not in ("min", "max"):
            R.e(f"{name} kind must be min or max, got {e['kind']}")
        elif not all(is_num(q.get("key")) for q in L):
            R.e(f"{name}: every item needs a key, a number")
        elif len(L) > HEAP_MAX:
            R.e(f"{name} holds at most {HEAP_MAX} items, got {len(L)}")
        else:
            for i in range(1, len(L)):
                if Structs.before(e, L, i, (i - 1) // 2):
                    R.e(f"{name}: items are not a heap: {L[i]['id']} ({L[i]['key']}) belongs above its parent {L[(i - 1) // 2]['id']} ({L[(i - 1) // 2]['key']})")
    else:
        n = e.get("buckets")
        if not is_count(n, 1):
            R.e(f"{name} needs buckets, a whole number >= 1")
        if e.get("scheme", "chain") not in ("chain", "probe"):
            R.e(f"{name}: scheme must be chain or probe, got {e['scheme']}")
        if not all(has_text(q.get("value")) and is_count(q.get("hash"), 0) for q in L):
            R.e(f"{name}: every entry needs a value and a hash (a whole number >= 0)")
        if is_count(n, 1) and e.get("scheme") == "probe" and len(L) > n:
            R.e(f"{name}: {len(L)} entries do not fit in {n} slots")
    sound = len(R.err) == before
    if sound:
        for m in struct_room(e, n):
            R.e(f"scene entity {m}")
    w, h = STRUCT_MIN[typ]
    if is_num(e.get("w")) and is_num(e.get("h")) and (e["w"] < w or e["h"] < h):
        R.e(f"{name} needs at least {w} x {h}, got {e['w']} x {e['h']}")
    return sound


def text_units(s):
    return sum(1 if ord(c) > 255 else .6 for c in str(s))


class Structs:
    """Where a key lands, which way a search goes and who sifts up or down. The scene only says "put in a key of 2".
    Same rules as in sceneCore of template/zoom.html (these four tools): change both together."""

    def __init__(self, waits, ops):
        self.E, self.ent, self.hashes = waits.E, waits.ent, {}   # hashes: (table, key) -> the hash it was given
        self.ops = ops                                           # every op of the scene: a list's nodes are as wide as the longest text any of them ever shows
        for i, e in self.E.items():
            typ, x = e.get("type"), self.ent[i]
            if typ in ("list", "skiplist"):
                x["nodes"] = [dict(n) for n in e.get("nodes") or []]
            if typ == "heap":
                x.update(items=[dict(q) for q in e.get("items") or []], swaps=[])
            if typ == "hashtable":
                x.update(buckets=e["buckets"], entries=[], slots=[None] * e["buckets"] if e.get("scheme") == "probe" else None)
                for q in e.get("entries") or []:
                    self.hashtable(dict(q, op="insert", ent=i), x, e)
            if typ in ("skiplist", "hashtable"):
                x["found"] = None

    def list_room(self, e, n):
        """What is wrong with the size of a list with n nodes: they stand in rows, and a row that does not fit would cover another (listBox in zoom.html)."""
        if not is_num(e.get("w")) or not is_num(e.get("h")):
            return []
        said = list(e["nodes"]) + [o["set"] if isinstance(o.get("set"), dict) else o for o in self.ops if o.get("ent") == e["id"] and o.get("op") in ("insert", "node")]
        wide = max([0] + [max(text_units(q.get("label") or "") * 13, text_units(q.get("note") or "") * 10.5) for q in said]) + 16
        wide = max(48, min(wide, 130, e["w"] - 56))
        rows = -(-n // max(1, int((e["w"] - 22) // (wide + 34))))
        need = (66 if e.get("sub") else 50) + 74 * rows - 14
        return [f"{e['id']} is too low for {n} nodes in {rows} rows: it needs h >= {need} (or more width)"] if e["h"] < need else []

    def names(self, ent):
        """The elements a pointer can be on right now."""
        x, e = self.ent[ent], self.E[ent]
        if e.get("type") == "record":                              # the fields, and what is inside the one that is unfolded
            return [f["id"] for f in e["fields"]] + [f["id"] + "." + q["id"] for f in e["fields"] if f["id"] == x["open"] for q in f["fields"]]
        if "entries" in x:
            return [q["key"] for q in x["entries"]]
        return [q["id"] for k in ("nodes", "items", "recs", "frames") for q in x.get(k, [])]

    def apply(self, o):
        """One op. Returns what is wrong with it (and then changes nothing)."""
        op, ent = o["op"], o.get("ent")
        e = self.E.get(ent)
        if e is None:
            return [] if "ent" in o else [f"{op} needs ent"]       # an unknown entity is reported by the caller
        typ = e.get("type")
        if op != "node" and typ not in STRUCT_OPS[op]:
            return [f"{op} needs ent to be {' or '.join(STRUCT_OPS[op])}, and {ent} is a {typ}"]
        x = self.ent[ent]
        ident = "key" if typ == "hashtable" else "id"
        if op not in ("find", "pop", "rehash"):
            there = o.get(ident) in self.names(ent)
            if not is_id(o.get(ident)):
                return [f"{op} needs {ident}, a text"]
            if op in ("insert", "push") and there and typ != "hashtable":
                return [f"{op}: {ent} already has {o['id']}"]
            if op not in ("insert", "push") and not there:
                return [f"{op}: {ent} has no {o[ident]}"]
        bad = getattr(self, typ)(o, x, e)
        if not bad and "found" in x and op != "find":
            x["found"] = None
        return bad or []

    def list(self, o, x, e):
        op, L = o["op"], x["nodes"]
        i = next((i for i, n in enumerate(L) if n["id"] == o["id"]), None)
        if op == "insert":
            if ("after" in o) == ("at" in o) or o.get("at", "head") not in ("head", "tail"):
                return ["insert into a list needs either after (a node) or at (head / tail)"]
            if not has_text(o.get("label")):
                return ["insert into a list needs a label"]
            if "after" in o and o["after"] not in [n["id"] for n in L]:
                return [f"insert: {o['ent']} has no {o['after']} to come after"]
            at = [n["id"] for n in L].index(o["after"]) + 1 if "after" in o else 0 if o["at"] == "head" else len(L)
            room = self.list_room(e, len(L) + 1)
            if room:
                return room
            L.insert(at, {k: o[k] for k in ("id", "label", "note", "color") if k in o})
        elif op == "remove":
            del L[i]
        elif op == "tofront":
            L.insert(0, L.pop(i))
        else:
            new = o.get("set")
            if not isinstance(new, dict) or not new or not set(new) <= {"label", "note", "color"}:
                return [f"node on a list needs set, with label / note / color only; got {new}"]
            if not has_text(new.get("label", L[i]["label"])):
                return ["node: label cannot be empty"]
            L[i].update(new)

    def skiplist(self, o, x, e):
        op, L = o["op"], x["nodes"]
        if op == "find" and o.get("off"):
            x["found"] = None
            return
        if op != "remove" and not is_num(o.get("key")):
            return [f"{op} on a skip list needs key, a number"]
        if op == "insert":
            if o["key"] in [n["key"] for n in L]:
                return [f"insert: {o['ent']} already has key {o['key']}"]
            if not is_count(o.get("h"), 1) or o["h"] > e["levels"]:
                return [f"insert: h must be a whole number from 1 to {e['levels']}, got {o.get('h')}"]
            room = struct_room(e, len(L) + 1)
            if room:
                return room
            L.insert(sum(n["key"] < o["key"] for n in L), {k: o[k] for k in ("id", "key", "h", "label") if k in o})
        elif op == "remove":
            L[:] = [n for n in L if n["id"] != o["id"]]
        else:
            at, lv = -1, e["levels"]
            path = [[None, lv]]                                    # None = the head tower. Right while the next key is not past it, else down
            while True:
                nx = next((i for i in range(at + 1, len(L)) if L[i]["h"] >= lv), None)
                if nx is not None and L[nx]["key"] <= o["key"]:
                    at = nx
                elif lv > 1:
                    lv -= 1
                else:
                    break
                path.append([None if at < 0 else L[at]["id"], lv])
            return self.found(o, x, path, at >= 0 and L[at]["key"] == o["key"])

    def found(self, o, x, path, hit):
        if "expect" in o and o["expect"] is not hit:
            return [f"find {o['key']}: it is {'' if hit else 'not '}in {o['ent']}, and the scene expects {o['expect']}"]
        x["found"] = {"key": o["key"], "path": path, "hit": hit}

    # heap
    @staticmethod
    def before(e, H, a, b):
        return H[a]["key"] > H[b]["key"] if e.get("kind") == "max" else H[a]["key"] < H[b]["key"]

    def heap(self, o, x, e):
        op, H, swaps = o["op"], x["items"], []

        def swap(a, b):
            H[a], H[b] = H[b], H[a]
            swaps.append([a, b])
            return b

        def up(a):
            while a > 0 and self.before(e, H, a, (a - 1) // 2):
                a = swap(a, (a - 1) // 2)

        def down(a):
            while True:
                c = 2 * a + 1
                if c + 1 < len(H) and self.before(e, H, c + 1, c):   # of two equal children the left one
                    c += 1
                if c >= len(H) or not self.before(e, H, c, a):
                    return
                a = swap(a, c)

        def fix(a):
            up(a)
            if not swaps:
                down(a)

        def take(a):
            last = H.pop()
            if a < len(H):
                H[a] = last
                fix(a)

        if op in ("push", "rekey") and not is_num(o.get("key")):
            return [f"{op} needs key, a number"]
        i = next((i for i, q in enumerate(H) if q["id"] == o.get("id")), None)
        if op == "push":
            if len(H) == HEAP_MAX:
                return [f"push: {o['ent']} already holds {HEAP_MAX} items, more than that cannot be drawn"]
            H.append({k: o[k] for k in ("id", "key", "label") if k in o})
            up(len(H) - 1)
        elif op == "pop":
            if not H:
                return [f"pop: {o['ent']} is empty"]
            if "expect" in o and o["expect"] != H[0]["id"]:
                return [f"pop: {H[0]['id']} comes out of {o['ent']}, and the scene expects {o['expect']}"]
            take(0)
        elif op == "remove":
            take(i)
        else:
            H[i]["key"] = o["key"]
            fix(i)
        x["swaps"] = swaps

    # hash table. entries: in the order they came in (a chain is the ones of its bucket); slots, when probing: None = never used, {"key": None} = a tombstone
    @staticmethod
    def place(x, q):
        i = q["hash"] % x["buckets"]
        while x["slots"][i] and x["slots"][i]["key"] is not None:
            i = (i + 1) % x["buckets"]
        x["slots"][i] = {"key": q["key"]}

    def hashtable(self, o, x, e):
        op, had = o["op"], next((q for q in x["entries"] if q["key"] == o.get("key")), None)
        if op == "rehash":
            if not is_count(o.get("buckets"), 1) or o["buckets"] <= x["buckets"]:
                return [f"rehash: {o['ent']} has {x['buckets']} buckets and needs more than that, got {o.get('buckets')}"]
            room = struct_room(e, o["buckets"])
            if room:
                return room
            x["buckets"] = o["buckets"]
            if x["slots"] is not None:
                x["slots"] = [None] * o["buckets"]
                for q in x["entries"]:
                    self.place(x, q)
            return
        if op == "find" and o.get("off"):
            x["found"] = None
            return
        if op == "remove":
            x["entries"].remove(had)
            if x["slots"] is not None:
                x["slots"][x["slots"].index({"key": o["key"]})] = {"key": None}
            return
        if not is_id(o.get("key")) or not is_count(o.get("hash"), 0):
            return [f"{op} on a hash table needs key (a text) and hash (a whole number >= 0)"]
        if self.hashes.get((o["ent"], o["key"]), o["hash"]) != o["hash"]:
            return [f"{op}: the hash of {o['key']} was {self.hashes[o['ent'], o['key']]} before, and is {o['hash']} now"]
        if op == "insert":
            if not has_text(o.get("value")):
                return ["insert into a hash table needs a value"]
            if had is None and x["slots"] is not None and len(x["entries"]) == x["buckets"]:
                return [f"insert: every slot of {o['ent']} is taken; rehash first"]
            if had is not None:
                had["value"] = o["value"]
            else:
                x["entries"].append({k: o[k] for k in ("key", "value", "hash")})
                if x["slots"] is not None:
                    self.place(x, x["entries"][-1])
            bad = None
        else:
            b, path = o["hash"] % x["buckets"], []                 # the bucket and then the keys compared in its chain; when probing, the slots looked at
            if x["slots"] is not None:
                for k in range(x["buckets"]):
                    i = (b + k) % x["buckets"]
                    path.append(i)
                    if x["slots"][i] is None or x["slots"][i]["key"] == o["key"]:
                        break
            else:
                path.append(b)
                for q in x["entries"]:
                    if q["hash"] % x["buckets"] == b:
                        path.append(q["key"])
                        if q["key"] == o["key"]:
                            break
            bad = self.found(o, x, path, had is not None)
        if not bad:
            self.hashes[o["ent"], o["key"]] = o["hash"]
        return bad


# a ring, the records of a log, the fields of a record, a call stack: op -> the entity type it works on (find, shared with the search structures, is in STRUCT_OPS)
BYTE_OPS = {"enq": "ring", "deq": "ring", "place": "ring", "unplace": "ring", "append": "log", "truncate": "log", "write": "record", "zoom": "record",
            "call": "callstack", "return": "callstack", "local": "callstack", "throw": "callstack"}
RINGT, RINGMIN, TAGH, FIELDMIN, FIELDH = 30, 62, 18, 34, 54   # the same numbers as in zoom.html


def scene_ops(sc):
    """Every op of the scene, in order."""
    return list(sc.get("setup") or []) + [o for st in sc.get("steps") or [] for b in st.get("beats") or [] for o in as_list(b)]


def ring_room(e, places, ops):
    """What is wrong with the size of a ring with these tags around it (ringTags and ringFit in zoom.html)."""
    if not is_num(e.get("w")) or not is_num(e.get("h")):
        return []
    mine = [o for o in ops if o.get("ent") == e["id"]]
    buffer = bool(e.get("full")) or any(o.get("op") in ("enq", "deq") for o in mine)
    tag = max(30, min(84, max([0] + [text_units(o.get("label") or "") * 11 for o in mine if o.get("op") == "place"]) + 12))
    W, H = e["w"] / 2 - 8, (e["h"] - (66 if e.get("sub") else 50) - 8) / 2
    fits, put = min(W, H) - (28 if buffer else 4) >= RINGMIN, []
    for p in places:
        a = (p["at"] / e["slots"] - .25) * 2 * math.pi
        c, s = math.cos(a), math.sin(a)
        d = RINGMIN + (32 if buffer else 9) + abs(c) * tag / 2 + abs(s) * TAGH / 2
        side, spot = min((tag + 4) / max(1e-6, abs(s)), (TAGH + 4) / max(1e-6, abs(c))), None
        while spot is None:                                        # straight out, else beside that, else further out
            spot = next(((d * c - t * s, d * s + t * c) for t in (0, side, -side)
                         if not any(abs(x - d * c + t * s) < tag + 3 and abs(y - d * s - t * c) < TAGH + 3 for x, y in put)), None)
            d += 4
        put.append(spot)
        fits = fits and abs(spot[0]) + tag / 2 <= W and abs(spot[1]) + TAGH / 2 <= H
    return [] if fits else [f"{e['id']} is too small for a ring of {e['slots']} with {len(places)} tags around it; make it larger"]


def band_height(e, ops):
    """How high a log with records or a record has to be: lanes for its cursors, the band, the offsets, the labels of its spans (bandGeom in zoom.html)."""
    side = {c.get("side", "t") for c in e.get("cursors") or []}
    mine = [o for o in ops if o.get("ent") == e["id"]]
    under = 15 + 28 * ("b" in side) + 15 * any(o.get("op") == "span" and not o.get("off") for o in mine)
    if e["type"] == "log":
        return (58 if e.get("sub") else 44) + 28 * ("t" in side) + 38 + under + (20 if e.get("blockSize") else 6)
    return (62 if e.get("sub") else 46) + 28 * ("t" in side) + FIELDH + under + (20 + FIELDH + 15 if any(o.get("op") == "zoom" for o in mine) else 0) + 6


def check_byte_tool(e, ops, R):
    """The fields of a ring, a log, a record or a call stack. False when it is too broken to replay."""
    typ, before = e.get("type"), len(R.err)
    name = f"scene entity {e['id']}: {typ}"
    sized = is_num(e.get("w")) and is_num(e.get("h"))
    if typ == "ring":
        if not is_count(e.get("slots"), 2):
            R.e(f"{name} needs slots, a whole number >= 2")
        if e.get("full", "error") not in ("error", "overwrite"):
            R.e(f"{name}: full must be error or overwrite, got {e['full']}")
        if len(R.err) == before and sized:
            for m in ring_room(e, [], ops):
                R.e(f"scene entity {m}")
    elif typ == "log":
        r = e.get("range")
        grows = "blockSize" in e or any(o.get("op") == "append" and o.get("ent") == e["id"] for o in ops)
        if not (isinstance(r, list) and len(r) == 2 and all(is_num(v) for v in r) and r[0] < r[1] and (e.get("cursors") or grows)):
            R.e(f"{name} needs range and cursors")
        elif grows and not all(is_count(v, 0) for v in r):
            R.e(f"{name}: with records in it, range must be whole numbers >= 0")
        elif any(o.get("op") == "append" and o.get("ent") == e["id"] for o in ops) and any(c.get("at") != r[0] for c in e.get("cursors") or []):
            R.e(f"{name}: nothing is written yet, so its cursors start at {r[0]}")
        if "blockSize" in e and not is_count(e["blockSize"], 1):
            R.e(f"{name}: blockSize must be a whole number >= 1")
        if "onFull" in e and (e["onFull"] not in ("split", "pad") or "blockSize" not in e):
            R.e(f"{name}: onFull is split or pad, and needs a blockSize")
        if len(R.err) == before and grows and sized and (e["w"] < 200 or e["h"] < band_height(e, ops)):
            R.e(f"{name} needs at least 200 x {band_height(e, ops)} for its records, cursors and offsets, got {e['w']} x {e['h']}")
    elif typ == "record":
        def fields(L, where, inner):
            if not isinstance(L, list) or not L or not all(isinstance(f, dict) and is_id(f.get("id")) and "." not in f["id"] and has_text(f.get("label")) for f in L):
                R.e(f"{name}: {where} must be a list of fields, each with an id (a text without a dot), a label and a size")
                return
            if len({f["id"] for f in L}) < len(L):
                R.e(f"{name}: two fields of {where} have the same id")
            for f in L:
                if not is_count(f.get("size"), 1):
                    R.e(f"{name}: field {f['id']}: size must be a whole number >= 1, got {f.get('size')}")
                elif "fields" in f and inner:
                    R.e(f"{name}: field {f['id']}: fields nest one level deep")
                elif "fields" in f:
                    n = len(R.err)
                    fields(f["fields"], f["id"], True)
                    if len(R.err) == n and sum(q["size"] for q in f["fields"]) != f["size"]:
                        R.e(f"{name}: the fields of {f['id']} add up to {sum(q['size'] for q in f['fields'])}, and its size is {f['size']}")
            if sized and e["w"] < 28 + FIELDMIN * len(L):
                R.e(f"{name} is too narrow for the {len(L)} fields of {where}: it needs w >= {28 + FIELDMIN * len(L)}")
        fields(e.get("fields"), "fields", False)
        if len(R.err) == before and sized and e["h"] < band_height(e, ops):
            R.e(f"{name} needs h >= {band_height(e, ops)}, got {e['h']}")
    elif typ == "callstack":
        L = e.get("frames", [])
        if not isinstance(L, list) or not all(isinstance(f, dict) and is_id(f.get("id")) and has_text(f.get("fn")) and isinstance(f.get("vars", {}), dict) for f in L):
            R.e(f"{name}: frames must be a list, each with id, fn and (when it has any) vars")
        elif len({f["id"] for f in L}) < len(L):
            R.e(f"{name}: two frames have the same id")
        if sized and (e["w"] < 200 or e["h"] < 160):
            R.e(f"{name} needs at least 200 x 160, got {e['w']} x {e['h']}")
    return len(R.err) == before


class Bytes:
    """Which slot comes next, at which offset a record lands and where it is cut, which frame is running. The scene only says "append 35 bytes".
    Same rules as in sceneCore of template/zoom.html (these four tools): change both together."""

    def __init__(self, waits, ops):
        self.w, self.E, self.ent, self.ops = waits, waits.E, waits.ent, ops
        self.grows = {o.get("ent") for o in ops if o.get("op") == "append"}
        for i, e in self.E.items():
            typ, x = e.get("type"), self.ent[i]
            if typ in ("ring", "log", "record"):
                x["cur"] = {c.get("id"): c.get("at") for c in e.get("cursors") or []}
            if typ == "ring":
                x.update(slots=[None] * e["slots"], r=0, w=0, len=0, places=[], found=None)
            if typ == "log":
                x.update(recs=[], pads=[], start=e["range"][0], end=e["range"][0])
            if typ == "record":
                x.update(vals={}, open=None)
            if typ == "callstack":
                x.update(frames=[{"id": f["id"], "fn": f["fn"], "vars": dict(f.get("vars") or {})} for f in e.get("frames") or []], last=None)

    def cursor(self, ent, cid, at):
        """What is wrong with a cursor of a log with records at this place. No cursor stands on what is not written yet, or is gone."""
        x = self.ent[ent]
        if ent in self.grows and not x["start"] <= at <= x["end"]:
            return [f"cursor {cid} cannot go to {at}: {ent} holds {x['start']} to {x['end']} at this point"]
        return []

    def apply(self, o):
        """One op. Returns what is wrong with it (and then changes nothing)."""
        op, ent = o["op"], o.get("ent")
        e = self.E.get(ent)
        if e is None:
            return [] if "ent" in o else [f"{op} needs ent"]       # an unknown entity is reported by the caller
        typ = BYTE_OPS.get(op, "ring")
        if e.get("type") != typ:
            return [f"{op} needs ent to be {typ}, and {ent} is a {e.get('type')}"]
        if op in ("enq", "append") and "who" in o:
            bad = self.w.nobody(op, o["who"])
            if bad:
                return bad
        return getattr(self, typ)(o, self.ent[ent], e) or []

    def ring(self, o, x, e):
        op, n, ent = o["op"], e["slots"], o["ent"]
        if op == "enq":
            if not has_text(o.get("v")):
                return ["enq needs v, the value to write"]
            if x["len"] == n and e.get("full", "error") == "error":
                return [f"enq: {ent} is full ({n} / {n}); take one out first, or give the ring full: overwrite"]
            x["slots"][x["w"]] = {"v": o["v"], "who": o.get("who")}
            x["w"] = (x["w"] + 1) % n
            if x["len"] == n:                                      # the oldest one is gone, so reading goes on one further
                x["r"] = (x["r"] + 1) % n
            else:
                x["len"] += 1
        elif op == "deq":
            if not x["len"]:
                return [f"deq: {ent} is empty"]
            if "expect" in o and o["expect"] != x["slots"][x["r"]]["v"]:
                return [f"deq: {x['slots'][x['r']]['v']} comes out of {ent}, and the scene expects {o['expect']}"]
            x["slots"][x["r"]] = None
            x["r"] = (x["r"] + 1) % n
            x["len"] -= 1
        elif op == "place":
            if not is_id(o.get("id")) or not has_text(o.get("label")):
                return ["place needs an id (a text) and a label"]
            if o["id"] in [p["id"] for p in x["places"]]:
                return [f"place: {ent} already has {o['id']}"]
            if not place_ok(e, o.get("at")):
                return [f"place: {ent} has no position {o.get('at')}"]
            if o.get("kind", "key") not in ("node", "key"):
                return [f"place: kind must be node or key, got {o['kind']}"]
            p = {"id": o["id"], "at": o["at"], "label": o["label"], "kind": o.get("kind", "key")}
            room = ring_room(e, x["places"] + [p], self.ops)
            if room:
                return room
            x["places"].append(p)
        elif op == "unplace":
            if o.get("id") not in [p["id"] for p in x["places"]]:
                return [f"unplace: {ent} has no {o.get('id')}"]
            x["places"] = [p for p in x["places"] if p["id"] != o["id"]]
        found = None
        if op == "find" and not o.get("off"):
            if not place_ok(e, o.get("from")):
                return [f"find: {ent} has no position {o.get('from')} to start from"]
            way = [(o["from"] + k) % n for k in range(n)]          # clockwise, round the end, the first node there is
            hit = next((p for at in way for p in x["places"] if p["kind"] == "node" and p["at"] == at), None)
            if hit is None:
                return [f"find: there is no node on {ent}"]
            if "expect" in o and o["expect"] != hit["id"]:
                return [f"find from {o['from']}: the first node is {hit['id']}, and the scene expects {o['expect']}"]
            found = {"from": o["from"], "at": hit["at"], "id": hit["id"]}
        x["found"] = found

    def log(self, o, x, e):
        ent, B = o["ent"], e.get("blockSize")
        if o["op"] == "truncate":
            to = o.get("to")
            if to not in [r["segs"][0][0] for r in x["recs"]] + [x["end"]]:
                return [f"truncate: {to} is not where a record of {ent} starts, and not its end ({x['end']})"]
            late = [c for c, at in x["cur"].items() if at < to]
            if late:
                return [f"truncate to {to}: cursor {late[0]} still stands at {x['cur'][late[0]]}, in what would go"]
            x.update(recs=[r for r in x["recs"] if r["segs"][0][0] >= to], pads=[q for q in x["pads"] if q[0] >= to], start=to)
            return
        size, at, pad = o.get("size"), x["end"], None
        if not is_id(o.get("id")) or not is_count(size, 1):
            return ["append needs an id (a text) and a size (a whole number >= 1)"]
        if o["id"] in [r["id"] for r in x["recs"]]:
            return [f"append: {ent} already has {o['id']}"]
        if e.get("onFull") == "pad":
            if size > B:
                return [f"append: {o['id']} ({size}) is larger than a whole block of {ent} ({B})"]
            if size > B - at % B:                                  # does not fit in what is left of the block: fill that up, start in the next one
                pad = [at, at + B - at % B]
                at = pad[1]
        segs, left = [], size
        while left:
            n = min(left, B - at % B) if B else left
            segs.append([at, at + n])
            at += n
            left -= n
        if at > e["range"][1]:
            return [f"append: {o['id']} would end at {at}, past the end of the axis ({e['range'][1]}); give {ent} a larger range"]
        x["pads"] += [pad] if pad else []
        x["recs"].append({"id": o["id"], "size": size, "label": o.get("label"), "who": o.get("who"), "segs": segs})
        x["end"] = at

    def record(self, o, x, e):
        F, f = {q["id"]: q for q in e["fields"]}, o.get("field")
        if o["op"] == "zoom":
            if not o.get("off") and not F.get(f, {}).get("fields"):
                return [f"zoom: {o['ent']} has no field {f} with fields inside"]
            x["open"] = None if o.get("off") else f
            return
        if f not in list(F) + [i + "." + q["id"] for i in F for q in F[i].get("fields") or []]:
            return [f"write: {o['ent']} has no field {f}"]
        if not (has_text(o.get("v")) or o.get("v") == ""):
            return ["write needs v, the value (an empty text clears the field)"]
        if o["v"] == "":
            x["vals"].pop(f, None)
        else:
            x["vals"][f] = o["v"]

    def callstack(self, o, x, e):
        op, F, ent = o["op"], x["frames"], o["ent"]
        if op == "call":
            if not is_id(o.get("id")) or not has_text(o.get("fn")) or not isinstance(o.get("vars", {}), dict):
                return ["call needs an id (a text), fn and, when there are any, vars as an object"]
            if o["id"] in [f["id"] for f in F]:
                return [f"call: {ent} already has a frame {o['id']}"]
            F.append({"id": o["id"], "fn": o["fn"], "vars": dict(o.get("vars") or {})})
            x["last"] = None
            return
        if not F:
            return [f"{op}: {ent} is empty, nothing is running"]
        if op == "local":
            if not is_id(o.get("k")) or not has_text(o.get("v")):
                return ["local needs k, the name of a variable, and v, its value"]
            F[-1]["vars"][o["k"]] = o["v"]
            x["last"] = None
        elif op == "return":
            if "into" in o and (len(F) < 2 or not is_id(o["into"]) or not has_text(o.get("v"))):
                return ["return with into needs v, and a frame below that gets it"]
            gone = F.pop()
            if "into" in o:
                F[-1]["vars"][o["into"]] = o["v"]
            x["last"] = {"op": op, "v": o.get("v"), "gone": [gone["id"]]}
        else:
            if not has_text(o.get("v")):
                return ["throw needs v: what went wrong"]
            if "catch" in o and o["catch"] not in [f["id"] for f in F[:-1]]:
                return [f"throw: catch must name a frame of {ent} below the running one, got {o['catch']}"]
            gone = []
            while F and F[-1]["id"] != o.get("catch"):
                gone.append(F.pop()["id"])
            x["last"] = {"op": op, "v": o["v"], "catch": o.get("catch"), "gone": gone}


# a tensor, a distribution, a ruler with marks, a graph: op -> the entity type it works on
MATH_OPS = {"slice": "tensor", "take": "tensor", "split": "tensor", "concat": "tensor", "add": "tensor", "matmul": "tensor", "reshape": "tensor",
            "score": "dist", "scale": "dist", "softmax": "dist", "cut": "dist", "pick": "dist", "land": "buckets", "edge": "graph", "sort": "graph", "visit": "graph", "mark": "graph"}
MATH_SHARED = {"put": "tensor", "clear": "tensor", "remove": "buckets", "find": "graph", "node": "graph", "unnode": "graph"}   # ops other tools have as well
GRAPH_MAX, NEAR = 16, 1e-9                                         # NEAR: sums of probabilities this close count as equal, so that ten times 0.1 reaches 1


def shape_text(shape):
    return "[" + ", ".join(str(n) for n in shape) + "]"


def is_shape(v):
    return isinstance(v, list) and 1 <= len(v) <= 3 and all(is_count(n, 1) for n in v)


def flat_values(v, shape, at=()):
    """Nested lists of numbers as {"row,col": number}. None when they do not have this shape."""
    if not shape:
        return {",".join(map(str, at)): v} if is_num(v) else None
    if not isinstance(v, list) or len(v) != shape[0]:
        return None
    out = {}
    for i, q in enumerate(v):
        part = flat_values(q, shape[1:], at + (i,))
        if part is None:
            return None
        out.update(part)
    return out


def tensor_room(e, shape, ops):
    """What is wrong with the size of a tensor of this shape (tGeom in zoom.html): at most 8 cells a side are drawn, and 3 layers."""
    if not is_num(e.get("w")) or not is_num(e.get("h")):
        return []
    n, far = len(shape), 12 * (min(shape[0], 3) - 1) if len(shape) > 2 else 0
    named = any(o.get("op") == "slice" and o.get("ent") == e["id"] and has_text(o.get("label")) for o in ops)
    w = (28 + 6 * len(str(shape[-2] - 1)) if n > 1 else 14) + 12 + far + 26 * min(shape[-1], 8)
    h = (66 if e.get("sub") else 50) + 14 + far + 16 * (min(shape[-2], 8) if n > 1 else 1) + 14 + 16 * named
    return [f"{e['id']} is too small for the shape {shape_text(shape)}: it needs at least {w} x {h}, got {e['w']} x {e['h']}"] if e["w"] < w or e["h"] < h else []


def graph_walk(ids, edges):
    """Depth first, from every node and along every edge in the order they were declared.
    Returns (the edges that go back to a node still being walked, the first cycle met that way or None)."""
    seen, path, back, cycle = {}, [], [], []

    def go(a):
        seen[a] = "open"
        path.append(a)
        for q in edges:
            if q["from"] == a:
                b = q["to"]
                if seen.get(b) == "open":
                    back.append(q)
                    if not cycle:
                        cycle.extend(path[path.index(b):])
                elif b not in seen:
                    go(b)
        path.pop()
        seen[a] = "done"

    for i in ids:
        if i not in seen:
            go(i)
    return back, cycle or None


def graph_layers(ids, edges):
    """The layer of every node: 0 with nothing coming in, else one more than the last of those before it. Edges that go back do not count."""
    back = graph_walk(ids, edges)[0]
    fwd, layer, moved = [q for q in edges if q not in back], {i: 0 for i in ids}, True
    while moved:
        moved = False
        for q in fwd:
            if layer[q["to"]] <= layer[q["from"]]:
                layer[q["to"]], moved = layer[q["from"]] + 1, True
    return layer


def graph_order(ids, edges):
    """Again and again the first declared node whose predecessors are all in. Only for a graph without cycles."""
    out = []
    while len(out) < len(ids):
        out.append(next(i for i in ids if i not in out and all(q["from"] in out for q in edges if q["to"] == i)))
    return out


def graph_room(e, ids, edges, ops):
    """What is wrong with the size of a graph (gGeom in zoom.html): layers side by side, an edge over several layers takes a lane in those between."""
    if not is_num(e.get("w")) or not is_num(e.get("h")) or not ids:
        return []
    layer = graph_layers(ids, edges)
    n = max(layer.values()) + 1
    back = sum(layer[q["to"]] <= layer[q["from"]] for q in edges)
    lanes = [sum(layer[q["from"]] < k < layer[q["to"]] for q in edges) for k in range(n)]
    lr, top = e.get("dir", "LR") == "LR", (66 if e.get("sub") else 50) + 16 * any(o.get("op") == "mark" and o.get("ent") == e["id"] and has_text(o.get("label")) for o in ops)
    along = n * (48 if lr else 34) + (n - 1) * 34 + 28 + (36 if back else 0)
    across = max(sum(v == k for v in layer.values()) * ((34 if lr else 48) + 18) + 14 * lanes[k] for k in range(n)) + 10 * back + 8
    w, h = (along, top + across) if lr else (across + 12, top + along)
    return [f"{e['id']} is too small for {len(ids)} nodes in {n} layers: it needs at least {w} x {h}, got {e['w']} x {e['h']}"] if e["w"] < w or e["h"] < h else []


def buckets_room(e, n):
    """What is wrong with the size of a ruler that n values stand on at once: each has its own lane above (its arc) and below (its label)."""
    h = (66 if e.get("sub") else 50) + 24 * n + 18 * n + 34
    return [f"{e['id']} is too low for {n} values at once: it needs h >= {h}, got {e['h']}"] if is_num(e.get("h")) and e["h"] < h else []


def check_math_tool(e, ops, R):
    """The fields of a tensor, a distribution, a ruler or a graph. False when it is too broken to replay."""
    typ, before = e.get("type"), len(R.err)
    name = f"scene entity {e['id']}: {typ}"
    if typ == "tensor":
        shape, dims = e.get("shape"), e.get("dims")
        if not is_shape(shape):
            R.e(f"{name} needs shape, 1 to 3 whole numbers >= 1; got {shape}")
            return False
        if dims is not None and not (isinstance(dims, list) and len(dims) == len(shape) and all(has_text(d) for d in dims)):
            R.e(f"{name}: dims must name each of the {len(shape)} dimensions, got {dims}")
        if "values" in e and flat_values(e["values"], shape) is None:
            R.e(f"{name}: values must be nested lists of numbers of the shape {shape_text(shape)}")
        for m in tensor_room(e, shape, ops):
            R.e(f"scene entity {m}")
    elif typ == "dist":
        L = e.get("items")
        if not isinstance(L, list) or not L or not all(isinstance(q, dict) and is_id(q.get("id")) and has_text(q.get("label")) and is_num(q.get("v")) for q in L):
            R.e(f"{name} needs items, each with an id (a text), a label and v (a number)")
            return False
        if len({q["id"] for q in L}) < len(L):
            R.e(f"{name}: two items have the same id")
        n, band = len(L), 46 * any(o.get("op") == "pick" and o.get("ent") == e["id"] and "u" in o for o in ops)
        w, h = (28 + 30 * n, 140) if n <= 8 else (200, 60 + 15 * n)
        h += band + (16 if e.get("sub") else 0)
        if is_num(e.get("w")) and is_num(e.get("h")) and (e["w"] < w or e["h"] < h):
            R.e(f"{name} needs at least {w} x {h} for {n} bars, got {e['w']} x {e['h']}")
    elif typ == "buckets":
        M = e.get("marks")
        if not isinstance(M, list) or not M or not all(is_num(m) for m in M) or any(a >= b for a, b in zip(M, M[1:])):
            R.e(f"{name} needs marks, numbers that go up without repeats; got {M}")
        if e.get("mode", "up") not in ("up", "down"):
            R.e(f"{name}: mode must be up or down, got {e['mode']}")
        if "maxRatio" in e and not (is_num(e["maxRatio"]) and e["maxRatio"] >= 1):
            R.e(f"{name}: maxRatio must be a number >= 1, got {e['maxRatio']}")
        if len(R.err) == before and is_num(e.get("w")) and e["w"] < 40 + 28 * len(M):
            R.e(f"{name} is too narrow for {len(M)} marks: it needs w >= {40 + 28 * len(M)}")
        for m in buckets_room(e, 1):
            R.e(f"scene entity {m}")
    elif typ == "graph":
        L, G = e.get("nodes"), e.get("edges")
        if not isinstance(L, list) or not all(isinstance(q, dict) and is_id(q.get("id")) and has_text(q.get("label")) for q in L):
            R.e(f"{name} needs nodes, each with an id (a text) and a label; [] when empty")
            return False
        ids = [q["id"] for q in L]
        if len(set(ids)) < len(ids):
            R.e(f"{name}: two nodes have the same id")
        if len(ids) > GRAPH_MAX:
            R.e(f"{name} holds at most {GRAPH_MAX} nodes, got {len(ids)}")
        if e.get("dir", "LR") not in ("LR", "TB"):
            R.e(f"{name}: dir must be LR or TB, got {e['dir']}")
        if e.get("order", "topo") not in ("topo", "reverse"):
            R.e(f"{name}: order must be topo or reverse, got {e['order']}")
        if not isinstance(e.get("cyclic", False), bool):
            R.e(f"{name}: cyclic is true or false")
        if not isinstance(G, list) or not all(isinstance(q, list) and len(q) == 2 and all(i in ids for i in q) for q in G):
            R.e(f"{name} needs edges, each [from, to], two of its nodes; [] when there are none")
            return False
        if any(q in G[:i] for i, q in enumerate(G)):
            R.e(f"{name}: an edge is there twice")
        edges = [{"from": a, "to": b} for a, b in G]
        cycle = graph_walk(ids, edges)[1]
        if cycle and not e.get("cyclic"):
            R.e(f"{name} has a cycle: {' -> '.join(cycle + cycle[:1])}; write cyclic: true if that is meant")
        if len(R.err) == before:
            for m in graph_room(e, ids, edges, ops):
                R.e(f"scene entity {m}")
    return len(R.err) == before


class Maths:
    """Whether shapes fit, which mark a value goes to, which bar is picked, what comes after what. The scene only says "multiply these two".
    Same rules as in sceneCore of template/zoom.html (these four tools): change both together. Sums run in a plain loop, in the declared order,
    because sum() rounds differently from the page."""

    def __init__(self, waits, ops):
        self.E, self.ent, self.ops = waits.E, waits.ent, ops
        for i, e in self.E.items():
            typ, x = e.get("type"), self.ent[i]
            if typ == "tensor":
                x.update(shape=list(e["shape"]), vals=flat_values(e["values"], e["shape"]) if "values" in e else {}, slices={})
            if typ == "dist":
                x.update(bars=[{"id": q["id"], "label": q["label"], "v": q["v"], "cut": False} for q in e["items"]], prob=False, pick=None)
            if typ == "buckets":
                x["drops"] = []
            if typ == "graph":
                x.update(nodes=[dict(n) for n in e["nodes"]], edges=[{"from": a, "to": b} for a, b in e["edges"]], order=None, visited=[], marks={}, found=None)
                self.layers(x)

    @staticmethod
    def layers(x):
        x["layer"] = graph_layers([n["id"] for n in x["nodes"]], x["edges"])

    def cell_ok(self, ent, at):
        """[row, col, ...] names a cell of this tensor right now."""
        shape = self.ent[ent]["shape"]
        return isinstance(at, list) and len(at) == len(shape) and all(is_count(i, 0) and i < n for i, n in zip(at, shape))

    def apply(self, o):
        """One op. Returns what is wrong with it (and then changes nothing)."""
        op, ent = o["op"], o.get("ent")
        e = self.E.get(ent)
        if e is None:
            return [] if "ent" in o else [f"{op} needs ent"]       # an unknown entity is reported by the caller
        typ = MATH_OPS.get(op) or MATH_SHARED[op]
        if e.get("type") != typ:
            return [f"{op} needs ent to be {typ}, and {ent} is a {e.get('type')}"]
        return getattr(self, typ)(o, self.ent[ent], e) or []

    # tensor. vals: {"row,col": number}, only the cells that have one; nothing at all for a tensor that is only a shape
    @staticmethod
    def rekey(vals, f):
        """The same numbers in other places: f(index) is where one goes, None when it does not come along."""
        out = {}
        for k, v in vals.items():
            to = f([int(i) for i in k.split(",")])
            if to is not None:
                out[",".join(map(str, to))] = v
        return out

    def tensor(self, o, x, e):
        op, ent, shape = o["op"], o["ent"], x["shape"]
        full = lambda y: len(y["vals"]) == math.prod(y["shape"])

        def others(k):
            """The tensors named in o[k] and what is wrong with them."""
            L = o.get(k) if isinstance(o.get(k), list) else [o.get(k)]
            bad = [i for i in L if not isinstance(i, str) or self.E.get(i, {}).get("type") != "tensor"]
            return [self.ent[i] for i in L if i not in bad], [f"{op}: {k} names {bad[0]}, which is not a tensor of this scene"] if bad else []

        def no_dim():
            d = o.get("dim")
            return [] if is_count(d, 0) and d < len(shape) else [f"{op}: {ent} has the shape {shape_text(shape)} and no dim {d} (they count from 0)"]

        if op in ("put", "clear"):
            if not self.cell_ok(ent, o.get("at")):
                return [f"{ent} has no cell {o.get('at')}: its shape is {shape_text(shape)}"]
            if op == "put" and not is_num(o.get("v")):
                return [f"put into a tensor needs v, a number; got {o.get('v')}"]
            if "who" in o:
                return ["put into a tensor takes no who: its cells belong to nobody"]
            k = ",".join(map(str, o["at"]))
            if op == "put":
                x["vals"][k] = o["v"]
            else:
                x["vals"].pop(k, None)
        elif op == "slice":
            if not is_id(o.get("id")):
                return ["slice needs an id, a text"]
            if o.get("off"):
                return [] if x["slices"].pop(o["id"], None) else [f"slice {o['id']} is not on {ent}"]
            q = dict(x["slices"].get(o["id"]) or {}, **{k: o[k] for k in ("dim", "from", "to", "label", "color") if k in o})
            d, a, b = q.get("dim"), q.get("from"), q.get("to")
            if not is_count(d, 0) or d >= len(shape):
                return [f"slice: {ent} has the shape {shape_text(shape)} and no dim {d} (they count from 0)"]
            if not is_count(a, 0) or not is_count(b, 0) or not a <= b < shape[d]:
                return [f"slice {o['id']}: {a} to {b} is outside dim {d} of {ent}, which goes from 0 to {shape[d] - 1}"]
            x["slices"][o["id"]] = q
        elif op == "take":
            dst, bad = others("into")
            bad = bad or ([] if len(dst) == 1 else ["take goes into one tensor"]) or no_dim()
            if bad:
                return bad
            d, i, want = o["dim"], o.get("index"), shape[:o["dim"]] + shape[o["dim"] + 1:]
            if not is_count(i, 0) or i >= shape[d]:
                return [f"take: dim {d} of {ent} goes from 0 to {shape[d] - 1}, and there is no {i}"]
            if dst[0]["shape"] != want:
                return [f"take: a slice of dim {d} of {ent} {shape_text(shape)} has the shape {shape_text(want)}, and {o['into']} is {shape_text(dst[0]['shape'])}"]
            dst[0]["vals"] = self.rekey(x["vals"], lambda k: k[:d] + k[d + 1:] if k[d] == i else None)
        elif op in ("split", "concat"):
            k = "into" if op == "split" else "from"
            L, bad = others(k)
            bad = bad or ([] if len(L) > 1 else [f"{op} needs {k}, at least two tensors"]) or no_dim()
            if bad:
                return bad
            if op == "split" and len(set(o[k])) < len(L):
                return ["split: into names a tensor twice"]
            d = o["dim"]
            if any(len(y["shape"]) != len(shape) or y["shape"][:d] + y["shape"][d + 1:] != shape[:d] + shape[d + 1:] for y in L) or sum(y["shape"][d] for y in L) != shape[d]:
                return [f"{op}: {' + '.join(shape_text(y['shape']) for y in L)} along dim {d} does not make {ent} {shape_text(shape)}"]
            at, whole = 0, {}
            for y in L:
                n = y["shape"][d]
                if op == "split":
                    y["vals"] = self.rekey(x["vals"], lambda k: k[:d] + [k[d] - at] + k[d + 1:] if at <= k[d] < at + n else None)
                else:
                    whole.update(self.rekey(y["vals"], lambda k: k[:d] + [k[d] + at] + k[d + 1:]))
                at += n
            if op == "concat":
                x["vals"] = whole
        elif op in ("add", "matmul"):
            L, bad = others("from")
            if bad or len(L) != 2:
                return bad or [f"{op} needs from, two tensors"]
            A, B = L
            a, b, out = A["shape"], B["shape"], {}
            said = f"{shape_text(a)} {'+' if op == 'add' else '·'} {shape_text(b)} -> {shape_text(shape)}"
            if op == "add":
                wide = a != b and len(b) == 1 and b[0] == a[-1]    # one row, added to every row
                if a != shape or not (a == b or wide):
                    return [f"add: shapes do not match: {said}"]
                if wide and o.get("broadcast") is not True:
                    return [f"add: {said} adds the one row to every row; write broadcast: true if that is meant"]
                if full(A) and full(B):
                    out = {k: v + B["vals"][k.split(",")[-1] if wide else k] for k, v in A["vals"].items()}
            else:
                if len(a) != 2 or len(b) != 2 or a[1] != b[0] or shape != [a[0], b[1]]:
                    return [f"matmul: shapes do not match, it must be [n, k] · [k, m] -> [n, m]: {said}"]
                if full(A) and full(B):
                    for i in range(a[0]):
                        for j in range(b[1]):
                            s = 0
                            for k in range(a[1]):
                                s += A["vals"][f"{i},{k}"] * B["vals"][f"{k},{j}"]
                            out[f"{i},{j}"] = s
            x["vals"] = out
        else:
            new = o.get("shape")
            if not is_shape(new):
                return [f"reshape needs shape, 1 to 3 whole numbers >= 1; got {new}"]
            if math.prod(new) != math.prod(shape):
                return [f"reshape: {shape_text(shape)} has {math.prod(shape)} cells and {shape_text(new)} has {math.prod(new)}"]
            room = tensor_room(e, new, self.ops)
            if room:
                return room

            def to(k):
                n, out = 0, []
                for i, m in zip(k, shape):
                    n = n * m + i
                for m in reversed(new):
                    out.insert(0, n % m)
                    n //= m
                return out
            x.update(vals=self.rekey(x["vals"], to), shape=list(new), slices={})

    # distribution. A bar that is cut takes no part any more
    def dist(self, o, x, e):
        op, ent, live = o["op"], o["ent"], [q for q in x["bars"] if not q["cut"]]

        def norm(L):
            total = 0
            for q in L:
                total += q["v"]
            for q in L:
                q["v"] = q["v"] / total

        if op in ("score", "scale", "softmax") and x["prob"]:
            return [f"{op}: {ent} already holds probabilities (after a softmax)"]
        if op == "score":
            q = next((q for q in x["bars"] if q["id"] == o.get("id")), None)
            if q is None:
                return [f"score: {ent} has no {o.get('id')}"]
            if q["cut"]:
                return [f"score: {o['id']} was cut from {ent}"]
            if not is_num(o.get("v")):
                return ["score needs v, a number"]
            q["v"] = o["v"]
        elif op == "scale":
            if not is_num(o.get("div")) or o["div"] <= 0:
                return [f"scale needs div, a number > 0; got {o.get('div')}"]
            for q in x["bars"]:
                q["v"] = q["v"] / o["div"]
        elif op == "softmax":
            most = max(q["v"] for q in live)
            for q in x["bars"]:
                q["v"] = 0 if q["cut"] else math.exp(q["v"] - most)
            norm(live)
            x["prob"] = True
        elif op == "cut":
            if ("top" in o) == ("p" in o):
                return ["cut needs either top (how many stay) or p (how much of the probability stays)"]
            order = sorted(live, key=lambda q: -q["v"])            # of equals the one declared first comes first
            if "top" in o:
                if not is_count(o["top"], 1):
                    return [f"cut: top must be a whole number >= 1, got {o['top']}"]
                keep = order[:o["top"]]
            else:
                if not is_num(o["p"]) or not 0 < o["p"] <= 1:
                    return [f"cut: p must be more than 0 and at most 1, got {o['p']}"]
                if not x["prob"]:
                    return [f"cut by p: {ent} holds scores, not probabilities; softmax first"]
                keep, total = [], 0
                for q in order:
                    keep.append(q)
                    total += q["v"]
                    if total >= o["p"] - NEAR:
                        break
            for q in live:
                q["cut"] = not any(q is k for k in keep)
            if x["prob"]:
                norm([q for q in live if not q["cut"]])
        else:
            if ("u" in o) == ("how" in o) or o.get("how", "max") != "max":
                return ["pick needs either how: max or u (a number from 0 up to, not including, 1)"]
            if "how" in o:
                hit = max(live, key=lambda q: q["v"])              # the first of equals
            else:
                if not is_num(o["u"]) or not 0 <= o["u"] < 1:
                    return [f"pick: u must be from 0 up to, not including, 1; got {o['u']}"]
                if not x["prob"]:
                    return [f"pick by u: {ent} holds scores, not probabilities; softmax first"]
                hit, total = live[-1], 0
                for q in live:
                    total += q["v"]
                    if total > o["u"] + NEAR:
                        hit = q
                        break
            if "expect" in o and o["expect"] != hit["id"]:
                return [f"pick: {hit['id']} comes out of {ent}, and the scene expects {o['expect']}"]
        x["pick"] = {"id": hit["id"], "u": o.get("u")} if op == "pick" else None

    def buckets(self, o, x, e):
        ent, M, v = o["ent"], e["marks"], o.get("v")
        there = [q["id"] for q in x["drops"]]
        if o["op"] == "remove":
            if o.get("id") not in there:
                return [f"remove: {ent} has no {o.get('id')}"]
            x["drops"] = [q for q in x["drops"] if q["id"] != o["id"]]
            return
        if not is_id(o.get("id")) or not is_num(v):
            return ["land needs an id (a text) and v (a number)"]
        if o["id"] in there:
            return [f"land: {ent} already has {o['id']}"]
        if "maxRatio" in e and v <= 0:
            return [f"land: with a maxRatio v must be more than 0, got {v}"]
        fit = [m for m in M if m >= v][:1] if e.get("mode", "up") == "up" else [m for m in M if m <= v][-1:]
        mark = fit[0] if fit else None
        ok = mark is not None and not ("maxRatio" in e and mark / v > e["maxRatio"])
        if "expect" in o and o["expect"] != (mark if ok else None):
            why = f"goes to {mark}" if ok else "finds no mark" if mark is None else f"would go to {mark}, more than {e['maxRatio']} times as much, so to none"
            return [f"land: {v} {why} on {ent}, and the scene expects {o['expect']}"]
        room = buckets_room(e, len(there) + 1)
        if room:
            return room
        x["drops"].append({"id": o["id"], "v": v, "label": o.get("label"), "mark": mark, "ok": ok})

    def graph(self, o, x, e):
        op, ent, ids, edges = o["op"], o["ent"], [n["id"] for n in x["nodes"]], x["edges"]
        if op in ("node", "unnode", "visit") and not is_id(o.get("id")):
            return [f"{op} needs an id, a text"]
        if op == "node" and o["id"] in ids:
            new = o.get("set")
            if not isinstance(new, dict) or not new or not set(new) <= {"label", "note", "tag", "color"}:
                return [f"node {o['id']} exists; change it with \"set\": label / note / tag / color only, got {new}"]
            n = next(n for n in x["nodes"] if n["id"] == o["id"])
            if not has_text(new.get("label", n["label"])):
                return ["node: label cannot be empty"]
            n.update(new)
            return
        if op in ("unnode", "visit") and o["id"] not in ids:
            return [f"{op}: {ent} has no node {o['id']}"]
        if op == "node":
            if not has_text(o.get("label")) or "parent" in o or "set" in o:
                return [f"a new node of a graph needs id and label (and no parent, no set); got {o['id']}"]
            if len(ids) == GRAPH_MAX:
                return [f"node: {ent} already holds {GRAPH_MAX} nodes, more than that cannot be drawn"]
            room = graph_room(e, ids + [o["id"]], edges, self.ops)
            if room:
                return room
            x["nodes"].append({k: o[k] for k in ("id", "label", "note", "tag", "color") if k in o})
        elif op == "unnode":
            mine = [q for q in edges if o["id"] in (q["from"], q["to"])]
            if mine:
                return [f"unnode: {o['id']} still has the edge {mine[0]['from']} -> {mine[0]['to']}; take it off first"]
            x["nodes"] = [n for n in x["nodes"] if n["id"] != o["id"]]
            x["visited"] = [q for q in x["visited"] if q["id"] != o["id"]]
            x["marks"].pop(o["id"], None)
        elif op == "edge":
            a, b = o.get("from"), o.get("to")
            for i in (a, b):
                if i not in ids:
                    return [f"edge: {ent} has no node {i}"]
            had = next((q for q in edges if q["from"] == a and q["to"] == b), None)
            if o.get("off"):
                if had is None:
                    return [f"edge: there is no edge {a} -> {b} on {ent}"]
                edges.remove(had)
            else:
                if had is not None:
                    return [f"edge: {a} -> {b} is already on {ent}"]
                q = {k: o[k] for k in ("from", "to", "label") if k in o}
                cycle = graph_walk(ids, edges + [q])[1]
                if cycle and not e.get("cyclic"):
                    return [f"edge: {a} -> {b} closes a cycle on {ent}: {' -> '.join(cycle + cycle[:1])}; give it cyclic: true if that is meant"]
                room = graph_room(e, ids, edges + [q], self.ops)
                if room:
                    return room
                edges.append(q)
        elif op == "sort":
            cycle = graph_walk(ids, edges)[1]
            if cycle:
                return [f"sort: {ent} has a cycle, so there is no order: {' -> '.join(cycle + cycle[:1])}"]
            x["order"] = graph_order(ids, edges)
            return
        elif op == "visit":
            been = [q["id"] for q in x["visited"]]
            if o["id"] in been:
                return [f"visit: {o['id']} was visited before"]
            first = {"topo": [q["from"] for q in edges if q["to"] == o["id"]], "reverse": [q["to"] for q in edges if q["from"] == o["id"]]}.get(e.get("order"), [])
            late = [i for i in first if i not in been]
            if late:
                return [f"visit: {o['id']} comes after {late[0]} (order: {e['order']}), which was not visited yet"]
            x["visited"].append({"id": o["id"], "n": x["visited"][-1]["n"] + 1 if been else 1})
            return
        elif op == "mark":
            if o.get("off"):
                x.update(marks={}, visited=[])
                return
            if not isinstance(o.get("ids"), list) or not o["ids"]:
                return ["mark needs ids, a list of nodes (or off: true)"]
            for i in o["ids"]:
                if i not in ids:
                    return [f"mark: {ent} has no node {i}"]
            for i in o["ids"]:
                x["marks"][i] = {"color": o.get("color"), "label": o.get("label")}
            return
        else:
            if o.get("off"):
                x["found"] = None
                return
            if o.get("cycle") is not True:
                return ["find on a graph needs cycle: true (or off: true)"]
            cycle = graph_walk(ids, edges)[1]
            if "expect" in o and o["expect"] is not bool(cycle):
                return [f"find: {ent} has {'the cycle ' + ' -> '.join(cycle + cycle[:1]) if cycle else 'no cycle'}, and the scene expects {o['expect']}"]
            x["found"] = {"cycle": cycle}
            return
        x.update(order=None, found=None)                           # another graph now: its order and its cycle are no longer known
        self.layers(x)


# where the work is right now: a loop, a pipeline, a dispatch, a state machine: op -> the entity types it works on
FLOW_OPS = {"advance": ("loop", "pipeline"), "break": ("loop",), "turn": ("pipeline",), "choose": ("dispatch",), "go": ("statemachine",)}
FLOW_LISTS = {"loop": ("stations", 3, 8), "pipeline": ("stages", 2, 7), "dispatch": ("branches", 2, 6), "statemachine": ("states", 2, 8)}   # what it is made of, how few and how many can be drawn
LANE_MAX, BRANCH_MAX, EDGE_MAX = 3, 2, 12                          # items side by side in a stage / on a branch; transitions of a state machine


def flow_top(e):
    return 66 if e.get("sub") else 50


def item_width(items, ops, i):
    """How wide an item is drawn (itemSize and futWidth in zoom.html)."""
    d = items.get(i) or {}
    kind, label = d.get("kind"), d.get("label") or i
    while items.get(i, {}).get("copyOf"):                          # a copy of a future shows the value the original got
        i = items[i]["copyOf"]
    if kind == "future":
        said = [text_units(label) + 1.6] + [text_units(label) + 2.2 + min(text_units(o.get("v", "")), 10) for o in ops if o.get("item") == i and o.get("op") in ("resolve", "reject")]
        return max([46] + [u * 12.5 + 18 for u in said])
    return {"req": 150, "gray": 30}.get(kind) or max(46, text_units(label) * 12.5 + 18)


def loop_room(e, by):
    """What is wrong with the size of a loop (loopGeom in zoom.html): every arrow between two stations must show, and the middle must stay free for the count."""
    names = [text_units(q["label"]) * 12.5 for q in e["stations"]] + [text_units(by) * 11]
    w = max(56, min((e["w"] - 114) / 2, max(64, min(120, max(names) + 18))))
    h, n = 42, len(e["stations"])
    rx, ry = (e["w"] - 24 - w) / 2, (e["h"] - flow_top(e) - 10 - h) / 2
    at = lambda k: (rx * math.sin(2 * math.pi * k / n), -ry * math.cos(2 * math.pi * k / n))
    inside = lambda q, k, by: abs(q[0] - at(k)[0]) < w / 2 + by and abs(q[1] - at(k)[1]) < h / 2 + by
    ok = rx > 0 and ry > 0
    for k in range(n):
        ok = ok and not (abs(at(k)[0]) < w / 2 + 42 and abs(at(k)[1]) < h / 2 + 18)
        way = [at(k + t / 40) for t in range(41)]
        free = [not inside(q, k, 4) and not inside(q, k + 1, 4) for q in way]
        ok = ok and sum(math.dist(way[t], way[t + 1]) for t in range(40) if free[t] and free[t + 1]) >= 12
    return [] if ok else [f"{e['id']} is too small for {n} stations around it; make it larger"]


def cell_width(e):
    """The inner width of one stage of a pipeline or one branch of a dispatch (pipeGeom and dispGeom in zoom.html)."""
    if e["type"] == "pipeline":
        n = len(e["stages"])
        return (e["w"] - (68 if e.get("onion") else 52) - 26 * (n - 1)) / n
    n = len(e["branches"])
    return (e["w"] - 24 - 14 * (n - 1)) / n


def branch_text(e, i):
    """What stands on the line to branch i."""
    q = e["branches"][i]
    if e["by"] == "hash":
        return f"% {len(e['branches'])} = {i}"
    if e["by"] == "round":
        return f"第 {i + 1} 个"
    if q.get("default"):
        return "其余"
    return " / ".join(map(str, q["when"])) if isinstance(q["when"], list) else f"{q['when']['lo']} ≤ 值 < {q['when']['hi']}"


def machine_room(e):
    """What is wrong with the size of a state machine (smGeom in zoom.html): states in one row or two, every transition an arc whose label has a lane of its own."""
    S, W = e["states"], e["w"] - 24
    want, n = max(56, min(130, max(text_units(q["label"]) for q in S) * 13 + 20)), len(S)
    per = n if n * (want + 30) <= W else -(-n // 2)
    w = min(want, W / per - 30)
    if w < 48:
        return [f"{e['id']} is too narrow for {n} states: it needs w >= {24 + 78 * per}"]
    at = {q["id"]: (i // per, i % per) for i, q in enumerate(S)}
    T, ports = [], {}
    for k, t in enumerate(e["transitions"]):
        (ra, ca), (rb, cb) = at[t["from"]], at[t["to"]]
        up = ca < cb if ra == rb and ca != cb else ra == 0
        sides = ("t", "t") if ra == rb and up else ("b", "b") if ra == rb else ("b", "t") if ra < rb else ("t", "b")
        T.append({"on": t["on"], "group": ("up" if up else "down") + str(ra) if ra == rb else "cross", "x": [0, 0]})
        for end, (st, side, dx) in enumerate(((t["from"], sides[0], cb - ca), (t["to"], sides[1], ca - cb))):
            ports.setdefault((st, side), []).append(((1 / dx if dx else 0, -k if dx > 0 else k, end), k, end))
    for (st, side), L in ports.items():
        for j, (_, k, end) in enumerate(sorted(L)):
            T[k]["x"][end] = 12 + W / per * (at[st][1] + .5) + (w - 12) * ((j + 1) / (len(L) + 1) - .5)
    lanes = {}
    for q in sorted(T, key=lambda q: abs(q["x"][0] - q["x"][1])):
        lw = min(W, text_units(q["on"]) * 11)
        mid = max(8 + lw / 2, min(e["w"] - 8 - lw / 2, sum(q["x"]) / 2))
        a, b, L = min(q["x"] + [mid - lw / 2 - 5]), max(q["x"] + [mid + lw / 2 + 5]), lanes.setdefault(q["group"], [])
        free = next((l for l in L if all(b <= c or d <= a for c, d in l)), None)
        if free is None:
            L.append([])
            free = L[-1]
        free.append((a, b))
    c = lambda g: len(lanes.get(g, []))
    gap = lambda n, more: n * 20 + more if n else 0
    two = per < n
    need = flow_top(e) + 4 + gap(c("up0"), 14) + 34 + gap(c("down0"), 16) + (max(24 - gap(c("down0"), 16), gap(c("cross"), 20) + gap(c("up1"), 14)) + 34 + gap(c("down1"), 16) if two else 0) + 8
    return [f"{e['id']} is too low for {n} states and {len(T)} transitions: it needs h >= {need}, got {e['h']}"] if e["h"] < need else []


def check_flow_tool(e, E, ops, R):
    """The fields of a loop, a pipeline, a dispatch or a state machine. False when it is too broken to replay."""
    typ, before = e.get("type"), len(R.err)
    if typ not in FLOW_LISTS:
        return True
    name, (key, low, high) = f"scene entity {e['id']}: {typ}", FLOW_LISTS[typ]
    L = e.get(key)
    if not isinstance(L, list) or not all(isinstance(q, dict) and is_id(q.get("id")) and "/" not in q["id"] and has_text(q.get("label")) for q in L):
        R.e(f"{name} needs {key}, each with an id (a text without a slash) and a label")
        return False
    ids = [q["id"] for q in L]
    if len(set(ids)) < len(ids):
        R.e(f"{name}: two {key} have the same id")
    if not low <= len(L) <= high:
        R.e(f"{name}: {len(L)} {key} cannot be drawn; it takes {low} to {high}")
    sized = is_num(e.get("w")) and is_num(e.get("h"))
    mine = [o for o in ops if o.get("ent") == e["id"]]
    room = []
    if typ == "loop":
        if "by" in e and E.get(e["by"] if isinstance(e["by"], str) else None, {}).get("type") != "thread":
            R.e(f"{name}: by must name a thread of the scene, got {e['by']}")
        elif sized and len(R.err) == before:
            room = loop_room(e, (E[e["by"]].get("title") or e["by"]) if "by" in e else "当前")
    elif typ == "pipeline":
        for k in ("onion", "exclusive"):
            if not isinstance(e.get(k, False), bool):
                R.e(f"{name}: {k} is true or false, got {e[k]}")
        h = flow_top(e) + 30 + (68 if e.get("onion") else 34)
        if sized and len(R.err) == before and (cell_width(e) < 56 or e["h"] < h):
            room = [f"{e['id']} is too small for {len(L)} stages: it needs at least {(68 if e.get('onion') else 52) + 82 * len(L) - 26} x {h}, got {e['w']} x {e['h']}"]
    elif typ == "dispatch":
        by, others = e.get("by"), [q for q in L if q.get("default")]
        if by not in ("match", "hash", "round"):
            R.e(f"{name}: by must be match, hash or round, got {by}")
        elif by != "round" and not has_text(e.get("key")):
            R.e(f"{name} needs key: the name of what it looks at")
        if by == "match":
            for q in L:
                v = q.get("when")
                spread = isinstance(v, dict) and set(v) == {"lo", "hi"} and is_num(v["lo"]) and is_num(v["hi"]) and v["lo"] < v["hi"]
                if q.get("default") not in (None, True) or (("when" in q) == bool(q.get("default"))):
                    R.e(f"{name}: branch {q['id']} needs either when or default: true")
                elif "when" in q and not spread and not (isinstance(v, list) and v and all(is_key(k) for k in v)):
                    R.e(f"{name}: branch {q['id']}: when must be a list of values or {{lo, hi}} with lo < hi, got {v}")
            if len(others) > 1:
                R.e(f"{name}: only one branch can be the default, got {', '.join(q['id'] for q in others)}")
        elif any("when" in q or "default" in q for q in L):
            R.e(f"{name}: when and default are for by: match; by: {by} works out the branch without them")
        h = flow_top(e) + 38 + 56 + 46 + (32 if any(o.get("op") == "choose" and "item" in o for o in mine) else 0) + 10
        if sized and len(R.err) == before:
            w = cell_width(e)
            wide = [i for i in range(len(L)) if text_units(branch_text(e, i)) * 9 > w + 10]
            if w < 64 or e["h"] < h:
                room = [f"{e['id']} is too small for {len(L)} branches: it needs at least {10 + 78 * len(L)} x {h}, got {e['w']} x {e['h']}"]
            elif wide:
                room = [f"{e['id']} is too narrow to write what leads to branch {ids[wide[0]]}: {branch_text(e, wide[0])}"]
    else:
        T = e.get("transitions")
        if e.get("start") not in ids:
            R.e(f"{name}: start must name one of the states, got {e.get('start')}")
        if not isinstance(e.get("final", []), list) or any(i not in ids for i in e.get("final", [])):
            R.e(f"{name}: final must be a list of its states, got {e['final']}")
        if not isinstance(T, list) or not all(isinstance(t, dict) and is_id(t.get("on")) for t in T):
            R.e(f"{name} needs transitions, each {{from, to, on}}, on being a text")
            return False
        for i, t in enumerate(T):
            for k in ("from", "to"):
                if t.get(k) not in ids:
                    R.e(f"{name}: transition \"{t['on']}\": {k} names no state: {t.get(k)}")
            if any(q["on"] == t["on"] and q.get("from") == t.get("from") for q in T[:i]):
                R.e(f"{name}: two transitions leave {t.get('from')} on \"{t['on']}\"; which one is taken would not be decided")
        if len(T) > EDGE_MAX:
            R.e(f"{name}: {len(T)} transitions cannot be drawn; it takes at most {EDGE_MAX}")
        if sized and len(R.err) == before:
            room = machine_room(e)
    for m in room:
        R.e(f"scene entity {m}")
    return len(R.err) == before


def is_key(v):
    return is_num(v) or is_id(v)


class Flows:
    """Which station, stage, branch or state comes next. The scene only says "one further"; where that is, and whether it is allowed at all, follows here.
    Same rules as in sceneCore of template/zoom.html (these four tools): change both together."""

    def __init__(self, waits, ops):
        self.w, self.E, self.ent, self.ops, self.hashes = waits, waits.E, waits.ent, ops, {}   # hashes: (dispatch, key) -> the hash it was given
        for i, e in self.E.items():
            self.ent[i].update({"loop": lambda: {"at": None, "round": 0, "skipped": [], "stopped": False},
                                "pipeline": lambda: {"inside": {}, "mark": None},          # item / the marker without one -> {stage, dir: in or out}
                                "dispatch": lambda: {"last": None, "counts": {q["id"]: 0 for q in e["branches"]}, "next": 0, "parked": {}},   # parked: item -> branch
                                "statemachine": lambda: {"cur": e["start"], "last": None}}.get(e.get("type"), dict)())

    def leaves(self, o):
        """Whether this op takes its item away from where it is (one stage further is still the same pipeline)."""
        return o["op"] in ("spawn", "move", "gone", "send", "choose") or (o["op"] == "fanout" and not o.get("keep")) or (o["op"] == "advance" and o["item"] not in self.ent.get(o.get("ent"), {}).get("inside", {}))

    def leave(self, o):
        i, out = o["item"], []
        for eid, x in self.ent.items():
            x.get("parked", {}).pop(i, None)
            p = x.get("inside", {}).pop(i, None)
            if p and o["op"] != "gone" and not self.done(self.E[eid], p):
                out.append(f"{i} has not finished {eid}: it is at {p['stage']}, on its way {p['dir']}; it can only leave {'on its way out of the first stage' if self.E[eid].get('onion') else 'the last stage'} (gone takes it off anywhere)")
        return out

    @staticmethod
    def done(e, p):
        return p["dir"] == "out" and p["stage"] == e["stages"][0]["id"] if e.get("onion") else p["stage"] == e["stages"][-1]["id"]

    def crowd(self, ent, place, L, width):
        """What is wrong with these items side by side."""
        need = sum(item_width(self.w.items, self.ops, i) if i else 22 for i in L) + 6 * (len(L) - 1) + 8
        return [f"{ent} is too narrow for {', '.join(i or 'the marker' for i in L)} side by side at {place}: it needs {need:.0f} there and has {width:.0f}"] if need > width else []

    def apply(self, o):
        """One op. Returns what is wrong with it (and then changes nothing)."""
        op, ent = o["op"], o.get("ent")
        e = self.E.get(ent)
        if e is None:
            return [] if "ent" in o else [f"{op} needs ent"]       # an unknown entity is reported by the caller
        typ = e.get("type")
        if typ not in FLOW_OPS[op]:
            return [f"{op} needs ent to be {' or '.join(FLOW_OPS[op])}, and {ent} is a {typ}"]
        if "item" in o and typ in ("loop", "statemachine"):
            return [f"{op}: items cannot sit in a {typ} ({ent})"]
        if "item" in o and o["item"] not in self.w.alive:
            return []                                              # not there: reported by the caller
        return getattr(self, typ)(o, self.ent[ent], e) or []

    def loop(self, o, x, e):
        op, ent, ids, by = o["op"], o["ent"], [q["id"] for q in e["stations"]], e.get("by")
        if by in self.w.asleep:
            return [f"{by} is blocked on {self.w.asleep[by]}; it cannot {op} until it is let go"]
        if x["stopped"]:
            return [f"{op}: loop {ent} has been left; nothing goes round in it any more"]
        if op == "break":
            if x["at"] is None:
                return [f"break: loop {ent} has not started"]
            x.update(at=None, stopped=True)
            return
        if "to" in o and o["to"] not in ids:
            return [f"advance: {ent} has no station {o['to']}"]
        i = ids.index(x["at"]) if x["at"] else -1
        k = ids.index(o["to"]) if "to" in o else (i + 1) % len(ids)
        if "expect" in o and o["expect"] != ids[k]:
            return [f"advance: {ent} goes to {ids[k]}, and the scene expects {o['expect']}"]
        again = i < 0 or k <= i                                    # a new round; what lies before its first stop is skipped as well
        x.update(at=ids[k], round=x["round"] + again, skipped=ids[:k] if again else x["skipped"] + ids[i + 1:k])

    def pipeline(self, o, x, e):
        op, ent, ids, i = o["op"], o["ent"], [q["id"] for q in e["stages"]], o.get("item")
        p, who = x["inside"].get(i) if i else x["mark"], i or "the marker"
        k, last = ids.index(p["stage"]) if p else -1, len(ids) - 1
        if op == "turn":
            if not e.get("onion"):
                return [f"turn: {ent} is not an onion; its items only go forward"]
            if p is None:
                return [f"turn: {who} is not in {ent}"]
            if p["dir"] == "out":
                return [f"turn: {who} is on its way out of {ent} already"]
            if k == last:
                return [f"turn: {who} is at the innermost stage {ids[k]}; advance turns it round by itself"]
            to = {"stage": ids[k], "dir": "out"}
        elif p and self.done(e, p):
            return [f"advance: {who} is through {ent}{'; take it out with move' if i else ''}"]
        elif p and (p["dir"] == "out" or k == last):
            to = {"stage": ids[k - 1], "dir": "out"}
        else:
            to = {"stage": ids[k + 1], "dir": "in"}
        if "expect" in o and o["expect"] != to["stage"]:
            return [f"{op}: {who} goes to {to['stage']} of {ent}, and the scene expects {o['expect']}"]
        there = [j for j, q in x["inside"].items() if q == to] + ([None] if x["mark"] == to else [])
        place = to["stage"] + (f" ({to['dir']})" if e.get("onion") else "")
        if there and e.get("exclusive"):
            return [f"{op}: {who} cannot go to {place} of {ent}: {there[0] or 'the marker'} is there, and only one fits (exclusive)"]
        if len(there) == LANE_MAX:
            return [f"{op}: {LANE_MAX} are at {place} of {ent} already, more than that cannot be drawn"]
        room = self.crowd(ent, place, there + [i], cell_width(e))
        if room:
            return room
        if i:
            x["inside"][i] = to
            self.w.hand[i] = ent
        else:
            x["mark"] = to

    def dispatch(self, o, x, e):
        ent, by, L, key, i = o["ent"], e["by"], e["branches"], o.get("key"), o.get("item")
        if not is_key(key) and (by != "round" or "key" in o):
            return [f"choose on {ent} needs key, a text or a number{': the ' + e['key'] + ' it looks at' if by != 'round' else ' when given'}"]
        if (by == "hash") != ("hash" in o) or not is_count(o.get("hash", 0), 0):
            return [f"choose on {ent}: hash is a whole number >= 0, on a dispatch by hash and only there; got {o.get('hash')}"]
        if by == "match":
            fits = lambda v: v["lo"] <= key < v["hi"] if isinstance(v, dict) and is_num(key) else key in v if isinstance(v, list) else False
            q = next((q for q in L if "when" in q and fits(q["when"])), None) or next((q for q in L if q.get("default")), None)
            if q is None:
                return [f"choose: {key} matches no branch of {ent}, and it has no default"]
        elif by == "hash":
            if self.hashes.get((ent, key), o["hash"]) != o["hash"]:
                return [f"choose: the hash of {key} was {self.hashes[ent, key]} before, and is {o['hash']} now"]
            q = L[o["hash"] % len(L)]
        else:
            q = L[x["next"]]
        if "expect" in o and o["expect"] != q["id"]:
            return [f"choose: {key if by != 'round' else 'the turn'} goes to {q['id']} on {ent}, and the scene expects {o['expect']}"]
        if i:
            there = [j for j, b in x["parked"].items() if b == q["id"]]
            if len(there) == BRANCH_MAX:
                return [f"choose: {BRANCH_MAX} wait on branch {q['id']} of {ent} already, more than that cannot be drawn; move them on first"]
            room = self.crowd(ent, q["id"], there + [i], cell_width(e))
            if room:
                return room
            x["parked"][i] = q["id"]
            self.w.hand[i] = ent
        if by == "hash":
            self.hashes[ent, key] = o["hash"]
        if by == "round":
            x["next"] = (x["next"] + 1) % len(L)
        x["counts"][q["id"]] += 1
        x["last"] = {"key": key, "hash": o.get("hash"), "branch": q["id"]}

    def statemachine(self, o, x, e):
        ent, cur = o["ent"], x["cur"]
        if "on" not in o and "to" not in o:
            return ["go needs on (what happens) or to (the next state)"]
        if cur in e.get("final", []):
            return [f"go: {ent} is in {cur}, a final state; nothing leads on from there"]
        ways = [t for t in e["transitions"] if t["from"] == cur]
        hits = [t for t in ways if all(t[k] == o[k] for k in ("on", "to") if k in o)]
        if not hits:
            said = " ".join(str(o[k]) if k == "on" else f"-> {o[k]}" for k in ("on", "to") if k in o)
            return [f"go: {ent} is in {cur}, and there is no transition {said} from there; what there is: {', '.join(t['on'] + ' -> ' + t['to'] for t in ways) or 'none'}"]
        if len(hits) > 1:
            return [f"go: {len(hits)} transitions lead from {cur} to {o['to']} on {ent}; say which one with on: {', '.join(t['on'] for t in hits)}"]
        x.update(cur=hits[0]["to"], last={k: hits[0][k] for k in ("from", "to", "on")})


# one thing in several hands: an item copied, handed to every subscriber, or lent out where it is
SHARE_OPS = ("copy", "fanout", "borrow", "unborrow")
HOLDERS = ("thread", "external", "queue", "stack")                 # they take an item without being told a row or a node


class Shares:
    """Who gets a copy, and who still borrows. The scene only says "send it to everyone who listens"; who that is follows from the wires shown right now.
    Same rules as in sceneCore of template/zoom.html (twin, fansOut, giveBack): change both together."""

    def __init__(self, waits, wires):
        self.w, self.wires = waits, wires
        self.shown = {w["id"]: not w.get("hidden") for w in wires}
        self.source = {}                                           # item -> what it was copied from, None when it was spawned. Also of those that are gone: an id names one thing in the whole scene

    def named(self, op, i, src=None):
        """An id stands for one thing, drawn in one way: either spawned, or a copy of one certain item."""
        if self.source.setdefault(i, src) == src:
            return []
        was = self.source[i]
        return [f"{op}: {i} already names {'a copy of ' + was if was else 'a thing of its own'} in this scene; take another id"]

    def apply(self, o):
        """One op. Returns what is wrong with it (and then changes nothing), and the copies it makes: [(id, where it goes)]."""
        op, i = o["op"], o.get("item")
        if "item" not in o:
            return [f"{op} needs an item"], []
        if i not in self.w.alive:
            return [], []                                          # not there: reported by the caller
        return getattr(self, "do_" + op)(o, i)

    def twin(self, op, i, new):
        """What is wrong with a copy of i called new."""
        if new in self.w.alive:
            return [f"{op}: {new} is already in the scene; it has to go before there can be another one"]
        f, own = self.w.fut.get(i), self.w.items.get(new, {})
        if f and f["s"] == "wait":
            return [f"{op}: future {i} has no result yet, so there is nothing to copy; whoever needs the result can await {i} itself"]
        if (own.get("kind", self.w.items[i].get("kind")) == "future") != bool(f):
            return [f"{op}: {new} is declared as {own['kind']}, and what it is copied from is {'a' if f else 'no'} future"]
        return self.named(op, new, i)

    def make(self, i, new, result, says):
        """result: what the future i has come to, None when it is not one; says: its fields (i itself may be gone by now)."""
        self.w.says[new] = {**says, **self.w.items.get(new, {})}
        self.w.items[new] = {**self.w.items[i], **self.w.items.get(new, {}), "copyOf": i}
        self.w.alive.add(new)
        if result:
            self.w.fut[new] = dict(result)

    def do_copy(self, o, i):
        if not is_id(o.get("as")):
            return ["copy needs as: the id of the new item"], []
        bad = self.twin("copy", i, o["as"])
        return bad, [] if bad else [(o["as"], o.get("to"))]

    def do_fanout(self, o, i):
        at = self.w.hand.get(i)
        out = [w for w in self.wires if w["a"][0] == at]
        if not isinstance(o.get("keep", False), bool):
            return [f"fanout: keep is true or false, got {o['keep']}"], []
        if "wires" in o:
            if not isinstance(o["wires"], list):
                return [f"fanout: wires must be a list of wires, got {o['wires']}"], []
            for k in o["wires"]:
                if k not in self.shown:
                    return [f"fanout: unknown wire {k}"], []
                if k not in [w["id"] for w in out]:
                    return [f"fanout: wire {k} does not lead away from {at}, where {i} is"], []
        to = []                                                    # everybody once, in the order the wires are declared
        for w in out:
            if self.shown[w["id"]] and w["id"] in o.get("wires", self.shown) and w["b"][0] not in to:
                to.append(w["b"][0])
        if "expect" in o and o["expect"] != to:
            return [f"fanout: {i} goes to {to}, and the scene expects {o['expect']}"], []
        for e in to:
            typ = self.w.E.get(e, {}).get("type")
            if typ not in HOLDERS:
                return [f"fanout: {e} would get a copy of {i}, and a {typ} cannot take one (only {', '.join(HOLDERS)})"], []
            bad = self.twin("fanout", i, f"{i}@{e}")
            if bad:
                return bad, []
        return [], [(f"{i}@{e}", [e]) for e in to]

    def do_borrow(self, o, i):
        L, who = self.w.borrows.setdefault(i, []), o.get("who")
        bad = self.w.nobody("borrow", who)
        if not bad and not isinstance(o.get("mut", False), bool):
            bad = [f"borrow: mut is true or false, got {o['mut']}"]
        if not bad and who == i:
            bad = [f"borrow: {i} cannot borrow itself"]
        if not bad and who in [q["who"] for q in L]:
            bad = [f"borrow: {who} already borrows {i}"]
        if not bad and L and L[0]["mut"]:
            bad = [f"borrow: {L[0]['who']} borrows {i} exclusively (mut); nobody else can until it is given back"]
        if not bad and L and o.get("mut"):
            bad = [f"borrow: {who} wants {i} for itself (mut), and {', '.join(q['who'] for q in L)} still borrows it"]
        if not bad:
            L.append({"who": who, "mut": o.get("mut", False)})
        return bad, []

    def do_unborrow(self, o, i):
        L = self.w.borrows.get(i, [])
        left = [q for q in L if q["who"] != o.get("who")]
        if len(left) == len(L):
            return [f"unborrow: {o.get('who')} does not borrow {i}"], []
        if "expect" in o and o["expect"] != len(left):
            return [f"unborrow: {len(left)} still borrow {i} after that, and the scene expects {o['expect']}"], []
        self.w.borrows[i] = left
        return [], []


# calls to another machine
CALL_OPS = {"rpc": ("ok", "lost", "dup"), "reply": ("ok", "lost"), "timeout": None}   # the fates each may have
SIGNS = 3                                                          # how many calls can stand at each end of a wire
SIGNH = 21                                                         # from one sign to the next: the same number as in zoom.html


class Calls:
    """What becomes of a call to another machine. The scene says what the network did to each message (fate); how often the call is carried out,
    who still waits and which answer comes too late follow here. Same rules as in sceneCore of template/zoom.html (rpc, reply, timeout): change both together."""

    def __init__(self, waits, wires, shown):
        self.w, self.wires, self.shown = waits, {w["id"]: w for w in wires}, shown
        self.calls = {}                                            # id -> {wire, attempt, caller: wait / done / timeout, arrived, ran, owed: arrivals not answered yet, late}

    def apply(self, o):
        """One op. Returns what is wrong with it (and then changes nothing)."""
        op, i = o["op"], o.get("id")
        if not is_id(i):
            return [f"{op} needs id: the name of the call"]
        if CALL_OPS[op] and o.get("fate") not in CALL_OPS[op]:
            return [f"{op}: fate must be one of {list(CALL_OPS[op])}, got {o.get('fate')}"]
        if op != "rpc" and i not in self.calls:
            return [f"{op}: no call {i} was ever sent"]
        if "wire" in o and i in self.calls and o["wire"] != self.calls[i]["wire"]:
            return [f"{op}: call {i} runs along {self.calls[i]['wire']}, not {o['wire']}; another wire is another call"]
        wire = o.get("wire") if op == "rpc" else self.calls[i]["wire"]
        if wire is None:
            return ["rpc needs wire: the one it runs along"]
        if wire not in self.wires:
            return []                                              # reported by the caller
        if op != "timeout" and not self.shown[wire]:
            return [f"{op}: wire {wire} is hidden; nothing can run along it"]
        return getattr(self, op)(o, i, self.wires[wire])

    def rpc(self, o, i, w):
        who, L = w["a"][0], [k for k, c in self.calls.items() if c["wire"] == w["id"]]
        c = dict(self.calls.get(i) or {"wire": w["id"], "attempt": 0, "caller": "", "arrived": 0, "ran": 0, "owed": 0, "late": 0})
        if i in self.w.E or i in self.w.items:
            return [f"rpc: {i} is already the name of an {'entity' if i in self.w.E else 'item'}; give the call another id"]
        if c["caller"] == "wait":
            return [f"rpc: {who} still waits for {i}; it can only send it again after a timeout"]
        if c["caller"] == "done":
            return [f"rpc: {i} has its answer already; a new call needs a new id"]
        if who in self.w.asleep:
            return [f"{who} is blocked on {self.w.asleep[who]}; it cannot rpc until it is let go"]
        if i not in L and len(L) == SIGNS:
            return [f"rpc: wire {w['id']} already shows {', '.join(L)}; there is no room for a call more than {SIGNS} at its ends"]
        c.update(attempt=c["attempt"] + 1, caller="wait")
        for _ in range({"ok": 1, "dup": 2, "lost": 0}[o["fate"]]):   # carried out every time it gets there, unless the other side knows it
            c["arrived"] += 1
            c["owed"] += 1
            if not (w.get("dedup") and c["ran"]):
                c["ran"] += 1
        bad = self.expected(o, {"ran": c["ran"]}, f"{i} has been carried out {c['ran']} times by now") or self.room(w, i, c)
        if not bad:
            self.calls[i] = c
            self.w.block(who, i)
        return bad

    def reply(self, o, i, w):
        c, who, by = self.calls[i], w["a"][0], w["b"][0]
        if not c["owed"]:
            return [f"reply: {by} has no request {i} left to answer: {c['arrived']} got there, all of them answered" if c["arrived"] else f"reply: no request {i} ever got to {by}"]
        if by in self.w.asleep:
            return [f"{by} is blocked on {self.w.asleep[by]}; it cannot reply until it is let go"]
        how = "lost" if o["fate"] == "lost" else "done" if c["caller"] == "wait" else "late"
        bad = self.expected(o, how, f"the answer to {i} is {how}")
        n = dict(c, owed=c["owed"] - 1, late=c["late"] + (how == "late"), caller="done" if how == "done" else c["caller"])
        bad = bad or self.room(w, i, n)
        if not bad:
            self.calls[i] = n
            if how == "done":
                self.w.wake(who)
        return bad

    def timeout(self, o, i, w):
        if "expect" in o:
            return ["timeout has nothing to expect: the caller stops waiting"]
        if self.calls[i]["caller"] != "wait":
            return [f"timeout: {w['a'][0]} does not wait for {i}: {'it has its answer' if self.calls[i]['caller'] == 'done' else 'it has given up already'}"]
        self.calls[i]["caller"] = "timeout"
        self.w.wake(w["a"][0])
        return []

    @staticmethod
    def expected(o, got, said):
        return [f"{o['op']}: {said}, and the scene expects {o['expect']}"] if "expect" in o and o["expect"] != got else []

    @staticmethod
    def signs(i, c, dedup):
        """What stands at the caller's and at the other end (signText in zoom.html)."""
        late = f" · 迟到 ×{c['late']}" if c["late"] else ""
        return (f"{i} " + (f"等应答 · 第 {c['attempt']} 次" if c["caller"] == "wait" else ("✓ 拿到了" if c["caller"] == "done" else "超时") + late),
                f"{i} " + ("重复 · 没再执行" if dedup and c["arrived"] > c["ran"] else f"执行 ×{c['ran']}" if c["ran"] else "没收到"))

    def room(self, w, i, c):
        """The signs at both ends must not meet in the middle of a level wire, nor of one that runs straight up or down."""
        a, b = (self.w.E.get(w[k][0], {}) for k in "ab")
        if not all(is_num(e.get(k)) for e in (a, b) for k in "xywh"):
            return []
        sides = {w["a"][1], w["b"][1]}
        (ax, ay), (bx, by) = [(e["x"] + {"l": 0, "r": e["w"]}.get(q[1], e["w"] * (q[2] if len(q) > 2 else .5)), e["y"] + {"t": 0, "b": e["h"]}.get(q[1], e["h"] * (q[2] if len(q) > 2 else .5))) for e, q in ((a, w["a"]), (b, w["b"]))]
        L = {k: q for k, q in self.calls.items() if q["wire"] == w["id"]}
        L[i] = c
        if sides == {"l", "r"} and abs(ay - by) < len(L) * SIGNH + 14:
            need, has = sum(max(text_units(t) for t in side) * 11 + 24 for side in zip(*(self.signs(k, q, w.get("dedup")) for k, q in L.items()))) + 12, abs(ax - bx)
        elif sides == {"t", "b"} and abs(ax - bx) < 40:
            need, has = 2 * (len(L) * SIGNH + 16), abs(ay - by)
        else:
            return []
        return [f"no room for the signs at both ends of wire {w['id']}: they need {need:.0f} between {w['a'][0]} and {w['b'][0]}, and there is {has:.0f}"] if need > has else []


# two things side by side
PAIR_OPS = ("compare", "uncompare")
PAIR_TYPES = ("array", "record", "tensor", "tree", "map")
NEAR = 1e-9                                                        # numbers this close count as equal, as everywhere in a tensor


def shown_text(v):
    """A value as the page writes it (String(v) in JavaScript): "18" and 18 look the same, so they are the same."""
    if isinstance(v, bool):
        return str(v).lower()
    if isinstance(v, float):
        return str(int(v)) if v == int(v) else format(Decimal(repr(v)), "f")
    return "" if v is None else str(v)


class Pairs:
    """Where two things of one kind differ. The scene only says "hold these two side by side". The finding stands until one of the two changes.
    Same rules as in sceneCore of template/zoom.html (placesOf, differ): change both together."""

    def __init__(self, waits, trees):
        self.w, self.E, self.trees, self.now = waits, waits.E, trees, None      # now: {a, b, what, same, diff, onlyA, onlyB}
        self.cells = {i: {} for i, e in self.E.items() if e.get("type") == "array"}   # array -> {cell: what is written in it}
        self.labels = {i: {n["id"]: n.get("label") for n in self.E[i].get("nodes") or [] if isinstance(n, dict) and "id" in n} for i in trees}   # tree -> {node: label}
        self.rows = {(i, r.get("id")): [] for i, e in self.E.items() if e.get("type") == "map" for r in e.get("rows") or []}   # (map, row) -> the items in it

    def written(self, o):
        """put / clear on an array, node / unnode on a tree: what stands there now."""
        ent = o["ent"]
        if ent in self.cells:
            self.cells[ent][cell_index(self.E[ent], o["at"])] = shown_text(o.get("v")) if o["op"] == "put" else ""
        else:
            L, n = self.labels[ent], o.get("id")
            if n not in self.trees[ent]:
                L.pop(n, None)
            elif n not in L:
                L[n] = o.get("label")
            elif isinstance(o.get("set"), dict) and "label" in o["set"]:
                L[n] = o["set"]["label"]

    def left(self, i):
        for L in self.rows.values():
            if i in L:
                L.remove(i)

    def face(self, i):
        """What an item says. An item is only ever in one place, so two rows never hold the very same one."""
        q, f, root = self.w.says.get(i, {}), self.w.fut.get(i), i
        label, name = q.get("label"), i
        while label is None and root is not None:
            d = self.w.items.get(root, {})
            label, name, root = d.get("label"), root, d.get("copyOf")
        return [name if label is None else label, shown_text(q.get("tag")), q.get("done") or 0, q.get("total") or 1, [f["s"], shown_text(f["v"])] if f else None]

    def places(self, i):
        """Every place in the thing: (at, what is there, in a tree what the node hangs from)."""
        e, x = self.E[i], self.w.ent[i]
        typ = e["type"]
        if typ == "array":
            return [(n, self.cells[i].get(n, ""), None) for n in range(e["cols"] * e["rowsN"])]
        if typ == "record":
            return [(k, shown_text(x["vals"].get(k)), None) for f in e["fields"] for k in [f["id"]] + [f"{f['id']}.{g['id']}" for g in f.get("fields") or []]]
        if typ == "tensor":
            return [(list(at), x["vals"].get(",".join(map(str, at))), None) for at in itertools.product(*map(range, x["shape"]))]
        if typ == "tree":
            return [(n, shown_text(n if self.labels[i].get(n) is None else self.labels[i][n]), p) for n, p in self.trees[i].items()]
        return [(r["id"], [self.face(k) for k in self.rows[i, r["id"]]], None) for r in e["rows"]]

    def look(self):
        """What the two that are compared look like, None when none are."""
        return self.now and [(self.w.ent[self.now[k]].get("shape"), self.places(self.now[k])) for k in "ab"]

    def differ(self, a, b):
        typ, A, B = self.E[a]["type"], self.places(a), self.places(b)
        out = {"a": a, "b": b, "what": "values", "same": True, "diff": [], "onlyA": [], "onlyB": []}
        if typ == "tensor":
            eq = self.w.ent[a]["shape"] == self.w.ent[b]["shape"]
            if not eq or any(all(v is None for _, v, _ in L) for L in (A, B)):
                return dict(out, what="shape", same=eq)            # two shapes, or nothing but a shape on one side: no cells to compare
        there = {str(at): (v, p) for at, v, p in B}
        for at, v, p in A:
            if str(at) not in there:
                out["onlyA"].append(at)
                continue
            w, q = there.pop(str(at))
            other, moved = abs(v - w) > NEAR if is_num(v) and is_num(w) else v != w, p != q
            if other or moved:
                out["diff"].append({"at": at, "how": "both" if other and moved else "parent" if moved else {"tree": "label", "map": "items"}.get(typ, "value")})
        out["onlyB"] = [at for at, _, _ in B if str(at) in there]
        out["same"] = not (out["diff"] or out["onlyA"] or out["onlyB"])
        return out

    def apply(self, o):
        """One op. Returns what is wrong with it (and then changes nothing)."""
        if o["op"] == "uncompare":
            bad = [] if self.now else ["uncompare: nothing is compared right now (a comparison is dropped by itself when one of the two changes)"]
            self.now = None
            return bad
        a, b = o.get("a"), o.get("b")
        for i in (a, b):
            if not isinstance(i, str) or i not in self.E:
                return [f"compare needs a and b, two entities of this scene; got {i}"]
        ta, tb = self.E[a].get("type"), self.E[b].get("type")
        if a == b:
            return [f"compare: a and b are both {a}"]
        if ta != tb:
            return [f"compare: {a} is a {ta} and {b} is a {tb}; only two of the same type can be compared"]
        if ta not in PAIR_TYPES:
            return [f"compare: a {ta} cannot be compared (only {', '.join(PAIR_TYPES)})"]
        if ta == "array" and any(self.E[a][k] != self.E[b][k] for k in ("cols", "rowsN")):
            return [f"compare: {a} has {self.E[a]['rowsN']} x {self.E[a]['cols']} cells and {b} has {self.E[b]['rowsN']} x {self.E[b]['cols']}; they must have the same shape"]
        now = self.differ(a, b)
        bad = self.expected(o["expect"], now) if "expect" in o else []
        if not bad:
            self.now = now
        return bad

    @staticmethod
    def expected(want, now):
        if not isinstance(want, dict) or not want or set(want) - {"same", "diff"}:
            return [f"compare: expect takes same (true or false) and diff (how many places), got {want}"]
        n = len(now["diff"]) + len(now["onlyA"]) + len(now["onlyB"])   # what the sign on the page says
        if want.get("same", now["same"]) is not now["same"]:
            return [f"compare: {now['a']} and {now['b']} are {'the same' if now['same'] else 'not the same'}, and the scene expects same: {want['same']}"]
        if "diff" in want and now["what"] == "shape" and not now["same"]:
            return [f"compare: {now['a']} and {now['b']} have different shapes, so there are no places to count; leave out diff"]
        if want.get("diff", n) != n:
            return [f"compare: {now['a']} and {now['b']} differ in {n} places, and the scene expects {want['diff']}"]
        return []


def replay_scene(sc, R, upto=None):
    """Play every op, reporting the ones that meet a state they cannot. Stops after step `upto` (0: after the setup; None: all).
    Returns {"ent": {id: state}, "counts": {counter: value}, "fut": {item: state}, "hand": {item: the entity it is in},
    "stacks": {stack: its items, the top last}, "borrows": {item: who borrows it}, "copies": {item: what it was copied from},
    "calls": {call: how it stands}, "compare": what differs between the two held side by side, or None} as it is at that point."""
    E = {e["id"]: e for e in sc.get("entities") or []}
    # a tree's nodes come and go while the scene runs: replay them, so every op meets the tree it expects
    trees = {e["id"]: {n["id"]: n.get("parent") for n in e.get("nodes") or [] if isinstance(n, dict) and "id" in n}
             for e in E.values() if e.get("type") == "tree"}
    for tid, nodes in trees.items():
        for nid, par in nodes.items():
            if par is not None and par not in nodes:
                R.e(f"scene entity {tid}: node {nid} has unknown parent {par}")
    W = {w["id"] for w in sc.get("wires") or []}
    stacks = {e["id"]: [] for e in E.values() if e.get("type") == "stack"}
    counts = {e["id"]: e.get("value", 0) for e in E.values() if e.get("type") == "counter"}
    spans, points = {}, {}   # (entity, span id) / pointer id -> what it covers / joins right now

    def ref_ok(ref):
        """[array or tensor, cell] / [map, row] / [tree, graph, list, skiplist, heap, hashtable, log, record or callstack, one of its elements] / [entity]"""
        if not (isinstance(ref, list) and ref and ref[0] in E): return False
        e = E[ref[0]]
        if len(ref) == 1: return True
        if len(ref) != 2: return False
        if e.get("type") == "array": return cell_index(e, ref[1]) is not None
        if e.get("type") == "tensor": return maths.cell_ok(e["id"], ref[1])
        if e.get("type") == "map": return ref[1] in [r["id"] for r in e.get("rows") or []]
        return ref[1] in (list(trees[e["id"]]) if e.get("type") == "tree" else structs.names(e["id"]))

    items, alive = dict(sc.get("items") or {}), set()   # copies join as they are made
    waits = Waits(E, items, alive)
    records = Records(waits)
    structs = Structs(waits, scene_ops(sc))
    bytes_ = Bytes(waits, scene_ops(sc))
    maths = Maths(waits, scene_ops(sc))
    flows = Flows(waits, scene_ops(sc))
    shares = Shares(waits, sc.get("wires") or [])
    calls = Calls(waits, sc.get("wires") or [], shares.shown)
    pairs = Pairs(waits, trees)
    for e in E.values():
        if e.get("type") == "list":
            for m in structs.list_room(e, len(e["nodes"])): R.e(f"scene entity {m}")
    on = {}   # item -> [list or graph, node] it sits on
    OPS = {"spawn", "move", "gone", "set", "state", "var", "wire", "segs", "batch", "alloc", "free", "hash", "pulse", "flash", "run", "node", "unnode",
           "put", "clear", "cursor", "span", "point", "lookup", "count", "transfer", "cas"} | set(WAIT_OPS) | set(RECORD_OPS) | set(STRUCT_OPS) | set(BYTE_OPS) | set(MATH_OPS) | set(FLOW_OPS) | set(SHARE_OPS) | set(CALL_OPS) | set(PAIR_OPS)
    NEEDS = {"put": ("array", "tensor"), "clear": ("array", "tensor"), "cursor": ("array", "log", "ring", "record"), "span": ("array", "log", "record"), "count": ("counter",), "cas": ("counter",)}
    def land(i, loc, op, front, where):
        """Put an item (one that is not anywhere right now) into the entity, the row or the node loc."""
        if not (isinstance(loc, list) and loc and loc[0] in E): R.e(f"{where}: {'at' if op == 'spawn' else 'to'} must be [entity] or [map, row]; got {loc}")
        elif E[loc[0]].get("type") == "map" and (len(loc) < 2 or loc[1] not in {r["id"] for r in E[loc[0]].get("rows") or []}): R.e(f"{where}: map {loc[0]} needs a row id, got {loc}")
        elif E[loc[0]].get("type") == "tree" and (len(loc) < 2 or loc[1] not in trees[loc[0]]): R.e(f"{where}: tree {loc[0]} needs a node that exists at this point, got {loc}")
        elif E[loc[0]].get("type") in ("list", "graph"):
            if len(loc) < 2 or loc[1] not in structs.names(loc[0]): R.e(f"{where}: {E[loc[0]]['type']} {loc[0]} needs a node that exists at this point, got {loc}")
            else: on[i] = loc
        elif E[loc[0]].get("type") in ("group", "log", "array", "capacity", "counter", "lock", "bell", "timer", "timeline", "gate", "version", "skiplist", "heap", "hashtable", "ring", "record", "callstack", "tensor", "dist", "buckets", "loop", "statemachine"): R.e(f"{where}: items cannot sit in a {E[loc[0]]['type']} ({loc[0]})")
        elif E[loc[0]].get("type") in ("pipeline", "dispatch"): R.e(f"{where}: an item enters {E[loc[0]]['type']} {loc[0]} through {'advance' if E[loc[0]]['type'] == 'pipeline' else 'choose'}, not {op}")
        elif loc[0] in stacks:
            if front: R.e(f"{where}: front does not apply to a stack ({loc[0]}); a new item always goes on top")
            stacks[loc[0]].append(i)
        elif E[loc[0]].get("type") == "map": pairs.rows[loc[0], loc[1]].insert(0 if front else len(pairs.rows[loc[0], loc[1]]), i)
        for m in waits.arrive({"op": op, "item": i}, loc): R.e(f"{where}: {m}")
    def chk(o, where):
        was = pairs.look()
        play(o, where)
        if was and o.get("op") != "compare" and pairs.look() != was: pairs.now = None   # one of the two has changed: what was found no longer holds
    def play(o, where):
        op, copies = o.get("op"), []
        if op not in OPS:
            R.e(f"{where}: unknown op {op}"); return
        if op == "spawn":
            for m in shares.named(op, o.get("item")): R.e(f"{where}: {m}")
        if op == "wire" and o.get("id") in W: shares.shown[o["id"]] = o.get("show") is not False
        bad = waits.stuck(o["item"], op) if "item" in o and (op in ("advance", "turn") or flows.leaves(o)) else []
        if op in SHARE_OPS and not bad: bad, copies = shares.apply(o)
        for m in bad: R.e(f"{where}: {m}")
        if bad: return
        result, says = (waits.fut.get(o["item"]), dict(waits.says[o["item"]])) if copies else (None, None)
        if "item" in o:
            if o["item"] not in items: R.e(f"{where}: unknown item {o['item']}")
            elif op == "spawn": alive.add(o["item"])
            elif o["item"] not in alive: R.e(f"{where}: item {o['item']} used before spawn (or after gone)")
            away, out = flows.leaves(o), dict(o, op="gone") if op == "fanout" and not o.get("keep") else o   # turned into its copies: gone like any other
            if away:
                for m in waits.leave(out) + flows.leave(out): R.e(f"{where}: {m}")
            if out["op"] == "gone": alive.discard(o["item"])
            if away:
                on.pop(o["item"], None)
                pairs.left(o["item"])
            for sid, pile in stacks.items():   # wherever the item was, it leaves now; a stack only gives up its top
                if away and o["item"] in pile:
                    if pile[-1] != o["item"]: R.e(f"{where}: {o['item']} is not on top of stack {sid} (top is {pile[-1]}); only the top can leave")
                    pile.remove(o["item"])
        if op in ("spawn", "move"): land(o.get("item"), o.get("at" if op == "spawn" else "to"), op, o.get("front"), where)
        for new, loc in copies:
            shares.make(o["item"], new, result, says)
            land(new, loc, op, False, where)
        if "ent" in o and o["ent"] not in E: R.e(f"{where}: unknown entity {o['ent']}")
        for k in ("via", "wire"):
            if k in o and o[k] not in W: R.e(f"{where}: unknown wire {o[k]}")
        if op == "wire" and o.get("id") not in W: R.e(f"{where}: unknown wire {o.get('id')}")
        typ = E.get(o.get("ent"), {}).get("type")
        math_ = op in MATH_OPS or (op in MATH_SHARED and typ == MATH_SHARED[op])
        if op in STRUCT_OPS or op in BYTE_OPS or math_ or (op == "node" and typ == "list"):
            before = set(structs.names(o["ent"])) if o.get("ent") in E else set()
            tool = maths if math_ else bytes_ if op in BYTE_OPS or typ == "ring" else structs
            for m in tool.apply(o): R.e(f"{where}: {m}")
            for gone in before - set(structs.names(o["ent"]) if before else ()):
                for pid, p in points.items():
                    if [o["ent"], gone] in (p.get("from"), p.get("to")): R.e(f"{where}: pointer {pid} still points at {gone} in {o['ent']}; take it off first")
                for i, loc in on.items():
                    if loc == [o["ent"], gone]: R.e(f"{where}: {i} still sits on node {gone} of {o['ent']}; move it first")
            if op == "reshape":                                    # cells have no names of their own: look whether the pointers still find theirs
                for pid, p in points.items():
                    for k in ("from", "to"):
                        if p.get(k) and p[k][0] == o.get("ent") and not ref_ok(p[k]): R.e(f"{where}: pointer {pid} still points at {p[k][1]} in {o['ent']}; take it off first")
        elif op in ("node", "unnode"):
            nodes = trees.get(o.get("ent"))
            if nodes is None: R.e(f"{where}: {op} needs ent to be a tree{' or a list' if op == 'node' else ''} or a graph")
            elif op == "unnode":
                if o.get("id") not in nodes: R.e(f"{where}: node {o.get('id')} is not in the tree")
                elif o["id"] in nodes.values(): R.e(f"{where}: node {o['id']} still has children; remove or move them first")
                else:
                    del nodes[o["id"]]
                    for pid, p in points.items():
                        if [o["ent"], o["id"]] in (p.get("from"), p.get("to")): R.e(f"{where}: pointer {pid} still points at node {o['id']}; take it off first")
            elif o.get("id") in nodes:   # change a node that exists
                st_ = o.get("set")
                if not isinstance(st_, dict): R.e(f"{where}: node {o['id']} exists; change it with \"set\": {{label / note / tag / color / parent}}")
                elif "parent" in st_:
                    if st_["parent"] is not None and (st_["parent"] not in nodes or st_["parent"] == o["id"]): R.e(f"{where}: node {o['id']}: unknown parent {st_['parent']}")
                    else: nodes[o["id"]] = st_["parent"]
            else:                        # a new node
                if not o.get("id") or not str(o.get("label") or "").strip(): R.e(f"{where}: a new node needs id and label")
                elif o.get("parent") is not None and o["parent"] not in nodes: R.e(f"{where}: node {o['id']}: unknown parent {o.get('parent')}")
                else: nodes[o["id"]] = o.get("parent")
            if nodes is not None: pairs.written(o)
        elif op in FLOW_OPS:
            for m in flows.apply(o): R.e(f"{where}: {m}")
        if op in CALL_OPS or op in PAIR_OPS:
            for m in (calls if op in CALL_OPS else pairs).apply(o): R.e(f"{where}: {m}")
        if op == "set" and o.get("item") in alive and isinstance(o.get("set"), dict): waits.says[o["item"]].update(o["set"])
        if op == "state":
            if o.get("s") not in ("run", "blocked", "idle"): R.e(f"{where}: state s must be run / blocked / idle")
            elif o.get("ent") in E: waits.ent[o["ent"]].update(state=o["s"], on=o.get("on") or "")
        if op in RECORD_OPS or (op == "reset" and E.get(o.get("ent"), {}).get("type") == "gate"):
            for m in records.apply(o): R.e(f"{where}: {m}")
        elif op in WAIT_OPS:
            for m in waits.apply(o): R.e(f"{where}: {m}")
        if math_: pass
        elif op in NEEDS and "ent" not in o: R.e(f"{where}: {op} needs ent")
        elif op in NEEDS and o["ent"] not in E: pass   # reported above
        elif op in NEEDS and E[o["ent"]].get("type") not in NEEDS[op]: R.e(f"{where}: {op} needs ent to be {' or '.join(NEEDS[op])}, and {o['ent']} is a {E[o['ent']].get('type')}")
        elif op in ("put", "clear"):
            if not place_ok(E[o["ent"]], o.get("at")): R.e(f"{where}: {o['ent']} has no cell {o.get('at')}")
            if op == "put" and not str(o.get("v", "")).strip(): R.e(f"{where}: put needs a value v (use clear to empty a cell)")
            if o.get("who") and o["who"] != "other" and o["who"] not in items: R.e(f"{where}: unknown item {o['who']}")
            if place_ok(E[o["ent"]], o.get("at")): pairs.written(o)
        elif op == "cursor":
            if o.get("id") not in [c.get("id") for c in E[o["ent"]].get("cursors") or []]: R.e(f"{where}: unknown cursor {o.get('id')}")
            if not place_ok(E[o["ent"]], o.get("at")): R.e(f"{where}: cursor {o.get('id')} cannot go to {o.get('at')}: outside {o['ent']}")
            elif "cur" in waits.ent[o["ent"]]:
                bad = bytes_.cursor(o["ent"], o["id"], o["at"]) if "recs" in waits.ent[o["ent"]] else []
                for m in bad: R.e(f"{where}: {m}")
                if not bad: waits.ent[o["ent"]]["cur"][o.get("id")] = o["at"]
        elif op == "span":
            e, key = E[o["ent"]], (o["ent"], o.get("id"))
            if not o.get("id"): R.e(f"{where}: span needs an id")
            elif o.get("off"):
                if spans.pop(key, None) is None: R.e(f"{where}: span {o['id']} is not on {o['ent']}")
            else:
                s = spans[key] = dict(spans.get(key) or {}, **o)
                a, b, row = s.get("from"), s.get("to"), s.get("row", 0)
                if not (is_num(a) and is_num(b)): R.e(f"{where}: span {o['id']} needs from and to")
                elif a > b: R.e(f"{where}: span {o['id']}: from {a} is after to {b}")
                elif not all(place_ok(e, [row, v] if e.get("type") == "array" else v) for v in (a, b)): R.e(f"{where}: span {o['id']}: {a}-{b} (row {row}) is outside {o['ent']}")
        elif op == "point":
            if not o.get("id"): R.e(f"{where}: point needs an id")
            elif o.get("off"):
                if points.pop(o["id"], None) is None: R.e(f"{where}: pointer {o['id']} is not there")
            else:
                p = points[o["id"]] = dict(points.get(o["id"]) or {}, **o)
                for k in ("from", "to"):
                    if not ref_ok(p.get(k)): R.e(f"{where}: pointer {o['id']}: {k} names no cell, row, node or entity that exists at this point: {p.get(k)}")
        elif op == "lookup":
            if not isinstance(o.get("path"), list) or len(o["path"]) < 2: R.e(f"{where}: lookup needs a path of at least two places")
            else:
                for ref in o["path"]:
                    if not ref_ok(ref): R.e(f"{where}: lookup goes through a cell, row, node or entity that does not exist at this point: {ref}")
        elif op == "count":
            if ("by" in o) == ("set" in o) or not is_num(o.get("by", o.get("set"))): R.e(f"{where}: count needs a number, either by or set")
            else: counts[o["ent"]] = o["set"] if "set" in o else counts[o["ent"]] + o["by"]
        elif op == "cas":
            hit = counts[o["ent"]] == o.get("expect")
            if not is_num(o.get("expect")) or not is_num(o.get("set")): R.e(f"{where}: cas needs expect and set, both numbers")
            elif "ok" in o and o["ok"] is not hit: R.e(f"{where}: cas on {o['ent']}: it holds {counts[o['ent']]}, so expecting {o['expect']} {'succeeds' if hit else 'fails'}, and the scene says ok: {o['ok']}")
            elif hit: counts[o["ent"]] = o["set"]
        elif op == "transfer":
            a, b, n = o.get("from"), o.get("to"), o.get("n")
            if a not in counts or b not in counts: R.e(f"{where}: transfer goes from one counter to another, got {a} -> {b}")
            elif not is_num(n) or n <= 0: R.e(f"{where}: transfer needs n > 0")
            else:
                if counts[a] < n: R.e(f"{where}: transfer of {n} from {a}, which only has {counts[a]}")
                counts[a] -= n
                counts[b] += n
    for j, o in enumerate(sc.get("setup") or []):
        chk(o, f"scene setup op {j + 1}")
    for i, st in enumerate((sc.get("steps") or [])[:upto]):
        for bi, beat in enumerate(st.get("beats") or []):
            for o in (beat if isinstance(beat, list) else [beat]):
                chk(o, f"scene step {i + 1} beat {bi + 1}")
    return {"ent": waits.ent, "counts": counts, "fut": waits.fut, "hand": waits.hand, "stacks": stacks,
            "borrows": waits.borrows, "copies": {i: items[i]["copyOf"] for i in alive if items.get(i, {}).get("copyOf")},
            "calls": calls.calls, "compare": pairs.now}


def validate_scene(spec, R):
    """Every scene of the canvas: the top one, and the one of each module that has its own."""
    top = spec.get("scene")
    if top:
        for e in top.get("entities") or []:
            if e.get("card"):
                R.e(f"scene entity {e.get('id')}: opens a module, not a card; cards hang on the entities of a module's own scene")
        if not any(e.get("module") for e in top.get("entities") or []):
            R.e("scene: no entity has a module — nothing to zoom into")
        check_scene(top, spec, R)
    for m in spec.get("modules") or []:
        if m.get("scene"):
            own = Report()
            for e in m["scene"].get("entities") or []:
                if e.get("module"):
                    own.e(f"scene entity {e.get('id')}: opens cards, not a module")
            if not any(e.get("card") for e in m["scene"].get("entities") or []):
                own.e("scene: no entity has a card — nothing to zoom into")
            check_scene(m["scene"], spec, own)
            R.err += [f"module {m.get('id')}: {x}" for x in own.err]
            R.warn += [f"module {m.get('id')}: {x}" for x in own.warn]


def check_scene(sc, spec, R):
    """动画场景：每个实体、连线、Item 都存在，整个场景重放一遍，每个操作遇到的都是它该遇到的状态。"""
    mods = {m["id"] for m in spec.get("modules") or []}
    cards = {c["id"]: c for c in spec.get("cards") or []}
    ents = {e["id"] for e in sc.get("entities") or []}
    for e in sc.get("entities") or []:
        if e.get("module") and e["module"] not in mods:
            R.e(f"scene entity {e['id']}: unknown module {e['module']}")
    for w in sc.get("wires") or []:
        for end in (w["a"], w["b"]):
            if end[0] not in ents:
                R.e(f"scene wire {w['id']}: unknown entity {end[0]}")
        if not isinstance(w.get("dedup", False), bool):
            R.e(f"scene wire {w['id']}: dedup is true or false, got {w['dedup']}")
    for i, st in enumerate(sc.get("steps") or []):
        at = st.get("at") or {}
        if at.get("card"):
            c = cards.get(at["card"])
            if not c:
                R.e(f"scene step {i + 1}: unknown card {at['card']}")
            else:
                for k in ("line", "line2"):
                    if (k == "line" or k in at) and at.get(k) not in {n for n, _ in c.get("code") or [] if n}:
                        R.e(f"scene step {i + 1}: {k} {at.get(k)} not in card {at['card']}")
        for f in st.get("focus") or []:
            if f not in ents:
                R.e(f"scene step {i + 1}: focus on unknown entity {f}")
    # every op must refer to things that exist, in an order that makes sense (replay the scene)
    ET = {"thread", "external", "queue", "map", "log", "array", "capacity", "group", "tree", "stack", "counter",
          "lock", "bell", "channel", "timer", "timeline", "gate", "version", "list", "skiplist", "heap", "hashtable", "ring", "record", "callstack", "tensor", "dist", "buckets", "graph",
          "loop", "pipeline", "dispatch", "statemachine"}
    E = {e["id"]: e for e in sc.get("entities") or []}
    all_ops, playable = scene_ops(sc), True
    for e in E.values():
        if e.get("type") not in ET:
            R.e(f"scene entity {e['id']}: type must be one of {sorted(ET)}")
        for k in ("x", "y", "w", "h"):
            if not isinstance(e.get(k), (int, float)):
                R.e(f"scene entity {e['id']}: {k} missing")
        if e.get("type") == "array" and not (e.get("cols") and e.get("rowsN")):
            R.e(f"scene entity {e['id']}: array needs cols and rowsN")
        sound = check_byte_tool(e, all_ops, R)
        if "markers" in e:
            R.e(f"scene entity {e['id']}: unknown field markers; a log's marks are cursors: [{{id, label, color, at, side}}]")
        for c in e.get("cursors") or []:
            if e.get("type") not in ("array", "log", "ring", "record"):
                R.e(f"scene entity {e['id']}: only an array, a log, a ring or a record has cursors"); break
            if not sound: break
            if not c.get("id") or not place_ok(e, c.get("at")):
                R.e(f"scene entity {e['id']}: cursor {c.get('id')} needs an id and an at inside the {e['type']}, got {c.get('at')}")
        for k, n in (("rowLabels", "rowsN"), ("colLabels", "cols")):
            if e.get(k) and len(e[k]) != e.get(n):
                R.e(f"scene entity {e['id']}: {k} has {len(e[k])} labels for {e.get(n)}")
        if e.get("type") == "counter" and not is_num(e.get("value", 0)):
            R.e(f"scene entity {e['id']}: counter value must be a number")
        if e.get("type") == "capacity" and not e.get("total"):
            R.e(f"scene entity {e['id']}: capacity needs total")
        if e.get("type") == "map" and not e.get("rows"):
            R.e(f"scene entity {e['id']}: map needs rows")
        if e.get("type") == "tree" and not isinstance(e.get("nodes"), list):
            R.e(f"scene entity {e['id']}: tree needs nodes (the nodes it starts with; [] for an empty tree)")
        check_waiting_tool(e, E, R)
        playable = check_record_tool(e, R) and check_struct_tool(e, R) and check_math_tool(e, all_ops, R) and check_flow_tool(e, E, all_ops, R) and sound and playable
    # the lanes for cursors and span labels take their room out of an array's h (arrayGeom in zoom.html): cells must stay readable
    for e in E.values():
        if e.get("type") != "array" or not (e.get("cols") and e.get("rowsN")) or not is_num(e.get("h")):
            continue
        side = {c.get("id"): c.get("side", "t") for c in e.get("cursors") or []}
        at = [(c.get("id"), c.get("at")) for c in e.get("cursors") or []]
        at += [(o.get("id"), o.get("at")) for o in all_ops if o.get("op") == "cursor" and o.get("ent") == e["id"]]
        lanes = {(side.get(k), cell_index(e, a) // e["cols"]) for k, a in at if cell_index(e, a) is not None}
        row, rows = {}, set()
        for o in all_ops:
            if o.get("op") == "span" and o.get("ent") == e["id"] and not o.get("off"):
                row[o.get("id")] = o.get("row", row.get(o.get("id"), 0))
                rows.add(row[o.get("id")])
        left = e["h"] - (15 if e.get("colLabels") or e.get("index") else 0) - 28 * len(lanes) - 15 * len(rows)
        if (lanes or rows) and left / e["rowsN"] < 16:
            R.e(f"scene entity {e['id']}: h {e['h']} leaves {left / e['rowsN']:.0f} per row of cells (need 16) after {len(lanes)} cursor lanes (28 each) and {len(rows)} span labels (15 each); make it taller")
    boxes = [e for e in E.values() if e.get("type") != "group" and all(isinstance(e.get(k), (int, float)) for k in "xywh")]
    for i, p in enumerate(boxes):
        for q in boxes[i + 1:]:
            if p["x"] < q["x"] + q["w"] and q["x"] < p["x"] + p["w"] and p["y"] < q["y"] + q["h"] and q["y"] < p["y"] + p["h"]:
                R.e(f"scene: entities {p['id']} and {q['id']} overlap")
    if playable:   # a timeline without lanes or a heap that is not one has nothing to replay against
        replay_scene(sc, R)
    steps = sc.get("steps") or []
    if not (8 <= len(steps) <= 24):
        R.w(f"scene has {len(steps)} steps (aim 10-20)")
    for i, st in enumerate(steps):
        if not str(st.get("text") or "").strip(): R.e(f"scene step {i + 1}: text missing")
        if len(str(st.get("text") or "")) > 150: R.w(f"scene step {i + 1}: text {len(st['text'])} chars (max ~120)")
        if not st.get("beats"): R.w(f"scene step {i + 1}: nothing changes on screen (no beats)")
        if not st.get("focus"): R.w(f"scene step {i + 1}: no focus")
    if sum(1 for st in steps if (st.get("at") or {}).get("card")) < .6 * max(1, len(steps)):
        R.w("scene: fewer than 60% of the steps point at code (at.card + line)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("spec", type=Path)
    ap.add_argument("--repo", type=Path)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--check", action="store_true", help="validate only")
    ap.add_argument("--dump", type=Path, help="write the filled spec (code included) here; default <out stem>.data.json")
    a = ap.parse_args()
    spec = json.loads(a.spec.read_text(encoding="utf-8"))
    R = Report()
    # an animated scene (scene.json beside the spec, or spec["scene"]) becomes the top level of the canvas
    sib = a.spec.with_name("scene.json")
    if "scene" not in spec and sib.exists():
        spec["scene"] = json.loads(sib.read_text(encoding="utf-8"))
    # a module's own scene is a file too: "scene": "scenes/tree.json", beside the spec
    for m in spec.get("modules") or []:
        if isinstance(m.get("scene"), str):
            f = a.spec.parent / m["scene"]
            if not f.is_file():
                sys.exit(f"module {m.get('id')}: no scene file {f}")
            m["scene"] = json.loads(f.read_text(encoding="utf-8"))
    fill_code(spec, a.repo, R)
    validate(spec, R)
    # built from a research (research.json beside the spec): what the canvas covers, and what runs by default,
    # is the first thing the reader sees
    if a.spec.with_name("research.json").exists():
        meta = spec.setdefault("meta", {})
        note = str(meta.get("scope_note") or "").strip()
        if not note:
            R.e("meta.scope_note missing: one or two sentences from the research's scope (what this covers, what runs by default)")
        elif len(note) > 300:
            R.w("meta.scope_note is {} chars — one or two sentences (≤ 300); details belong in a module's info".format(len(note)))
        else:
            ov = meta.get("overview") or []
            ov = ov if isinstance(ov, list) else [ov]
            sha = ((json.loads(a.spec.with_name("research.json").read_text(encoding="utf-8")).get("repo") or {})
                   .get("commit") or "")[:10]
            if sha:
                meta["commit"] = sha
            if not (ov and str(ov[0]).startswith("【范围】")):
                meta["overview"] = ["【范围】" + note + ("（行号对应提交 {}）".format(sha) if sha else "")] + ov
    validate_scene(spec, R)
    for m in R.err:
        print("ERROR", m)
    for m in R.warn:
        print("WARN ", m)
    nlines = sum(sum(1 for n, _ in c.get("code") or [] if n) for c in spec.get("cards") or [])
    print(f"{len(R.err)} errors, {len(R.warn)} warnings · {len(spec.get('modules') or [])} modules · {len(spec.get('cards') or [])} cards · {nlines} code lines")
    if not a.check:
        out = a.out or a.spec.with_suffix(".html")
        data = json.dumps(spec, ensure_ascii=False).replace("</", "<\\/")
        html = TEMPLATE.read_text(encoding="utf-8").replace("/*ZOOM_DATA*/null", data, 1)
        out.write_text(html, encoding="utf-8")
        dump = a.dump or out.with_suffix(".data.json")
        dump.write_text(json.dumps(spec, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"wrote {out} ({len(html) // 1024} KB)")
    sys.exit(1 if R.err else 0)


if __name__ == "__main__":
    main()
