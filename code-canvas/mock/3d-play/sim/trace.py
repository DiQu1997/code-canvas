"""One run of the demo timeline on SGLang's own scheduler loop, recorded round by round.

`run(pool)` returns {"pool", "rounds": [...], "outcome": {...}}. A round is one
pass of Scheduler.event_loop_overlap; it holds the events of that pass, in the
order the code produced them, and a few stops. A stop is a moment inside the
pass with the state as it is right then:

  arrive    after the round's requests are queued
  price:X   while candidate X is being priced (its matched path is still under
            the temporary lock, so this is the pool the ledger sees)
  evict     right after an eviction, before the slots are handed out
  launch    after the batch got its rows and slots and was launched
  result    after the previous step's result is processed (end of the pass)
  idle      a pass with nothing to launch and nothing to process

stop["upto"] is how many of the round's events had happened by then.

Everything here only watches: the wrappers call the original and write down
arguments and results. Nothing they record is fed back into the loop.

Run:  python3 trace.py 32            (prints a readable log)
      python3 trace.py all           (writes traces.json for pools 12..40)
"""

from __future__ import annotations

import json
import os
import sys

import harness
from harness import Harness

import sglang.srt.managers.scheduler as sched_mod
from sglang.srt.managers.req import Req
from sglang.srt.managers.schedule_batch import ScheduleBatch
from sglang.srt.managers.scheduler_components import batch_result_processor as brp_mod
from sglang.srt.managers.scheduler_components import prefill_admission as pa_mod
from sglang.srt.managers.scheduler_components.invariant_checker import CheckPhase
from sglang.srt.mem_cache.unified_cache.components.base import ComponentType

FULL = ComponentType.FULL

# The demo data (story.md 7.2, 7.3). The output ids are an assumption: no model
# runs. All three requests end by length, so the ids never steer the loop.
PROMPT = {
    "A": [16141, 304, 825, 3409, 13, 576, 6722, 315, 9625, 374],
    "B": [16141, 304, 825, 3409, 13, 576, 6722, 315, 6323, 374],
    "C": [16141, 304, 825, 3409, 13, 576, 6722, 315, 15344, 374],
}
OUT = {
    "A": [12095, 25521, 101, 374, 279, 1290, 4226, 13],
    "B": [26194, 13, 26194, 374, 279, 6722, 315, 6323],
    "C": [21718, 13, 21718, 374, 279, 6722, 315, 15344],
}
MAX_NEW = 8
ROWS = 4
MAX_ROUNDS = 200


class RoundEnd:
    """Sits where the invariant checker sits: the loop calls run(BUSY, batch)
    as the last line of every pass (scheduler.py:2556)."""

    def __init__(self, rec):
        self.rec = rec

    def expect_output(self, req):
        pass

    def check_admitted(self, reqs):
        pass

    def run(self, phase, batch=None):
        if phase is CheckPhase.BUSY:
            self.rec.end_round(batch)


class Recorder(Harness):
    def __init__(self, pool):
        super().__init__(pool, rows=ROWS)
        self.pool = pool
        self.events = []
        self.stops = []
        self.held = None  # the state captured while a candidate is priced
        self.rounds = []
        self.reqs = {}
        self.phase = "A"  # A -> gap -> BC -> done
        self.row_len = {}
        self.script = Recorder.arrivals
        self.next_token = self.assumed_token
        self.invariant_checker = RoundEnd(self)
        self.context = []  # why slots are being freed
        self._watch()

    # ---------------- 2. arrivals -------------------------------------------
    def arrivals(self, it):
        if it > MAX_ROUNDS:
            self.gracefully_exit = True
            return
        if self.phase == "A":
            self.arrive("A")
            self.phase = "wait_A"
        elif self.phase == "wait_A" and self.quiet():
            # A is gone and the loop has idled once (round 10 of the story):
            # B and C arrive in one message, B first.
            self.arrive("B")
            self.arrive("C")
            self.phase = "wait_BC"
        self.stop("arrive")

    def stop(self, kind, state=None):
        """Close a stop here if anything happened since the last one."""
        done = self.stops[-1]["upto"] if self.stops else 0
        if len(self.events) > done:
            self.stops.append({"kind": kind, "upto": len(self.events), "state": state or self.snapshot()})

    def quiet(self):
        return bool(self.rounds) and self.rounds[-1]["idle"]

    def arrive(self, rid):
        before = len(self.aborts) + len(self.sent)
        self.submit(rid, PROMPT[rid], MAX_NEW)
        req = next((r for r in self.waiting_queue if r.rid == rid), None)
        self.reqs[rid] = req
        ev = {"t": "arrive", "rid": rid, "prompt_len": len(PROMPT[rid]), "asked": MAX_NEW}
        if req is not None:
            ev["max_new"] = req.sampling_params.max_new_tokens
            ev["refused"] = req.to_finish.message if req.to_finish is not None else None
        else:
            ev["max_new"] = None
            ev["refused"] = "not queued"
        self.events.append(ev)

    # ---------------- 1. the GPU's answer (assumption) ----------------------
    def assumed_token(self, req):
        k = len(req.output_ids) + req.inflight_steps - 1
        return OUT[req.rid][k]

    # ---------------- watching ----------------------------------------------
    def _watch(self):
        rec = self
        alloc = self.token_to_kv_pool_allocator
        cache = self.tree_cache

        orig_free = alloc.free

        def free(idx):
            if idx.numel():
                rec.events.append(
                    {"t": "free", "slots": idx.tolist(), "why": rec.context[-1] if rec.context else "?"}
                )
            return orig_free(idx)

        alloc.free = free

        # Every eviction path ends in UnifiedRadixCache._evict
        # (evict :1008, evict_pool_shortfalls :1035, retract's evict_from_tree_cache).
        orig_evict = cache._evict

        def _evict(params, **kw):
            if rec.context and rec.context[-1] == "evict":
                return orig_evict(params, **kw)  # its own re-entry (:1257-1262)
            before = rec.tree_nodes()
            free_before = alloc.available_size()
            rec.context.append("evict")
            try:
                result = orig_evict(params, **kw)
            finally:
                rec.context.pop()
            after = {n["id"] for n in rec.tree_nodes()}
            gone = [n for n in before if n["id"] not in after]
            rec.events.append(
                {
                    "t": "evict",
                    "short": params.num_tokens,
                    "free_before": free_before,
                    "evicted": result.num_tokens_evicted,
                    "nodes": [{"key": n["key"], "slots": n["slots"]} for n in gone],
                }
            )
            if result.num_tokens_evicted:
                rec.stop("evict")
            return result

        cache._evict = _evict

        orig_release = self.request_retirer.release

        def release(req, *, checkpoint):
            rec.events.append(
                {
                    "t": "release",
                    "rid": req.rid,
                    "checkpoint": checkpoint,
                    "reason": type(req.finished_reason).__name__,
                    "outputs": len(req.output_ids),
                }
            )
            if req.kv.req_pool_idx is not None:  # the row as it is when it is handed back
                rec.row_len[req.kv.req_pool_idx] = (req.rid, req.kv.kv_allocated_len)
            rec.context.append("release")
            try:
                return orig_release(req, checkpoint=checkpoint)
            finally:
                rec.context.pop()

        self.request_retirer.release = release

        orig_retract = self.request_retirer.retract

        def retract(req, **kw):
            rec.context.append("retract")
            try:
                return orig_retract(req, **kw)
            finally:
                rec.context.pop()

        self.request_retirer.retract = retract

    def update_running_batch(self, batch):
        before = [r.rid for r in batch.reqs]
        out = super().update_running_batch(batch)
        after = [r.rid for r in batch.reqs]
        left = [r for r in before if r not in after]
        if left:
            self.events.append({"t": "leave_batch", "rids": left})
        if out is None:
            self.events.append({"t": "decode_waits", "for": left})
        return out

    def run_batch(self, batch, pp_proxy_tensors=None):
        result = super().run_batch(batch, pp_proxy_tensors)
        mode, rids, tokens = self.launched[-1]
        locs = batch.out_cache_loc.tolist()
        if mode == "EXTEND":
            per, at = [], 0
            for n in batch.extend_lens:
                per.append(locs[at : at + n])
                at += n
        else:
            per = [[s] for s in locs]
        self.events.append(
            {
                "t": "launch",
                "mode": "prefill" if mode == "EXTEND" else "decode",
                "rids": rids,
                "slots": per,
                "rows": [self.reqs[r].kv.req_pool_idx for r in rids],
                "tokens": tokens,
            }
        )
        self.stop("launch")
        return result

    def process_batch_result(self, batch, result):
        rids = [r.rid for r in batch.reqs]
        self.events.append(
            {
                "t": "result",
                "mode": "prefill" if batch.forward_mode.is_extend() else "decode",
                "rids": rids,
                "tokens": result.next_token_ids.tolist(),
                "live": [self.still_in_batch(r) for r in batch.reqs],
            }
        )
        n_sent = len(self.sent)
        super().process_batch_result(batch, result)
        for pack in self.sent[n_sent:]:
            self.events.append({"t": "send", "rids": [p[0] for p in pack]})

    def on_idle(self):
        was = self.new_token_ratio_tracker.current
        super().on_idle()
        self.events.append(
            {"t": "idle", "ratio_before": was, "ratio": self.new_token_ratio_tracker.current}
        )

    def record_abort(self, abort_req, req):
        super().record_abort(abort_req, req)
        self.events.append({"t": "abort", "rid": req.rid, "reason": abort_req.finished_reason})

    # ---------------- state at the end of a round ---------------------------
    def tree_nodes(self):
        core = self.tree_cache.tree_core
        out = []

        def walk(node, parent):
            for child in sorted(node.children.values(), key=lambda n: n.creation_time):
                cd = child.component_data[FULL]
                out.append(
                    {
                        "id": child.id,
                        "parent": parent,
                        "key": list(child.key.token_ids),
                        "slots": cd.value.tolist() if cd.value is not None else None,
                        "lock": cd.lock_ref,
                        "t": child.last_access_time,
                        "leaf": child in core.evictable_device_leaves,
                    }
                )
                walk(child, child.id)

        walk(core.root_node, 0)
        order = sorted(out, key=lambda n: n["t"])
        for rank, n in enumerate(order):
            n["age"] = rank  # 0 = least recently used
        for n in out:
            del n["t"]
        return out

    def snapshot(self):
        pool = self.req_to_token_pool
        rows = {}
        for rid, req in self.reqs.items():
            if req is not None and req.kv.req_pool_idx is not None:
                self.row_len[req.kv.req_pool_idx] = (rid, req.kv.kv_allocated_len)
        owners = {
            req.kv.req_pool_idx: rid
            for rid, req in self.reqs.items()
            if req is not None and req.kv.req_pool_idx is not None
        }
        for row in range(1, ROWS + 1):
            last = self.row_len.get(row)
            n = last[1] if last else 0
            rows[row] = {
                "owner": owners.get(row),
                "last_owner": last[0] if last else None,
                "slots": pool.req_to_token[row, :n].tolist(),
            }
        reqs = {}
        for rid, req in self.reqs.items():
            if req is None:
                continue
            reqs[rid] = {
                "outputs": len(req.output_ids),
                "max_new": req.sampling_params.max_new_tokens,
                "prefix_len": req.prefix_len,
                "row": req.kv.req_pool_idx,
                "kv_len": req.kv.kv_allocated_len,
                "lock": req.lock.node if req.lock is not None else None,
                "finished": type(req.finished_reason).__name__ if req.finished_reason else None,
                "where": req.owner_list.kind.name if req.owner_list is not None else None,
                "retracted": int(req.retraction_count),
            }
        return {
            "free": self.token_to_kv_pool_allocator.free_pages.tolist(),
            "free_rows": list(pool.free_slots),
            "rows": rows,
            "tree": self.tree_nodes(),
            "evictable": self.tree_cache.evictable_size(),
            "protected": self.tree_cache.protected_size(),
            "waiting": [r.rid for r in self.waiting_queue],
            "running_batch": [r.rid for r in self.running_batch.reqs],
            "batch_is_full": bool(self.running_batch.batch_is_full),
            "inflight": [[r.rid for r in s.batch.reqs] for s in self.inflight_steps],
            "ratio": self.new_token_ratio_tracker.current,
            "reqs": reqs,
        }

    def end_round(self, batch):
        idle = batch is None and not any(e["t"] == "result" for e in self.events)
        state = self.snapshot()
        before = len(self.stops)
        self.stop("idle" if idle else "result", state)
        if len(self.stops) == before:  # nothing after the last stop: it is the end of the pass
            self.stops[-1]["state"] = state
        self.rounds.append(
            {"n": len(self.rounds) + 1, "events": self.events, "stops": self.stops, "idle": idle, "launched": batch is not None}
        )
        self.events = []
        self.stops = []
        if self.phase == "wait_BC" and self.quiet():
            self.phase = "done"
            self.gracefully_exit = True  # read at the top of the next pass (:2503)


# Logging-only wrappers on classes ------------------------------------------- #
_REC: list = [None]


def _install_class_watchers():
    orig_init = pa_mod.PrefillAdder.__init__

    def init(self, *a, **k):
        orig_init(self, *a, **k)
        rec = _REC[0]
        budget = self.memory_budget
        running = self.running_batch.reqs if self.running_batch is not None else []
        rec.events.append(
            {
                "t": "ledger",
                "budget": type(budget).__name__,
                "ratio": self.new_token_ratio,
                "running": [
                    {
                        "rid": r.rid,
                        "left": r.sampling_params.max_new_tokens - len(r.output_ids),
                        "offset": self._get_running_request_total_token_offset(r),
                    }
                    for r in running
                ],
                "total_offset": budget.total_offset,
                "current_offset": budget.current_offset,
                "free": budget.allocator.available_size(),
                "evictable": budget.tree_cache.evictable_size(),
            }
        )
        orig_check = budget.check_prefill
        orig_reserve = budget.reserve

        def check_prefill(**kw):
            ok, limit = orig_check(**kw)
            rec.events.append(
                {
                    "t": "price",
                    "rid": rec.pricing,
                    "input_tokens": kw["input_tokens"],
                    "extend": kw["extend_input_len"],
                    "max_new": kw["max_new_tokens"],
                    "overhead": self.per_req_token_overhead,
                    "charge": kw["total_tokens"],
                    "free": budget.allocator.available_size(),
                    "evictable": budget.tree_cache.evictable_size(),
                    "total_offset": budget.total_offset,
                    "remaining": budget.remaining_total,
                    "ok": bool(ok),
                }
            )
            rec.held = rec.snapshot()  # the pool as this pricing saw it
            return ok, limit

        def reserve(extend_input_len, max_new_tokens, **kw):
            before = (budget.total_offset, budget.current_offset)
            orig_reserve(extend_input_len, max_new_tokens, **kw)
            rec.events.append(
                {
                    "t": "reserve",
                    "rid": rec.pricing,
                    "extend": extend_input_len,
                    "max_new": max_new_tokens,
                    "immediate": budget.current_offset - before[1],
                    "total_offset": budget.total_offset,
                    "current_offset": budget.current_offset,
                    "remaining": budget.remaining_total,
                    "remaining_current": budget.remaining_current,
                }
            )

        budget.check_prefill = check_prefill
        budget.reserve = reserve

    pa_mod.PrefillAdder.__init__ = init

    orig_add = pa_mod.PrefillAdder.add_one_req

    def add_one_req(self, req, *a, **k):
        rec = _REC[0]
        rec.pricing = req.rid
        res = orig_add(self, req, *a, **k)
        admitted = bool(self.can_run_list) and self.can_run_list[-1] is req
        rec.events.append(
            {"t": "verdict", "rid": req.rid, "admitted": admitted, "result": res.name}
        )
        rec.stop("price:" + req.rid, rec.held)
        rec.held = None
        return res

    pa_mod.PrefillAdder.add_one_req = add_one_req

    orig_match = Req.init_next_round_input

    def init_next_round_input(self, tree_cache=None, *a, **k):
        rec = _REC[0]
        if tree_cache is None or rec is None:
            return orig_match(self, tree_cache, *a, **k)
        before = len(rec.tree_nodes())
        out = orig_match(self, tree_cache, *a, **k)
        rec.events.append(
            {
                "t": "match",
                "rid": self.rid,
                "prefix_len": self.prefix_len,
                "node": self.last_node,
                "split": len(rec.tree_nodes()) > before,
            }
        )
        return out

    Req.init_next_round_input = init_next_round_input

    orig_check = ScheduleBatch.check_decode_mem

    def check_decode_mem(self, *a, **k):
        rec = _REC[0]
        free = self.token_to_kv_pool_allocator.available_size()
        evictable = self.tree_cache.evictable_size()
        ok = orig_check(self, *a, **k)
        sel = k.get("selected_indices")
        rec.events.append(
            {
                "t": "check_decode",
                "rids": [r.rid for r in self.reqs] if sel is None else [self.reqs[i].rid for i in sel],
                "free": free,
                "evictable": evictable,
                "ok": bool(ok),
            }
        )
        return ok

    ScheduleBatch.check_decode_mem = check_decode_mem

    orig_retract = sched_mod.retract_decode

    def retract_decode(*, batch, request_retirer):
        rec = _REC[0]
        retracted, ratio, aborted = orig_retract(batch=batch, request_retirer=request_retirer)
        rec.events.append(
            {
                "t": "retract",
                "rids": [r.rid for r in retracted],
                "aborted": [r.rid for r in aborted],
                "kept": [r.rid for r in batch.reqs],
                "ratio": ratio,
            }
        )
        return retracted, ratio, aborted

    sched_mod.retract_decode = retract_decode

    orig_ckpt = brp_mod.checkpoint_kv_cache

    def checkpoint_kv_cache(req, tree_cache, *a, **k):
        _REC[0].events.append({"t": "checkpoint", "rid": req.rid})
        return orig_ckpt(req, tree_cache, *a, **k)

    brp_mod.checkpoint_kv_cache = checkpoint_kv_cache


_install_class_watchers()


def run(pool):
    rec = Recorder(pool)
    _REC[0] = rec
    error = None
    try:
        rec.event_loop_overlap()
    except Exception as e:  # reported, never papered over
        import traceback

        tb = traceback.extract_tb(e.__traceback__)
        where = [f"{f.filename.split('/python/')[-1]}:{f.lineno}" for f in tb if "/python/sglang" in f.filename]
        error = {"type": type(e).__name__, "message": str(e)[:400], "where": where[-4:]}
    finished = {
        rid: (type(r.finished_reason).__name__ if r is not None and r.finished_reason else None)
        for rid, r in rec.reqs.items()
    }
    return {
        "pool": pool,
        "rounds": rec.rounds,
        "outcome": {
            "error": error,
            "phase": rec.phase,
            "finished": finished,
            "sent": [[p[0] for p in pack] for pack in rec.sent],
            "aborts": [a[0] for a in rec.aborts],
            "config_reads": sorted(harness.READS),
        },
    }


def show(trace):
    print(f"######## pool {trace['pool']}")
    for rnd in trace["rounds"]:
        st = rnd["stops"][-1]["state"]
        print(f"--- round {rnd['n']}{' (idle)' if rnd['idle'] else ''}")
        cuts = {stop["upto"]: stop for stop in rnd["stops"]}
        for k, e in enumerate(rnd["events"], 1):
            e = dict(e)
            print("   ", e.pop("t"), json.dumps(e, ensure_ascii=False))
            if k in cuts:
                c = cuts[k]["state"]
                print(f"    .. stop {cuts[k]['kind']}: free={len(c['free'])} evictable/protected={c['evictable']}/{c['protected']}")
        print(
            f"    = free({len(st['free'])})={st['free']} rows_free={st['free_rows']} "
            f"evictable/protected={st['evictable']}/{st['protected']} waiting={st['waiting']} "
            f"running={st['running_batch']} full={st['batch_is_full']} ratio={st['ratio']:.6f}"
        )
        for n in st["tree"]:
            print(f"      node{n['id']}<-{n['parent']} key={n['key']} slots={n['slots']} lock={n['lock']} age={n['age']}{' leaf' if n['leaf'] else ''}")
        for row, r in st["rows"].items():
            if r["slots"]:
                print(f"      row {row} owner={r['owner']} (last {r['last_owner']}) {r['slots']}")
    print("outcome", json.dumps(trace["outcome"], ensure_ascii=False))


if __name__ == "__main__":
    arg = sys.argv[1] if len(sys.argv) > 1 else "32"
    here = os.path.dirname(os.path.abspath(__file__))
    if arg == "all":
        # One fresh process per pool size, so no run can lean on another's state.
        import subprocess

        out = {}
        for pool in range(12, 41):
            proc = subprocess.run(
                [sys.executable, os.path.abspath(__file__), "json", str(pool)],
                capture_output=True, text=True, cwd=here,
            )
            out[pool] = json.loads(proc.stdout.strip().split("\n")[-1])
            o = out[pool]["outcome"]
            print(pool, len(out[pool]["rounds"]), "rounds", o["phase"], o["finished"], o["error"])
        path = os.path.join(here, "traces.json")
        json.dump(out, open(path, "w"), ensure_ascii=False, separators=(",", ":"))
        print("wrote", path, os.path.getsize(path), "bytes")
    elif arg == "json":
        import logging

        logging.disable(logging.CRITICAL)
        print(json.dumps(run(int(sys.argv[2])), ensure_ascii=False, separators=(",", ":")))
    else:
        show(run(int(arg)))
