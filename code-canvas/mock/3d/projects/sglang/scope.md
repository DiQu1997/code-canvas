# SGLang · 范围地图（scope）

仓库：sgl-project/sglang，提交 `adda3cac78`（2026-12-18）。本文只回答"讲什么、读哪些行"，不写故事、不造场景。

**记号**
- 出处一律 `文件:起-止`，路径相对于 `python/sglang/srt/`（如 `managers/scheduler.py:2492-2556`），行号都对过 `adda3cac78`。
- 【默认】= 照源码核实的参数默认值；【演示参数】= 合法但不是默认的传参；【推断】= 源码没写明、是读代码得出的；【外部】= 不在本仓库里的事实（Qwen3 的 config.json、flash-attn 内核等）；【本机验证】= 在 `.review/check/` 的脚本里真跑过。
- 行数统计用 `.review/check/ranges.py`（按 AST 取函数起止）。

---

## 0. 先说结论（给总负责人）

1. **演示配置建议**：`sglang.Engine(model_path="Qwen/Qwen3-0.6B")` 离线调用，**TP=1，H100**，其余全默认。这时：调度策略 `fcfs`、`page_size=1`、注意力后端 `fa3`、radix cache 开、overlap 调度开、chunked prefill 开（每块 8192 token）、mixed chunk 关、decode CUDA graph 开、prefill 用 breakable CUDA graph。三个进程：主进程（Engine + TokenizerManager）、Scheduler 进程（GPU 0）、Detokenizer 进程。
2. **和"印象中的 SGLang"不一样、必须先讲清的五件事**（都会影响画面）：
   - 默认跑的前缀树**不是** `mem_cache/radix_cache.py` 的 `RadixCache`，而是 `UnifiedRadixCache`（`mem_cache/registry.py:86-154` 一路走到 `:154 return create_unified_radix_cache(ctx)`）；它把"树结构"交给一个 TreeCore，**Linux 上默认是 Rust 版 TreeCore**（`environ.py:884` `SGLANG_UNIFIED_RADIX_TREE_CORE_BACKEND = "rust"`），装不上/不支持时才回落 Python 版（`mem_cache/unified_cache/tree_core_registry.py:69-135`）。按约定不讲 Rust 树，**讲 Python 版 `UnifiedTreeCore`（同一接口、同一算法）**，并在第 0 课明说"线上默认是同算法的 Rust 实现"。
   - **没有 ModelWorkerBatch 了**：全仓 grep 不到这个类；`ForwardBatch.init_new` 直接吃 `ScheduleBatch`（`model_executor/forward_batch_info.py:1042-1057`，`managers/tp_worker.py:736-742`）。数据结构是两层，不是三层。
   - 默认调度策略是 **`fcfs`**（`arg_groups/fields/schedule.py:117-133`），不是 lpm；FCFS 排序在无优先级时是空操作（`managers/schedule_policies/rankers/cache_agnostic.py:20-41`）。前缀匹配发生在每个请求被准入前的 `Req.init_next_round_input`（`managers/scheduler.py:5631` → `managers/req.py:1160-1239` → `mem_cache/common.py:217-283`），不是排序阶段。
   - **IPC 默认用 pickle**（`environ.py:448` `SGLANG_USE_PICKLE_IPC = True`，`managers/io_struct.py:3222-3235` 走 `send_pyobj/recv_pyobj`），对象本身是 msgspec Struct。
   - **非流式请求不是每步都发给 detokenizer**：每 50 个 token 发一次 + 结束时发一次（`managers/scheduler_components/output_streamer.py:615-617`，`environ.py:792` `SGLANG_FORCE_STREAM_INTERVAL = 50`）；`stream=True` 才每步发（`stream_interval` 默认 1，`arg_groups/fields/serving.py:280-283`）。
3. **最值得讲的三件事**：① RadixCache 的前缀复用（match 时节点分裂、只算后缀、插入时释放重复槽、锁、LRU 叶子逐出）；② overlap 调度（CPU 在排第 N+1 步时 GPU 在跑第 N 步，下一步的输入 token 不回 CPU、在 GPU 上用 FutureMap 按 `req_pool_idx` 中转）；③ 两级 KV 寻址 + token 级分配器（`req_to_token[行, 位置] → 槽号 → k_buffer[层][槽号]`，page_size=1 时每个 token 一个槽）。前进程拆分 + 增量反分词作为第四件"顺带看见"。
4. **Mac 本机**：不装任何包、只靠 `.review/check/stubs.py` 的桩，已经把 SGLang **自己的** `UnifiedRadixCache + Python TreeCore + TokenToKVPoolAllocator`、`FutureMap`、`DetokenizeState` 跑通了（见第 9 节）。`Req` 能建，`ScheduleBatch / PrefillAdder` 能 import 但还没驱动。模型前向、CUDA graph、NCCL 不行。

---

## 1. 演示配置（照源码核实的默认值）

调用方式选 **`sglang.Engine`**（`entrypoints/engine.py:273-418`），不选 `launch_server`。理由：
- 进程/线程一样是那三个，但少了 uvicorn/FastAPI/OpenAI 适配层和 HTTP 客户端；
- `launch_server` 起来后会自己发一个 warmup 请求（`entrypoints/http_server.py:339-496` 起 warmup 线程，`:2883-` `_wait_and_warmup`），它的 token 会先进前缀树，演示"第一个请求进空树"时多一个干扰节点；Engine 没有这一步（`engine.py` 里只有 Rust 模式的 warmup 检查 `:2244`）；
- `Engine.generate` 是同步函数，内部用 `self.loop.run_until_complete(...)` 驱动 asyncio（`engine.py:537-552`），"调用方线程就是跑 TokenizerManager 协程的线程"这一点很好画。

模型：Qwen3-0.6B【外部：28 层、hidden 1024、16 个 Q 头、8 个 KV 头、head_dim 128、vocab 151936、tie_word_embeddings；以 HF config.json 为准】。和 nano-vllm 用同一个模型，方便读者对照。代码走 `models/qwen3.py:722-871`（`Qwen3Model` 继承 `Qwen2Model`，层类型换成 `Qwen3DecoderLayer`）。

| 参数 | 默认值 | 出处 | 备注 |
|---|---|---|---|
| tp_size | 1 | `arg_groups/fields/parallel.py:50-56` | |
| disable_radix_cache | False（radix 开） | `arg_groups/fields/memory.py:75-81` | |
| radix_eviction_policy | `"lru"` | `arg_groups/fields/memory.py:25-51` | FULL 组件用小顶堆按 `last_access_time` 挑叶子（`mem_cache/evict_policy.py:17-20`，`mem_cache/unified_cache/components/full.py:192-227`） |
| 前缀树实现 | UnifiedRadixCache；TreeCore 默认 Rust（Linux），否则 Python | `mem_cache/registry.py:86-154`，`environ.py:884`，`mem_cache/unified_cache/tree_core_registry.py:69-145` | 讲 Python 版 |
| disable_overlap_schedule | False（overlap 开） | `arg_groups/fields/schedule.py:236-242`；`arg_groups/model_override_base.py:278-284` 推出 `launches_before_result = pp_size==1 and not disable_overlap_schedule` | Qwen3 稠密模型没有任何钩子把它关掉（只有 PP、dLLM、稀疏头 embedding 会关：`arg_groups/overrides.py:1171-1179, 2092-2099, 2190-2199`） |
| schedule_policy | `"fcfs"` | `arg_groups/fields/schedule.py:117-133` | |
| chunked_prefill_size | None → 按显存解析：<20G 2048；<60G 4096；**<160G（A100-80G/H100/H200）8192**；更大 16384 | `arg_groups/memory_hook.py:88-155`（H100 分支 `:142-146`） | H100 80G → 8192 |
| decode CUDA graph max_bs | 同上分支：H100 且 tp<4 → 256 | `arg_groups/memory_hook.py:142-146` | |
| max_prefill_tokens | None → 16384（至少不小于 chunked_prefill_size） | `arg_groups/fields/schedule.py:100-112` | |
| mem_fraction_static / max_running_requests / max_total_tokens | None → 按显存推算 | `arg_groups/memory_hook.py:264-`；`model_executor/pool_configurator.py`（只需知道） | 具体数随卡变，演示时给【假设】的小数 |
| enable_mixed_chunk | False | `arg_groups/fields/schedule.py:256-259` | prefill 和 decode 不混批 |
| schedule_conservativeness | 1.0 | `arg_groups/fields/schedule.py:182-185` | new_token_ratio 初值 0.7、下限 0.7×0.14、600 步衰减到下限（`environ.py:753-755`，`managers/scheduler_components/new_token_ratio_tracker.py`） |
| attention_backend | None → H100(CUDA≥12.3) 选 `fa3`；B200 选 `trtllm_mha`；A100 等选 `flashinfer` | `arg_groups/overrides.py:1500-1514` → `arg_groups/model_override_base.py:407-495` | 演示钉死 H100 → fa3 |
| page_size | None → CUDA 上 1；但若后端是 trtllm_mha/fa4 会被改成 64/128 | `arg_groups/overrides.py:1517-1585`（后端约束）、`:1811-1832`（默认 1） | H100+fa3 → **1**【推断：两个后处理按注册顺序执行，后端约束先于默认值】 |
| 分配器 | page_size==1 → `TokenToKVPoolAllocator` | `mem_cache/kv_cache_configurator.py:3608-3621` | |
| decode CUDA graph | `full` | `model_executor/cuda_graph_config.py:146-155` | |
| prefill CUDA graph | CUDA 上 `breakable` | `model_executor/cuda_graph_config.py:119-124` | 点到为止 |
| tokenizer_worker_num / detokenizer_worker_num | 1 / 1 | `arg_groups/fields/serving.py:59-66` | 所以没有 MultiTokenizerRouter、没有 detok router |
| skip_tokenizer_init | False | `arg_groups/fields/serving.py:67-69` | |
| stream_interval | 1 | `arg_groups/fields/serving.py:280-283` | 只对 stream=True 起作用 |
| sampling_defaults | `"model"` | `arg_groups/fields/serving.py:250-256` | **只在 OpenAI chat 路径用**（`entrypoints/openai/serving_chat.py:679`）；`Engine.generate` 走 `SamplingParams` 自身默认：temperature 1.0、top_p 1.0、max_new_tokens 128（`sampling/sampling_params.py:232-256`） |
| watchdog_timeout / soft_watchdog_timeout | 300 / None | `arg_groups/fields/device.py:66-73` | Scheduler 有一个看门狗线程；TokenizerManager、Detokenizer 的 soft watchdog 是空操作 |
| disable_custom_all_reduce | False | `arg_groups/fields/exec_.py:875-881` | 只在 TP≥2 有意义 |
| SGLANG_OPT_SCHEDULER_SHM_SYNC | False | `environ.py:2056-2058` | TP≥2 时请求广播走 gloo，不走共享内存表 |

**演示传参建议**：`sampling_params={"temperature": 0, "max_new_tokens": 8}`【演示参数：贪心，结果可复现；步数少，外层好画】。纯文本，`Engine.generate(prompt=...)` 不套聊天模板。

---

## 2. 进程与线程

### 2.1 TP=1（推荐演示）

**3 个进程**，都由主进程用 `multiprocessing` 起（start method 是 spawn，`entrypoints/engine.py:1260-1261` 注释、`_set_envs_and_config` `:2043-`）：

| 进程 | 谁起 | 入口 | 常驻执行体 |
|---|---|---|---|
| ① 主进程（你的 Python 进程） | — | `Engine.__init__`（`engine.py:303-418`）→ `_launch_subprocesses`（`:1202-1527`） | **调用方线程**：`generate` 里 `run_until_complete` 时才转动的 asyncio 循环，上面跑 `generate_request` 协程（每请求一个）+ 常驻任务 `handle_loop`（`managers/tokenizer_manager.py:3930-3968`）+ `sigterm_watchdog`；**SubprocessWatchdog 线程**（`utils/watchdog.py:183-245`，`engine.py:1503-1506` 启动），盯子进程死活。 |
| ② Scheduler 进程（rank 0，GPU 0） | 主进程 `mp.Process(target=run_scheduler_process_with_init_pipe)`（`engine.py:957-980`），参数随后从 Pipe 发过去（`:1002-1004`） | `run_scheduler_process`（`managers/scheduler.py:8164-8264`）→ `Scheduler(...)`（`:8219`）→ 就绪信息从 Pipe 回传（`:8223`）→ `run_event_loop`（`:8230`） | **主线程**跑 `event_loop_overlap`（`:2492-2556`）；**watchdog 线程**（`managers/scheduler_components/invariant_checker.py:767-`，`managers/scheduler.py:1792-1794`，超时 300 s）；**CUDA 流**：`schedule_stream`（overlap 时单独一条，`:1986-1995`，整个循环在它的 StreamContext 里，`:2428-2430`）、`forward_stream`（`model_executor/model_runner.py:565-567`）、`copy_stream`（D2H 回读，`managers/scheduler.py:2062-2071`）、FutureMap 的 `fwd_prepare_d2h_stream`（`managers/overlap_utils.py:368-376`）、Qwen3 的 `alt` 流（`models/qwen3.py:729`，qk-norm 用）。 |
| ③ Detokenizer 进程 | 主进程 `mp.Process(target=run_detokenizer_process)`（`engine.py:1124-1132`） | `managers/detokenizer_manager.py:487-510` | **单线程** `event_loop`（`:164-172`）：阻塞收 → 反分词 → 发。 |

起的顺序：先 Scheduler（`engine.py:1342`）→ 再 Detokenizer（`:1461`）→ 再在本进程建 TokenizerManager（`:1470-1473`）→ 阻塞等 Scheduler 就绪（`:1482`，从 Pipe 读 `max_req_len` 等，`:1491-1495`）。Scheduler 在 `__init__` 里依次：建 TpModelWorker/ModelRunner 并加载权重（`managers/scheduler.py:1336`）→ 分 KV 池（`:1343`）→ 建前缀树（`:741`，来自 `mem_cache/kv_cache_builder.py:591`）→ 注意力后端（`:1351`）→ 录 CUDA graph（`:1352`）。

**连接（全是 ZMQ ipc 文件，`server_args.py:960-972` 用临时文件名生成）**：

| 方向 | 套接字 | 地址名 | 传什么 | 出处 |
|---|---|---|---|---|
| Tokenizer → Scheduler | PUSH(asyncio) → PULL | `scheduler_input_ipc_name` | `TokenizedGenerateReqInput`（rid、input_ids、sampling_params…，`managers/io_struct.py:1276-1423`） | 发：`tokenizer_manager.py:1024-1027`；收：`scheduler_components/ipc_channels.py:36-37`，非阻塞轮询 `scheduler_components/request_receiver.py:172-198` |
| Scheduler → Detokenizer | PUSH → PULL | `detokenizer_ipc_name` | `BatchTokenIDOutput`（rids、output_ids_flat+offsets、finished_reasons、首次带 `DetokenizeHeader`，`io_struct.py:1950-2052`） | 发：`ipc_channels.py:59-60`；收：`detokenizer_manager.py:100-108` |
| Detokenizer → Tokenizer | PUSH → PULL(asyncio) | `tokenizer_ipc_name` | `BatchStrOutput`（rids、output_strs 增量文本…，`io_struct.py:2060-2138`） | 发：`detokenizer_manager.py:109-110`；收：`tokenizer_manager.py:1021-1023` |
| Scheduler → Tokenizer（控制回包） | PUSH → 同上 PULL | `tokenizer_ipc_name` | 控制请求的应答（不在主路径） | `ipc_channels.py:48-49` |
| Engine ↔ Scheduler（只在启动） | `mp.Pipe` | — | 启动参数 / 就绪信息 | `engine.py:957, 1002-1004, 1033-1041` |

序列化：pickle（`environ.py:448`，`io_struct.py:3222-3235`）。

### 2.2 TP=2

**4 个进程**：主进程、Scheduler rank 0（GPU 0）、Scheduler rank 1（GPU 1）、Detokenizer。`_launch_scheduler_processes` 对每个 tp_rank 起一个（`engine.py:955-1000`）。
- **两个 Scheduler 都是完整的调度器**：各自有 waiting_queue、前缀树、KV 池（各存一半 KV 头【推断：Qwen3-0.6B 8 个 KV 头 → 每卡 4 个】），每轮做同样的决定。
- **只有 rank 0 接 ZMQ**（`runtime_context.py:524-533` `is_scheduler_io_rank`；`ipc_channels.py:33-72` 只在 rank 0 建套接字），收到的请求每轮用 `broadcast_pyobj` 通过 **gloo CPU 进程组**广播给 rank 1（`scheduler_components/request_receiver.py:262-281`，`utils/process_group.py:68-`；即使空也要广播一个"空"的尺寸码）。`SGLANG_OPT_SCHEDULER_SHM_SYNC` 默认关，所以不走共享内存表。
- **只有 rank 0 发结果给 detokenizer**（同 `is_scheduler_io_rank`）。
- 前向里每层的 all-reduce 走 custom all-reduce（NVLink 上的 IPC 缓冲，默认开），回落 NCCL；位置在 `layers/layer_boundary/`（只需知道）。
- 逐出调用带 `@rank_consensus` 校验两卡结果一致（`mem_cache/unified_radix_cache.py:1007-1011`）。

**建议演示用 TP=1**。理由：nano-vllm 已经把"第二个进程 + all_reduce"讲过一遍；SGLang 的 TP=2 在画面上只多一块"跟着做同样事"的板子和一条 gloo 广播线，新信息少；而 TP=1 下三进程拆分、overlap 三条流、前缀树这些 SGLang 独有的东西更值得占画面。可以在第 0 课用一张静态卡片说明"TP=2 时多一块 rank 1 板 + 两条线（gloo 广播请求、NVLink all-reduce）"。

---

## 3. 一条请求的完整路径（TP=1，`Engine.generate("…", {"temperature":0,"max_new_tokens":8})`）

记号：【主·调用方线程】【S·主线程】【S·GPU forward 流】【D】。

**A. 主进程：进门、分词、发出**
1. 【主】`Engine.generate` 造 `GenerateReqInput`（`entrypoints/engine.py:503-536`），拿到 `tokenizer_manager.generate_request(obj)` 异步生成器，`self.loop.run_until_complete(generator.__anext__())`（`:537-552`）。
2. 【主】`generate_request`（`managers/tokenizer_manager.py:1327-1425`）：第一次调用时 `auto_create_handle_loop` 在同一个 loop 上挂起常驻任务 `handle_loop`（`:3930-3968`）；`_init_req_state` 建 `ReqState`（含一个 `asyncio.Event`，`:5520-5581`，`ReqState` 定义 `:350-475`）。
3. 【主】`_tokenize_one_request` → `_tokenize_texts` 调 HF 分词器（`:1634-1846`，`:1511-1617`；动态批分词默认关 `arg_groups/fields/serving.py:319-322`）→ `_create_tokenized_object` 把采样参数规整成 `SamplingParams`、造 `TokenizedGenerateReqInput`（`:2554-2721`）。
4. 【主】`_send_one_request` → `_dispatch_to_scheduler` → ZMQ PUSH（`:2917-2975`，`:1060-1067`）。
5. 【主】`_wait_one_response` → `_stream_one_response` 在 `await state.event.wait()` 上挂起（`:3280-3434`，`:3315`）。

**B. Scheduler 进程：一轮循环（overlap 版，`managers/scheduler.py:2492-2556`）**
6. 【S】`ingest_requests`（`:2633-2668`）→ `request_receiver.recv_requests`：NOBLOCK 把 PULL 里的消息抽干（`scheduler_components/request_receiver.py:172-198`），TP=1 时不广播 → `process_input_requests`（`managers/scheduler.py:2717-2754`）→ 分发表（`:2216-2331`）→ `handle_generate_request`（`:3836-3850`）→ `_handle_generate_request` 建 `Req`（`:3881-3930`）、`init_req_max_new_tokens`（`:3494-3587`）、校验长度（`:4228-4241`）→ `_add_request_to_queue` 进 `waiting_queue`（`:4567-4615`）。
7. 【S】`should_process_last_batch_early`：默认 False（`:2558-2582`，`environ.py:821`）。
8. 【S】`get_next_batch_to_run`（`:5014-5160`）：先把上一个 prefill 批里的请求并入 running_batch（`:5057-5090`），剔除已结束的（`:5094-5097`）；然后**prefill 优先**（`:5110` → `:5127-5129`），没有新 prefill 才做 decode（`:5131-5138`）。
9. 【S】挑批 `_get_new_batch_prefill_raw`（`:5338-5832`）：
   - 名额：`get_num_allocatable_reqs`（`:5198-5224`）= min(运行名额余量, ReqToTokenPool 空行数)。
   - 排序：`schedule_planner.calc_priority`（`managers/schedule_policies/planner.py:223-292`），FCFS 不动顺序；按 LRU 刷新等待请求前缀（`:362-390`）。
   - 建 `PrefillAdder`（`:5456-5474`；类在 `scheduler_components/prefill_admission.py:227-`）。
   - 若有上一轮没切完的 chunked 请求，先 `add_chunked_req`（`:5477-5496`，`prefill_admission.py:975-1128`）。
   - 逐个候选：**prefix 匹配** `req.init_next_round_input(self.tree_cache)`（`scheduler.py:5631`）→ `match_kv_cache`（`mem_cache/common.py:217-283`）→ `UnifiedRadixCache.match_prefix`（`mem_cache/unified_radix_cache.py:848-887`）→ `UnifiedTreeCore._match_prefix_helper`（`mem_cache/unified_cache/unified_tree_core.py:1043-1122`，匹配到节点中间就 `_split_node`）；结果写进 `req.prefix_len / last_node`。
   - **准入/预算** `adder.add_one_req`（`scheduler.py:5654`；`prefill_admission.py:1290-1475`）：在临时锁住匹配节点的情况下（`:1130-1145`）`_select_prefill_admission`（`:1522-1660`）算 extend 长度；超出 `rem_chunk_tokens` 就**切块**：`extend_len = chunk_tokens_limit // page_size * page_size`、`max_new_tokens=0`、标为 chunked（`:1592-1622`）；通过就 `_commit_prefill_admission`：`req.extend_end`、`req.lock = tree_cache.lock(req.last_node)`、扣预算（`:1662-1702`，`_update_prefill_budget :623-707`）。
   - 建批 `ScheduleBatch.init_new`（`scheduler.py:5749-5758`；`managers/schedule_batch.py:740-782`）→ `prepare_for_extend`（`scheduler.py:5771`；`schedule_batch.py:956-1255`）：拼 input_ids（先放 pinned CPU，`:983-984`、`:1179`）、seq_lens、prefix/extend lens，**分 KV**：`alloc_for_extend`（`schedule_batch.py:1023`；`mem_cache/allocation.py:445-647`）= 拿一行 `req_to_token` 行号（`alloc_req_slots :342-365`）+ 拿 extend_num_tokens 个槽（`alloc_token_slots :223-242`，不够就从树里逐出 `_room_in :218-220` → `common.py:304-312` → `capacity.py:282-287`）+ 把"前缀槽 + 新槽"写进 `req_to_token[行, 0:seq_len]`（`write_cache_indices :74-145`）。
10. 【S】`run_batch`（`scheduler.py:6214-6334`，overlap 分支 `:6247-6326`）：
    - 在 `forward_stream` 上先 `wait_stream(schedule_stream)`（`:6261`），`resolve_forward_inputs`：prefill 把 pinned CPU 的 input_ids 拷上 GPU；**decode 的 input_ids 直接在 GPU 上从 `future_map.output_tokens_buf[req_pool_indices]` 取**（`managers/overlap_utils.py:135-187`）。
    - `model_worker.forward_batch_generation`（`scheduler.py:6290`；`managers/tp_worker.py:703-883`）：`ForwardBatch.init_new(batch, model_runner)`（`tp_worker.py:736-742`；`model_executor/forward_batch_info.py:1042-1420`）→ `model_runner.forward`（`model_executor/model_runner.py:2226-2340`）→ `_forward_raw`：decode 能用就回放 CUDA graph（`:2438-2467`），prefill 能用就走 breakable prefill graph（`:2485-2509`），否则 eager（`:2510-2514`；`model_executor/runner/eager_runner.py:200-357`）→ `Qwen3ForCausalLM.forward`（`models/qwen3.py:837-871`）→ 每层 `Qwen3DecoderLayer.forward`（`:666-719`）→ `Qwen3Attention.forward`（`:479-534`：qkv_proj → qk-norm+RoPE → `RadixAttention`（`layers/radix_attention.py:156-258`）→ FA3 后端：把本步 K/V 写进 `out_cache_loc` 指的槽（`layers/attention/flashattention_backend.py:2021-2060`，普通 MHA 走 `:2054` 的 `store`），用 `page_table = req_to_token[req_pool_indices, :max_seq_len]`（`:1481-1500` decode，`:1637-1700` extend）读历史 KV → `flash_attn_with_kvcache`）→ `LogitsProcessor` 取每条序列最后位置的 logits（`layers/logits_processor.py:856-1030`）。
    - 采样 `model_runner.sample`（`tp_worker.py:843-847`；`model_runner.py:2524-2566` → `sampling/sampling_pipeline.py:80-163` → `layers/sampler.py:145-354`），得到 `next_token_ids`（GPU 张量）。
    - `future_map.publish(...)` 与 `_relay_forward_payload`（`scheduler.py:6295, 6314`；`:6579-6619`）：把 next_token_ids 按 `req_pool_idx` scatter 进 `output_tokens_buf`。
    - `_copy_result_to_cpu`：在 `copy_stream` 上排 D2H，记 `copy_done` 事件（`:6323`；`:6650-6676`）。`batch.input_ids = None`（`:6326`）——下一步从 FutureMap 取。
    - 这些都是**异步发射**，CPU 立刻返回。
11. 【S】`inflight_steps.push(InflightStep(batch.copy(), result))`（`:2541`；`scheduler_components/inflight_steps.py`）。
12. 【S】**处理上一步的结果**（`pop_and_process`，`:2497-2500, 2544-2547`）→ `process_batch_result`（`:6678-6737`）→ prefill：`process_batch_result_prefill`（`scheduler_components/batch_result_processor.py:432-733`）；decode：`process_batch_result_decode`（`:1336-1534`）。第一件事 `result.copy_done.synchronize()`（`:1341-1342`）——只等**上一步**的 D2H，不等当前这步的 forward。随后：`output_ids.append`、`req.update_finish_state()`（`managers/req.py:1498-1539`；EOS/长度/停止串）；
    - 未结束的 prefill 请求：`checkpoint_kv_cache`（`batch_result_processor.py:589-591`；`mem_cache/common.py:286-301`）——**prompt 的 KV 一算完就插进前缀树**（`UnifiedRadixCache._checkpoint_into_tree :1884-2113` → `insert :972-1005` → `UnifiedTreeCore.begin_insert/_insert_* :1317-1672`），请求的锁移到新叶子。chunked 请求的中间块在下一轮 `stash_chunked_request`（`scheduler.py:5042, 4888-4892`）同样 checkpoint。
    - 结束的请求：`request_retirer.release(req, checkpoint=True)`（`batch_result_processor.py:582-585`；`scheduler_components/request_retirer.py:97-118`）→ `release_kv_cache`（`mem_cache/common.py:443-511`）：把整条序列插进树（重复的槽释放回分配器）、`free_kv_row` 释放请求自己多出来的槽、`unlock` 树锁、归还 `req_to_token` 行。overlap 下被 EOS 停住的请求还多跑过一行 decode，它最后一个 token 的 KV 不进树（`drop_inflight_sampled_tail :514-529`）。
    - `stream_output`（`scheduler_components/output_streamer.py:237-357`）：按规则（结束 / 每 50 token / stream 每步，`:584-640`）打包 `BatchTokenIDOutput` PUSH 给 detokenizer。
13. 【S】下一轮 `get_next_batch_to_run`：prefill 批并入 running_batch → 没有新 prefill → `update_running_batch`（`scheduler.py:5994-6092`）：剔除"在途这一步就会因长度结束"的请求（`_reqs_finishing_inflight :5982-5992`）、`check_decode_mem`、不够就 `retract_decode`（`schedule_batch.py:371-428`）、否则 `new_token_ratio` 衰减一步 → `prepare_for_decode`（`schedule_batch.py:1729-1837`）：`alloc_for_decode` 每请求 1 个槽（`:1766`；`allocation.py:769-849`），`seq_lens = seq_lens + 1`（`:1773`）——**这时 GPU 上一步还没算完，CPU 已经把下一步的槽和长度排好了**。

**C. 回程**
14. 【D】`event_loop`：`sock_recv` → `handle_batch_token_id_out`（`detokenizer_manager.py:164-172, 406-473`）→ 每个 rid 一个 `DetokenizeState`（首包带 header：prompt 末尾 5 个 token 作上下文，`managers/incremental_detokenize.py:22, 71-106, 147-155`）→ `append_row` → `_grouped_batch_decode` 一次性 batch_decode `read_ids` 与 `surr_ids`（`detokenizer_manager.py:212-306`）→ `step`：`new_text = read_text[len(surr_text):]`，干净就推进 `surr_offset/read_offset`，以 "�" 结尾就只发可打印前缀、偏移不动等下一个 token（`incremental_detokenize.py:207-246`）→ PUSH `BatchStrOutput`。
15. 【主·下一次 run_until_complete 期间】`handle_loop`（`tokenizer_manager.py:3955-3968`）`async_sock_recv` → `_handle_batch_output`（`:3970-4304`）把文本追加进 `ReqState`、结束时置 finished，`state.event.set()`（`:4288/4304`）→ 第 5 步挂起的协程醒来，yield 结果字典 → `run_until_complete` 返回给 `Engine.generate`。
    - 注意：主进程的 asyncio 循环**只有在 `generate` 里才转**；两次 `generate` 之间，detokenizer 发来的包在 ZMQ 队列里排着【推断，由 `engine.py:551` 的 run_until_complete 用法得出】。

**overlap 到底重叠了什么（一句话版）**：第 k 轮里 CPU 依次做"收请求 → 排第 k 步（含分配槽、seq_lens+1）→ 发射第 k 步（GPU 异步）→ 处理第 k−1 步的结果（同步等的只是第 k−1 步的 D2H）"；所以"处理 k−1 + 排 k+1"与"GPU 跑 k"并行。代价两条：结束判断晚一步（靠 `_reqs_finishing_inflight` 和 `drop_inflight_sampled_tail` 补），以及第 k+1 步的输入 token 在 CPU 还不知道时就要用——由 FutureMap 在 GPU 上按 `req_pool_idx` 中转（`overlap_utils.py:320-480, 819-898`）。非 overlap 对照版是 `event_loop_normal`（`scheduler.py:2455-2490`）：排 → 跑 → 等结果 → 处理，串行。

---

## 4. 核心数据结构

| 名字 | 是什么 | 关键字段（真实字段名） | 出处 |
|---|---|---|---|
| `Req` | 一条请求在 Scheduler 里的全部状态 | `rid, origin_input_ids, output_ids, full_untruncated_fill_ids`（= 输入 + 已出 token）、`prefix_len`（命中的前缀长）、`extend_end`（本轮算到哪）、`last_node`（树上匹配到的节点）、`lock`、`sampling_params`、`finished_reason`、`kv: ReqKvInfo` | `managers/req.py:324-814`；`extend_len = extend_end - prefix_len`（`:1121-1123`） |
| `ReqKvInfo` | 请求持有的 KV 账 | `req_pool_idx`（req_to_token 行号）、`cache_protected_len`（[0,此) 归树所有）、`cache_inserted_len`、`kv_committed_len`、`kv_allocated_len` | `managers/req.py:149-321` |
| `ScheduleBatch` | 调度器这一步要跑的一批（CPU 侧对象，含若干 GPU 张量） | `reqs, req_to_token_pool, token_to_kv_pool_allocator, tree_cache, forward_mode, input_ids / prefill_input_ids_cpu, req_pool_indices, seq_lens, seq_lens_cpu, out_cache_loc, prefix_lens, extend_lens, chunked_req, batch_is_full, decoding_reqs` | `managers/schedule_batch.py:515-782`；规则：字段只能整体换新、不能原地改（overlap 靠旧对象不变，见仓库 `.claude/rules/schedule-batch-out-of-place-mutation.md`） |
| ~~ModelWorkerBatch~~ | **本提交里不存在** | — | grep 全仓为空；`ForwardBatch.init_new` 直接吃 ScheduleBatch |
| `ForwardBatch` | 交给模型/注意力后端的一步（全是张量 + 后端元数据） | `forward_mode, batch_size, input_ids, req_pool_indices, seq_lens, out_cache_loc, positions, extend_seq_lens/extend_prefix_lens, req_to_token_pool, token_to_kv_pool, attn_backend, sampling_info` | `model_executor/forward_batch_info.py:509-1041`（字段）、`:1042-1420`（`init_new`，规则：不得改 ScheduleBatch） |
| `ForwardMode` | EXTEND / DECODE / MIXED / IDLE… | | `model_executor/forward_mode.py:20-110` |
| `UnifiedTreeNode` | 前缀树节点 | `children`（键 = 子边首 token）、`parent`、`key`（RadixKey，一段 token）、`component_data[FULL].value`（这段 token 的 KV 槽号张量）、`component_data[FULL].lock_ref`、`last_access_time`、`hit_count`、`priority` | `mem_cache/unified_cache/unified_tree_core.py:119-199`；FULL 组件的锁/逐出：`components/full.py:153-375` |
| `ReqToTokenPool` | 二维表 `req_to_token[行, 位置] = 槽号`，int32，行数 = max_running_requests + 1（行 0 留给 padding） | `req_to_token, free_slots` | `mem_cache/memory_pool.py:494-637` |
| `TokenToKVPoolAllocator` | 槽号分配器：一个 `free_pages` int64 张量，`alloc(n)` 取前 n 个，`free` 拼回尾部；槽 0 留给 padding | `free_pages, release_pages, free_group` | `mem_cache/allocator/token.py:28-96`（基类 `allocator/base.py:77-`） |
| `MHATokenToKVPool`（token_to_kv_pool） | 真正存 KV 的显存：每层一个 `k_buffer[层]`、`v_buffer[层]`，形状 [槽数+page_size, KV 头数, head_dim] | `k_buffer, v_buffer`、`set_kv_buffer` | `mem_cache/memory_pool.py:2568-3446`（读 `:2571-2640, 2833-2852, 3288-3370`） |
| `FutureMap` | overlap 用的 GPU 中转表：`output_tokens_buf[req_pool_idx]`、`new_seq_lens_buf[req_pool_idx]` | | `managers/overlap_utils.py:320-417` |
| `PrefillAdder` | 一次挑批的预算账本 | `rem_total_tokens, rem_input_tokens, rem_chunk_tokens, can_run_list, new_chunked_req, new_token_ratio` | `managers/scheduler_components/prefill_admission.py:227-707` |
| `DetokenizeState` | 每请求一个增量反分词游标 | `decode_ids, surr_offset, read_offset, sent_offset, decoded_text` | `managers/incremental_detokenize.py:122-257` |
| `ReqState` | 主进程里每请求的等待单 | `out_list, finished, event, text …` | `managers/tokenizer_manager.py:350-475` |

**page_size 默认 1**（见第 1 节）：分配器按 token 给槽，树的边可以在任意 token 处分裂；`RadixKey.page_aligned` 在 page_size=1 时是恒等（`unified_tree_core.py:1030, 1325`）。

**两级寻址**（内部场景的骨架）：`req.kv.req_pool_idx` → `req_to_token[行, 0:seq_len]` 是一串槽号 → 每层 `k_buffer[层][槽号]`。前缀命中时，新请求的那一行前 prefix_len 格直接抄树节点里的槽号（`allocation.py:379-400, 74-145`），不复制 KV。

---

## 5. 候选模块清单（14 个，建议做 11 个内部场景）

| id | 名字 | 文件:行段 | 管什么 | 内部场景？演什么 |
|---|---|---|---|---|
| engine | Engine 外壳 | `entrypoints/engine.py:273-552, 910-1160, 1202-1527` | 起三个进程、把同步调用变成 asyncio | 否（外层第 1 课讲） |
| tok_mgr | TokenizerManager | `managers/tokenizer_manager.py:350-475, 1019-1082, 1327-1425, 1511-1740, 2554-2640, 2917-2975, 3280-3380, 3930-4100` | 分词、`rid_to_state` 表、发请求、收文本唤醒等待者 | 可选：`ReqState` 表 + `asyncio.Event` 唤醒（三个请求的协程挂起/被 handle_loop 逐个叫醒） |
| zmq | ZMQ 管道 | `server_args.py:887-975`；`managers/scheduler_components/ipc_channels.py:1-82`；`managers/io_struct.py:3222-3251` | 三条 PUSH→PULL 单向管道 | 否（画成板外的管线） |
| loop | 调度循环（overlap） | `managers/scheduler.py:2492-2582, 5014-5160, 6214-6334`；`managers/scheduler_components/inflight_steps.py` | 一轮做什么、prefill 优先、在途步队列 | **是**：三条流的时间线——CPU（schedule 流）/GPU（forward 流）/copy 流三条泳道，6 轮：prefill A → decode×4 → A 结束；标出"处理 k−1 与 GPU 跑 k 重叠"，以及 EOS 晚一步发现、多跑的一行被丢弃 |
| future | FutureMap 中转 | `managers/overlap_utils.py:135-187, 320-480, 819-898` | 下一步输入 token 不回 CPU | **是**（可并入 loop，若模块要砍就并）：`output_tokens_buf` 一排格子按 req_pool_idx 编号，第 k 步 scatter、第 k+1 步 gather |
| admit | 准入与预算（PrefillAdder + FCFS） | `managers/scheduler.py:5198-5261, 5338-5789`；`managers/scheduler_components/prefill_admission.py:228-707, 969-1145, 1290-1702`；`managers/schedule_policies/planner.py:223-292` | 谁能进这一批、切多少块、为 decode 预留多少 | **是**：预算账本——`rem_total_tokens = 可用+可逐出 − 在跑请求预计还要的 token（×new_token_ratio）`，`rem_chunk_tokens`；三个候选依次进、第三个被切块（chunked），用小数（chunk=4 token）【演示参数】 |
| batch | Req / ScheduleBatch | `managers/req.py:149-480, 1101-1268, 1498-1539`；`managers/schedule_batch.py:515-782, 956-1100, 1729-1997` | 请求状态与批张量 | **是**：`prepare_for_extend` / `prepare_for_decode` 把 3 个 Req 拼成 input_ids / seq_lens / prefix_lens / extend_lens / out_cache_loc；filter/merge |
| radix | 前缀树（UnifiedRadixCache + Python TreeCore） | `mem_cache/unified_radix_cache.py:330-420, 848-1009, 1250-1599, 1707-1860, 1876-2000, 2221-2296`；`mem_cache/unified_cache/unified_tree_core.py:119-199, 844-910, 1024-1290, 1317-1776, 1933-2160, 2465-2570`；`components/full.py:116-375` | 前缀匹配、插入、锁、逐出 | **是，建议拆两个场景**：① match + split + insert（A 进空树 → B 命中 6 token、节点在 6 处分裂 → B 插入只新增 2 token 叶子、重复槽被释放）；② lock + LRU 逐出（B 在跑被锁、A 的尾巴是唯一可逐出叶子，堆里弹出、父节点变叶子后再入堆） |
| kv | KV 池与分配器 | `mem_cache/memory_pool.py:494-637, 2571-2640, 2833-2852, 3288-3370`；`mem_cache/allocator/token.py`；`mem_cache/allocation.py:74-145, 223-242, 342-365, 445-647, 769-891`；`mem_cache/static_kv_storage.py:278-310` | 两级寻址、token 级分配、显存不够时找树要 | **是**：16 槽的小池子，`free_pages` 一排、`req_to_token` 3 行，A/B 两个请求的槽怎么拿、怎么共享、怎么还（分配顺序与"还回去排在队尾"都可直接用本机脚本复算） |
| worker | 模型执行（TpModelWorker / ModelRunner / ForwardBatch / CUDA graph） | `managers/tp_worker.py:703-883`；`model_executor/model_runner.py:2226-2340, 2412-2566`；`model_executor/forward_batch_info.py:509-620, 1042-1250`；`model_executor/runner/eager_runner.py:170-357`；`model_executor/runner/decode_cuda_graph_runner.py:963-1052, 2116-2207` | 把批变成一次前向 | **是**：`ForwardBatch.init_new` 算 positions/extend 偏移；decode 批 bs=3 补到图的 bs=4 回放（padding 行用槽 0、行 0） |
| qwen3 | Qwen3 一层 + RadixAttention + FA3 | `models/qwen3.py:193-260, 371-435, 479-534, 666-871`；`layers/radix_attention.py:156-258`；`layers/attention/flashattention_backend.py:144-202, 1373-1500, 1637-1700, 1979-2040, 2190-2320, 2755-2810, 2960-3050` | 一层的数据流、KV 写入与读取 | **是**：一个 decode token 过一层：qkv → q/k-norm+RoPE → K/V 写进槽 `out_cache_loc` → page_table（= req_to_token 那一行）读出历史 K/V → 注意力 → o_proj → MLP（数学只给形状） |
| sampler | Logits + 采样 | `layers/logits_processor.py:856-960`；`sampling/sampling_pipeline.py:76-189`；`layers/sampler.py:145-260`；`sampling/sampling_batch_info.py:1-140` | 取最后位置 logits、贪心/温度/top-p | 可选（演示是 temperature=0，贪心就是 argmax，场景单薄；若要演，演 temperature=0.7/top_p 的一步【演示参数】） |
| result | 结果处理与回收 | `managers/scheduler_components/batch_result_processor.py:432-620, 1112-1163, 1336-1534, 1764-1903`；`managers/scheduler_components/request_retirer.py:97-118, 212-231`；`mem_cache/common.py:286-301, 443-529`；`managers/scheduler_components/output_streamer.py:237-357, 584-700` | 写回 output_ids、判结束、checkpoint/释放进树、何时发给 detok | **是**：一个请求的一生在树和池里的账：prefill 后 checkpoint（锁从旧节点移到新叶）→ decode 中 → 结束 release（整条插树、多余槽还池、解锁、还行） |
| detok | Detokenizer + 增量反分词 | `managers/detokenizer_manager.py:80-170, 212-475, 487-510`；`managers/incremental_detokenize.py:1-294` | token → 增量文本 | **是**：`surr_offset / read_offset` 两根游标在 token 带上推进；演一个被拆成两个 token 的汉字（本机实测"鱻"= [100024, 119]，第一步只得 "�"，不发；第二步补全才发） |

内部场景合计：loop、future（可并）、admit、batch、radix×2、kv、worker、qwen3、result、detok = **11 个**（future 并入 loop 则 10 个；加上 tok_mgr 或 sampler 则 12 个）。

---

## 6. 外层候选课程（第 0 课 + 5 课）

示例数据建议：系统提示 S（几十 token）+ 问题 Q1 → 请求 A；同一 S + 问题 Q2 → 请求 B；temperature=0、max_new_tokens=8【演示参数】。外层用真实默认配置；需要"小数"的地方（chunk、池子大小）放进内部场景并标【演示参数/假设】。

| 课 | 标题 | 一句话 | 约步数 |
|---|---|---|---|
| 0 | 全景 | 一块主进程板（Engine/TokenizerManager）、一块 Scheduler 板（调度器/前缀树/KV 池/模型）、一块 Detokenizer 板，三条 ZMQ 管道，板外 GPU 显存（权重、k/v_buffer、req_to_token、CUDA graph 池）；一次 `generate` 走一圈；顺带说明"线上前缀树默认是同算法的 Rust 实现""TP=2 多一块板两条线" | 8 |
| 1 | 开机 | `Engine()` 起两个子进程 → Scheduler 加载 Qwen3 权重、按显存算出 KV 池大小、建 req_to_token / 分配器 / 空前缀树 / FA3 后端、录 decode CUDA graph → Pipe 回报就绪 → TokenizerManager 拿到 max_req_len | 10–12 |
| 2 | 第一个请求（进空树） | A：分词 → PUSH → Scheduler 收、建 Req、进等待队列 → 准入（树空，prefix_len=0）→ 拿一行 + N 个槽、写 req_to_token → prefill 前向 → 采样出第 1 个 token → 结果处理：checkpoint 把 A 的 prompt 插进树、锁移到新叶 | 14–16 |
| 3 | 解码与 overlap | A 继续 decode：每一轮 CPU 先排下一步（分 1 个槽、seq_lens+1）再处理上一步结果，GPU 同时在算；下一步的输入 token 走 FutureMap；第 7、8 个 token；EOS/长度结束晚一步被看见、多算的那行被丢弃；结束：整条插树、多余槽还池、解锁；`BatchTokenIDOutput` → Detokenizer 增量反分词 → `BatchStrOutput` → handle_loop 唤醒等待者 → `generate` 返回 | 16–18 |
| 4 | 第二个请求：前缀复用与逐出 | B 进门：match 命中 S 的 token、在 S/Q1 交界处分裂节点 → 只为 Q2 分槽、只算 Q2 → B 在跑时整条路径被锁 → 显存吃紧（用【假设】的小池子）时，从可逐出叶子里按 LRU 挑 A 的尾巴逐出、槽还池；B 结束后插入只新增一个短叶子 | 12–14 |
| 5（可选） | 长提示：chunked prefill（+ 退让） | 一个超过 chunk 的长 prompt：PrefillAdder 只准入一块、标为 chunked → 下一轮先续这块 → 每块算完 checkpoint 进树 → 最后一块才采样；（可加）decode 时显存不够 `retract_decode` 把请求退回等待队列、new_token_ratio 上调 | 10–12 |

要求覆盖：RadixCache 复用+逐出 → 第 4 课；overlap → 第 3 课。

---

## 7. 必读文件清单（行段）

合计 **14,963 行**（行段清单 `.review/check/must_read.txt`，`python3 .review/check/sum_must_read.py` 复算；函数起止用 `ranges.py` 取）。按研究员分组，组内大致按路径顺序。

### R1 前台与管道（3,183 行）
| 文件 | 行段 |
|---|---|
| entrypoints/engine.py | 221-270, 303-418, 443-552, 943-1069, 1104-1160, 1202-1249, 1289-1300, 1333-1348, 1459-1527, 1550-1561 |
| server_args.py | 887-975（PortArgs） |
| utils/watchdog.py | 183-245（SubprocessWatchdog） |
| managers/io_struct.py | 1276-1335, 1950-1985, 2060-2085, 3222-3251 |
| managers/tokenizer_manager.py | 350-420, 792-867, 1019-1082, 1327-1425, 1511-1617, 1634-1740, 2554-2640, 2917-2975, 3280-3380, 3930-3968, 3970-4100, 5520-5581 |
| managers/detokenizer_manager.py | 80-170, 212-475, 487-510 |
| managers/incremental_detokenize.py | 1-294（全文） |
| managers/scheduler_components/ipc_channels.py | 1-82 |
| managers/scheduler_components/request_receiver.py | 125-282 |
| managers/scheduler_components/output_streamer.py | 237-357, 584-700, 891-998 |

### R2 调度大脑与 overlap（4,420 行）
| 文件 | 行段 |
|---|---|
| managers/scheduler.py | 965-998, 1595-1622, 1986-2090, 2216-2240, 2394-2430, 2492-2582, 2633-2754, 3494-3587, 3836-3935, 4208-4245, 4567-4615, 4883-4892, 5014-5261, 5338-5789, 5982-6092, 6214-6334, 6579-6737, 8069-8097, 8164-8264 |
| managers/overlap_utils.py | 135-187, 320-480, 819-898 |
| managers/scheduler_components/inflight_steps.py | 1-40 |
| managers/schedule_policies/planner.py | 223-292 |
| managers/schedule_policies/rankers/cache_agnostic.py | 20-41（FcfsRanker） |
| managers/scheduler_components/prefill_admission.py | 146-152, 228-364, 474-520, 605-707, 969-1145, 1290-1491, 1522-1702 |
| managers/scheduler_components/batch_result_processor.py | 432-620, 1112-1163, 1336-1534, 1764-1903 |
| managers/scheduler_components/request_retirer.py | 97-118, 212-231 |
| managers/schedule_batch.py | 515-600, 740-782, 956-1100, 1590-1611, 1729-1837, 1839-1997 |

### R3 记忆：Req、KV 池、前缀树（4,536 行）
| 文件 | 行段 |
|---|---|
| managers/req.py | 149-321, 331-480, 930-948, 1101-1268, 1324-1350, 1498-1539 |
| mem_cache/memory_pool.py | 494-637, 2571-2640, 2833-2852, 3288-3370 |
| mem_cache/allocator/base.py | 77-200 |
| mem_cache/allocator/token.py | 1-96 |
| mem_cache/allocation.py | 74-145, 223-242, 342-365, 445-647, 769-891 |
| mem_cache/static_kv_storage.py | 74-101, 278-310 |
| mem_cache/capacity.py | 130-200, 282-287 |
| mem_cache/common.py | 211-312, 443-529 |
| mem_cache/registry.py | 86-154, 180-232, 283-302 |
| mem_cache/unified_cache/tree_core_registry.py | 69-145 |
| mem_cache/evict_policy.py | 1-25 |
| mem_cache/unified_radix_cache.py | 330-420, 613-669, 848-1009, 1250-1299, 1329-1399, 1420-1470, 1489-1598, 1707-1760, 1808-1860, 1876-2000, 2221-2296 |
| mem_cache/unified_cache/unified_tree_core.py | 119-199, 489-551, 844-910, 1024-1290, 1317-1460, 1470-1630, 1674-1776, 1933-2160, 2465-2570, 2699-2748, 3755-3771 |
| mem_cache/unified_cache/components/full.py | 116-235, 276-375 |

### R4 GPU 执行（2,824 行）
| 文件 | 行段 |
|---|---|
| managers/tp_worker.py | 301-418, 703-883 |
| model_executor/model_runner.py | 2226-2340, 2412-2566 |
| model_executor/forward_batch_info.py | 509-620, 1042-1250 |
| model_executor/runner/eager_runner.py | 170-357 |
| model_executor/runner/decode_cuda_graph_runner.py | 963-1052, 2116-2207 |
| models/qwen3.py | 193-260, 371-435, 479-534, 666-871 |
| layers/radix_attention.py | 156-258 |
| layers/attention/flashattention_backend.py | 144-202, 1373-1500, 1637-1700, 1979-2040, 2190-2320, 2755-2810, 2960-3050 |
| layers/logits_processor.py | 856-960 |
| sampling/sampling_pipeline.py | 76-189 |
| layers/sampler.py | 145-260 |
| sampling/sampling_batch_info.py | 1-140 |

**读法提醒**：这些段里大量分支属于"明确不讲"的特性（hicache、mamba、swa、spec、pp、dp-attention、lora、disagg、beam、grammar、uocr、dllm、linker）。研究员遇到 `if self.enable_hierarchical_cache / is_hybrid_swa / spec_algorithm / pp_size > 1 / disaggregation_mode / mamba…` 一律只记"这里分出去，不讲"，按默认配置走主分支。`_get_new_batch_prefill_raw`（495 行）里真正走到的只有约 150 行。

**还能砍什么（若要压到 1.2 万）**：R4 的 FA3 段（-600，改成"只说喂了什么、拿回什么"）、decode CUDA graph（-180）、sampler 三件（-370，贪心一句话）；R1 的 `_handle_batch_output` 只留文本分支（-80）；R3 的 `tree_core_registry` / `registry`（-200，改为一句"默认 Unified、Linux 默认 Rust 核"）。

### 只需知道存在、不必读
- `server_args.py` 其余部分与整个 `arg_groups/`（2.1 万行的参数解析/解析钩子）：默认值已在第 1 节列表核实。
- `model_executor/model_runner.py` 的 `__init__ / initialize / load_model`（`:434-620, 869-880, 1633-`）、`model_executor/pool_configurator.py`、`mem_cache/kv_cache_configurator.py`、`mem_cache/kv_cache_builder.py`：只需知道"按显存算出 KV 池大小、建池、建树"。
- `model_executor/runner/prefill_cuda_graph_runner.py`（2820 行）、`decode_cuda_graph_runner.py` 的录制细节、`model_executor/cuda_graph_buffer_registry.py`。
- `layers/layer_boundary/`（残差/归一化/all-reduce 的融合）、`layers/linear.py`、`layers/layernorm.py`、`layers/rotary_embedding/`、`layers/qk_norm.py`、`layers/vocab_parallel_embedding.py`。
- `mem_cache/radix_cache.py`（旧 RadixCache，默认不跑；只有 `RadixKey`/`TreeNode` 类型被引用）、`mem_cache/rust_tree_core/`、`rust/sglang-radix-tree/`。
- `managers/scheduler_components/` 里的 metrics_reporter、load_publisher/inquirer、pool_stats_observer、invariant_checker（除 watchdog 创建）、profiler、gc_controller、weight_updater、dp_attn、dynamic_chunk_sizer、kv_events_publisher。
- `managers/tokenizer_manager.py` 其余 4000+ 行（多模态、LoRA、弹性 EP、权重更新、指标）、`tokenizer_control_mixin.py`、`multi_tokenizer_mixin.py`、`entrypoints/http_server.py`、`entrypoints/openai/`。
- `managers/cache_controller.py`、`mem_cache/hicache_*`、`mem_cache/storage/`、`disaggregation/`、`speculative/`、`lora/`、`constrained/`、`multimodal/`、`dllm/`。

---

## 8. 建议的切分（3–4 个研究员 + 1 人合稿）

按"一个进程边界 / 一层抽象"切，彼此只在**契约对象**上碰头：

| 研究员 | 区域 | 对应模块 | 对应课 | 交付的契约（别人只用它，不读对方的代码） |
|---|---|---|---|---|
| R1 前台与管道 | 主进程 + Detokenizer 进程 + 三条 ZMQ | engine、tok_mgr、zmq、detok（+ output_streamer 的打包规则） | 0、1（进程部分）、3（回程） | `TokenizedGenerateReqInput` 和 `BatchTokenIDOutput` 里本演示真正用到的字段；"何时发给 detok"的规则 |
| R2 调度大脑 | Scheduler 主线程的一轮 | loop、future、admit、result（+ ScheduleBatch 的 prepare/filter/merge） | 2、3（overlap）、5 | 每轮时间线（哪一步在哪条流）；PrefillAdder 的账；对 R3 只调用 `match_kv_cache / alloc_for_* / checkpoint_kv_cache / release_kv_cache` 四个入口 |
| R3 记忆 | Req 的 KV 账 + 两个池 + 分配器 + 前缀树 | batch（Req 部分）、kv、radix×2 | 2、4 | 上面四个入口的前后状态（树形、lock_ref、free_pages、req_to_token 行）；全部用本机脚本复算 |
| R4 GPU 执行 | 一次前向 | worker、qwen3、sampler | 1（录图）、2/3（前向那一步） | `ForwardBatch` 的字段语义；"写哪些槽、读哪一行"；输出 `next_token_ids` |

若只有 3 人：R4 并入 R2（R2 读 `tp_worker` 以下改为只看 R4 段落里的 forward_batch_generation / ForwardBatch.init_new，模型与 FA3 降级为"点到为止"）。
合稿人负责：统一示例数据（S/Q1/Q2 的 token、槽号、行号）、统一课程步号，按第 0 节"五件不一样的事"核对每份稿子。

最容易重叠的地方及归属：`ScheduleBatch.prepare_for_extend/decode` 里的分配 → 调用归 R2、分配内部归 R3；`checkpoint_kv_cache / release_kv_cache` → 时机归 R2、树内动作归 R3；`run_batch` 的 overlap 分支 → R2，`forward_batch_generation` 往下 → R4。

---

## 9. 能不能在没有 GPU 的 Mac 上跑

本机：Python 3.12.8、torch 2.6.0 CPU、pyzmq 26.4、tokenizers 0.21.1；**没有 msgspec**；transformers 4.51.3 装了但 import 就报错（它要求 huggingface-hub<1.0，本机是 2.4.0）。仓库要求 torch==2.15.0、transformers==5.19.0、tokenizers==0.23.2（`python/pyproject.toml:6, 95, 97, 104`）。**没有安装任何包**。

做法（都在 `.review/check/`，不改仓库）：
- `stubs.py`：把 `.src/python` 加进路径；给一个 msgspec 垫片（Struct → dataclass）；transformers / triton / sgl_kernel / flashinfer 及 SGLang 代码 import 到但本机没有的包一律换成"宽松桩"（只对 SGLang 自己发起的 import 生效）；给 torch 2.6 打两个小补丁（custom op 的 `X | None` 签名推断、`torch.accelerator.current_accelerator(check_available=)`）。
- 前缀树那一组还要切掉 6 个 SGLang 内部模块（`layers.cp`、`hf_transformers`、`mem_cache.memory_pool`、`layers.quantization`、`observability`、`server_args`），它们只在 import 链上、插入/匹配/逐出路径不调用。

| 部分 | 结果 | 脚本 |
|---|---|---|
| `TokenToKVPoolAllocator`（page_size=1） | 【本机验证】16 槽：alloc(5)→[1..5]，alloc(3)→[6,7,8]，free([3,4,5]) 后 free_pages=[9..16,3,4,5]，alloc(4)→[9,10,11,12]（释放的槽排到队尾） | `run_cpu_pieces.py` |
| `FutureMap` + `resolve_forward_inputs` | 【本机验证】output_tokens_buf[3,5]=[111,222] → 下一步 decode 的 input_ids=[111,222] | `run_cpu_pieces.py` |
| `DetokenizeState`（增量反分词） | 【本机验证】用本机 HF 缓存里 Qwen3-VL-2B 的 tokenizer.json【假设：与 Qwen3-0.6B 同一 BPE 词表的文本部分，需核对】：'缓存命中鱻 ok' = [99982, 24360, 113816, 100024, 119, 5394]；"鱻"被拆成两个 token，第 4 步 new_text='�'、不发、游标不动，第 5 步补全发出 | `run_cpu_pieces.py` |
| `UnifiedRadixCache` + Python `UnifiedTreeCore`（FULL 组件）+ 真分配器 | 【本机验证】A=[1..8] 插入；B=[1..6,9,10] 匹配 6、根下节点在 6 处分裂成 6+2；B 插入后两片叶子；锁 B 的叶子后 evict(4) 只逐出 A 的 2 个 token，槽还回分配器（free 22→24）；用 `tree_core.pretty_print()` 打印树 | `run_radix.py` |
| `Req` | 【本机验证】能构造（`Req("r0", "hi", array('q',[...]), SamplingParams(...))`） | `probe_req.py` |
| `ScheduleBatch`、`PrefillAdder`、`planner`、`common.match_kv_cache`、`allocation.alloc_for_extend` | 能 import（`probe_sched.py`），**还没驱动**。要跑需补：`get_schedule() / get_parallel() / get_memory()` 等配置读取器返回真值（目前 server_args 被切掉，读到的是桩）、`write_cache_indices` 走非 triton 分支（`allocation.py:128-145` 有逐请求的 torch 回落）。【推断：补十几个配置值即可驱动 PrefillAdder 复算预算】 |
| TokenizerManager / Scheduler 整体 / 模型前向 / CUDA graph / FA3 / NCCL | 不行（需要 torch 2.15、transformers 5.19、sgl_kernel、CUDA） | — |

若需要更高保真（比如直接跑 `PrefillAdder` 和 `ScheduleBatch.prepare_for_extend` 全路径），建议另建 venv 装 `torch==2.15.0`（CPU 版）+ `msgspec` + `transformers==5.19.0`——这需要下载，先征得用户同意。

---

## 10. 明确不讲（遇到即"这里分出去，不讲"）

投机解码（`speculative/`，run_batch 的 `spec_algorithm` 分支）、PD 分离（`disaggregation/`，`disaggregation_mode != NULL` 的事件循环 `scheduler.py:8084-8097`）、多模态（`mm_inputs` 各处）、LoRA、HiCache/分层存储（`enable_hierarchical_cache`、`cache_controller.py`、`unified_radix_cache.py:671-` 及其后大半文件）、DP attention（`data_parallel_controller.py`、`dp_attn.py`）、流水线并行（`event_loop_pp`、`scheduler_pp_mixin.py`）、约束解码（`grammar_manager`）、embedding/打分（`handle_embedding_request`、`*_score_mixin.py`）、DeepSeek/MLA/SWA/Mamba（`is_hybrid_swa`、`mamba_*`、SWA/Mamba 组件 `components/swa.py`、`components/mamba.py`）、非 NVIDIA 硬件（npu/hip/mlx/xpu 分支）、Rust 版树（`rust_tree_core/`）、Rust 服务器（`SGLANG_RUST_SERVER`）、beam search、dLLM、UOCR、streaming session。

---

## 11. 待后续研究员核实的点

- page_size 两个后处理的执行顺序（`arg_groups/overrides.py:1517` 与 `:1811` 都是 `@register_post_process`）——上文按"注册顺序 = 文件顺序"推断 H100 下为 1。
- Qwen3-VL-2B 的 tokenizer.json 与 Qwen3-0.6B 的文本词表是否逐 id 一致（反分词示例数据要用 0.6B 的，研究员拿到文件后重跑 `run_cpu_pieces.py`）。
- breakable prefill CUDA graph 在演示 prompt 长度下是否命中（`model_runner.py:2485-2509` 的 `can_run_graph`），决定第 2 课画"回放"还是"即时执行"。
- `_handle_batch_output` 非流式分支是否每次 50-token 包都唤醒等待者（`tokenizer_manager.py:3970-4304`）——影响第 3 课回程画几次。
