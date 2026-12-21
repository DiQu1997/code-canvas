"""Check traces.json against the two things already established for this demo:

  32 slots: story.md section 7.5 (the delivered timeline) and 7.4 (budget numbers).
            The free-slot and evictable/protected columns are parsed from the
            story's table; rows, tree and budget numbers are transcribed below.
  24 slots: the output of the earlier check scripts, read from their files:
            r3_out_seq24.txt (tree + pool states, evictions) and
            `r2_budget.py --with-24` (admission arithmetic, run now).

Run: python3 verify.py      exit code 1 if anything differs.
"""

import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SGLANG = os.path.join(HERE, "..", "..", "3d", "projects", "sglang")
T = json.load(open(os.path.join(HERE, "traces.json")))
for _tr in T.values():
    for _r in _tr["rounds"]:
        _r["state"] = _r["stops"][-1]["state"]  # the state at the end of the pass


def stop_of(rnd, kind):
    return next(s["state"] for s in rnd["stops"] if s["kind"] == kind)

fails = 0
count = 0


def check(name, got, want):
    global fails, count
    count += 1
    ok = got == want
    if not ok:
        fails += 1
        print(f"  FAIL {name}\n       got  {got}\n       want {want}")
    return ok


def events(tr, kind, rnd=None):
    return [
        e for r in tr["rounds"] if rnd is None or r["n"] == rnd
        for e in r["events"] if e["t"] == kind
    ]


def tree_shape(state):
    """(key length, slots, lock_ref) per node in pre-order, with its depth."""
    depth = {0: 0}
    out = []
    for n in state["tree"]:
        depth[n["id"]] = depth[n["parent"]] + 1
        out.append((depth[n["id"]], n["slots"], n["lock"]))
    return out


def rng(a, b):
    return list(range(a, b + 1))


# --------------------------------------------------------------------------- #
print("== 32 slots against story.md 7.5")
tr = T["32"]
rounds = {r["n"]: r for r in tr["rounds"]}
check("32: number of rounds", len(tr["rounds"]), 20)

story = open(os.path.join(SGLANG, "story.md"), encoding="utf-8").read()
table = story[story.index("### 7.5") : story.index("### 7.6")]
OLD = ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10",
       "B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9", "B10"]
parsed = 0
last_free = last_ledger = None
for line in table.split("\n"):
    cells = [c.strip() for c in line.split("|")]
    if len(cells) < 12:
        continue
    name = cells[1].strip("*")
    if name not in OLD:
        continue
    n = OLD.index(name) + 1
    free_cell, ledger_cell = cells[7], cells[9]
    if free_cell != "同上":
        m = re.match(r"\[(\d+)(?:\.\.(\d+))?\]", free_cell)
        last_free = rng(int(m.group(1)), int(m.group(2) or m.group(1)))
    if ledger_cell != "同上":
        m = re.match(r"(\d+) / (\d+)", ledger_cell)
        last_ledger = [int(m.group(1)), int(m.group(2))]
    st = rounds[n]["state"]
    check(f"32 round {n} ({name}): free slots", st["free"], last_free)
    check(f"32 round {n} ({name}): evictable / protected", [st["evictable"], st["protected"]], last_ledger)
    parsed += 1
check("32: story rows parsed", parsed, 20)

# transcribed from the table's req_to_token, tree and budget columns
check("32 r1 row 4", rounds[1]["state"]["rows"]["4"]["slots"], rng(1, 10))
check("32 r1 free rows", rounds[1]["state"]["free_rows"], [1, 2, 3])
for n in range(2, 9):
    check(f"32 r{n} row 4", rounds[n]["state"]["rows"]["4"]["slots"], rng(1, 9 + n))
    check(f"32 r{n} tree", tree_shape(rounds[n]["state"]), [(1, rng(1, 10), 1)])
check("32 r9 free rows", rounds[9]["state"]["free_rows"], [1, 2, 3, 4])
check("32 r9 tree", tree_shape(rounds[9]["state"]), [(1, rng(1, 10), 0), (2, rng(11, 17), 0)])
ages = {tuple(n["slots"]): n["age"] for n in rounds[9]["state"]["tree"]}
check("32 r9 A's output leaf is older than A's prompt", ages[tuple(rng(11, 17))] < ages[tuple(rng(1, 10))], True)
check("32 r11 rows", [rounds[11]["state"]["rows"][k]["slots"] for k in "34"],
      [rng(1, 8) + [18, 19], rng(1, 8) + [20, 21]])
check("32 r11 row owners", [rounds[11]["state"]["rows"][k]["owner"] for k in "34"], ["B", "C"])
check("32 r11 free rows", rounds[11]["state"]["free_rows"], [1, 2])
check("32 r11 tree", tree_shape(rounds[11]["state"]),
      [(1, rng(1, 8), 2), (2, [9, 10], 0), (3, rng(11, 17), 0)])
mid = [(1, rng(1, 8), 2), (2, [9, 10], 0), (3, rng(11, 17), 0), (2, [18, 19], 1), (2, [20, 21], 1)]
for n in range(12, 17):
    check(f"32 r{n} tree", tree_shape(rounds[n]["state"]), mid)
late = [(1, rng(1, 8), 2), (2, [9, 10], 0), (2, [18, 19], 1), (2, [20, 21], 1)]
check("32 r17 tree", tree_shape(rounds[17]["state"]), late)
check("32 r18 tree", tree_shape(rounds[18]["state"]), late)
ROW_B = rng(1, 8) + [18, 19, 22, 24, 26, 28, 30, 32, 12]
ROW_C = rng(1, 8) + [20, 21, 23, 25, 27, 29, 31, 11, 13]
check("32 r19 row 3 (B)", rounds[19]["state"]["rows"]["3"]["slots"], ROW_B)
check("32 r19 row 4 (C)", rounds[19]["state"]["rows"]["4"]["slots"], ROW_C)
check("32 r19 free rows", rounds[19]["state"]["free_rows"], [1, 2, 3, 4])
check("32 r19 tree", tree_shape(rounds[19]["state"]),
      [(1, rng(1, 8), 0), (2, [9, 10], 0), (2, [18, 19], 0), (3, ROW_B[10:], 0),
       (2, [20, 21], 0), (3, ROW_C[10:], 0)])
order = [n["slots"] for n in sorted(rounds[19]["state"]["tree"], key=lambda n: n["age"])]
check("32 final access order, oldest first", order,
      [[9, 10], ROW_B[10:], [18, 19], ROW_C[10:], rng(1, 8), [20, 21]])

# budget (7.4)
p = events(tr, "price")
check("32 price A", [(e["rid"], e["charge"], e["remaining"], e["ok"]) for e in p if e["rid"] == "A"], [("A", 19, 32, True)])
check("32 price B", [(e["charge"], e["free"], e["evictable"], e["remaining"], e["ok"]) for e in p if e["rid"] == "B"], [(11, 15, 9, 24, True)])
check("32 price C", [(e["charge"], e["remaining"], e["ok"]) for e in p if e["rid"] == "C"], [(11, 13, True)])
r = events(tr, "reserve")
check("32 reserve A / B / C: total, current, remaining total, remaining current",
      [(e["rid"], e["total_offset"], e["current_offset"], e["remaining"], e["remaining_current"]) for e in r],
      [("A", 19, 11, 13, 21), ("B", 11, 3, 13, 21), ("C", 22, 6, 2, 18)])
check("32 ledgers built in rounds", [rr["n"] for rr in tr["rounds"] for e in rr["events"] if e["t"] == "ledger"], [1, 11])
check("32 B's match splits the node, C's does not",
      [(e["rid"], e["prefix_len"], e["split"]) for e in events(tr, "match")],
      [("A", 0, False), ("B", 8, True), ("C", 8, False)])

# launches, eviction, packets
check("32 launches", [(rr["n"], e["mode"], e["rids"]) for rr in tr["rounds"] for e in rr["events"] if e["t"] == "launch"],
      [(1, "prefill", ["A"])] + [(n, "decode", ["A"]) for n in range(2, 9)]
      + [(11, "prefill", ["B", "C"])] + [(n, "decode", ["B", "C"]) for n in range(12, 19)])
check("32 launch slots r17", events(tr, "launch", 17)[0]["slots"], [[32], [11]])
ev = [(rr["n"], e["nodes"][0]["slots"]) for rr in tr["rounds"] for e in rr["events"] if e["t"] == "evict" and e["evicted"]]
check("32 the one eviction", ev, [(17, rng(11, 17))])
check("32 nobody refused", [e for e in events(tr, "verdict") if not e["admitted"]], [])
check("32 nobody retracted", events(tr, "retract"), [])
check("32 packets to the Detokenizer", tr["outcome"]["sent"], [["A"], ["B", "C"]])
check("32 packets sent in rounds", [rr["n"] for rr in tr["rounds"] for e in rr["events"] if e["t"] == "send"], [9, 19])
check("32 A leaves the batch in round 9, B and C in round 19",
      [(rr["n"], e["rids"]) for rr in tr["rounds"] for e in rr["events"] if e["t"] == "leave_batch"],
      [(9, ["A"]), (19, ["B", "C"])])
ratio = lambda k: round(0.7 - k * (0.7 - 0.098) / 600, 6)
want = {1: 0.7, 9: ratio(7), 10: 0.7, 11: 0.7, 19: ratio(7), 20: 0.7}
want.update({n: ratio(n - 1) for n in range(2, 9)})
want.update({n: ratio(n - 11) for n in range(12, 19)})
check("32 new_token_ratio per round", {n: round(rounds[n]["state"]["ratio"], 6) for n in rounds}, want)
check("32 idle rounds", [rr["n"] for rr in tr["rounds"] if rr["idle"]], [10, 20])

# moments inside a round (story 7.4: the order of the temporary lock, and the free queue at the eviction)
check("32 r11 stops", [s["kind"] for s in rounds[11]["stops"]], ["arrive", "price:B", "price:C", "launch"])
st = stop_of(rounds[11], "arrive")
check("32 r11 when the ledger is built the tree is not split yet: evictable 17", [st["evictable"], st["protected"], len(st["tree"])], [17, 0, 2])
st = stop_of(rounds[11], "price:B")
check("32 r11 while B is priced: free 15, evictable 9, protected 8, lock on the shared node 1",
      [len(st["free"]), st["evictable"], st["protected"], tree_shape(st)[0]], [15, 9, 8, (1, rng(1, 8), 1)])
st = stop_of(rounds[11], "price:C")
check("32 r11 while C is priced: the shared node's lock is 2, the ledger does not move",
      [len(st["free"]), st["evictable"], st["protected"], tree_shape(st)[0]], [15, 9, 8, (1, rng(1, 8), 2)])
check("32 r12: the checkpoint happens when the result is processed, after the decode launch",
      [[s["kind"], s["state"]["evictable"], s["state"]["protected"]] for s in rounds[12]["stops"]], [["launch", 9, 8], ["result", 9, 12]])
check("32 r17 stops", [s["kind"] for s in rounds[17]["stops"]], ["evict", "launch", "result"])
check("32 r17 right after the eviction the freed slots sit at the tail of the queue", stop_of(rounds[17], "evict")["free"], [32] + rng(11, 17))

# --------------------------------------------------------------------------- #
print("== 24 slots against r3_out_seq24.txt and r2_budget.py --with-24")
tr = T["24"]
rounds = {r["n"]: r for r in tr["rounds"]}
ref = open(os.path.join(SGLANG, ".review", "check", "r3_out_seq24.txt")).read()


def ref_state(tag):
    block = ref[ref.index("=== " + tag):]
    m = re.search(r"evictable=(\d+) protected=(\d+) free=(\d+) free_pages=\[([\d, ]*)\]", block)
    return [int(m.group(1)), int(m.group(2)), [int(x) for x in m.group(4).split(",") if x.strip()]]


def my_state(n):
    st = rounds[n]["state"]
    return [st["evictable"], st["protected"], st["free"]]


# The reference script processes a result before the next allocation; the real
# loop launches first. So states are compared at the moments both agree on:
# right after a request is released, when nothing is in flight.
rel = {e["rid"]: rr["n"] for rr in tr["rounds"] for e in rr["events"] if e["t"] == "release"}
check("24 after release(A)", my_state(rel["A"]), ref_state("T5 after release(A)"))
check("24 after release(B)", my_state(rel["B"]), ref_state("T9 after release(B)"))
check("24 after release(C)", my_state(rel["C"]), ref_state("T12 after release(C)"))
ref_frees = [[int(x) for x in m.split(",")] for m in re.findall(r"allocator\.free\(\[([\d, ]+)\]\)", ref)]
mine = [e["nodes"][0]["slots"] for e in events(tr, "evict") if e["evicted"]]
check("24 evicted slots, in order", mine, ref_frees)
# which decode step: the reference prints "decode step k" before each walk
steps = re.findall(r"--- (T8\(B\)|T11\(C\)) decode step (\d): need 1 slot\(s\), free=0", ref)
launch_round = {e["rids"][0]: rr["n"] for rr in tr["rounds"] for e in rr["events"] if e["t"] == "launch" and e["mode"] == "prefill"}
ev_rounds = [rr["n"] for rr in tr["rounds"] for e in rr["events"] if e["t"] == "evict" and e["evicted"]]
check("24 eviction at decode steps", ev_rounds,
      [launch_round["B" if s[0].startswith("T8") else "C"] + int(s[1]) for s in steps])
# every slot handed out, per request, in order (the reference prints out_cache_loc)
ref_slots, who = {}, None
for line in ref.split("\n"):
    m = re.search(r"out_cache_loc=\[([\d, ]+)\]", line) or re.search(
        r"decode step \d: slot \[(\d+)\] written", line  # A's decode lines
    )
    if not m:
        continue
    got = [int(x) for x in m.group(1).split(",")]
    if "req_pool_indices" in line or "alloc_for_extend" in line:
        who = "A" if "req_pool_indices" in line else re.search(r"alloc_for_extend\((\w)\)", line).group(1)
        ref_slots[who] = []
    ref_slots[who] += got
mine = {}
for e in events(tr, "launch"):
    for rid, slots in zip(e["rids"], e["slots"]):
        mine.setdefault(rid, []).extend(slots)
check("24 slots handed to A, B, C, in order", mine, ref_slots)
ref_rows = dict(re.findall(r"  ([ABC]): row (\d+) ", ref))
my_rows = {}
for e in events(tr, "launch"):
    for rid, row in zip(e["rids"], e["rows"]):
        my_rows[rid] = str(row)
check("24 rows of A, B, C", my_rows, ref_rows)

r2 = subprocess.run([sys.executable, "r2_budget.py", "--with-24"], capture_output=True, text=True,
                    cwd=os.path.join(SGLANG, ".review", "check")).stdout
r2 = r2[r2.index("COMPARISON ONLY"):r2.index("new_token_ratio:")]
ref_prices = [(m[0], int(m[1]), float(m[2]), m[3].startswith("ADMIT"))
              for m in re.findall(r"  ([ABC]): total_tokens = .*? = (\d+)  vs remaining_total = .*? = ([\d.]+)  ->  (\w+)", r2)]
mine = [(e["rid"], e["charge"], round(float(e["remaining"]), 6), e["ok"]) for e in events(tr, "price")]
check("24 every pricing: who, charge, balance, verdict", mine, ref_prices)
ref_res = [(int(a), int(b)) for a, b in re.findall(r"total_offset -> (\d+), current_offset -> (\d+)", r2)]
check("24 reserve A, B: total, current", [(e["total_offset"], e["current_offset"]) for e in events(tr, "reserve")][:2], ref_res)
st = stop_of(rounds[12], "price:C")
check("24 r12 while C is priced again: free 5, evictable 9", [len(st["free"]), st["evictable"]], [5, 9])
check("24 C priced in rounds", [rr["n"] for rr in tr["rounds"] for e in rr["events"] if e["t"] == "price" and e["rid"] == "C"], [11, 12, 20])
led = [e for e in events(tr, "ledger", 12)]
check("24 round 12 ledger reserves 8 x 0.7 for running B", [(x["rid"], x["left"], round(x["offset"], 6)) for x in led[0]["running"]], [("B", 8, 5.6)])
# The flag lives on the running-batch object. Round 11 sets it on the empty
# running batch; round 12 replaces that object with B's prefill batch (flag
# False, scheduler.py:5086-5087), which is why C is priced again in round 12.
check("24 the running batch is marked full from C's second refusal until B leaves",
      [rounds[n]["state"]["batch_is_full"] for n in (12, 13, 18)], [True, True, True])
check("24 no ledger between round 13 and B's release",
      [rr["n"] for rr in tr["rounds"] for e in rr["events"] if e["t"] == "ledger"], [1, 11, 12, 20])

print(f"\n{count - fails} of {count} checks agree" + ("" if not fails else f"; {fails} DIFFER"))
sys.exit(1 if fails else 0)
