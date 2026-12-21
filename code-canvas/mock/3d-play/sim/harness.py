"""Run SGLang's own scheduler loop (Scheduler.event_loop_overlap) on a Mac, no GPU.

The object that runs is a subclass of SGLang's `Scheduler` whose `__init__` is
replaced: instead of loading a model it builds the three memory structures with
SGLang's own classes and hand-fills the attributes the loop reads. Every method
that decides something (who is admitted, what is charged, which slots are
handed out, what is evicted, who is retracted, when a request ends) is SGLang's
unmodified code:

  Scheduler.event_loop_overlap / handle_generate_request / init_req_max_new_tokens
  / _add_request_to_queue / get_next_batch_to_run / _get_new_batch_prefill_raw
  / update_running_batch / process_batch_result / on_idle,
  PrefillAdder + PrefillBudget, SchedulePlanner (fcfs), ScheduleBatch
  (init_new / prepare_for_extend / prepare_for_decode / filter_batch /
  merge_batch / check_decode_mem), retract_decode, RequestRetirer,
  SchedulerBatchResultProcessor, NewTokenRatioTracker, Req, ReqToTokenPool,
  TokenToKVPoolAllocator, UnifiedRadixCache + the Python UnifiedTreeCore.

What is NOT SGLang's code (the whole list; see also REPORT.md):
  1. the GPU: `run_batch` is replaced; it does the launch bookkeeping with
     SGLang's `_on_step_launch` and returns the assumed next token ids;
  2. request arrival: `ingest_requests` is replaced by a script (A first; B and
     C in one message once A is gone and the loop has idled);
  3. the runtime config: server_args cannot be built here (no msgspec), so the
     config namespaces are hand-filled in CONFIG below, one leaf at a time, each
     with the source line of its default. A leaf that is read but not listed
     raises: nothing is defaulted silently;
  4. scheduler attributes: hand-filled in `Harness.__init__` (an attribute the
     loop reads but that is not set raises AttributeError);
  5. `NullObj` components: metrics, load publishing, profiling, tracing,
     invariant checking, health checks, DP-attention adapter, n-gram embedding,
     GC, KV-event publishing. They observe or belong to features that are off;
  6. imports: stubs.py replaces third-party packages that are not installed and
     the SGLang modules listed in CUT (GPU kernels, model layers, LoRA, DP).
"""

from __future__ import annotations

import os
import sys
from array import array

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import stubs  # noqa: E402

stubs.install()

# SGLang modules replaced by a permissive stub before anything imports them.
CUT = [
    "sglang.srt.layers.cp",
    "sglang.srt.hf_transformers",
    "sglang.srt.layers.quantization",
    "sglang.srt.observability",
    "sglang.srt.server_args",
    "sglang.kernels.ops.mamba.triton_ops",
    "sglang.srt.lora.lora_overlap_loader",
    "sglang.srt.managers.scheduler_components.dp_attn",
    "sglang.srt.managers.scheduler_components.post_capture_transient",
]
for _name in CUT:
    sys.modules[_name] = stubs._StubModule(_name)

import torch  # noqa: E402

import sglang.srt.runtime_context as rc  # noqa: E402

# --------------------------------------------------------------------------- #
# 3. Runtime config, hand-filled. value, then where its default is set.
# --------------------------------------------------------------------------- #
CONFIG: dict = {}
READS: set = set()


class Bag:
    def __init__(self, name):
        object.__setattr__(self, "_name", name)

    def __getattr__(self, leaf):
        name = object.__getattribute__(self, "_name")
        table = CONFIG.get(name, {})
        if f"{name}.{leaf}" in CONFIG:  # a nested namespace, e.g. exec.moe
            return Bag(f"{name}.{leaf}")
        if leaf not in table:
            raise AttributeError(f"harness: unlisted config read {name}.{leaf}")
        READS.add(f"{name}.{leaf}")
        value = table[leaf][0]
        return value

    def __contains__(self, leaf):
        return leaf in CONFIG.get(object.__getattribute__(self, "_name"), {})


def _missing(name):
    raise AttributeError(f"harness: {name} is not provided")


class Null:
    """A component that only observes (metrics, tracing, publishing) or belongs
    to a feature that is off. Only the listed names exist: `noop` methods return
    None, `attrs` are plain values; any other read raises, so the loop cannot
    lean on something that was never decided here."""

    def __init__(self, name, noop=(), **attrs):
        self._name = name
        self._noop = set(noop)
        self.__dict__.update(attrs)

    def __getattr__(self, attr):
        if attr in self.__dict__.get("_noop", ()):
            return lambda *a, **k: None
        if attr.startswith("__"):
            raise AttributeError(attr)
        return _missing(f"{self.__dict__.get('_name')}.{attr}")


class Passthrough:
    """DP-attention adapter and n-gram embedding manager with their feature off:
    each method hands the batch back unchanged (dp_attn.py:1011-1044 with
    need_sync False and is_extend_in_batch False; ngram_embedding_manager.py
    :183-197 with enabled False)."""

    def maybe_prepare_mlp_sync_batch(self, batch, need_sync=None):
        assert not need_sync
        return batch

    def maybe_convert_decode_to_extend(self, batch):
        return batch

    def drop_sync_wait_carry(self):
        pass

    def prepare_for_forward(self, batch, *, chunked_req=None):
        return batch


from config_table import LEAVES, PARALLEL  # noqa: E402

for _ns in ["spec", "serving", "disagg", "memory", "schedule", "exec", "model",
            "device", "lora", "mm", "observability"]:
    CONFIG.setdefault(_ns, {})
for _ns, _leaf, _value, _source in LEAVES:
    CONFIG.setdefault(_ns, {})[_leaf] = (_value, _source)
rc._CONTEXT._config_bags = {name: Bag(name) for name in CONFIG}
rc._ROLE_NS_MODE = "off"
# The parallel context reads permanent stamps first; a name not stamped raises.
rc._CONTEXT.parallel._stamp.update({name: value for name, value, _ in PARALLEL})

from sglang.srt.managers import scheduler as sched_mod  # noqa: E402
from sglang.srt.managers.io_struct import TokenizedGenerateReqInput  # noqa: E402
from sglang.srt.managers.schedule_batch import ScheduleBatch  # noqa: E402
from sglang.srt.managers.scheduler import Scheduler  # noqa: E402
from sglang.srt.managers.scheduler_components.inflight_steps import InflightSteps  # noqa: E402
from sglang.srt.managers.scheduler_components.new_token_ratio_tracker import (  # noqa: E402
    NewTokenRatioTracker,
)
from sglang.srt.managers.scheduler_components.pause_state import PauseState  # noqa: E402
from sglang.srt.managers.scheduler_components.request_list import (  # noqa: E402
    IndexedReqList,
    KeyedReqList,
    ListKind,
)
from sglang.srt.managers.utils import (  # noqa: E402
    GenerationBatchResult,
    get_request_length_limits,
)
from sglang.srt.mem_cache import allocation  # noqa: E402
from sglang.srt.mem_cache.allocator.token import TokenToKVPoolAllocator  # noqa: E402
from sglang.srt.mem_cache.cache_init_params import CacheInitParams  # noqa: E402
from sglang.srt.mem_cache.kv.plan import TREE_TOKEN, TreeSlot  # noqa: E402
from sglang.srt.mem_cache.memory_pool import ReqToTokenPool  # noqa: E402
from sglang.srt.mem_cache.unified_radix_cache import UnifiedRadixCache  # noqa: E402
from sglang.srt.sampling.sampling_params import SamplingParams  # noqa: E402

# The req_to_token writer: no triton on this machine, so allocation.py takes its
# per-request torch branch (:128-145) instead of the kernel (:97-127). Same writes.
allocation.support_triton = lambda backend: False


class NoBeams:
    """Beam search is off: no request has a beam group (beam_group is None)."""

    @staticmethod
    def request_beam_width(recv_req):
        return 1

    def pending_member_rows(self, batch):
        return 0

    def pending_member_rows_of(self, reqs):
        return 0

    def commit_decode(self, reqs, forward_iter):
        pass

    def retire_group(self, req):
        pass


class NoGrammar:
    """No request carries a grammar (json_schema / regex / ebnf)."""

    def has_waiting_grammars(self):
        return False

    grammar_queue = ()

    def process_req_with_grammar(self, req):
        assert req.grammar is None
        return False


class RecordingStreamer:
    """Stands in for the output streamer: records which finished requests a
    result hands to the Detokenizer. The real one also sends partial output
    every 50 tokens for non-streaming requests; the demo's requests end at 8."""

    def __init__(self, harness):
        self.harness = harness

    def stream_output(self, reqs, return_logprob, skip_req=None):
        done = [r for r in reqs if r.finished() and r is not skip_req]
        if done:
            self.harness.sent.append(
                [(r.rid, list(r.output_ids), r.finished_reason.to_json()) for r in done]
            )


class Harness(Scheduler):
    def __init__(self, pool_slots: int, rows: int = 4):
        # --- the three memory structures, SGLang's own classes ---------------
        self.token_to_kv_pool_allocator = TokenToKVPoolAllocator(
            size=pool_slots, dtype=torch.bfloat16, device="cpu", kvcache=None,
            need_sort=False,
        )
        self.req_to_token_pool = ReqToTokenPool(
            size=rows, row_width=pool_slots + 8, device="cpu", enable_memory_saver=False
        )
        self.tree_cache = UnifiedRadixCache(
            CacheInitParams(
                disable=False,
                req_to_token_pool=self.req_to_token_pool,
                token_to_kv_pool_allocator=self.token_to_kv_pool_allocator,
                page_size=1,
                tree_slots=(TreeSlot(component="FULL", family=TREE_TOKEN),),
            )
        )
        # tp_worker.get_worker_info (:1418-1431): the pool size and the limits
        # derived from it by SGLang's own get_request_length_limits.
        self.max_total_num_tokens = pool_slots
        self.max_running_requests = rows
        self.max_queued_requests = None  # default (arg_groups/fields/schedule.py:64-67)
        self.max_prefill_tokens = 16384  # default (arg_groups/fields/schedule.py:100-112)
        self.max_req_len, self.max_req_input_len = get_request_length_limits(
            40960,  # Qwen3-0.6B context length; the pool is always the smaller one
            pool_slots,
            dllm_block_size=0,
            num_reserved_tokens=0,  # no speculative decoding
        )
        self.page_size = 1
        self.device = "cpu"
        self.script = None  # set by the caller: f(harness, iteration)
        self.iteration = 0
        self.launched = []
        self.sent = []
        self.aborts = []
        self.next_token = None  # set by the caller: f(req) -> assumed token id
        self._fill_attributes()
        self._build_components()

    # ------------------------------------------------------------------ #
    # 4. scheduler attributes, hand-filled. The number is the scheduler.py
    #    line that sets the attribute in the real __init__ chain. Attributes
    #    with a class-level default in SGLang (kv_shard_widening = 1,
    #    truncation_align_size = None, ...) are left to that default.
    # ------------------------------------------------------------------ #
    def _fill_attributes(self):
        # init_running_status :1540-1590
        self.gracefully_exit = False  # :1550
        self.waiting_queue = IndexedReqList(ListKind.WAITING, abort=None)  # :1551
        self.running_batch = ScheduleBatch(reqs=[], batch_is_full=False)  # :1555
        self.running_reqs = KeyedReqList(ListKind.DECODING)  # :1558
        self.prefill_launched_reqs = KeyedReqList(ListKind.PREFILL_LAUNCHED)  # :1562
        self.last_batch = None  # :1566
        self.inflight_steps = InflightSteps()  # :1571
        self.forward_ct = 0  # :1574
        self._sched_idled = False  # :3309
        self.processed_tokens_counter = 0  # :604
        # init_chunked_prefill :1595-1622
        self.chunked_prefill_size = 8192  # :1596, default on H100 (arg_groups/memory_hook.py:142-146)
        self.prefill_decode_interval = 0  # :1597
        self._prefill_decode_interval_remaining = 0  # :1598
        self.chunked_reqs = IndexedReqList(ListKind.CHUNKED, abort=None)  # :1618
        self._pending_chunked_abort_req = None  # :1619
        self.is_mixed_chunk = False  # :1620, enable_mixed_chunk default False
        # features that are off in the demo config
        self.dllm_config = None
        self.enable_hisparse = False  # :647
        self.hisparse_coordinator = None  # :1532
        self.enable_hierarchical_cache = False  # :634
        self.enable_lmcache = False  # :635
        self.enable_hicache_storage = False  # :637
        self.enable_unified_cache_external_linker = False  # :638
        self.enable_unified_memory = False  # :649
        self.enable_lora = False  # :622
        self.enable_priority_scheduling = False  # :612
        self.schedule_low_priority_values_first = False  # :616
        self.enable_priority_preemption = False  # :1770
        self.priority_scheduling_preemption_threshold = 10  # :619
        self.is_hybrid_swa = False  # :726
        self.sliding_window_size = None  # :728
        self.require_mlp_sync = False  # :1185
        self.uocr_runtime = None  # :3120 (None unless a uOCR model)
        self.decode_offload_manager = None  # :3441
        self.scripted_scheduler_hook = None  # :3017
        self.kv_weight_version_tracker = None  # :3372
        self.draft_worker = None  # :1215
        self.disagg_decode_prealloc_queue = None  # PD decode only
        self.disagg_decode_transfer_queue = None  # PD decode only
        self.disagg_prefill_bootstrap_queue = None  # :1823
        self.disagg_prefill_transfer_queue = IndexedReqList(ListKind.PD_SENDING, abort=None)  # :1824
        self.min_free_slots_delayer = None  # :5166
        self.prefill_delayer = None  # :1734
        self.max_prefill_bs = 0  # :1738
        self.max_new_tokens_limit = None  # :646 SGLANG_MAX_NEW_TOKENS_LIMIT unset
        self.is_generation = True  # :1036
        self.schedule_policy = "fcfs"  # :611, default (arg_groups/fields/schedule.py:117-133)
        self.tokenizer = None  # only read for stop strings; the demo has none
        self.enable_fpm = False  # forward-pass metrics
        self._embedding_preserve_last_token_id = None  # :1135

    def _build_components(self):
        from sglang.srt.managers.schedule_policies.planner import SchedulePlanner
        from sglang.srt.managers.scheduler_components.batch_result_processor import (
            get_batch_result_processor_class,
        )
        from sglang.srt.managers.scheduler_components.logprob_result_processor import (
            SchedulerLogprobResultProcessor,
        )
        from sglang.srt.managers.scheduler_components.request_retirer import (
            RequestRetirer,
        )
        from sglang.srt.speculative.spec_info import SpeculativeAlgorithm

        # Qwen3-0.6B: vocab 151936, EOS <|im_end|> / <|endoftext|> (story 7.3).
        self.model_config = Null(
            "model_config",
            hf_eos_token_id={151645, 151643},
            token_id_vocab_size=151936,
            vocab_size=151936,
            # model_config.py:1212; only feeds the reasoning-token usage count
            self_opened_think_start_ids=None,
            is_encoder_decoder=False,
        )
        self.spec_algorithm = SpeculativeAlgorithm.NONE  # :630, no speculative decoding

        # --- components that decide: SGLang's own classes -------------------
        self.new_token_ratio_tracker = NewTokenRatioTracker.from_config()  # :1777
        self.schedule_planner = SchedulePlanner(  # :1712-1725, same arguments
            self.schedule_policy,
            self.tree_cache,
            self.enable_hierarchical_cache,
            self.enable_priority_scheduling,
            self.schedule_low_priority_values_first,
            shortest_prefill_aging_factor=rc.get_schedule().shortest_prefill_aging_factor,
            bounded_lpm_enabled=self.dllm_config is None,
            uniboost_gamma=rc.get_schedule().uniboost_gamma,
            enable_uniboost_gamma_ada=rc.get_schedule().enable_uniboost_gamma_ada,
            uniboost_rank_invariant=False,
            uniboost_step_clock=lambda: self.forward_ct,
        )
        self.beam_coordinator = NoBeams()
        self.output_streamer = RecordingStreamer(self)
        self.sampling_params_pool = Null("sampling_params_pool", noop=["admit", "release"])
        self.request_retirer = RequestRetirer(  # :3423-3431, same arguments
            tree_cache=self.tree_cache,
            beam_coordinator=self.beam_coordinator,
            hisparse_coordinator=self.hisparse_coordinator,
            uocr_runtime=self.uocr_runtime,
            sampling_params_pool=self.sampling_params_pool,
            send_abort_output=self.record_abort,
            stream_output=self.output_streamer.stream_output,
        )
        self.metrics_collector = None
        self.metrics_reporter = Null(
            "metrics_reporter",
            noop=["record_scheduler_active", "record_scheduler_idle",
                  "log_batch_result_stats", "update_device_timer",
                  "report_prefill_stats", "report_decode_stats",
                  "_maybe_log_idle_metrics"],
            enable_metrics=False, num_generated_tokens=0, forward_ct_decode=0,
            num_retracted_reqs=0,
        )
        self.model_worker = object()
        self.batch_result_processor = get_batch_result_processor_class()(  # :3463-3486
            is_generation=self.is_generation,
            model_config=self.model_config,
            token_to_kv_pool_allocator=self.token_to_kv_pool_allocator,
            tree_cache=self.tree_cache,
            hisparse_coordinator=self.hisparse_coordinator,
            req_to_token_pool=self.req_to_token_pool,
            kv_weight_version_tracker=self.kv_weight_version_tracker,
            decode_offload_manager=self.decode_offload_manager,
            metrics_collector=self.metrics_collector,
            metrics_reporter=self.metrics_reporter,
            draft_worker=self.draft_worker,
            model_worker=self.model_worker,
            logprob_result_processor=SchedulerLogprobResultProcessor(
                model_config=self.model_config
            ),
            output_streamer=self.output_streamer,
            beam_coordinator=self.beam_coordinator,
            request_retirer=self.request_retirer,
            abort_request=None,
            still_in_batch=self.still_in_batch,
            prefill_launched_reqs=self.prefill_launched_reqs,
            uocr_runtime=self.uocr_runtime,
        )

        # --- 5. observers and features that are off -------------------------
        passthrough = Passthrough()
        self.dp_attn_adapter = passthrough
        self.ngram_embedding_manager = passthrough
        self.grammar_manager = NoGrammar()
        self.invariant_checker = Null("invariant_checker", noop=["expect_output", "check_admitted", "run"])
        self.profiler_manager = Null("profiler_manager", noop=["_profile_batch_predicate"])
        self.gc_controller = Null("gc_controller", noop=["on_idle"])
        self.kv_events_publisher = Null(
            "kv_events_publisher", noop=["publish_kv_events"], enable_kv_cache_events=False,
            storage_publishes_kv_events=False
        )
        self.load_publisher = Null("load_publisher", noop=["publish_load_stat"])
        self.load_inquirer = Null("load_inquirer", get_loads=None, _get_num_pending_tokens=lambda **k: 0)
        self.deferred_responses = Null(
            "deferred_responses", noop=["stream_released"],
            has_pending=lambda: False, request_lists=lambda: {},
        )
        self.request_receiver = Null("request_receiver", noop=["wait_for_progress"], has_pending=lambda: False)
        self.pause_state = PauseState()  # :1593, SGLang's own; never paused here
        self.tp_worker = Null(
            "tp_worker",
            model_runner=Null("model_runner", attn_backend=object(), prefill_aware_swa=False),
        )

    def __getattr__(self, attr):
        # Reached only for a name that was never set.
        if attr.startswith("__"):
            raise AttributeError(attr)
        return _missing(f"self.{attr}")

    def record_abort(self, abort_req, req):
        self.aborts.append((req.rid, abort_req.finished_reason))

    def publish_load_snapshot(self, force=False):
        return None

    def _record_step_counters(self, batch, result):
        pass  # wall-clock busy-time statistics

    def maybe_send_health_check_signal(self):
        pass

    def _maybe_clear_mm_inputs(self, batch):
        pass

    def maybe_sleep_on_idle(self):
        pass

    # ------------------------------------------------------------------ #
    # 2. request arrival, scripted
    # ------------------------------------------------------------------ #
    def ingest_requests(self, stop_at_pause: bool = False):
        self.iteration += 1
        self.script(self, self.iteration)
        return []

    def submit(self, rid, prompt, max_new_tokens):
        """One tokenized request, handed to SGLang's own intake."""
        sp = SamplingParams(max_new_tokens=max_new_tokens, temperature=0)
        sp.normalize(None)
        recv = TokenizedGenerateReqInput(
            rid=rid, input_text="", input_ids=array("q", prompt), input_embeds=None,
            mm_inputs=None, token_type_ids=None, sampling_params=sp,
            return_logprob=False, logprob_start_len=-1, top_logprobs_num=0,
            token_ids_logprob=None, stream=False,
        )
        self.handle_generate_request(recv)

    # ------------------------------------------------------------------ #
    # 1. the GPU
    # ------------------------------------------------------------------ #
    def run_batch(self, batch, pp_proxy_tensors=None):
        launch = self._on_step_launch(batch)
        tokens = [self.next_token(req) for req in batch.reqs]
        batch.input_ids = None  # scheduler.py:6326
        result = GenerationBatchResult(
            next_token_ids=torch.tensor(tokens, dtype=torch.int64),
            can_run_cuda_graph=False,
        )
        result.forward_launch = launch
        self.launched.append((batch.forward_mode.name, [r.rid for r in batch.reqs], tokens))
        return result

    def _apply_war_barrier(self):
        pass  # orders GPU streams; there is no GPU here
