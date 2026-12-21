"""Runtime config the scheduler loop reads, hand-filled.

LEAVES: namespace, leaf, value, where the value comes from. Entries marked
"field default" were copied from the field's declaration in
sglang/srt/arg_groups/fields/<namespace>.py (the line is given); the others
are resolved values and say why. A leaf that is read but not listed raises.
"""

# Parallel widths and ranks: one process, one GPU, no TP / DP / PP / CP.
PARALLEL = [
    # name, value, source
    ("pp_size", 1, "field default: no pipeline parallelism"),
    ("pp_rank", 0, "single process"),
    ("tp_rank", 0, "single process"),
    ("tp_size", 1, "field default, arg_groups/fields/parallel.py:50-56"),
    ("attn_dp_size", 1, "field default: no attention DP"),
    ("pp_max_micro_batch_size", 4, "scheduler.py:1432-1438: max_running_requests // pp_size"),
]

LEAVES = [
    # ns, leaf, value, source
    ("observability", "enable_metrics", False, "field default, arg_groups/fields/observability.py:72"),
    ("exec.moe", "elastic_ep_backend", None, "field default, arg_groups/fields/exec_.py:1134"),
    ("disagg", "disaggregation_bootstrap_port", 8998, "field default, arg_groups/fields/disagg.py:99"),
    ("schedule", "schedule_conservativeness", 1.0, "field default, arg_groups/fields/schedule.py:182"),
    ("schedule", "shortest_prefill_aging_factor", 0.0, "field default, arg_groups/fields/schedule.py:134"),
    ("schedule", "uniboost_gamma", 10.0, "field default, arg_groups/fields/schedule.py:138"),
    ("schedule", "enable_uniboost_gamma_ada", False, "field default, arg_groups/fields/schedule.py:142"),
    ("exec.mamba", "disable_mamba_decode_tracking", False, "field default, arg_groups/fields/exec_.py:573"),
    ("exec.mamba", "enable_mamba_extra_buffer", False, "derived: mamba_radix_cache_strategy stays auto for a non-Mamba model (arg_groups/overrides.py:522-548), so arg_groups/model_override_base.py:308-315 gives False"),
    ("exec.mamba", "enable_mamba_extra_buffer_lazy", False, "derived: mamba_radix_cache_strategy stays auto for a non-Mamba model (arg_groups/overrides.py:522-548), so arg_groups/model_override_base.py:308-315 gives False"),
    ("disagg", "disaggregation_mode", "null", "field default, arg_groups/fields/disagg.py:55"),
    ("schedule", "chunked_prefill_size", 8192, "resolved on an H100 (arg_groups/memory_hook.py:142-146); the field default is None"),
    ("schedule", "launches_before_result", True, "derived: the overlap loop is on by default and no model in the demo turns it off (arg_groups/model_override_base.py:278-284)"),
    ("spec", "speculative_algorithm", None, "field default, arg_groups/fields/spec.py:32"),
    ("serving", "allow_auto_truncate", False, "field default, arg_groups/fields/serving.py:272"),
    ("device", "mlx_enable_sampling", False, "field default, arg_groups/fields/device.py:48"),
    ("memory", "enable_flexkv", False, "field default, arg_groups/fields/memory.py:353"),
    ("schedule", "max_running_requests_cap", None, "field default, arg_groups/fields/schedule.py:50"),
    ("memory", "radix_eviction_policy", "lru", "field default, arg_groups/fields/memory.py:25"),
    ("schedule", "prefill_max_requests", None, "field default, arg_groups/fields/schedule.py:113"),
    ("exec.kernel", "attention_backend", "fa3", "resolved on an H100 (arg_groups/overrides.py:1500-1514); only picks the req_to_token writer here"),
    ("exec.deterministic", "enable_deterministic_inference", False, "field default, arg_groups/fields/exec_.py:1393"),
    ("exec.features", "enable_encoder_swa_bounded_replay", False, "field default, arg_groups/fields/exec_.py:215"),
    ("exec.features", "enable_return_hidden_states", False, "field default, arg_groups/fields/exec_.py:159"),
    ("exec.features", "return_hidden_states_mode", None, "field default, arg_groups/fields/exec_.py:164"),
    ("exec.kernel", "prefill_attention_backend", None, "field default, arg_groups/fields/exec_.py:287"),
    ("exec.kernel", "decode_attention_backend", None, "field default, arg_groups/fields/exec_.py:266"),
    ("exec.mamba", "enable_mamba_decode_tracking", False, "derived: mamba_radix_cache_strategy stays auto for a non-Mamba model (arg_groups/overrides.py:522-548), so arg_groups/model_override_base.py:308-315 gives False (model_override_base.py:318-325)"),
    ("memory", "enable_hisparse", False, "field default, arg_groups/fields/memory.py:318"),
    ("disagg", "disaggregation_decode_radix_cache_prompt_only", False, "field default, arg_groups/fields/disagg.py:116"),
    ("disagg", "disaggregation_decode_enable_offload_kvcache", False, "field default, arg_groups/fields/disagg.py:120"),
    ("serving", "strip_thinking_cache", False, "field default, arg_groups/fields/serving.py:231"),
]
