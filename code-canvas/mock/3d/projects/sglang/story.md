# SGLang · 故事书

仓库：sgl-project/sglang，提交 `adda3cac78`。由四份研究分稿（R1 前台与管道、R2 调度大脑、R3 树和池、R4 GPU 执行）合成，
总负责人裁决（`.review/research/rulings.md`）压过一切冲突的说法。

**记号**
- 出处一律写 `文件:起-止`，路径相对于 `python/sglang/srt/`（`kernels/...` 开头的相对 `python/sglang/`），行号都对过提交 `adda3cac78`。
- 【默认】= 核实过的参数默认值；【演示参数】= 合法的用户传参，但不是默认值；【假设】= 为了演示设的数，源码里不是这样或不由源码决定；
  【推断】= 源码没写明、读代码推出来的；【外部】= 不在本仓库里的事实（Qwen3-0.6B 的 config、分词器、PyTorch / CUDA / ZMQ / asyncio /
  flash-attn 的行为、数学结论）；【本机验证】= 在 `.review/check/` 的脚本里用 SGLang 自己的代码真跑过。
- 本机验证过的部分（只算真跑了 SGLang 代码得到的数）：树和两个池的逐时刻状态（`r3_tree_timeline.py same 32` → `r3_out_same32.txt`；
  核查员按真实调度顺序独立重放 `dc1_final_state.py`，逐项相同）、前缀比较的每一次切片比较（`r3_radix_scene.py` → `r3_out_radix.txt`）、
  锁与逐出（`r3_lru_scene.py` → `r3_out_lru.txt`）、预算**算式**（`r2_budget.py` 只跑了 `PrefillBudget` 的算式；B1 定价时的输入空槽 15 /
  可逐出 9 由 `dc1_final_state.py` 在真树上读到）、FutureMap 中转（`r2_futuremap.py` 跑了 A·P–A·D2；`dc1_tokens_futuremap.py` 补跑全部 15 次前向）、
  增量反分词（`r1_detok_timeline.py`）、positions 与 CUDA graph 的桶（`r4_forward_pieces.py`；positions 只跑了 torch 回落版本，H100 上实际走的 triton / JIT 内核没跑，见 7.6；CUDA graph 补齐的那几个值是脚本用 `torch.cat` 手拼的，没调 `fill_from`，见 8.7）。
  **轮次**（第几轮发生什么）没有脚本跑过：是【推断：研究员与两名核查员各自独立读 `managers/scheduler.py:2502-2556` 推出，结果一致；
  核查员二号的纯手算模型 `dc2_independent.py` 不 import sglang，只算独立复核、不算本机验证】。
  模型前向、CUDA graph 回放、FA3 内核在本机跑不了，相关结论标【推断】或【外部】。

**词表（全书只用这一套说法）**

| 词 | 只指 | 例 |
|---|---|---|
| **第 N 轮** | Scheduler 进程主线程的事件循环 `event_loop_overlap`（`managers/scheduler.py:2502-2556`）的 `while` 转一次。A 阶段编 A1–A10，B、C 阶段编 B1–B10；A10、B10 是每段后的第一轮空转，编号只为演示 ratio 重置，之后的空转轮不编号 | "轮 A2 发射 A·D1、处理 A·P" |
| **步** | 只指讲解里的小步（外层课程第几步、内部场景第几步） | "第 3 课第 5 步" |
| **前向** | GPU 上跑一次模型，记作 A·P（A 的 prefill）、A·D1…A·D7（A 的 7 次 decode）、BC·P、BC·D1…BC·D7 | |
| **prefill** | 把一条请求里还没算过的 prompt token 一次算完、把它们的 K/V 写进显存（源码里叫 EXTEND 模式）。保留英文 | A·P 算 10 个 token |
| **decode** | 每条请求只算 1 个新 token（源码里叫 DECODE 模式）。保留英文 | A·D1 只算 12095 |
| **位置** | 一个 token 在它那条序列里的下标，**从 0 数** | A 的 prompt 占位置 0–9 |
| **槽** | KV 池里存一个 token 的 K/V 的物理位置：每层 `k_buffer[层][槽]`。**槽 0 是占位**，可用槽 1–32【假设】 | |
| **行** | **只指** `req_to_token` 表的一行，一条请求一行，里面按位置存槽号。**行 0 是占位**，可用行 1–4【假设】 | |
| **条** | 批里的一条请求、包里的一条记录（"两条的批""一包两条"）；CUDA graph 补齐时"补 1 条"；token 维度上说"第几个 token 位"（"补 2 个 token 位""取每条最后一个 token 位的 logits"） | BC·P 是两条的批 |
| **前缀树** | `UnifiedRadixCache` + Python 版 `UnifiedTreeCore`；节点存一段 token 和它们的槽号 | |
| **逐出** | 把前缀树里没人锁的叶子删掉、槽还给分配器 | 轮 B7 逐出 N_A_out |
| **准入** | 调度器决定这一轮把等待队列里的谁放进 prefill 批 | |
| **预算** | 准入时算的账（`PrefillBudget`）：要价 vs 余额 | |
| **批** | 一次前向要处理的那组请求（`ScheduleBatch`） | BC·P 是两条的批 |
| **在途** | 已经发射给 GPU、但结果还没被 CPU 处理的那一步（`inflight_steps` 队列） | |
| **锁** | 节点的 `lock_ref`：从某节点到根的整条路径（不含根，根恒为 1）各 +1 的**计数**，不是开关 | B、C 各持有一把 N_shared 的锁 → 净值 2（准入时还有临时锁的 +1 / −1，真实次序见 7.4） |
| **访问先后** | 节点的 `last_access_time`：进程级的计数器（`mem_cache/unified_cache/unified_tree_core.py:134-135`），不是时钟；数值随实现和此前的调用次数变（线上的 Rust 核是另一套整数 tick），**只有先后有意义**。全书只写先后 | "N_A_out 比 N_A 旧" |
| **包** | ZMQ 管道里的一条消息 | Detokenizer 全程收 2 包 |

**位置 / 槽 / 行对照例**（全书都按这个读）：A 的位置 10 在行 4，槽 11；B 的位置 5 在行 3，槽 6（是 A 当年算的那份 K/V）；
C 的位置 15 在行 4，槽 11——同一个槽 11 先装 A 的位置 10，轮 B7 被逐出后又装 C 的位置 15。

**树节点的名字**（照 R3 脚本输出）：N_A = A 的 prompt 节点（10 个 token，槽 1–10，轮 B1 分裂前）；分裂后 N_shared = 共同前缀
`Answer in one word. The capital of`（8 个 token，槽 1–8），N_A_tail = `France is`（9625, 374，槽 9、10；它就是原来那个 N_A 对象缩短后的样子）；
N_A_out = A 的 7 个输出 token（槽 11–17）；N_B / N_C = `Japan is` / `Italy is`；N_B_out / N_C_out = B、C 的 7 个输出 token。
写法 `N_A[1–10]:1` = 节点 N_A，槽 1–10，lock_ref 1。

---

## 1. 一句话

SGLang 是一个 **LLM 推理服务引擎**：给 Python 程序（`sglang.Engine`）或 HTTP 服务用，你交一段 prompt，它在 GPU 上生成文字返回。
它最核心的一件事是：**把每个 token 的 K/V 存在显存里一个个"槽"上，用一棵按 token 前缀组织的树记住"哪段 token 的 K/V 在哪些槽"，
新请求和老请求前缀相同的部分直接借用老的槽、不再计算**；同时调度器在 CPU 上排下一步的时候 GPU 正在算这一步（overlap），
下一步要输入的 token 就在 GPU 上中转、不回 CPU（`managers/scheduler.py:2492-2556`，`mem_cache/unified_radix_cache.py:848-1009`，
`managers/overlap_utils.py:135-187`）。

## 2. 范围

**讲**
- 三个进程怎么起、怎么用三条 ZMQ 管道连起来；`Engine.generate` 这个同步函数怎么驱动主进程里的 asyncio 循环。
- 一条请求的完整路径：分词 → 进 Scheduler → 准入（预算）→ 拿行、拿槽 → prefill → 采样 → decode 若干次 → 按长度结束 → 交给 Detokenizer
  增量反分词 → 回到调用方。
- overlap 调度：CPU 排第 k+1 步、处理第 k−1 步的结果时，GPU 多半正在跑第 k 步（已发射，不保证算完）；下一步的输入 token 通过 FutureMap 在 GPU 上中转。
- 前缀树：匹配（倍增窗口 + 二分）、在第 8 个 token 处分裂节点、插入、锁（路径计数）、LRU 逐出。
- 两级寻址：`req_to_token[行, 位置] → 槽 → k_buffer[层][槽]`；token 级分配器（行从尾拿；槽从头拿、还到尾）。
- 准入的预算账：要价 = 跑完要多少，余额 = 空槽 + 可逐出 − 已经答应别人的。
- 一次前向在 GPU 侧的样子：ForwardBatch、CUDA graph 回放（decode）与分段图（prefill）、FA3 先写 KV 再按表读、贪心采样就是 argmax。

**只点到为止**
- 模型数学（RMSNorm、RoPE、注意力公式、SiLU 门控）：只给张量形状。
- FA3 / flash-attn、Triton / JIT 内核、CUDA graph 录制细节、PyTorch 流语义：只说"给了它什么、拿回什么"。
- 池子大小怎么从显存算出来（`model_executor/pool_configurator.py`）：一句话。
- 两个看门狗线程：画成静物，不走动。
- **线上默认的前缀树核心是 Rust 版**（`environ.py:884` `SGLANG_UNIFIED_RADIX_TREE_CORE_BACKEND = "rust"`，回落规则
  `mem_cache/unified_cache/tree_core_registry.py:69-145`）。**我们讲同接口、同算法的 Python 版 `UnifiedTreeCore`**。口径：
  "线上默认是同接口、同算法的 Rust 实现；本演示用到的匹配 / 分裂 / 插入 / LRU 逐出，两种实现预期结果相同（仓库有跨后端测试，但我们没有逐条证明）"。
  测试范围照实说：`test/registered/unit/mem_cache/test_rust_tree_core_integration.py` 里大量用例用 `@pytest.mark.parametrize("backend", ...)`
  让两种后端各跑一遍（如 `:127`、`:525`、`:4622`）；逐步比对两边结果的随机操作序列测试 `test_joint_eviction_matches_the_python_tree_core`
  （`:626-692`）建的是 Full + SWA 窗口、joint_lru 逐出的缓存（`:606-623, 630`），**不是本演示的"只有 FULL 组件 + 默认 LRU"**。**不说"已证明等价"**。
  已知差别：前缀比较 Python 是倍增窗口 + 二分、Rust 是逐个比（`rust/sglang-radix-tree/src/node.rs:1038-1050`），访问计数 Python 是浮点、
  Rust 是整数 tick——预期先后相同（未证明）。非 Linux 机器上 SGLang 自己回落到 Python 核（`mem_cache/unified_cache/tree_core_registry.py:78-79`），
  本机脚本就是这样跑到 Python 核的。
- **TP=2 时多一块板、两条线**：4 个进程（主进程、Scheduler rank 0、Scheduler rank 1、Detokenizer）；两个 Scheduler 都是完整调度器、
  各存一半 KV 头【推断】；只有 rank 0 接 ZMQ，收到的请求每轮先试共享内存交换、没有才用 `broadcast_pyobj` 经 CPU 进程组广播给 rank 1
  （`managers/scheduler_components/request_receiver.py:262-279`）；前向里每层的 all-reduce 走 GPU 之间的连接（`layers/layer_boundary/`，只需知道）。
  第 0 课用一张静态卡片说明，不进时间线。

**不讲**（遇到即"这里分出去，不讲"）
- chunked prefill（切块）与 decode 时显存不够的退让（retract）：原计划的第 5 课取消。本时间线里两者都不发生（准入时 10 ≤ 8192 不切；
  32 槽下逐出一次就够，不退让）。
- 投机解码、PD 分离、HiCache、DP attention、流水线并行、LoRA、多模态、约束解码、embedding、MLA / SWA / Mamba、非 NVIDIA 硬件、
  HTTP 服务器 / OpenAI 适配层、Rust 服务器、beam search、dLLM、UOCR、会话缓存。
- 分词器内部（HF tokenizers）。

---

## 3. 进程与线程

### 3.1 源码事实

**三个进程**（TP=1），都由主进程用 `multiprocessing` 以 spawn 方式起（`entrypoints/engine.py:2141`）：

| 进程 | 谁起 | 执行体 | 常驻？ | 平时在等什么 |
|---|---|---|---|---|
| ① **主进程**（你的 Python 进程） | — | **调用方线程**（你的主线程）。它上面有一个 asyncio 循环 `self.loop`（`entrypoints/engine.py:418`），只在 `generate()` 里 `run_until_complete` 时才转（`:539-552`）；循环上跑三类协程：每次 `generate` 一个 `generate_request`（一次性，挂在 `await state.event.wait()`，`managers/tokenizer_manager.py:3315`）、常驻任务 `handle_loop`（挂在 `await async_sock_recv(...)`，`:3959`）、常驻任务 `sigterm_watchdog`（每 5 s 醒一次，`:4970-4972`）。后两个在**第一次** `generate` 时才建（`:1332, 3930-3953`）。批量调用时每个子请求再多一个一次性 Task（`:3613-3616`） | 线程常驻；循环只在 `generate` 里转 | `generate` 外：什么也不跑；`generate` 里：等 Detokenizer 回文本 |
| ① 主进程 | `_launch_subprocesses` 末尾（`entrypoints/engine.py:1497-1506`） | **线程 `subprocess-watchdog`**（daemon，`utils/watchdog.py:207-213`） | 常驻 | 每 1 s 查两个子进程 `is_alive()`；有人非 0 退出就给自己发 SIGQUIT（`utils/watchdog.py:223-242`） |
| ② **Scheduler 进程** | 主进程 `mp.Process(target=run_scheduler_process_with_init_pipe)`（`entrypoints/engine.py:970-981`），参数随后从 Pipe 发过去（`:1002-1004`） | **主线程**：`Scheduler(...)` 建完后进 `run_event_loop` → `event_loop_overlap`（`managers/scheduler.py:8219-8230, 2394-2430, 2492-2556`） | 常驻 | **不阻塞**：默认 `sleep_on_idle=False`（`arg_groups/fields/device.py:74`），空闲时也在一轮轮空转（忙轮询请求管）。在我们读到的主路径上，它明确停下等 GPU 的地方是处理上一步结果时的 `copy_done.synchronize()`（`managers/scheduler_components/batch_result_processor.py:445-446, 1341-1342`） |
| ② Scheduler 进程 | `init_watch_dog_memory_saver_input_blocker`（`managers/scheduler.py:1790-1794`） | **看门狗线程** | 常驻 | 盯主线程是否卡住，默认 300 s（`arg_groups/fields/device.py:66-73`）；本演示不触发 |
| ② Scheduler 进程（GPU 上） | `ModelRunner.__init__`（`model_executor/model_runner.py:564-566`）、`init_streams`（`managers/scheduler.py:1986-1995`）、`init_overlap`（`:2062-2068`） | **三条 CUDA 流**：`schedule_stream`（主线程的整个循环在它的上下文里，`:2428-2430`）、`forward_stream`（前向 + 采样 + 写 FutureMap）、`copy_stream`（把采样结果拷回 CPU、记 `copy_done`） | 常驻 | 它们不是 CPU 线程，是 GPU 上的三条指令队列；forward 流开工前先等 schedule 流（`:6261`），copy 流等 forward 流（`:6650-6676`） |
| ③ **Detokenizer 进程** | 主进程 `mp.Process(target=run_detokenizer_process)`（`entrypoints/engine.py:1124-1132`） | **主线程** `event_loop`（`managers/detokenizer_manager.py:164-172`） | 常驻 | 阻塞在 `sock_recv(recv_from_scheduler)`（`:168`） |

不起的东西：TokenizerManager / Detokenizer 的 soft watchdog 在默认 `soft_watchdog_timeout=None` 下不起线程；Detokenizer 的 cpu monitor
只在开 metrics 时起（`managers/detokenizer_manager.py:142-151`）；FutureMap 在 CUDA 上会建一条 `fwd_prepare_d2h_stream`，本演示不用
（只有投机解码读它，`managers/overlap_utils.py:365-376, 744-756`）；Qwen3 的 `alt` 流在 H100 默认路径上基本用不到（JIT qk-norm 内核可用时
不走，`layers/qk_norm.py:100-130`）【推断】。

**三条 ZMQ 管道**（地址是四个 `ipc://<临时文件>`，`server_args.py:960-971`；第四个 `metrics_ipc_name` 默认不用【推断】）：

| 管道 | 发端 | 收端 | 传什么 | 出处 |
|---|---|---|---|---|
| ① 请求管 `scheduler_input_ipc_name` | TokenizerManager PUSH，**bind** | Scheduler PULL，connect | `TokenizedGenerateReqInput`（一条请求），或 `BatchTokenizedGenerateReqInput`（一批，第 4 课） | `managers/tokenizer_manager.py:1024-1027`；`managers/scheduler_components/ipc_channels.py:36-38` |
| ② 出 token 管 `detokenizer_ipc_name` | Scheduler PUSH，connect | Detokenizer PULL，**bind** | `BatchTokenIDOutput`（每条：rid、本次新增的 token id、结束原因、首包带 `DetokenizeHeader`） | `ipc_channels.py:59-61`；`managers/detokenizer_manager.py:102-104` |
| ③ 回文本管 `tokenizer_ipc_name` | Detokenizer PUSH，connect（Scheduler 的控制回包也 connect 到这里，不在主路径） | TokenizerManager PULL，**bind** | `BatchStrOutput`（每条：rid、本次新增的文字） | `detokenizer_manager.py:109-111`；`ipc_channels.py:48-50`；`tokenizer_manager.py:1021-1023` |

- 三个 bind 端：主进程 2 个、Detokenizer 1 个；Scheduler 三条全是 connect，而且在载权重**之前**就建好（`managers/scheduler.py:668` 早于 `:688`）。
  connect 可以先于 bind，连不上会自动重试【外部：ZMQ】。
- 序列化：默认 `SGLANG_USE_PICKLE_IPC=True`（`environ.py:448`）→ `send_pyobj / recv_pyobj`（`managers/io_struct.py:3222-3235`）；对象本身是 msgspec Struct。
- 另有一条**启动用的 `mp.Pipe`**（主进程 ↔ Scheduler），只用两次：发参数（`entrypoints/engine.py:1002-1004`）、回就绪信息（`managers/scheduler.py:8223`）。

### 3.2 画成板子

```
                    磁盘：Qwen/Qwen3-0.6B（config.json · 分词器文件 · *.safetensors）
                       │读分词器                    │读权重 + 分词器                    │读分词器
┌──── 板 M · 主进程（你的进程）────┐   ┌──────── 板 S · Scheduler 进程 ─────────────┐   ┌── 板 D · Detokenizer ──┐
│ 你的代码（库外）                  │   │ ┌─ sglang 库区域 ─────────────────────────┐│   │ ┌─ sglang 库区域 ──┐   │
│ ┌─ sglang 库区域 ──────────────┐ │   │ │ loop(+future) · admit · batch · result   ││   │ │ detok            │   │
│ │ engine · tok_mgr              │ │   │ │ radix(+lru) · kv                          ││   │ └─────────────────┘   │
│ └──────────────────────────────┘ │   │ │ worker · qwen3 · sampler                  ││   │ 绿 = Detok 主线程      │
│ 橙 = 调用方线程（asyncio 循环）   │   │ └──────────────────────────────────────────┘│   │                        │
│ 静物灯：subprocess-watchdog       │   │ 蓝 = Scheduler 主线程   静物灯：看门狗        │   │                        │
└──┬─────────────▲────────────┬────┘   └──┬──────────────▲───────────┬───────────────┘   └───▲──────────┬─────────┘
   │① 请求管(bind)│③ 回文本管(bind)        │ connect       │ connect   │② 出 token 管(connect)  │(bind)    │③ (connect)
   └─────────────┼─────────────────────────►┘               │           └────────────────────────┘          │
                 └──────────────────────────────────────────┼─────────────────────────────────────────────┘
   ╞══ mp.Pipe（只在开机：发参数 → / ← 就绪）══╡             │cuda:0
                                                   GPU（H100）显存：权重 · k_buffer/v_buffer · req_to_token · free_pages
                                                   · FutureMap · 采样参数表 · CUDA graph 池
                                                   三条轨道：schedule ═══ forward ═══ copy
```

### 3.3 小人怎么画（建议，总负责人定）

- **三个小人**：**橙** = 主进程的调用方线程；**蓝** = Scheduler 主线程；**绿** = Detokenizer 主线程。三个都在 CPU 上，各在自己的板上走。
- **协程不单画小人**：`generate_request`、`handle_loop`、`sigterm_watchdog` 都跑在橙色小人那一个线程上，同一时刻只有一个在动。
  建议画成橙色小人身边的"挂起牌"：`generate_request` 挂在 `ReqState.event` 上（一张等待单 + 一个铃铛），`handle_loop` 挂在回文本管口上。
  橙色小人只在 `generate()` 里走动；`generate` 返回后它站在"你的代码"里不动（循环停转）。
- **两个看门狗线程画成静物**（板角的小灯），不走动、不进步骤表。理由：它们不参与任何一条请求路径，画成小人会让读者以为它们在干活。
- **CUDA 流不画成小人，画成板外 GPU 上的三条轨道**（schedule / forward / copy），前向画成在 forward 轨道上滑动的方块（A·P、A·D1……）。
  理由：① 小人 = CPU 线程，这是 nano-vllm、LevelDB 两个已交付项目的约定（nano-vllm 第 10 节"小人站在发起它的函数牌旁，不陪着每个算子走"）；
  ② 流是 GPU 上的指令队列，不会"走到某个零件"，它只按顺序吃方块；③ overlap 最要讲清的正是"蓝色小人已经回到 loop 零件排下一步，
  forward 轨道上的方块还在走"——轨道 + 方块能同时画出两件事，两个小人做不到；④ 三条轨道之间的"等"（forward 等 schedule、copy 等 forward）
  画成轨道之间的闸门最直观。
- 蓝色小人空闲时**一直绕着 loop 零件转**（忙轮询），不躺下；绿色小人空闲时**躺在出 token 管口**（阻塞收）；橙色小人在 `generate` 里等时
  **站在等待单旁边**。三种"等"三种画法，开场白里说一句。

### 3.4 演示用哪种配置

**TP=1、一张 H100**（`sglang.Engine(model_path="Qwen/Qwen3-0.6B")`，其余默认）。理由：nano-vllm 已经把"第二个进程 + all_reduce"讲过一遍；
SGLang 的 TP=2 在画面上只多一块"跟着做同样事"的板和两条线，而 TP=1 下三进程拆分、overlap、前缀树这些 SGLang 独有的东西更值得占画面。
不用 `launch_server`：它开机会自己发一个 warmup 请求，token 会先进前缀树，"第一个请求进空树"就不成立了（`entrypoints/http_server.py:339-496`）。

---

## 4. 模块清单（15 个 id；其中 10 个做内部场景）

| id | 名字 | 出处 | 管什么 | 内部关键数据结构（真实字段名） | 内部场景 |
|---|---|---|---|---|---|
| engine | Engine 外壳 | `entrypoints/engine.py:273-552`（类与 `generate`）、`:910-1160`（起子进程）、`:1202-1527`（`_launch_subprocesses`）、`:2159-2206`（Pipe） | 在调用方进程里搭三块板：起两个子进程、建 TokenizerManager、等 Scheduler 就绪、起看门狗；把同步的 `generate()` 变成在自己的 asyncio 循环上跑一次 `run_until_complete` | `server_args`、`port_args`（`PortArgs`：`tokenizer_ipc_name / scheduler_input_ipc_name / detokenizer_ipc_name / metrics_ipc_name / nccl_port / instance_id`，`server_args.py:887-971`）、`tokenizer_manager`、`loop`、`_scheduler_init_result`（`scheduler_infos`、`all_child_pids`、`wait_for_ready`） | 否（第 1 课讲） |
| tok_mgr | TokenizerManager | `managers/tokenizer_manager.py:350-475`（`ReqState`）、`:1019-1091`、`:1327-1425`（`generate_request`）、`:1511-1846`（分词）、`:2554-2721`（建发送对象）、`:2917-2975`、`:3124-3196`（发送）、`:3280-3625`（等待）、`:3930-4304`（`handle_loop` / `_handle_batch_output`）、`:5520-5581`（`_init_req_state`） | 分词、规整采样参数、按 rid 建等待单、把请求推进请求管；`handle_loop` 收回文本，填单、叫醒等待的协程 | `rid_to_state: Dict[str, ReqState]`；`ReqState` 的 `out_list / finished / event (asyncio.Event) / obj / text / output_ids`；套接字 `recv_from_detokenizer`、`send_to_scheduler`；`event_loop`、`asyncio_tasks` | 否（裁决） |
| zmq | 三条 ZMQ 管道 | `server_args.py:960-971`；`managers/scheduler_components/ipc_channels.py:23-82`；`managers/io_struct.py:3222-3251`；`utils/network.py:490-` | 三条单向 PUSH→PULL 管道 + 首尾的契约对象 | `TokenizedGenerateReqInput`（`rid, input_ids, sampling_params, stream, return_logprob …`，`io_struct.py:1276-`）、`BatchTokenIDOutput`（`rids, finished_reasons, output_ids_flat, output_ids_offsets, detokenize_headers, completion_tokens, request_stats …`，`:1950-`）、`BatchStrOutput`（`rids, output_strs, …`，`:2060-`） | 否（画成板外管线） |
| loop | 调度循环（overlap） | `managers/scheduler.py:2394-2430, 2492-2556`（循环）、`:5014-5160`（`get_next_batch_to_run`）、`:5982-6092`（`update_running_batch`）、`:6214-6334`（`run_batch`）、`:6579-6737`；`managers/scheduler_components/inflight_steps.py:1-40` | 每一轮"收请求 → 排下一步 → 异步发射 → 处理上一步结果"；prefill 优先；结果晚一轮处理 | `waiting_queue`、`running_batch`、`running_reqs / prefill_launched_reqs / chunked_reqs`、`last_batch`、`inflight_steps`（`InflightStep(batch, result)`）、`Req.inflight_steps`、`enable_skip_finishing_decode`、`new_token_ratio_tracker`、`schedule_stream / forward_stream / copy_stream` | **是**（含 FutureMap） |
| future | FutureMap | `managers/overlap_utils.py:135-187`（`resolve_forward_inputs`）、`:320-480`、`:819-880`（`publish / stash`） | 下一步的输入 token 不回 CPU：采样结果按行号写进 GPU 上的一排格子，下一步从那里取 | `output_tokens_buf[行号]`、`new_seq_lens_buf[行号]`（int64，长度 = req_to_token 的总行数 5） | 并入 loop |
| admit | 准入与预算 | `managers/scheduler.py:5198-5224, 5338-5772`；`managers/scheduler_components/prefill_admission.py:227-332, 406-417, 461-472, 606-694, 1130-1145, 1291-1491, 1522-1702`；`mem_cache/prefill_budget.py:177-441`；`managers/schedule_policies/planner.py:223-292`；`.../rankers/cache_agnostic.py:20-41`；`managers/scheduler_components/new_token_ratio_tracker.py:1-50` | 这一轮从等待队列拿谁、每人算多少、替它们和在跑的请求预留多少显存 | `PrefillAdder`：`rem_input_tokens`、`rem_chunk_tokens`、`new_token_ratio`、`can_run_list`、`counted_reqs`、`memory_budget`；`PrefillBudget`：`total_offset`、`current_offset`、`remaining_total`、`remaining_current`；`NewTokenRatioTracker`：`current / init / min / decay` | **是** |
| batch | Req 与 ScheduleBatch | `managers/req.py:149-321`（`ReqKvInfo`）、`:331-600`、`:930-948`、`:1101-1268`、`:1498-1539`；`managers/schedule_batch.py:515-782, 801-808, 956-1205, 1572-1611, 1729-1777, 1839-2030` | 一条请求的状态与 KV 账；把一批请求拼成交给模型的张量；decode 每轮换新张量；filter / merge | Req：`rid, origin_input_ids, output_ids, prefix_len, extend_end, last_node, lock, finished_reason, finished_len, inflight_steps, kv(req_pool_idx, cache_protected_len, kv_committed_len, kv_allocated_len)`；ScheduleBatch：`reqs, forward_mode, prefill_input_ids_cpu, input_ids, req_pool_indices, seq_lens, seq_lens_cpu, prefix_lens, extend_lens, extend_num_tokens, seq_lens_sum, out_cache_loc, batch_is_full, sampling_info` | **是** |
| radix | 前缀树 | `mem_cache/unified_radix_cache.py:330-420, 848-1009, 1724-1736, 1876-2113`；`mem_cache/unified_cache/unified_tree_core.py:119-199, 560-590, 1024-1290, 1317-1776`；`mem_cache/radix_cache.py:239-279`（`RadixKey.match_at`）；`mem_cache/common.py:217-301, 443-511` | 匹配、分裂、插入、换锁；prefill 后 checkpoint、结束时整条插入 | `UnifiedTreeNode`：`children`（键 = 子边首 token）、`parent`、`key`、`component_data[FULL].value`（槽号张量）、`.lock_ref`、`last_access_time`、`hit_count`、`priority`；`root_node`（lock_ref 1） | **是** |
| lru | 锁与 LRU 逐出 | `mem_cache/unified_cache/components/full.py:153-235, 276-354`；`mem_cache/unified_radix_cache.py:1035-1056, 1250-1318, 1420-1598`；`mem_cache/evict_policy.py:17-19`；`mem_cache/allocator/base.py:307-336`；`mem_cache/capacity.py:109-110` | 锁的路径计数与 evictable / protected 两本账；显存不够时按 `last_access_time` 挑最旧的无锁叶子删掉 | `component_evictable_size_`、`component_protected_size_`、`evictable_device_leaves`、逐出时临时建的小顶堆 `_evict_device_heap`、`_evict_device_last_node` | **是** |
| kv | KV 池与分配器 | `mem_cache/memory_pool.py:494-637`（`ReqToTokenPool`）、`:2571-3058`（`MHATokenToKVPool`）；`mem_cache/allocator/token.py:28-96`；`mem_cache/allocation.py:74-145, 223-242, 342-400, 445-647, 769-849`；`mem_cache/static_kv_storage.py:104-131, 262-288, 503-505` | 两级寻址；拿行、拿槽、写表、还 | `req_to_token`（int32，`[行数+1, row_width]`）、`free_slots`（行号列表）、`free_pages`（int64 张量）、`free_group`、`k_buffer[层] / v_buffer[层]`（`[槽数+1, 8, 128]` bf16） | **是** |
| worker | 模型执行 | `managers/tp_worker.py:703-883`；`model_executor/forward_batch_info.py:509-620, 1042-1420, 2690-2723`；`model_executor/model_runner.py:2226-2340, 2412-2566`；`model_executor/runner/decode_cuda_graph_runner.py:963-1052, 1689-1888, 2116-2203`；`model_executor/runner/prefill_cuda_graph_runner.py:1579-1782, 2758-2819` | 把 ScheduleBatch 变成一次前向：造 ForwardBatch → 选"回放 decode 图 / 分段 prefill 图 / 即时执行" → 跑模型 → 采样 | `ForwardBatch`：`forward_mode, batch_size, input_ids, req_pool_indices, seq_lens, out_cache_loc, seq_lens_sum, positions, extend_seq_lens, extend_prefix_lens, extend_start_loc, global_num_token_non_padded_cpu, sampling_info`；`DecodeCudaGraphRunner`：`capture_bs, max_bs, buffer_registry, seq_len_fill_value, raw_bs, bs`；`PrefillCudaGraphRunner`：`capture_num_tokens, max_num_tokens` | **是**（含采样） |
| qwen3 | Qwen3 一层 + RadixAttention + FA3 | `models/qwen3.py:192-534, 537-719, 722-871`；`models/qwen2.py:117-138`；`layers/qk_norm.py:77-245`；`layers/radix_attention.py:156-310`；`layers/attention/flashattention_backend.py:144-202, 1373-1836, 1979-2481, 2755-3050, 3177-3205, 3711-3758`；`mem_cache/kv/router.py:68-91` | 一层的数据流；K/V 写进哪些槽、按哪张表读 | `RadixAttention`：`layer_id, tp_q_head_num, tp_k_head_num, head_dim, scaling`；`FlashAttentionMetadata`：`cache_seqlens_int32, cu_seqlens_q, cu_seqlens_k, max_seq_len_q, max_seq_len_k, page_table`；`KVWriteLoc.loc` | **是** |
| sampler | Logits + 采样 | `layers/logits_processor.py:1100-1166`；`sampling/sampling_pipeline.py:76-163`；`layers/sampler.py:145-354`；`sampling/sampling_batch_info.py:39-98`；`sampling/sampling_params.py:326-331` | 每条只取最后一个位置的 logits；贪心 = argmax | `LogitsProcessorOutput.next_token_logits`（`[bs, 151936]`）、`SamplingBatchInfo.facts.all_greedy`、`SamplingParamsTable.values` | 否（并入 worker；仍是板上零件） |
| result | 结果处理与回收 | `managers/scheduler_components/batch_result_processor.py:399-430, 432-722, 1336-1522, 1772-1900`；`managers/scheduler_components/request_retirer.py:97-118, 212-231`；`managers/scheduler_components/output_streamer.py:237-357, 584-720, 891-998` | 等上一步的 D2H、写 `output_ids`、判结束、决定 checkpoint 还是 release；先交给 output_streamer 打包发出，再回收 | `Req.output_ids, finished_reason, finished_len, send_token_offset, detokenize_header_sent`；`kv_ops / release_ops`；累加器 `acc` | **是** |
| detok | Detokenizer + 增量反分词 | `managers/detokenizer_manager.py:80-172, 174-206, 212-369, 406-473, 487-510`；`managers/incremental_detokenize.py:1-294` | 收 token id，按 rid 维护游标，把"新增 token"变成"新增文字"，打包回主进程 | `detokenize_state_table`（`DetokenizeStateTable`，容量 65536）；`DetokenizeHeader`：`prompt_tail_ids`（最后 5 个）、`skip_special_tokens, spaces_between_special_tokens, no_stop_trim`；`DetokenizeState`：`decode_ids, surr_offset, read_offset, sent_offset, decoded_text_chunks, decoded_text_len, num_received_ids` | **是** |

- **做内部场景的 10 个**（裁决第 5 节）：loop（含 FutureMap）、admit、batch、radix、lru、kv、worker（含采样）、qwen3、result、detok。
- 建议画法：future 是 loop 旁边的小零件，它的格子画在 GPU 显存里；lru 是 radix 旁边的小零件（锁计数器 + 堆）；sampler 是 worker 旁边的小零件。
- 外部资源 id 建议：`gpu`（显存块）、`rails`（三条 CUDA 流轨道）、`disk`、`ipc_req` / `ipc_tok` / `ipc_str`（三个 ipc 文件）、`pipe`。

---

## 5. 外部资源

| 资源 | 里面有什么 | 谁建、谁用 |
|---|---|---|
| **GPU 显存 · 权重** | Qwen3-0.6B，bf16，约 5.96 亿参数 ≈ 1.2 GB【外部 / 推断：按尺寸算】；`tie_word_embeddings`，lm_head 就是词嵌入（`models/qwen3.py:814-815`） | Scheduler 进程里 `ModelRunner.initialize → load_model` 读进 GPU（`model_executor/model_runner.py:869-880, 1633-`）；每次前向都读 |
| **GPU 显存 · KV 池** | `k_buffer[层]`、`v_buffer[层]`，28 层，每层 `[槽数 + 1, 8, 128]` bf16；K、V 是同一块分配的两半；第 0 个槽位是占位槽（`mem_cache/memory_pool.py:2966-2977, 3036-3056`）。每 token 每层 2×8×128×2 = 4 KiB，28 层 ≈ 112 KiB【推断：按形状算】。真实 H100 上有几十万个槽【推断】；演示【假设】32 个可用槽 → 每层 33 个槽位 | `kv_cache_configurator` 在 `init_memory_pools` 里建（`managers/scheduler.py:1343`）；FA3 每层先写（`store`，`layers/attention/flashattention_backend.py:2054-2067`、`:2801-2811`）、后按 page_table 读 |
| **GPU 显存 · req_to_token** | int32 表 `[max_running_requests + 1, row_width]`，行 0 占位（`mem_cache/memory_pool.py:526-536`）；row_width = 模型上下文长度 + decode 预留（`mem_cache/allocation_sizing.py:118-124`）。演示【假设】可用行 1–4，画的时候只画前 17 列 | 调度器侧写（kv）；FA3 读成 page_table（`flashattention_backend.py:1646-1648`；decode 图回放前抄进静态缓冲 `:3711-3758`） |
| **GPU 显存 · 分配器的 free_pages** | int64 张量 `[1..槽数]`（`mem_cache/allocator/token.py:42-46`） | 调度器侧取头部、拼尾部（拼尾部是默认 `need_sort=False` 时；kv） |
| **GPU 显存 · FutureMap** | `output_tokens_buf`、`new_seq_lens_buf`，各 5 格 int64（按行号编号，格 0 对应占位行，`managers/overlap_utils.py:337-367`） | `init_overlap` 建（`managers/scheduler.py:2028-2033`）；forward 轨道上采样后写、下一步 decode 读 |
| **GPU 显存 · 采样参数表** | `SamplingParamsTable.values`，按行号编列（温度、top_k……），第 0 列给补齐的那条（`sampling/sampling_params_pool.py:119-133`） | 分池时建；sampler 读 |
| **GPU 显存 · CUDA graph 池** | decode 图：真实配置录 36 个批大小 `[1,2,4,8,12,16,24,…,256]`；prefill 分段图：58 个 token 桶 `[4,8,…,8192]`，共用一个显存池；各自的静态输入缓冲、FA3 的 decode 静态元数据（`page_table[256, row_width]`）（`model_executor/model_runner_components/cuda_graph_setup.py:451-909`；桶表 `arg_groups/cuda_graph_hook.py:580-632`）【本机验证：桶表】。**在 4 行的【假设】小池子下，decode 图只会录 [1, 2, 4]**【假设下推断，未实跑；prefill 桶表不按池子裁，32 槽的引擎能否照样录 8192 的桶没验证，`model_executor/runner/prefill_cuda_graph_runner.py:489-494`】（批大小表被截到 `req_to_token_pool.size`，`model_executor/runner/base_cuda_graph_runner.py:88-125`） | 开机时录（第 1 课）；decode 回放、prefill 分段回放 |
| **pinned CPU 缓冲**（不是 GPU，但画在 GPU 旁边） | prefill 的 input_ids 先放锁页内存（`managers/schedule_batch.py:981-984`）；采样结果 D2H 拷回锁页内存（`managers/utils.py:287`） | forward 轨道上 H2D；copy 轨道上 D2H |
| **磁盘上的模型目录** | `config.json`、分词器文件、`*.safetensors` | 权重只由 Scheduler 读；分词器由**三个**进程各载一份：TokenizerManager（主进程，分词）、Scheduler（`managers/scheduler.py:1053-1059`，挂到每条请求上认结束符、查停止串，`managers/req.py:1336-1339`）和 Detokenizer（`managers/detokenizer_manager.py:113-`） |
| **ZMQ ipc 文件** | 四个临时文件名（`tempfile.NamedTemporaryFile(delete=False)`，`server_args.py:963-967`），其中三个承载三条管道 | 见第 3.1 节 |
| **启动用的 mp.Pipe** | 主进程 → Scheduler：`(server_args, port_args, gpu_id=0, tp_rank=0, pp_rank=0, None)`；Scheduler → 主进程：`{"status": "ready", "max_total_num_tokens", "max_req_len", "max_req_input_len", …}` | `entrypoints/engine.py:957, 1002-1004, 2159-2206`；`managers/scheduler.py:8223, 2333-2345`。只用这两次 |

---

## 6. 外层的几课

每步格式：**步｜线程｜模块｜做了什么｜代码**。线程：**橙** = 主进程调用方线程，**蓝** = Scheduler 主线程，**绿** = Detokenizer 主线程；
"GPU·forward" 表示这一步的活在 forward 轨道上跑，蓝色小人站在发起它的零件旁、不跟着走。数据全部取自第 7 节。

### 第 0 课 · 认识 SGLang（无步骤，只有标注）

**开场白（建议）**：SGLang 拆成三个进程。左边板 M 是你的进程：你的代码调 `engine.generate`，TokenizerManager 在这里分词、等结果；
中间板 S 是 Scheduler 进程：调度、前缀树、KV 池、模型都在这里，它一刻不停地一轮轮转；右边板 D 只做一件事——把 token id 变回文字。
三块板用三根单向管道连成一个圈，板外下方是 GPU。

**七条要点**
1. **橙色小人 · 你的线程**（板 M）：`generate()` 是同步函数，它在 Engine 自己的 asyncio 循环上 `run_until_complete`——循环只在 `generate` 里转（`entrypoints/engine.py:539-552`）。
2. **TokenizerManager**（tok_mgr）：分词、每条请求一张等待单 `ReqState`，等铃铛响（`managers/tokenizer_manager.py:350-475`）。
3. **蓝色小人 · Scheduler 主线程**（板 S，loop）：每一轮"收 → 排 → 发射 → 处理上一步"，空闲时也在转（`managers/scheduler.py:2502-2556`）。
4. **前缀树 + KV 池**（radix、kv）：树记住"哪段 token 的 K/V 在哪些槽"，相同前缀的新请求直接借槽（`mem_cache/unified_radix_cache.py:848-1009`）。线上默认用同算法的 Rust 实现，这里讲 Python 版。
5. **GPU 与三条轨道**：forward 轨道跑模型，copy 轨道把结果拷回 CPU，schedule 轨道放调度器自己的小活；蓝色小人发射完就回去排下一步（overlap）。
6. **FutureMap**（future）：GPU 上 5 个格子，下一步要输入的 token 在这里中转，不回 CPU（`managers/overlap_utils.py:172-177`）。
7. **绿色小人 · Detokenizer**（板 D）：收 token id，用两根游标增量地变回文字（`managers/incremental_detokenize.py:122-257`）。

**这块板子怎么看**
- 一块板 = 一个进程；板上垫高的区域 = sglang 库；板 M 上库外那一块是"你的代码"。
- 零件 = 模块，造型就是它内部的结构；可点进去的 10 个零件有内部场景（第 8 节）。
- 小人 = CPU 线程（只有三个）；板角的小灯 = 两个看门狗线程，不参与请求。
- 板外：下方 GPU 显存（权重、KV 池、req_to_token、FutureMap、CUDA graph 池）和三条轨道；左上磁盘上的模型目录；
  板与板之间三根管道（方向 = PUSH→PULL）；M 与 S 之间一根只在开机用的 Pipe。
- 静态卡片 · TP=2：多一块 Scheduler rank 1 板；rank 0 每轮把收到的请求经 CPU 进程组广播给它；前向里每层的 all-reduce 走 GPU 之间的线。

**这一版不讲**：Rust 版前缀树核心的内部、TP≥2、chunked prefill、显存不够时的退让、投机解码、PD 分离、HiCache、多模态、LoRA、HTTP 服务器。

### 第 1 课 · 开机：三块板怎么搭起来（14 步）

intro：从你写下 `sglang.Engine(model_path="Qwen/Qwen3-0.6B")` 开始，到 `Engine()` 返回、三个进程都就绪为止。此时 Scheduler 已经在空转，
前缀树只有根，KV 池全空（`free_pages = [1..32]`，可用行 `[1,2,3,4]`，【假设】）。Scheduler 载权重的同时，主进程在起 Detokenizer、建 TokenizerManager——
第 5–7 步与第 8–12 步在时间上并行，为了好看按"橙先走到等的地方，再切到板 S 看蓝在干什么"的顺序排；第 8–13 步本身照
`Scheduler.__init__` 的真实次序：建模型与池（`managers/scheduler.py:688` → `:1336-1343`）→ 注意力后端与录图（`:1351-1352`）→ `init_streams`（`:1364`）
→ 前缀树（`:697-741`）→ 看门狗（`:801`）→ `init_overlap`（`:816`）→ 回报就绪。

| 步 | 线程 | 模块 | 做了什么 | 代码 |
|---|---|---|---|---|
| 1 | 橙 | 你的代码→engine | `Engine(model_path=...)`：用关键字参数造 `ServerArgs`（没给 log_level 就设成 "error"），然后进 `_launch_subprocesses` | `entrypoints/engine.py:319-324` |
| 2 | 橙 | engine→zmq | `PortArgs` 生成四个 `ipc://<临时文件>` 地址（请求管、出 token 管、回文本管、metrics）和一个 nccl 端口；板外出现三根管道的接口（还没人连） | `server_args.py:960-971` |
| 3 | 橙 | engine | 建一对 `mp.Pipe`，用 spawn 起 Scheduler 进程，关掉本端写口；随后把 `(server_args, port_args, gpu_id 0, tp_rank 0, …)` 从 Pipe 发过去。板 S 和蓝色小人出现 | `entrypoints/engine.py:970-981` |
| 4 | 蓝 | zmq | Scheduler 构造的第一件大事是建管道：请求管 PULL connect、回文本管 PUSH connect、出 token 管 PUSH connect——**载权重之前**就连好 | `managers/scheduler_components/ipc_channels.py:36-38, 48-50, 59-61` |
| 5 | 橙+绿 | engine→detok | 主进程起 Detokenizer 进程（板 D 和绿色小人出现）；绿色小人建 `DetokenizerManager`：出 token 管 PULL **bind**、回文本管 PUSH connect，载分词器、建空的状态表（容量 65536），进入事件循环、**躺在出 token 管口等包**。同时蓝色小人在载权重（这一步跨度大，建议外层拆成两步） | `managers/detokenizer_manager.py:100-111` |
| 6 | 橙 | tok_mgr | 在本进程建 TokenizerManager：载分词器；回文本管 PULL **bind**、请求管 PUSH **bind**；`rid_to_state = {}`，`event_loop = None`（`handle_loop` 还不存在） | `managers/tokenizer_manager.py:1019-1027` |
| 7 | 橙 | engine | 阻塞等 Scheduler 就绪：`wait_for_ready()`（`:1482`）里每 5 s `poll` 一次 Pipe、超时就查一遍子进程死活。橙色小人站在这里等，镜头切到板 S | `entrypoints/engine.py:2177-2204` |
| 8 | 蓝 | worker | 建 TpModelWorker → ModelRunner：先建 `forward_stream`（板外 forward 轨道出现），再 `load_model` 把 Qwen3-0.6B 的权重读进 GPU（板外"权重"亮起） | `model_executor/model_runner.py:869-880` |
| 9 | 蓝 | kv | 分池：真实配置下按剩余显存算槽数（只需知道）；演示【假设】`max_total_tokens=32`、`max_running_requests=4`：建 `req_to_token` 5 行（行 0 占位）、`free_slots=[1,2,3,4]`；每层 `k_buffer/v_buffer` 33 个槽位（含占位的槽 0）；分配器 `free_pages=[1..32]`（槽 0 占位） | `mem_cache/memory_pool.py:526-536` |
| 10 | 蓝 | worker / qwen3 | 建 FA3 注意力后端（它存下 `req_to_token` 的引用，以后靠它出 page_table）；录 CUDA graph：真实配置下 prefill 分段图 58 个桶、decode 图 36 个批大小，decode 图从最大批往下逐个录，共用一个显存池；采样不在图里。【假设下推断，未实跑】在 32 槽、4 行的小池子下，decode 批大小表会被截成 [1, 2, 4]；prefill 桶表不按池子裁，32 槽的引擎能不能照样录 8192 的桶没验证 | `model_executor/runner/decode_cuda_graph_runner.py:1412-1417` |
| 11 | 蓝 | loop / radix | `init_streams` 单开 `schedule_stream`（板外 schedule 轨道出现，`managers/scheduler.py:1364`）；`init_model_worker` 后面还有 forward 流预热、取 worker 信息等收尾（`:1365-1430`）。它返回、回到 `__init__` 之后才建前缀树（`build_kv_cache`，`:697-741`）：`UnifiedRadixCache` + Python 版 `UnifiedTreeCore`（线上默认是 Rust 版），`reset` 只留一个根节点，key 为空、lock_ref=1（根永远"被锁"，不会被逐出） | `mem_cache/unified_cache/unified_tree_core.py:584-590` |
| 12 | 蓝 | loop / future | 起看门狗线程（板角小灯亮，`managers/scheduler.py:801`）；然后 `init_overlap` 建 `copy_stream` 和 FutureMap（GPU 上 5 格，按行号编号，格 0 对应占位行）。板外三条轨道齐了 | `managers/scheduler.py:2028-2033` |
| 13 | 蓝→橙 | engine / loop | Scheduler 构造完，从 Pipe 回 `{"status":"ready", "max_total_num_tokens":32, "max_req_len":32, "max_req_input_len":26, …}`【假设下推断：这几个数是按源码公式推的，32 槽的引擎没跑过】，然后进 `run_event_loop` → `event_loop_overlap`：蓝色小人开始绕着 loop 零件空转 | `managers/scheduler.py:8219-8230` |
| 14 | 橙 | engine | 橙色小人醒来：把 `max_req_len / max_req_input_len` 抄给 TokenizerManager，起 `SubprocessWatchdog` 线程（板 M 角上的小灯亮），回到 `__init__` 拿到本线程的 asyncio 循环存成 `self.loop`。`Engine()` 返回 | `entrypoints/engine.py:1490-1506` |

### 第 2 课 · 第一个请求 A 进空树（轮 A1，14 步）

intro：从 `engine.generate(prompt="Answer in one word. The capital of France is", sampling_params={"temperature": 0, "max_new_tokens": 8}, rid="A")`
开始（rid、采样参数是【演示参数】），到轮 A1 结束为止：A·P 已经**发射**、排上了 forward 轨道（轮末 GPU 未必算完）；算完后第一个输出 token 12095（" Paris"）会落在 FutureMap 的格 4 里，
**CPU 不等它，也还不知道它是几**。前缀树仍只有根——prompt 要到下一轮才进树（第 3 课）。

| 步 | 线程 | 模块 | 做了什么 | 代码 |
|---|---|---|---|---|
| 1 | 橙 | 你的代码→engine | `generate` 造 `GenerateReqInput`，拿到 `generate_request(obj)` 异步生成器，`run_until_complete(generator.__anext__())`——**asyncio 循环从这里开始转**，直到拿到结果才停。（传 `stream=True` 时它返回一个生成器，第 8.10 节用到） | `entrypoints/engine.py:539-552` |
| 2 | 橙 | tok_mgr | 第一次调用：在当前循环上建常驻任务 `handle_loop`（挂在回文本管口）和 `sigterm_watchdog`；规整请求（单条，`batch_size=1`，rid 保留 "A"）；建等待单 `ReqState(out_list=[], finished=False, event=asyncio.Event())`，放进 `rid_to_state["A"]` | `managers/tokenizer_manager.py:5566-5579` |
| 3 | 橙 | tok_mgr | 分词：HF 分词器把文字切成 10 个 id `[16141, 304, 825, 3409, 13, 576, 6722, 315, 9625, 374]`；`SamplingParams` 建对象时把 `temperature=0` 改写成 `temperature=1.0, top_k=1`（贪心）；装进 `TokenizedGenerateReqInput` | `managers/tokenizer_manager.py:2631-2644` |
| 4 | 橙 | zmq / tok_mgr | pickle 后推进请求管 ①；然后在 `await state.event.wait()` 上挂起——循环转去跑 `handle_loop`，它挂在 `await recv` 上。橙色小人站到等待单旁 | `managers/tokenizer_manager.py:1394-1407` |
| 5 | 蓝 | zmq→loop | **轮 A1** 开头：`recv_requests` 用 NOBLOCK 把请求管抽干，得 `[A 的对象]`；纯文本请求的 `input_text` 置 None；`handle_generate_request` 建 `Req("A")`，`max_new_tokens = min(8, 32−10) = 8` 不变，长度 10 ≤ 26 通过 → `waiting_queue = [A]` | `managers/scheduler_components/request_receiver.py:186-193` |
| 6 | 蓝 | loop→admit→radix | 没有上一批、运行批空 → 去挑 prefill；名额 `min(4−0, 空行 4) = 4`；FCFS 排序（无优先级时不动）；建账本 `PrefillAdder`（ratio 0.7，没人在跑 → `total_offset=0`）；A 匹配前缀树：上限 10−1 = 9，根下没有键 16141 的孩子 → `prefix_len=0`，`last_node=根` | `mem_cache/common.py:231-239` |
| 7 | 蓝 | admit | 定价：先在锁外算要价 = 10 − 0 + 8 + 1 + 0 = **19**；再进临时锁（锁在根上，什么都不动），在锁里算余额 = 空 32 + 可逐出 0 − 0 = **32**；19 < 32 → 准入；10 ≤ 8192 不切。提交：`extend_end=10`，`A.lock = lock(根)`（锁根什么都不动），`total_offset 19 / current_offset 11` | `managers/scheduler_components/prefill_admission.py:1482-1488` |
| 8 | 蓝 | batch | `ScheduleBatch.init_new([A])` → `prepare_for_extend`：`forward_mode=EXTEND`、`prefix_lens=[0]`、`extend_lens=[10]`、`seq_lens=[10]`、`extend_num_tokens=10`；10 个 id 先放 **pinned CPU**（`prefill_input_ids_cpu`），不上 GPU，`input_ids` 这时是 None（`managers/schedule_batch.py:1178-1179`） | `managers/schedule_batch.py:963-970` |
| 9 | 蓝 | kv | `alloc_for_extend`：行从 `free_slots` **尾部**弹 → **行 4**；槽从 `free_pages` **头部**拿 10 个 → **槽 1–10**；写 `req_to_token[4, 0:10] = [1..10]`；`out_cache_loc=[1..10]` | `mem_cache/memory_pool.py:580-587` |
| 10 | 蓝 | loop | `run_batch`：`A.inflight_steps=1`；forward 轨道先等 schedule 轨道（GPU 侧的等，CPU 不停），再把 pinned 的 10 个 id 拷上 GPU 成 `input_ids`、`prefill_input_ids_cpu` 清成 None（`managers/overlap_utils.py:149-174`）；调 `forward_batch_generation`——**全是异步发射，CPU 立刻返回** | `managers/scheduler.py:6260-6272` |
| 11 | 蓝（发起） | worker | `ForwardBatch.init_new` 借用批里的张量，算 `positions=[0..9]`；10 个 token 补 2 个 token 位到桶 12（≤ 2 倍）→ 走 **prefill 分段图**：28 层的线性层等按 12 个 token 位回放，每层注意力在断点处即时算、只算 10 个真 token【推断：照源码逐条判断，未在 GPU 上跑】 | `model_executor/model_runner.py:2485-2494` |
| 12 | GPU·forward | qwen3 | 每层：先把 10 个 K/V 写进槽 1–10（`store`），再调 `flash_attn_with_kvcache` 按 `page_table = req_to_token[[4], :10]` 从缓存里读（`:2463`）——**prefill 也是先写缓存再按表读**。page_table 本身在这次前向开头只建一次（`:1646-1648`），28 层共用 | `layers/attention/flashattention_backend.py:2054-2067` |
| 13 | GPU·forward→copy | sampler / future | 只取最后一个位置（下标 9）算 logits `[1, 151936]`；贪心 → argmax → **12095**；同一条 forward 轨道上写 `output_tokens_buf[4] = 12095`；copy 轨道等 forward 轨道后把 12095 拷回 pinned CPU、记下 `copy_done` | `layers/sampler.py:200-208` |
| 14 | 蓝 | loop | 在途队列 push `(A·P 的浅快照, 结果)`；`last_batch` 是 None → 本轮没有结果可处理；`last_batch = A·P`。轮 A1 结束：CPU 侧 `A.output_ids` 仍是空的，A·P 多半还在 GPU 上算 | `managers/scheduler.py:2541-2554` |

### 第 3 课 · decode 与 overlap，直到 A 的文字回到调用方（轮 A2–A10，14 步）

intro：从轮 A2 开始，到橙色小人的 `generate()` 返回 `{"text": " Paris ✨ is the right answer.", …}` 为止。这一课的主角是 overlap：
**每一轮 CPU 先排好并发射下一步，再回头处理上一步的结果**；所以 A 的 prompt 进树（checkpoint）发生在 A·D1 已经发射之后（GPU 多半正在算它）。本演示（纯文本、默认环境变量）下
`should_process_last_batch_early` 恒为 False（`managers/scheduler.py:2515-2519, 2558-2582`），所以每一轮都是这个次序。
A 一共 8 次前向（1 次 prefill + 7 次 decode）、产出 8 个 token；第 8 个 token 13 从没被前向过，所以 A 在树里留 17 个 token。

| 步 | 线程 | 模块 | 做了什么 | 代码 |
|---|---|---|---|---|
| 1 | 蓝 | loop | **轮 A2**：上一批 A·P 是 prefill → A 移进 `running_reqs`；运行批是空的 → **运行批直接换成 A·P 这个对象**；等待队列空，没有新 prefill → 走 decode；A 有 1 步在途、`0+1 < 8`，不剔 | `managers/scheduler.py:5082-5090` |
| 2 | 蓝 | batch→kv | `check_decode_mem`：要 1 槽、空 22，够；ratio 衰减一步 0.7 → 0.698997；`prepare_for_decode`：拿槽 **11**、写 `req_to_token[4, 10] = 11`；`seq_lens = seq_lens + 1` → [11]——**换一个新张量、不原地改**，因为已发射的 A·P 那次前向借用的还是旧张量 [10]（ForwardBatch 和 ScheduleBatch 共用同一个张量；在途队列里的 `copy()` 快照只带 `seq_lens_cpu`；另外调度器每次发射都把批的全部字段存一份记录、保留两轮——`batch_record_buf`，`managers/scheduler.py:6094-6106, 6152`——也拿着旧张量，让它在前向跑完前不被回收）。此刻 GPU 可能还在算 A·P | `managers/schedule_batch.py:1766-1774` |
| 3 | 蓝（发起）→GPU·forward | future / worker / qwen3 | 发射 A·D1：`input_ids` 是 None → 在 forward 轨道上从 `output_tokens_buf[[4]]` 取出 12095（GPU→GPU，CPU 一直不知道这个数）；回放 **批大小 1 的 decode 图**：写槽 11、按 `req_to_token[4, :11]` 读 11 个槽；argmax → 25521 → 覆盖 `buf[4]`。A·D1 在 forward 轨道上排在 A·P 后面 | `managers/overlap_utils.py:176-177` |
| 4 | 蓝 | result | 处理 A·P：在 `copy_done.synchronize()` 上等——**只等 A·P 的拷贝**，不等刚发射的 A·D1；`next_token_ids.tolist()` → `A.output_ids = [12095]`；没结束；非流式、`1 % 50 ≠ 0` → 不发包 | `managers/scheduler_components/batch_result_processor.py:445-446` |
| 5 | 蓝 | radix | `checkpoint_kv_cache(A)`：把 prompt 的 10 个 token 插进树 → 新节点 **N_A[1–10]**；锁从根换到 N_A（lock_ref 1，protected 10）；`A.prefix_len = 10`。从此后来的请求就能命中 A 的 prompt。同时 GPU 多半在算 A·D1 | `mem_cache/common.py:292-301` |
| 6 | 蓝 | loop | **轮 A3–A8** 每轮同一套：排并发射 A·D(k−1)（槽 12、13、…、17，`seq_lens` 12…17），再处理 A·D(k−2)（`output_ids` 一轮多一个，到 A8 结束时 7 个）；ratio 每轮衰减一步，到 0.692977。A8 发射的 A·D7 是 A 的最后一次前向（输入 4226、位置 16、槽 17，产出 13） | `managers/scheduler.py:2536-2548` |
| 7 | 蓝 | loop | **轮 A9**：`_reqs_finishing_inflight`——A 有 1 步在途、`7+1 ≥ 8`，这一步提交后就凑满 8 个 → 从运行批剔除；运行批空 → **不发射**。按长度结束**没有多跑的一步** | `managers/scheduler.py:5998-6002` |
| 8 | 蓝 | result | 处理 A·D7：等它的拷贝 → 追加 13 → `len(output_ids)=8 ≥ 8` → `FINISH_LENGTH(8)`，`finished_len=8`；A 虽已不在运行批里，但仍在 `running_reqs` 名单上，这一条照常提交 | `managers/req.py:1529-1535` |
| 9 | 蓝 | result→zmq | **先发**：`stream_output([A])`——A 已结束 → 必发：rid "A"、8 个 id、`finished_reason={"type":"length","length":8,"ignored_stop":None}`、首次发所以带 `DetokenizeHeader`（prompt 最后 5 个 id `[576, 6722, 315, 9625, 374]`），推进出 token 管 ②。这是 A 唯一的一包 | `managers/scheduler_components/output_streamer.py:587-593` |
| 10 | 蓝 | radix | **后放**：release 的第一件事是让 A 离开 `running_reqs`（`managers/scheduler_components/request_retirer.py:99`），然后 `release_kv_cache(A)`：`owned_kv_len = min(kv_committed 17, 10+8) = 17`；把 `[0,17)` 整条插进树：沿 N_A 10 个全中，剩下 7 个输出 token 建新叶 **N_A_out[11–17]** | `mem_cache/common.py:474-486` |
| 11 | 蓝 | radix | 同一次插入里"在 prompt 边界切开"：再插一次 prompt 本身（边界已在 10，不用分裂）——效果是 **N_A 被再碰一次、访问先后排到 N_A_out 之后**（N_A_out 比 N_A 旧），将来逐出时输出先走、prompt 留下 | `mem_cache/unified_radix_cache.py:2018-2031` |
| 12 | 蓝 | radix / kv | 锁先换到 N_A_out（插入收尾时解旧锁、锁新叶，`mem_cache/unified_radix_cache.py:2060-2074`），回到 `release_kv_cache` 再 `unlock`（`mem_cache/common.py:501`）：整条路径 lock_ref 归 0，evictable 0 → 17、protected → 0；多分配的尾巴 `[17,17)` 为空、**一个槽都不还**（17 个槽全归树）；还行 4（追加到 `free_slots` 尾部） | `mem_cache/common.py:501-511` |
| 13 | 绿（同时蓝在轮 A10 空转） | detok | 绿色小人醒来：这一条带 header → 建 A 的状态 `decode_ids=[576,6722,315,9625,374]`、`surr_offset=0`、`read_offset=5`；接上 8 个 id；参照段与待读段两段都 `batch_decode` 完（`managers/detokenizer_manager.py:331-334`）；这一条已结束 → 调 `step()` 之前先从表里删掉 A 的状态（`:358-359`），再走"结束"分支：`new_text = " Paris ✨ is the right answer."` 整段发出；打包 `BatchStrOutput` 推进回文本管 ③。（默认非流式下游标一次都不动，`✨` 被拆成两个 token 这件事在这里看不见——见第 8.10 节）。同时蓝色小人在轮 A10：没批、没上一步 → `on_idle`，ratio 重置回 0.7（这一步跨度大，建议外层拆成两步） | `managers/incremental_detokenize.py:238-246` |
| 14 | 橙 | tok_mgr→engine | `handle_loop` 收到包 → `_handle_batch_output`：按 rid 找到 A 的等待单，`finished=True`、文字追加、造结果字典 `{"text","output_ids","meta_info"}`，`del rid_to_state["A"]`，字典放进 `out_list`，循环末尾 `event.set()`；挂起的协程醒来取走、`yield`；`run_until_complete` 返回，`generate()` 返回字典；**循环停转**，`handle_loop` 停在下一次 recv 上 | `managers/tokenizer_manager.py:4278-4284` |

### 第 4 课 · B、C 同一轮到达：前缀复用、组批、逐出（轮 B1–B10，14 步）

intro：A 返回之后，你再调一次 `engine.generate(input_ids=[B_ids, C_ids], sampling_params={"temperature": 0, "max_new_tokens": 8}, rid=["B", "C"])`
（传 input_ids、rid 是【演示参数】）。**一句话交代**：若传的是文字列表 `prompt=[文字B, 文字C]`，默认配置下会逐条分词、逐条发送，是两条 ZMQ 消息，
Scheduler 忙轮询可能在两轮里分别收到它们，"同一轮到达"就没保证（`managers/tokenizer_manager.py:3469-3490`；`enable_tokenizer_batch_encode` 默认 False）；
传 input_ids 时没有文字可分，走批路径，一条消息。**逐出只在我们假设的 32 槽小池子下才看得见**（真实 H100 上有几十万个槽，这条时间线一次逐出都不会有）。从这一刻开始，到 `generate()` 返回 `[outB, outC]` 为止。
这一课里：B 的匹配把 A 的 prompt 节点在第 8 个 token 处劈开；B、C 两人锁同一个节点；两条拼成一批只算 4 个 token；decode 到第 6 次时空槽不够，
逐出 A 的输出节点；B、C 在同一轮结束，一包两条回到 Detokenizer。

| 步 | 线程 | 模块 | 做了什么 | 代码 |
|---|---|---|---|---|
| 1 | 橙 | engine→tok_mgr→zmq | `input_ids[0]` 是列表 → `batch_size=2`，rid 列表原样保留；一次建两张等待单 B、C；没有文字要分 → 逐个走 input_ids 分支造两个 `TokenizedGenerateReqInput`，装进**一条** `BatchTokenizedGenerateReqInput(batch=[B, C])` 推进请求管；再为两条请求各开一个 Task，`asyncio.gather` 一起等（这一步跨度大，建议外层拆成两步） | `managers/tokenizer_manager.py:3170-3179` |
| 2 | 蓝 | zmq→loop | **轮 B1**：抽干请求管只得 1 条消息 → `handle_batch_generate_request` 按顺序逐个 `handle_generate_request` → `waiting_queue = [B, C]` | `managers/scheduler.py:4433-4442` |
| 3 | 蓝 | radix | 名额 4、FCFS 不动、建账本（`total_offset=0`）——这时树还没被劈开：N_A 10 个 + N_A_out 7 个，可逐出 17；匹配不在排序时做，而是在候选循环里、轮到哪个请求准入之前才做（`managers/scheduler.py:5631`）。B 匹配：根下按 16141 找到 N_A（10 个 token），上限 9；倍增窗口比较 `[0,1) [1,3) [3,7)` 都相同，`[7,9)` 的 `[315, 9625]` 对 `[315, 6323]` 不同 → 二分到 **8**；8 < 10 → **分裂**：新父节点 **N_shared[1–8]**，原节点缩成 **N_A_tail[9,10]**（`France is`），它下面仍挂着 N_A_out。`B.prefix_len=8`，`last_node=N_shared` | `mem_cache/unified_cache/unified_tree_core.py:1095-1102` |
| 4 | 蓝 | admit / lru | B 先算要价（锁外，`managers/scheduler_components/prefill_admission.py:1301`）：10 − 8 + 8 + 1 + 0 = **11**；再进临时锁（`:1312`）锁住 N_shared（lock_ref 0→1，**账在这里挪**：可逐出 17 → 9、protected 0 → 8；锁住的不算可逐出）——锁只影响余额那一半，要价不变；余额在锁里算 = 空 15 + 可逐出 9 − 0 = **24**；11 < 24 → 准入。提交在临时锁里面做：`B.lock = lock(N_shared)`（1→2），退出临时锁（2→1）——这一步结束时 lock_ref 1，evictable 9 / protected 8（完整次序见 7.4）；`total_offset = 0 + (2+1) + 8 = 11`，`current_offset = 3` | `mem_cache/prefill_budget.py:245-258` |
| 5 | 蓝 | radix / admit | C 匹配（B 提交之后才轮到 C）：N_shared 8 个全中，下一个 token 15344 不在孩子里 → 停，**不分裂**，`prefix_len=8`；先算要价 **11**，再进临时锁、在锁里算余额 15 + 9 − 11 = **13**；11 < 13 → 准入。临时锁 1→2、提交 2→3、退出临时锁 3→2（都不是 0→1，不挪账，可逐出仍 9）——这一步结束时 **lock_ref 2**；`total_offset=22 / current_offset=6`；队列空，停 | `managers/scheduler_components/prefill_admission.py:1662-1672` |
| 6 | 蓝 | batch→kv | `prepare_for_extend` 两条：要算的 id 拍平成 `[6323, 374, 15344, 374]`，`prefix_lens=[8,8]`、`extend_lens=[2,2]`、`seq_lens=[10,10]`；行从尾部弹两个 → **B 行 3、C 行 4**；一次拿 4 个槽 → **18, 19, 20, 21**；写表：行 3 = `[1..8, 18, 19]`、行 4 = `[1..8, 20, 21]`——**前 8 格抄树上的槽号，不复制 K/V** | `mem_cache/allocation.py:609-622` |
| 7 | 蓝（发起）→GPU·forward | worker / qwen3 / sampler | 发射 BC·P：`positions=[8,9,8,9]`；4 个 token 正好是最小的桶 4，走分段图【推断】；FA3：`cu_seqlens_q=[0,2,4]` 而 `cache_seqlens=[10,10]`——每条 2 个查询读 10 个键，**前 8 个键在 A 当年写的槽 1–8 里**；只写 4 个新槽 18–21；取每条最后一个 token 位（第 1、3 个）的 logits → argmax → `[26194, 21718]` → `buf[3]`、`buf[4]` | `layers/attention/flashattention_backend.py:1669-1674` |
| 8 | 蓝（发起）→GPU·forward | loop / batch / worker | **轮 B2**：BC·P 并入（运行批空 → 运行批就是 BC·P 这个对象）；两人都 `0+1 < 8`；`check_decode_mem` 要 2、空 11，够；B 拿槽 22、C 拿 23，`seq_lens=[11,11]`；发射 BC·D1：从 `buf[[3,4]]` 取输入，回放 **批大小 2 的 decode 图**（表里正好有 2，不补） | `model_executor/runner/decode_cuda_graph_runner.py:1801-1805` |
| 9 | 蓝 | result / radix | 处理 BC·P：B=[26194]、C=[21718]，不发；先 checkpoint B 再 checkpoint C：在 N_shared 下各建新叶 **N_B[18,19]**、**N_C[20,21]**；锁从 N_shared 换到新叶：每条先解旧锁（N_shared 2→1）、再锁新叶（新叶 0→1、N_shared 1→2），结束时 N_B、N_C 各 1，N_shared 仍 2；evictable 9 / protected 12 | `mem_cache/unified_radix_cache.py:2060-2075` |
| 10 | 蓝 | loop / kv | **轮 B3–B6**：每轮一次批大小 2 的 decode；槽从 `free_pages` 头部成对拿走：24/25、26/27、28/29、30/31；空槽 9 → 7 → 5 → 3 → **1**（只剩 [32]） | `mem_cache/allocator/token.py:56-63` |
| 11 | 蓝 | lru / kv | **轮 B7**：`check_decode_mem` 要 2、空 1 → 找树要：可逐出的叶子只有 **N_A_out**（N_A_tail 下面还挂着它、不是叶子；N_shared、N_B、N_C 被锁）→ 小顶堆 `[N_A_out]` → 弹出、删掉 → 槽 11–17 **拼到 `free_pages` 尾部**（默认 `need_sort=False`，本演示里如此）→ `[32, 11, …, 17]`，空 8 ≥ 2 → 这一趟停；N_A_tail 变成无锁叶子（进可逐出集合，但没进堆）；evictable 9 → 2。然后 B 拿 **32**、C 拿 **11**（A 的位置 10 用过的槽），发射 BC·D6。此刻 GPU 多半还在跑 BC·D5。（再说一次：这次逐出只因为池子是假设的 32 槽） | `mem_cache/unified_cache/components/full.py:192-200` |
| 12 | 蓝 | loop / result | **轮 B8**：B 拿 12、C 拿 13，发射 BC·D7（最后一次前向）。**轮 B9**：B、C 都有 1 步在途且 `7+1 ≥ 8` → 同时剔除，运行批空，不发射；处理 BC·D7：B 得 6323、C 得 15344，各凑满 8 个 → 两人都 `FINISH_LENGTH(8)`（这一步跨两轮，建议外层拆成两步） | `managers/scheduler.py:5998-6002` |
| 13 | 蓝 | result→zmq / radix | **先发**：一次 `stream_output([B, C])`，一个累加器里各 `accept` 一次 → **一包两条**推进出 token 管。**后放**：release B、release C：各把 17 个 token 插树，7 个输出建新叶 **N_B_out**、**N_C_out**；全部解锁（锁的逐次变化见 8.5）；没有槽回池；行 3、4 还回。最终树里 28 个 token 全可逐出，空槽 `[14,15,16,17]` | `managers/scheduler_components/output_streamer.py:310-318` |
| 14 | 绿→橙 | detok→tok_mgr→engine | 绿色小人一次 `batch_decode` 两条 → `" Tokyo. Tokyo is the capital of Japan"`、`" Rome. Rome is the capital of Italy"`，一包两条推回；`handle_loop` 处理两条、两个铃铛在循环末尾一起响；两个 Task 各取结果 → `gather` 返回 `[outB, outC]` → `generate()` 返回列表。同时蓝色小人在轮 B10 空转、ratio 重置 0.7（这一步三个小人都在动，建议外层拆成两步） | `managers/tokenizer_manager.py:3613-3616` |

---

## 7. 全局示例数据（所有场景共用；用不到的可以不提，但不许改）

### 7.1 配置

| 项 | 值 | 性质 |
|---|---|---|
| 调用方式 | `sglang.Engine(model_path="Qwen/Qwen3-0.6B")`，离线、纯文本、不套聊天模板 | 演示选择 |
| GPU | 一张 H100 80GB（CUDA ≥ 12.3） | 【假设】 |
| `tp_size` | 1 | 【默认】（`arg_groups/fields/parallel.py:50-56`） |
| 注意力后端 | `fa3` | 【默认】H100 上（`arg_groups/overrides.py:1500-1514`） |
| `page_size` | 1（一个 token 一个槽） | 【默认】（`arg_groups/overrides.py:1810-1832`；后端约束先于默认值执行，`arg_groups/pipeline.py:299, 316`） |
| 调度策略 | `fcfs` | 【默认】（`arg_groups/fields/schedule.py:117-133`） |
| overlap 调度 | 开 | 【默认】（`arg_groups/fields/schedule.py:236-242`；`arg_groups/model_override_base.py:278-284`） |
| 前缀树 | 开；逐出策略 `lru` | 【默认】（`arg_groups/fields/memory.py:25-81`） |
| 前缀树核心 | 讲 Python 版 `UnifiedTreeCore` | 线上【默认】是 Rust 版（`environ.py:884`）；讲 Python 版是【假设】，口径见第 2 节 |
| `chunked_prefill_size` | 8192 | 【默认】H100（`arg_groups/memory_hook.py:142-146`） |
| `max_prefill_tokens` | 16384 | 【默认】（`arg_groups/fields/schedule.py:100-112`） |
| decode CUDA graph | 开，`max_bs=256`，录 36 个批大小 | 【默认】；在 4 行的【假设】下只录 [1, 2, 4]【假设下推断，未实跑】（`model_executor/runner/base_cuda_graph_runner.py:88-125`） |
| prefill CUDA graph | `breakable`（分段），58 个 token 桶 `[4,8,…,8192]` | 【默认】（`model_executor/cuda_graph_config.py:119-124`；`arg_groups/cuda_graph_hook.py:580-597`）【本机验证：桶表】 |
| `enable_mixed_chunk` | False（prefill 和 decode 不混批） | 【默认】 |
| `schedule_conservativeness` | 1.0 → `new_token_ratio` 初值 0.7、下限 0.098、每个 decode 轮减 0.0010033、空转时重置 | 【默认】（`managers/scheduler_components/new_token_ratio_tracker.py:20-38`；`environ.py:753-755`；`managers/scheduler.py:6082, 6967`） |
| `SGLANG_FORCE_STREAM_INTERVAL` | 50（非流式请求每 50 个 token 发一次 + 结束时发一次） | 【默认】（`environ.py:792`） |
| `stream_interval` | 1（只对 stream=True 起作用） | 【默认】（`arg_groups/fields/serving.py:280-283`） |
| `sleep_on_idle` | False（Scheduler 空闲时忙轮询） | 【默认】（`arg_groups/fields/device.py:74`） |
| `SGLANG_USE_PICKLE_IPC` | True | 【默认】（`environ.py:448`） |
| `tokenizer_worker_num / detokenizer_worker_num` | 1 / 1 | 【默认】（`arg_groups/fields/serving.py:59-66`） |
| `watchdog_timeout` | 300 s | 【默认】 |
| **KV 池** `max_total_tokens` | **32**：`free_pages=[1..32]`，槽 0 占位 | 【假设】（真实 H100 上是几十万个槽【推断】，这条时间线在真实配置下一次逐出都不会有） |
| **`max_running_requests`** | **4**：`req_to_token` 5 行，行 0 占位，可用行 1–4 | 【假设】 |
| 由假设推出 | `max_req_len = min(context_len, 32) = 32`；`max_req_input_len = 32 − 1 − 5 = 26`（`managers/utils.py:379-388`） | 【假设下推断：照公式算，32 槽的引擎没跑过】 |
| 采样参数 | `{"temperature": 0, "max_new_tokens": 8}`；建对象时改写成 `temperature=1.0, top_k=1`（`sampling/sampling_params.py:328-331`） | 【演示参数】 |
| `stream` | False（外层课程） | 【默认】；detok 内部场景用 True【演示参数】 |
| rid | "A"、["B", "C"] | 【演示参数】（不传是 32 位 uuid hex，`managers/io_struct.py:692-695`） |
| B、C 的调用 | `generate(input_ids=[B_ids, C_ids], rid=["B","C"])`，一条批消息，同一轮到达、B 在前 | 【演示参数】 |
| token id | 用本机 Qwen3-VL-2B 的 `tokenizer.json`（tokenizers 0.21.1）算 | 【假设：与 Qwen3-0.6B 的文本词表逐 id 一致】 |

**模型尺寸（Qwen3-0.6B）**【外部：HF config.json】：28 层；hidden 1024；Q 头 16、KV 头 8、head_dim 128；MLP 中间 3072；词表 151936；`tie_word_embeddings=true`；bf16。
一层里的形状（批里 2 个 token 时）：qkv `(2, 4096)` = q 2048 + k 1024 + v 1024；o_proj `(2, 2048) → (2, 1024)`；gate_up `(2, 6144)` → `(2, 3072)` → down `(2, 1024)`。

### 7.2 三个请求

| 请求 | 文字 | prompt token（10 个，位置 0–9） |
|---|---|---|
| A | `Answer in one word. The capital of France is` | 16141, 304, 825, 3409, 13, 576, 6722, 315, **9625**, 374 |
| B | `Answer in one word. The capital of Japan is` | 16141, 304, 825, 3409, 13, 576, 6722, 315, **6323**, 374 |
| C | `Answer in one word. The capital of Italy is` | 16141, 304, 825, 3409, 13, 576, 6722, 315, **15344**, 374 |

前 8 个 token（位置 0–7，`Answer in one word. The capital of`）三者相同，在位置 8 分叉。【本机验证：分词】

### 7.3 输出 token【假设：真实模型没跑过；id 与文字已用分词器核对】【本机验证：`r1_detok_timeline.py`】

三条都按长度结束（`max_new_tokens=8`），表里没有 EOS（`<|im_end|>`=151645 / `<|endoftext|>`=151643）。下文 a1…a8、b1…b8、c1…c8 指这些 id（**从 1 数**，"第几个输出"）。

| k | A id | A 片段 | B id | B 片段 | C id | C 片段 |
|---|---|---|---|---|---|---|
| 1 | 12095 | ` Paris` | 26194 | ` Tokyo` | 21718 | ` Rome` |
| 2 | 25521 | ` �`（` ✨` 的前半） | 13 | `.` | 13 | `.` |
| 3 | 101 | `�`（后半；与上一个拼成 ` ✨`） | 26194 | ` Tokyo` | 21718 | ` Rome` |
| 4 | 374 | ` is` | 374 | ` is` | 374 | ` is` |
| 5 | 279 | ` the` | 279 | ` the` | 279 | ` the` |
| 6 | 1290 | ` right` | 6722 | ` capital` | 6722 | ` capital` |
| 7 | 4226 | ` answer` | 315 | ` of` | 315 | ` of` |
| 8 | 13 | `.` | 6323 | ` Japan` | 15344 | ` Italy` |

**这些输出是【假设】**：prompt 写着"Answer in one word"，而假设的输出有 8 个 token、A 的还带一个 ✨——这是为了演示"按长度结束"和"半个 UTF-8 字符"而设的，
不是 Qwen3-0.6B 真跑出来的。凡画出输出文字的场景都要带"假设"标记。

整句：A = ` Paris ✨ is the right answer.`（29 个字符）；B = ` Tokyo. Tokyo is the capital of Japan`（37）；C = ` Rome. Rome is the capital of Italy`（35）。
**每条请求的第 8 个输出 token 从没被前向过、没有 K/V**：每条在树里留 10 + 7 = 17 个 token（位置 0–16）。

### 7.4 能手算的小例子

**预算**（`managers/scheduler_components/prefill_admission.py:1482-1488`；`mem_cache/prefill_budget.py:245-258, 350-353, 429-436`）
- 要价 `total_tokens = len(fill_ids) − prefix_len + max_new + 每请求开销 page_size(1) + 槽位预留(0)`；`max_new = min(8 − 已出, 4096)`。
- 余额 `remaining_total = 空槽 + 可逐出 − total_offset`；**严格小于**才准入。次序：先在锁外算要价（`managers/scheduler_components/prefill_admission.py:1301`），再把候选自己命中的路径临时锁住（`:1312`），在锁里算余额——临时锁只影响余额（被锁的不算可逐出），不影响要价；已提交请求的路径被 `req.lock` 锁住。匹配本身在候选循环里、每个请求准入之前才做（`managers/scheduler.py:5631`），所以轮 B1 建账本时树还没劈开（N_A 10 个 + N_A_out 7 个，可逐出 17）。
- 提交记账：`immediate = extend + page_size + 0`；`total_offset += immediate + max_new`；`current_offset += immediate`。
- 轮 A1：A 要价 10 − 0 + 8 + 1 + 0 = 19；余额 32 + 0 − 0 = 32 → 准入；记账 19 / 11，余额剩 13 / 21。
- 轮 B1：空 32 − 17 = 15；B 匹配（这时才分裂）、算完要价后临时锁住 N_shared 的 8 → 可逐出 17 − 8 = 9。B 要价 10 − 8 + 8 + 1 + 0 = 11 < 15 + 9 − 0 = 24 → 准入；记账 0 + 3 + 8 = 11 / 3。
  C 要价 11 < 15 + 9 − 11 = 13 → 准入；记账 22 / 6，余额剩 2 / 18。
- **N_shared 的 lock_ref 真实次序**（要价在锁外先算、再进临时锁，提交在临时锁 `with` 里面做：`managers/scheduler_components/prefill_admission.py:1301, 1312, 1472`；
  临时锁进锁出解 `:1131-1145`；提交的 `req.lock = lock(...)` 在 `:1667`；只有 0→1 才挪账 `mem_cache/unified_cache/components/full.py:314-319`）：
  B：临时锁 0→1（**账在这里挪**：evictable 17→9、protected 0→8）→ 提交 1→2 → 退出临时锁 2→1；
  C：临时锁 1→2 → 提交 2→3 → 退出临时锁 3→2（都不挪账）。每一步结束时的值是 1、2，与 7.5 相同；中间会出现瞬时的 3。
- 边界：C 的余额 = 池子 − 19，要价 11 严格小于 → **池子 ≥ 31 才同批**；30 槽时 11 < 11 不成立，C 被拒。
- 【假设：池子只有 24 槽】（admit 场景的对照步，不是时间线）：空 7；B 余额 7 + 9 = 16 → 准入；C 余额 16 − 11 = **5** → 11 < 5 不成立 → 拒（NO_TOKEN），
  不是因为 C 这一轮要的 2 个新槽不够，而是账本已经替 B 预留了 11（2 个新槽 + 1 页余量 + 将来的 8 个输出）。
  下一轮（24 槽的 B2）C 还会再试一次：运行批被换成 B 的 prefill 批这个新对象，`batch_is_full` 是 False；这时 B 在跑，建账本时替它预留
  `(8 − 0) × new_token_ratio 0.7 = 5.6`（`prefill_admission.py:324-330, 406-416`），余额 = 空 5 + 可逐出 9 − 5.6 = **8.4**，11 < 8.4 不成立 → 再拒，
  并把 `batch_is_full` 置真（`managers/scheduler.py:5669-5671`）；此后每轮 prefill 一开头就返回（`managers/scheduler.py:5364-5367`），直到 B 结束被剔出运行批。
  **这是全书唯一真用到 new_token_ratio 的地方。**【本机验证：算式 `r2_budget.py --with-24`】

**槽与行的分配顺序**（`mem_cache/memory_pool.py:580-595`；`mem_cache/allocator/token.py:56-75`）
- 行从 `free_slots` **尾部**弹、还到尾部：A 拿 4；A 还回后又是 `[1,2,3,4]`；B、C 一次弹两个 `[3,4]`，按顺序 B=3、C=4。
- 槽从 `free_pages` **头部**拿、还到**尾部**（默认 `need_sort=False`，即不跑 PD 分离时；本演示里如此——`mem_cache/kv_cache_configurator.py:3496`、`mem_cache/allocator/token.py:70-73`）：A 拿 1–10、11–17；B、C 拿 18–21、22…31；轮 B7 时只剩 `[32]`，逐出还回的 11–17 拼到尾部 → `[32, 11, …, 17]` → B 拿 32、C 拿 11。

**两级寻址**：第 l 层要 B 位置 5 的 K → `req_to_token[3, 5] = 6` → `k_buffer[l][6]`（A·P 写的）；B 位置 9 → 槽 19（BC·P 写的）；C 位置 15 → 槽 11（BC·D6 写的，那个槽之前装的是 A 位置 10）。

**new_token_ratio**：`(0.7 − 0.098) / 600 = 0.0010033`；A2 后 0.698997，A3 0.697993，A4 0.696990，A5 0.695987，A6 0.694983，A7 0.693980，A8 0.692977；A9 剔空后提前返回、不衰减；A10 空转重置 0.7。B2–B8 同样的数。**本时间线里 ratio 没影响任何一个数**：账本只在 A1、B1 建，那两轮 ratio 0.7 传进去了，但运行批是空的、没东西可乘
（`managers/scheduler_components/prefill_admission.py:324-330`）；其余各轮等待队列空，prefill 一开头就返回、不建账本（`managers/scheduler.py:5364-5367`）。
24 槽对照里 B2 会真用到一次：8 × 0.7 = 5.6（见上）。

### 7.5 逐轮时间线（全程唯一的一张表）

读法：表里每一横排是**这一轮结束时**的样子；但 **GPU 列 = 这一轮排进 forward 轨道的活最终会算出什么，不保证本轮内算完**。
一轮里的先后：收请求 → 排（准入 / 分配 / 逐出都在这里）→ 发射 → 处理上一步的结果（checkpoint / release 在这里）。
树形写法见开头"树节点的名字"。槽号、行号、树形、lock_ref、evictable / protected【本机验证：`r3_out_same32.txt`；`dc1_final_state.py` 按真实调度顺序独立重放，逐项相同】；
预算：算式【本机验证：`r2_budget.py`】，空槽 15 / 可逐出 9 这两个输入来自真树（`dc1_final_state.py`）；
轮次【推断：研究员与两名核查员各自独立读源码推出，结果一致】；前向的输入输出见 7.6。

| 轮 | CPU 排了什么、发射了什么 | CPU 处理了谁的结果 | GPU forward 轨道（写 FutureMap） | 等待队列 / 运行批 / 在途 | req_to_token | 空闲槽 | 树（节点[槽]:lock_ref） | evictable / protected | 预算 | 发给 Detokenizer |
|---|---|---|---|---|---|---|---|---|---|---|
| 开机后 | 空转 | — | — | [] / [] / [] | 空闲行 [1,2,3,4] | [1..32]（32） | 根:1 | 0 / 0 | — | — |
| **A1** | 收 A → 等待 [A]；匹配命中 0；准入；行 4、槽 1–10；发射 **A·P** | 无（last_batch 为空） | A·P：位置 0–9，写槽 1–10 → a1=12095 → buf[4] | [] / []（A·P 自成一批）/ [A·P] | 行 4 = [1..10]；空闲行 [1,2,3] | [11..32]（22） | 根:1（A 锁在根上，不动账） | 0 / 0 | A 要价 19 < 32；剩 13 / 21 | — |
| **A2** | A·P 并入运行批；不剔；槽 11，seq_lens [11]；发射 **A·D1** | A·P → output_ids [12095]；不发；**checkpoint A** | A·D1：输入 buf[4]=12095，位置 10，写槽 11 → 25521 → buf[4] | [] / [A] / [A·D1] | 行 4 = [1..11] | [12..32]（21） | 根 → N_A[1–10]:1 | 0 / 10 | — | — |
| A3 | 槽 12，[12]；发射 A·D2 | A·D1 → 2 个 | 输入 25521，位置 11 → 101 | [] / [A] / [A·D2] | 行 4 = [1..12] | [13..32]（20） | 同上 | 0 / 10 | — | — |
| A4 | 槽 13，[13]；发射 A·D3 | A·D2 → 3 个 | 输入 101，位置 12 → 374 | 同上，在途 [A·D3] | [1..13] | [14..32]（19） | 同上 | 0 / 10 | — | — |
| A5 | 槽 14，[14]；发射 A·D4 | A·D3 → 4 个 | 输入 374，位置 13 → 279 | 在途 [A·D4] | [1..14] | [15..32]（18） | 同上 | 0 / 10 | — | — |
| A6 | 槽 15，[15]；发射 A·D5 | A·D4 → 5 个 | 输入 279，位置 14 → 1290 | 在途 [A·D5] | [1..15] | [16..32]（17） | 同上 | 0 / 10 | — | — |
| A7 | 槽 16，[16]；发射 A·D6 | A·D5 → 6 个 | 输入 1290，位置 15 → 4226 | 在途 [A·D6] | [1..16] | [17..32]（16） | 同上 | 0 / 10 | — | — |
| A8 | `6+1 < 8` 不剔；槽 17，[17]；发射 **A·D7**（最后一次前向） | A·D6 → 7 个 | 输入 4226，位置 16 → 13 → buf[4]=13 | 在途 [A·D7] | 行 4 = [1..17] | [18..32]（15） | 同上 | 0 / 10 | — | — |
| **A9** | `7+1 ≥ 8` → **剔除 A**，运行批空，不发射 | A·D7 → 8 个 → FINISH_LENGTH；**先发、后放**（release A） | 空闲 | [] / [] / [] | 行 4 还回；空闲行 [1,2,3,4] | [18..32]（15，一个没还） | 根 → N_A[1–10]:0 → N_A_out[11–17]:0（叶；N_A_out 比 N_A 旧） | 17 / 0 | — | **包 1**：1 条 A，8 个 id，带 header `[576,6722,315,9625,374]`，`length` |
| A10 | 没批、没上一步 → `on_idle`，ratio 重置 0.7 | — | — | [] / [] / [] | 同上 | 同上 | 同上 | 17 / 0 | — | （绿：解码、回文本；橙：`generate` 返回） |
| （之间） | 空转若干轮，不编号 | — | — | — | — | — | — | — | — | — |
| **B1** | 收 1 条批消息 → 等待 [B, C]；B 匹配（**在 8 处分裂**）、准入；C 匹配、准入；行 3、4；槽 18–21；发射 **BC·P** | 无 | BC·P：B、C 位置 8、9，写槽 18–21 → [b1=26194, c1=21718] → buf[3]、buf[4] | [] / []（BC·P 自成一批）/ [BC·P] | 行 3 = [1..8, 18, 19]；行 4 = [1..8, 20, 21]；空闲行 [1,2] | [22..32]（11） | 根 → N_shared[1–8]:2 → N_A_tail[9,10]:0 → N_A_out[11–17]:0（叶） | 9 / 8 | B 要价 11 < 24；C 要价 11 < 13；剩 2 / 18 | — |
| **B2** | BC·P 并入；不剔；槽 22、23，[11,11]；发射 **BC·D1** | BC·P → B [26194]、C [21718]；**checkpoint B、C** | BC·D1：输入 buf[[3,4]]，位置 [10,10] → [13, 13] | [] / [B, C] / [BC·D1] | 行 3 + 22；行 4 + 23 | [24..32]（9） | N_shared[1–8]:2 → {N_A_tail[9,10]:0 → N_A_out:0；**N_B[18,19]:1**；**N_C[20,21]:1**} | 9 / 12 | — | — |
| B3 | 槽 24、25，[12,12]；发射 BC·D2 | BC·D1 → 各 2 个 | 输入 [13,13]，位置 11 → [26194, 21718] | 在途 [BC·D2] | 行 3 + 24；行 4 + 25 | [26..32]（7） | 同上 | 9 / 12 | — | — |
| B4 | 槽 26、27，[13,13]；发射 BC·D3 | BC·D2 → 各 3 个 | 输入 [26194,21718]，位置 12 → [374, 374] | 在途 [BC·D3] | + 26；+ 27 | [28..32]（5） | 同上 | 9 / 12 | — | — |
| B5 | 槽 28、29，[14,14]；发射 BC·D4 | BC·D3 → 各 4 个 | 输入 [374,374]，位置 13 → [279, 279] | 在途 [BC·D4] | + 28；+ 29 | [30..32]（3） | 同上 | 9 / 12 | — | — |
| B6 | 槽 30、31，[15,15]；发射 BC·D5 | BC·D4 → 各 5 个 | 输入 [279,279]，位置 14 → [6722, 6722] | 在途 [BC·D5] | + 30；+ 31 | [32]（1） | 同上 | 9 / 12 | — | — |
| **B7** | 要 2 有 1 → **逐出 N_A_out**（槽 11–17 拼到尾部 → [32, 11..17]）；B 拿 32、C 拿 11，[16,16]；发射 BC·D6 | BC·D5 → 各 6 个 | 输入 [6722,6722]，位置 15 → [315, 315] | 在途 [BC·D6] | 行 3 + 32；行 4 + 11 | [12..17]（6） | N_shared:2 → {N_A_tail[9,10]:0（叶）；N_B:1；N_C:1} | 2 / 12 | — | — |
| B8 | 槽 12、13，[17,17]；发射 **BC·D7**（最后一次前向） | BC·D6 → 各 7 个 | 输入 [315,315]，位置 16 → [6323, 15344] | 在途 [BC·D7] | 行 3 + 12；行 4 + 13 | [14..17]（4） | 同上 | 2 / 12 | — | — |
| **B9** | B、C `7+1 ≥ 8` → **同时剔除**，不发射 | BC·D7 → 各 8 个 → 两人 FINISH_LENGTH；**先发、后放**（release B、C） | 空闲 | [] / [] / [] | 行 3、4 还回；空闲行 [1,2,3,4] | [14..17]（4） | N_shared[1–8]:0 → {N_A_tail[9,10]:0；N_B[18,19]:0 → N_B_out[22,24,26,28,30,32,12]:0；N_C[20,21]:0 → N_C_out[23,25,27,29,31,11,13]:0} | 28 / 0 | — | **包 2**：2 条 B、C，各 8 个 id，各带 header，`length` |
| B10 | 空转，`on_idle`，ratio 重置 0.7 | — | — | [] / [] / [] | 同上 | 同上 | 同上 | 28 / 0 | — | （绿：两条一起解码；橙：返回 `[outB, outC]`） |

- B9 结束时 B 的行 3 = `[1..8, 18, 19, 22, 24, 26, 28, 30, 32, 12]`，C 的行 4 = `[1..8, 20, 21, 23, 25, 27, 29, 31, 11, 13]`（各 17 个，位置 0–16）。树里 28 个 token + 空闲 4 = 32。
- 最终各节点的访问先后（`last_access_time` 是进程级计数器，数值随实现和此前的调用次数变，只有先后有意义）：从旧到新
  N_A_tail < N_B_out < N_B < N_C_out < N_shared < N_C。下一次逐出会先挑 N_A_tail（最旧）。
- 同号不同主：行 4、FutureMap 格 4 先给 A、后给 C；槽 11 先装 A 的位置 10、后装 C 的位置 15。行号 / 格号只是空出来的位置，**C 并没有继承 A 的任何东西**。
- **全程没有任何请求被拒、没有退让、只逐出一次**（轮 B7）。Detokenizer 全程收 **2 包**。
- 名单：A1 后 `prefill_launched_reqs=[A]`；A2–A8 `running_reqs=[A]`、运行批 [A]；A9 剔除后运行批 [] 但 A 仍在 `running_reqs` 直到 release。B 阶段同理（B1 后 `prefill_launched_reqs=[B, C]`）。
- 匹配时刷新等待请求前缀（`planner._touch_waiting_prefixes`）只在第 0、32、64… 次有等待者的排序时做：轮 A1 是第 0 次（空树，树形不变，只走一格访问计数），轮 B1 是第 1 次 → 不做（`managers/schedule_policies/planner.py:370-385`）。

### 7.6 每次前向送给模型的批（ScheduleBatch / ForwardBatch / FA3 元数据）

| 前向 | 轮 | 跑法 | input_ids | positions | req_pool_indices | seq_lens | prefix / extend | out_cache_loc | page_table（读的槽） | cu_seqlens_q / cache_seqlens | 取 logits 的 token 位 | next_token_ids → FutureMap |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A·P | A1 | EXTEND；分段图，桶 12（补 2 个 token 位，注意力只算 10 个）【推断】 | A 的 10 个 id（pinned CPU → GPU） | [0..9] | [4] | [10] | [0] / [10] | [1..10] | 行 4：[1..10] | [0,10] / [10] | [9] | [12095] → buf[4] |
| A·D1 | A2 | DECODE；回放图 bs=1，不补 | buf[4] = 12095 | [10] | [4] | [11] | （旧值，decode 不用） | [11] | 行 4：[1..11] | [0,1] / [11] | 第 0 个 | [25521] |
| A·Dj（j=1…7） | A(j+1) | 同上 | a_j | [9+j] | [4] | [10+j] | — | [10+j] | 行 4：[1..10+j] | / [10+j] | 第 0 个 | a_{j+1} |
| A·D7 | A8 | 同上 | 4226 | [16] | [4] | [17] | — | [17] | 行 4：[1..17] | / [17] | 第 0 个 | [13] |
| BC·P | B1 | EXTEND；分段图，桶 4，不补【推断】 | [6323, 374, 15344, 374] | [8, 9, 8, 9] | [3, 4] | [10, 10] | [8, 8] / [2, 2] | [18, 19, 20, 21] | 行 3：[1..8, 18, 19]；行 4：[1..8, 20, 21] | [0,2,4] / [10,10] | [1, 3] | [26194, 21718] → buf[3]、buf[4] |
| BC·D1 | B2 | DECODE；回放图 bs=2，不补 | buf[[3,4]] = [26194, 21718] | [10, 10] | [3, 4] | [11, 11] | — | [22, 23] | 行 3：[1..8, 18, 19, 22]；行 4：[1..8, 20, 21, 23] | [0,1,2] / [11,11] | 第 0、1 个 | [13, 13] |
| BC·D2 | B3 | 同上 | [13, 13] | [11, 11] | [3, 4] | [12, 12] | — | [24, 25] | 各 12 格 | / [12,12] | | [26194, 21718] |
| BC·D3 | B4 | 同上 | [26194, 21718] | [12, 12] | | [13, 13] | — | [26, 27] | | / [13,13] | | [374, 374] |
| BC·D4 | B5 | 同上 | [374, 374] | [13, 13] | | [14, 14] | — | [28, 29] | | / [14,14] | | [279, 279] |
| BC·D5 | B6 | 同上 | [279, 279] | [14, 14] | | [15, 15] | — | [30, 31] | | / [15,15] | | [6722, 6722] |
| BC·D6 | B7（逐出之后） | 同上 | [6722, 6722] | [15, 15] | | [16, 16] | — | [32, 11] | | / [16,16] | | [315, 315] |
| BC·D7 | B8 | 同上 | [315, 315] | [16, 16] | | [17, 17] | — | [12, 13] | 行 3：17 格；行 4：17 格 | / [17,17] | | [6323, 15344] |

- `extend_num_tokens`：A·P 10，BC·P 4；`seq_lens_sum`：prefill 时 = `sum(seq_lens)`（A·P 10、BC·P 20），decode 时置 None、由 `ForwardBatch.init_new` 现算（`managers/schedule_batch.py:1777`）。
- `ForwardBatch` 的 `input_ids / req_pool_indices / seq_lens / out_cache_loc` 是**借用** ScheduleBatch 的同一个张量，不是拷贝（`model_executor/forward_batch_info.py:513`）。
- decode 时 `positions = clamp(seq_lens − 1, 0)`（`model_executor/forward_batch_info.py:1326-1328`）【本机验证：只跑了 torch 回落路径 `forward_native`】，CUDA 上优先走 JIT 内核 `clamp_position_cuda`（`kernels/ops/attention/clamp_position.py:29-37, 44`）【推断：同一公式】；prefill 时每条 `arange(prefix, prefix+extend)`，`extend_start_loc` = 前面各条 extend 的累加（`:2709-2723`）【本机验证：只跑了 torch 回落路径 `compute_position_torch`】，H100 + fa3 上走的是 triton 内核 `compute_position_triton`（`:2696-2701`）【推断：同一公式】。
- FutureMap 的 5 格（格 0–4）逐轮：A1 后 `[未初始化, 未初始化, 未初始化, 未初始化, 12095]`，A2 25521，A3 101，A4 374，A5 279，A6 1290，A7 4226，A8 13；B1 后格 3 = 26194、格 4 = 21718（**格 4 先给 A、后给 C 用**），之后格 3/格 4 依次为 13/13、26194/21718、374/374、279/279、6722/6722、315/315、6323/15344。未写的格子是未初始化的值（真实代码非 debug 下用 `torch.empty`，`managers/overlap_utils.py:358-364`），画的时候别画成 −1 或 0。`new_seq_lens_buf` 每步都写 `seq_lens + 1`（A·P 后格 4 = 11 … A·D7 后 18；BC·P 后格 3/4 = 11/11 … BC·D7 后 18/18——最后一格比实际长度 17 多 1，是"下一步的长度"），但本演示没有地方读。
【本机验证：`r2_futuremap.py` 跑了 A·P、A·D1、A·D2（只有格 4）；`dc1_tokens_futuremap.py` 用 SGLang 自己的 `FutureMap.publish / stash` + `resolve_forward_inputs` 补跑了全部 15 次前向，逐轮值与上面一致】
- 采样：贪心 → `all_greedy` → argmax，平局取下标小的（`kernels/ops/sampling/__init__.py:128-133`）【本机验证：平局规则】。

### 7.7 主进程与 Detokenizer 的数据

**主进程 `rid_to_state`**

| 时刻 | `rid_to_state` | `handle_loop` | 请求管 ① | 回文本管 ③ |
|---|---|---|---|---|
| 开机完 | `{}` | 不存在（`event_loop=None`） | 空 | 空 |
| 第 2 课第 2 步后 | `{"A": ReqState(out_list=[], finished=False, event=未响)}` | 已建，挂在 recv | 空 | 空 |
| 第 2 课第 4 步后 | 同上 | 同上 | [A 对象] | 空 |
| 轮 A1 收走后 | 同上 | 同上 | 空 | 空 |
| 第 3 课第 13 步后 | 同上 | 同上 | 空 | [`BatchStrOutput(rids=["A"], output_strs=[" Paris ✨ is the right answer."])`] |
| 第 3 课第 14 步后 | `{}`（已删；等待的协程手里还拿着这张单） | 回到 recv，循环停转 | 空 | 空 |
| 第 4 课第 1 步后 | `{"B": …, "C": …}` | 挂起中 | [`BatchTokenizedGenerateReqInput(batch=[B, C])`]（1 条） | 空 |
| 第 4 课结束 | `{}` | 回到 recv，循环停转 | 空 | 空 |

A 的返回值：
```
{"text": " Paris ✨ is the right answer.",
 "output_ids": [12095, 25521, 101, 374, 279, 1290, 4226, 13],
 "meta_info": {"id": "A", "finish_reason": {"type": "length", "length": 8, "ignored_stop": None},
               "prompt_tokens": 10, "completion_tokens": 8, "cached_tokens": 0, …}}
```
B、C 的 `text` 见 7.3，`cached_tokens` 各为 8【推断：`cached_tokens += prefix_len − already_computed`，`managers/schedule_batch.py:1076-1083`，未实跑】。

**Scheduler 侧"发不发"**（`managers/scheduler_components/output_streamer.py:587-618`）：A 的 `output_ids` 长度 1…7 时都"非流式、`len % 50 ≠ 0`、没结束" → 不发；长度 8、结束 → 发 8 个 id，`send_token_offset` 0 → 8，header 随这包发（只第一次为真，`managers/req.py:1270-1274`）。B、C 同理。

**Detokenizer 收的两包**（默认非流式）【本机验证：`r1_detok_timeline.py`】

| 包 | 条 | 新 id | header 的 `prompt_tail_ids` | 解码前 surr / read / sent | 发出的文字 | 状态表 |
|---|---|---|---|---|---|---|
| 1 | A | 8 个（a1…a8） | [576, 6722, 315, 9625, 374] | 0 / 5 / 0 | ` Paris ✨ is the right answer.`（sent → 29） | 建—用—删，包之间为空 |
| 2 | B | 8 个 | [576, 6722, 315, 6323, 374] | 0 / 5 / 0 | ` Tokyo. Tokyo is the capital of Japan`（sent → 37） | 同上 |
| 2 | C | 8 个 | [576, 6722, 315, 15344, 374] | 0 / 5 / 0 | ` Rome. Rome is the capital of Italy`（sent → 35） | 同上 |

两条同一包时一起 `batch_decode`，走"所有条标志相同"的快路径（`managers/detokenizer_manager.py:242-252`）。

**`stream=True`【演示参数】时的 A（只给 detok 内部场景用）**：8 包各 1 个 id。`decode_ids` 从 5 个起，每包 +1，第 8 包后 13 个。

| 包 | 新 id | 进来前 surr/read/sent | 参照段 → 文字 | 待读段 → 文字 | new_text | 分支 | 之后 surr/read/sent | decoded_text_len | 发出 | 主进程累计 |
|---|---|---|---|---|---|---|---|---|---|---|
| 1（带 header） | 12095 | 0/5/0 | [576,6722,315,9625,374] → ` The capital of France is` | + 12095 → `… is Paris` | ` Paris` | 干净：提交、推进 | 5/6/6 | 6 | ` Paris` | ` Paris` |
| 2 | 25521 | 5/6/6 | [12095] → ` Paris` | [12095,25521] → ` Paris �` | ` �` | 以 � 结尾：只发可打印前缀（截到最后一个空格）→ ` `；游标不动；sent = 6 + 1 | 5/6/7 | 6 | ` ` | ` Paris ` |
| 3 | 101 | 5/6/7 | [12095] → ` Paris` | [12095,25521,101] → ` Paris ✨` | ` ✨` | 干净：提交；欠账 `pending = 7 − 6 = 1`，只发 `new_text[1:]` | 6/8/8 | 8 | `✨` | ` Paris ✨` |
| 4 | 374 | 6/8/8 | [25521,101] → ` ✨` | + 374 → ` ✨ is` | ` is` | 干净 | 8/9/11 | 11 | ` is` | ` Paris ✨ is` |
| 5 | 279 | 8/9/11 | [374] | + 279 | ` the` | 干净 | 9/10/15 | 15 | ` the` | `… is the` |
| 6 | 1290 | 9/10/15 | [279] | + 1290 | ` right` | 干净 | 10/11/21 | 21 | ` right` | `… the right` |
| 7 | 4226 | 10/11/21 | [1290] | + 4226 | ` answer` | 干净 | 11/12/28 | 28 | ` answer` | `… right answer` |
| 8（`length`） | 13 | 11/12/28 | [4226] → ` answer` | + 13 → ` answer.` | `.` | **结束**：`已提交文字 + new_text` 整体修剪停止串（length 没有），发 `[28:]`；从表里删除 | 11/12/29 | 28 | `.` | ` Paris ✨ is the right answer.` |

---

## 8. 每个模块的内部场景该演什么

每个场景都按第 7 节的数据取数；循环演前两三轮，其余"照此类推"。【假设】步照 model-spec 画法：虚线边 + 横幅 + 标题以"假设："开头。

### 8.1 loop · 三条轨道上的时间线 + FutureMap 中转

- **讲哪件事**：overlap 到底重叠了什么；为什么下一步的输入不用回 CPU；按长度结束为什么不多跑一步。
- **用的数据**：7.5 的 A1–A10 各轮；7.6 的 FutureMap 逐轮值（A 在格 4）。
- **要画的变量**：三条轨道（schedule / forward / copy）上的方块 A·P、A·D1…A·D7；在途队列（**2 格**：每轮先 push 本步、后 pop 上一步，`managers/scheduler.py:2541, 2546-2548`，轮中有 2 项、轮末只剩 1 项）；`A.output_ids`（CPU）和 `buf[4]`（GPU）两条并排的带子，本演示下 CPU 那条落后一格；`A.inflight_steps` 计数；`seq_lens` 数字；`copy_done` 事件灯；FutureMap 5 格（格 0 灰）。
- **步骤骨架**
  1. 初始：等待 [A]，在途空，FutureMap 五格未初始化（`managers/scheduler.py:1551-1571`；`managers/overlap_utils.py:358-364`）
  2. A1：排 A·P（准入、分配，见 admit / batch / kv）（`managers/scheduler.py:5110`）
  3. A1：发射：forward 轨道先 `wait_stream(schedule_stream)`（`:6261`）
  4. A1：forward 轨道上 H2D 10 个 id、前向（worker 黑盒）、采样（`managers/overlap_utils.py:149-174`；`managers/scheduler.py:6290-6292`）
  5. A1：forward 轨道上 stash → `buf[4] = 12095`（`managers/scheduler.py:6314`；`managers/overlap_utils.py:850-880`）
  6. A1：copy 轨道等 forward 轨道后 D2H，记 `copy_done(A·P)`（`managers/scheduler.py:6650-6676`）
  7. A1：CPU 早已回来：push A·P 进在途；没有上一步可处理（`:2541-2554`）
  8. A2：A·P 并入运行批；不剔（0+1<8）；排 A·D1：槽 11、`seq_lens` 11（`:5082-5090, 5998, 6091`）
  9. A2：发射 A·D1：forward 轨道 gather `buf[[4]]` → [12095]，CPU 一直不知道这个数（`managers/overlap_utils.py:176-177`）
  10. A2：A·D1 stash `buf[4] = 25521`；push A·D1（在途 [A·P, A·D1]）
  11. A2：pop A·P，CPU 在 `copy_done(A·P)` 上等——GPU 此时 A·P 后面已排着 A·D1（`managers/scheduler.py:2497-2500, 2546-2548`；`managers/scheduler_components/batch_result_processor.py:445-446`）
  12. A2：`output_ids = [12095]`，checkpoint（交 radix），在途 [A·D1]
  13. A3–A8 快进：每轮"发射 A·D(k−1)、处理 A·D(k−2)"，两条带子同步前移（`managers/scheduler.py:2502-2556`）
  14. A8：发射 A·D7（最后一次前向）；处理 A·D6，`output_ids` 7 个
  15. A9：`_reqs_finishing_inflight`：在途 1 步、7+1 ≥ 8 → 剔除（`:5982-6002`；`managers/req.py:1117-1119`）
  16. A9：运行批空 → 不发射；forward 轨道出现空白
  17. A9：pop A·D7 → 第 8 个 token 13 → `FINISH_LENGTH`（`managers/req.py:1529-1535`）
  18. A9：先交 output_streamer，后 release（`managers/scheduler_components/request_retirer.py:212-225`）
  19. A10：没批、没上一步 → `on_idle`，ratio 重置（`managers/scheduler.py:2549-2551, 6967`）
  20. 对照卡：`event_loop_normal` 的同一段——排、跑、等、处理串行，轨道上每次前向之间都有空白（`:2455-2490`）
- **最值得讲**：① 本演示（纯文本、默认环境变量，`should_process_last_batch_early` 恒为 False，`managers/scheduler.py:2515-2519, 2558-2582`）下，`output_ids`（CPU）比 `buf[4]`（GPU）晚一步，但下一步要的正是 GPU 上那个数，所以 CPU 不用等；同一条 forward 轨道按顺序执行，保证先写后读【推断：同一 CUDA 流按序执行，外部】。② 第 8 个 token 从没被前向——调度器在排批前就知道"在途那一步会凑满 8 个"；只有 EOS / 停止串这类事先不知道的结束才会多发起一条 decode，那时它的 K/V 在释放时被丢掉、不进树（`mem_cache/common.py:514-529`），它的结果因请求已不在名单上被跳过（`managers/scheduler_components/batch_result_processor.py:1402-1405`）。③ `buf` 按**行号**存，不按批里的位置：行号在本演示里（没有退让）从拿到到还回都不变，批的成员和顺序会变；格 0 对应占位行，CUDA graph 补出来的那几条读写它无害（`managers/overlap_utils.py:338-339`）。
- 【假设】步：无（第 20 步是对照卡，不是假设）。

### 8.2 admit · 预算账本

- **讲哪件事**：一个请求能不能进这一批，看的是"把它跑完要多少"，不是"它现在要多少"；32 槽下 B、C 都进，换成 24 槽 C 就被拒。
- **用的数据**：7.4 的 A1、B1（B、C）三次定价；一步假设用 7.4 的"假设：池子只有 24 槽"。
- **要画的变量**：账本：`available`、`evictable`、被锁的格子（灰，带锁的次数——照真实次序画临时锁的 +1 / −1，会出现瞬时的 3）、`total_offset`、`current_offset`、`remaining_total`、`remaining_current`、`rem_chunk_tokens`、`new_token_ratio`；候选的要价条（extend + 1 + max_new 三段着色）；等待队列 [B, C]。
- **步骤骨架**
  1. A1：等待 [A]；名额 `min(4−0, 空行 4) = 4`（`managers/scheduler.py:5198-5224, 5383`）
  2. A1：FCFS：无优先级时排序不动（`managers/schedule_policies/rankers/cache_agnostic.py:20-41`）
  3. A1：建账本：ratio 0.7，`rem_chunk_tokens` 8192，没人在跑 → offset 0（`managers/scheduler_components/prefill_admission.py:273-332`）
  4. A1：A 匹配 prefix 0；要价 10 + 8 + 1 = 19（`:1482-1488`）
  5. A1：余额 32 + 0 − 0；19 < 32 → 准入；10 ≤ 8192 不切（`:1558-1592`；`mem_cache/prefill_budget.py:350-353`）
  6. A1：记账 19 / 11；余额剩 13 / 21 > 0，可以继续看下一个，但队列空了（`mem_cache/prefill_budget.py:429-436`；`prefill_admission.py:606-621`）
  7. B1：等待 [B, C]；A 已走，新账本 offset 0；空 15；这时树还没劈开（N_A 10 个 + N_A_out 7 个），17 个 token 全可逐出——匹配在下面的候选循环里、轮到每个请求时才做（`managers/scheduler.py:5631`）
  8. B1：B 匹配 prefix 8（N_A 在这里被劈开，交 radix）；**先在锁外算要价** 2 + 8 + 1 = 11（`prefill_admission.py:1301, 1477-1488`）
  9. B1：再进 `with self._lock_node(...)`：**临时锁**住它的 8 格，N_shared lock_ref 0→1，账在这里挪 → 可逐出 17 → 9（`prefill_admission.py:1310-1312, 1131-1145`；`mem_cache/unified_cache/components/full.py:314-318`）；锁只影响余额：在锁里算余额 15 + 9 − 0 = 24，11 < 24 → 准入（`mem_cache/prefill_budget.py:350-353`）
  10. B1：提交（仍在临时锁里面，`:1472`）：`req.lock = lock(N_shared)` 1→2；offset += 3 + 8 → 11 / 3（`prefill_admission.py:1662-1672`）；退出 `with`，临时锁解开 2→1——净结果：B 持有 1 把锁（`:1142`）
  11. B1：名额检查 1 < 4（`managers/scheduler.py:5584-5591`）
  12. B1：C 匹配同一节点；先算要价 11；再临时锁 1→2（不是 0→1，不挪账，可逐出仍 9）；余额 24 − 11 = 13 → 准入
  13. B1：提交 2→3；offset 22 / 6；余额剩 2 / 18；退出临时锁 3→2——净结果：B、C 各持 1 把，lock_ref 2；队列空，停
  14. B1：`can_run_list = [B, C]` → 交给 batch 组批（`managers/scheduler.py:5700-5771`）
  15. 【假设：池子只有 24 槽】同样的 B1，空槽只有 7 → B 的余额 16 → 准入；C 的余额 16 − 11 = 5 → 被拒（NO_TOKEN）（`prefill_admission.py:522-527`；`managers/scheduler.py:5667-5686`）。下一轮（B2）C 再试一次：运行批换成了新对象、`batch_is_full` 为 False；B 在跑，账本替它预留 8 × `new_token_ratio` 0.7 = 5.6（`prefill_admission.py:324-330, 406-416`），余额 5 + 9 − 5.6 = 8.4，11 < 8.4 不成立 → 再拒，`batch_is_full` 置真（`:1286-1288`），此后被它挡住（`managers/scheduler.py:5364-5367`），C 要等到 B 结束才进。**这是全书唯一让 `new_token_ratio` 真起作用的一拍**【本机验证：算式 `r2_budget.py --with-24`】
  16. 收尾卡：C 的余额 = 池子 − 19；严格小于 → 池子 ≥ 31 才进；30 槽时 11 < 11 不成立
- **最值得讲**：第 12–13 步对第 15 步——同一个 C、同样的要价 11，决定它进不进的是账本里已经替 B 预留的 11（2 个新槽 + 1 页余量 + 将来的 8 个输出），不是 C 这一轮要的 2 个新槽。第二点：B、C 命中同一节点，可逐出只扣一次——只有锁计数从 0 变 1 时才把那段从可逐出挪到受保护（`full.py:314-319`），所以 C 的余额是 24 − 11，不是 24 − 11 − 8。
- 【假设】步：第 15 步。

### 8.3 batch · ScheduleBatch 把请求拼成张量

- **讲哪件事**：prefill 批与 decode 批各有哪些张量、两条怎么拼、谁先放 CPU、decode 怎么"每轮换一份新张量"；filter / merge 只改批不还显存。
- **用的数据**：7.6 的 BC·P、BC·D1、BC·D6；A·P 作对照；7.5 的名单。
- **要画的变量**：`reqs`、`input_ids`（pinned CPU 区 / GPU 区两格）、`req_pool_indices`、`seq_lens`、`prefix_lens`、`extend_lens`、`out_cache_loc`、`extend_num_tokens`、`forward_mode`；在途快照（`copy()`）画成一个褪色的实色副本。
- **步骤骨架**
  1. `init_new([B, C])`：只装 reqs 和共享的池子引用，张量都空（`managers/schedule_batch.py:740-782`）
  2. `prepare_for_extend`：`forward_mode = EXTEND`（`:957`）
  3. 每条取要算的 id：`get_extend_ids()` = fill_ids[prefix_len:extend_end] → B [6323, 374]、C [15344, 374]（`:965`；`managers/req.py:1134-1137`）
  4. `extend_num_tokens = 2 + 2 = 4`（`:966`）
  5. `seq_lens=[10, 10]`、`prefix_lens=[8, 8]`、`extend_lens=[2, 2]`（`:967-970`）
  6. 两条的 id 拍平成一串 [6323, 374, 15344, 374] 进 pinned CPU，不上 GPU（`:981-984`）
  7. `seq_lens` 异步拷上 GPU，`seq_lens_cpu` 留一份（`:985-998`）
  8. 调 `alloc_for_extend`（交 kv）→ `req_pool_indices=[3, 4]`、`out_cache_loc=[18, 19, 20, 21]`；req_to_token 行 3、行 4 的前 8 格都写 N_shared 的槽 1–8（`:1023-1025`）
  9. 字段落定：`input_ids = None`（`:1178`；要算的 id 放在 `prefill_input_ids_cpu`，`:1179`）、`out_cache_loc`（`:1183`）、`seq_lens_sum=20`（`:1205`）
  10. forward 入口：pinned id 在 forward 轨道上 H2D 成 `input_ids`，同时 `prefill_input_ids_cpu` 清成 None（`managers/overlap_utils.py:149-174`，清空在 `:174`）；发射后再把 `input_ids` 置一次 None（下一步的输入走 FutureMap，`managers/scheduler.py:6325-6326`），在途队列里放 `copy()` 浅快照（`managers/schedule_batch.py:1999-2030`）
  11. B2：merge：运行批空 → 运行批**就是** BC·P 这个对象（`managers/scheduler.py:5086-5087`）；若运行批非空，`merge_batch` 拼接 `req_pool_indices / seq_lens`（`managers/schedule_batch.py:1932-1997`）
  12. `prepare_for_decode`：`forward_mode = DECODE`（`:1730`）
  13. `alloc_for_decode` → 两条各 1 槽 [22, 23]（`:1766`）
  14. `seq_lens = seq_lens + 1` → [11, 11]：新张量；已发射的 BC·P 那次前向借用的旧 [10, 10] 不受影响（ForwardBatch 借用同一个张量，`model_executor/forward_batch_info.py:513, 1140`；在途队列里的 `copy()` 快照只带 `seq_lens_cpu`，`managers/schedule_batch.py:2038`；调度器每次发射还把批的全部字段存一份记录、保留两轮，`batch_record_buf`，`managers/scheduler.py:6094-6106, 6152`，旧张量因此活到前向跑完）（`managers/schedule_batch.py:1771-1774`）
  15. `input_ids` 仍是 None，forward 入口 gather `buf[[3, 4]]` → [26194, 21718]（`managers/overlap_utils.py:176-177`）
  16. B7：先 `check_decode_mem` 要 2 槽（不够就找树要，交 lru）再 `prepare_for_decode`，拿到 [32, 11]（`managers/scheduler.py:6007, 6091`）
  17. B9：`filter_batch(reqs_to_exclude=[B, C])` → reqs 空，直接清空返回，不还任何槽（`managers/schedule_batch.py:1839-1866`）
  18. 对照卡：A 的 prefill 批只有一条、`prefix_lens=[0]`、`extend_lens=[10]`、`out_cache_loc=[1..10]`
- **最值得讲**：第 5 步——每条只送 2 个 token，但 `seq_lens` 是 10：前 8 个的 K/V 从两条共用的 N_shared 的槽读。第 14 步——`self.seq_lens = self.seq_lens + 1` 而不是 `+=`：在途的那一步还在 GPU 上读旧张量（`:1771-1772` 注释；仓库规则 `.claude/rules/schedule-batch-out-of-place-mutation.md`）。
- 【假设】步：无。

### 8.4 radix · 匹配、分裂、插入

- **讲哪件事**：B 的 key 怎么和 A 的 prompt 节点比到第 8 位分叉、节点怎么劈成两段（不复制 K/V）、C 怎么整段命中、B 的 prefill 之后怎么插成新叶。
- **用的数据**：7.5 的 A9 → B2 树形；`r3_out_radix.txt` 的每一次切片比较。
- **要画的变量**：`node`（当前节点指示器）、`key_offset`、`child_key`、`lo / hi / step`（窗口）、`prefix_len`、`value`（收集到的槽号段）、`best_match_node`；节点上的 key 格子与槽号格子。
- **步骤骨架**
  1. 起点：树 = 根 → N_A[1–10] → N_A_out[11–17]。B 的 key = 10 个 token，上限 `input_len − 1 = 9`（`managers/req.py:1246-1250`；`mem_cache/common.py:148-173`）
  2. `node = 根`，`key_offset = 0`，`child_key = key[0] = 16141`（`mem_cache/unified_cache/unified_tree_core.py:1050-1052`）
  3. 16141 在根的孩子里 → `child = N_A`（`:1088-1089`）
  4. `child.key.match_at(key, 0)`：`n = min(10, 9) = 9`（`mem_cache/radix_cache.py:246-248`）
  5. 窗口 `[0,1)`：[16141] 对 [16141] 相等（`:255-260`）
  6. 窗口 `[1,3)`：[304, 825] 相等，`step` 翻倍（`:269-270`）
  7. 窗口 `[3,7)`：[3409, 13, 576, 6722] 相等
  8. 窗口 `[7,9)`：[315, 9625] 对 [315, 6323] **不等** → 进二分（`:260-266`）
  9. 二分：`mid=8`，`[7,8)` = [315] 相等 → `lo=8`；`hi − lo = 1` 停 → 返回 8（`:261-268`）
  10. `full_kv_hit_length += 8`；8 < 10 → `_split_node(N_A, 8)`（`unified_tree_core.py:1095-1098`）
  11. 分裂：新建父节点 N_shared，key = 前 8 个，挂到根下；原节点 N_A 的 key 缩成 [9625, 374]，改名 N_A_tail，成为 N_shared 的孩子（`:1674-1704`）
  12. 槽号张量一分为二：N_shared = [1..8]，N_A_tail = [9, 10]；N_shared 继承原节点的 lock_ref（0）（`mem_cache/unified_cache/components/base.py:600-625`）
  13. 根的孩子 16141 改指 N_shared；N_A_tail 的访问计数记为新值（"后缀算刚访问"）（`unified_tree_core.py:1702-1744`）
  14. `value.append(N_shared 的槽)`，`best_match_node = N_shared`，`break`（`:1099-1102`）
  15. 收尾：路径 N_shared→根 打访问计数（比 N_A_tail 新），越往上每层减 0.00001；`prefix_len = 8`，`last_node = N_shared`（`:1191-1243`；`mem_cache/common.py:260-273`）
  16. C：从根找 16141 → N_shared，`match_at` 4 次窗口比较 8 个全中，`key_offset = 8`，`child_key = 15344` 不在 N_shared 的孩子里 → 循环结束，**不分裂**（`unified_tree_core.py:1104-1110`）
  17. （轮 B2，B 的 checkpoint）`begin_insert`：key = B 的 10 个 token，value = 行 3 的 `[1..8, 18, 19]`，`prev_prefix_len = 8`（`mem_cache/unified_radix_cache.py:1890-1983`）
  18. walk：根 → N_shared，重叠 8 = N_shared 的长度；重叠部分不小于 `prev_prefix_len`，没有重复槽要放（`unified_tree_core.py:1470-1578`）
  19. walk：N_shared 下 6323 不在孩子里 → 建叶子 N_B（key [6323, 374]，value [18, 19]），evictable +2（`:1592-1614, 1746-1776`）
  20. 换锁：解 N_shared 的锁、锁 N_B（路径 N_B→N_shared 各 +1）；`B.last_node = N_B`，`prefix_len = 10`（`mem_cache/unified_radix_cache.py:2055-2079`）。C 同理 → N_C[20, 21]
- **最值得讲**：① Python 核里"一位一位比"其实是**倍增窗口 + 二分**（一次切片比较顶多段 token）；标注一句：线上默认的 Rust 核是逐个比（`rust/sglang-radix-tree/src/node.rs:1038-1050`），预期结果相同（仓库有跨后端测试，我们没有逐条证明，见第 2 节）。② 分裂不复制 K/V，只把槽号张量切成两段。③ 匹配上限是 `input_len − 1`：哪怕整条 prompt 都在树里，也至少重算最后 1 个 token，好拿到下一个 token 的 logits。
- **标注（不编数据）**：插入时"释放重复的槽"在本数据里**不会发生**（B、C 都是先匹配再算，没算过树里已有的 token）。它发生在两个前缀相同的请求同批 prefill 时：后插的那个发现树里已有，就把自己算的那份槽还掉（`unified_tree_core.py:1543-1576`）。
- 【假设】步：无。

### 8.5 lru · 锁的路径计数 + LRU 逐出

- **讲哪件事**：锁是一条路径上的计数；evictable / protected 两本账只在 0↔1 时挪；逐出只挑无锁、没有带值孩子的叶子，按最久没用的先走，够了就停。
- **用的数据**：7.5 的 A9 → B9（锁用 B1–B2，逐出用 B7）；两步【假设】用 `r3_out_seq24.txt` 与 `r3_out_lru.txt`。
- **要画的变量**：每个节点头顶的 `lock_ref`、访问先后的名次；两个账本数字 `evictable / protected`；`evictable_device_leaves`（一圈高亮的叶子）；堆（按访问先后排的一列，最旧的在顶）；`free_pages` 一排。
- **步骤骨架**
  1. A9 后：全树无锁，evictable 17、protected 0（账来自建节点时，`mem_cache/unified_cache/unified_tree_core.py:1765-1767`）
  2. B1：B 在锁外算完要价后进临时锁（`managers/scheduler_components/prefill_admission.py:1301, 1312, 1131-1145`）：从 N_shared 往根走（根不加）；N_shared 0→1，账 evictable −8、protected +8 → 9 / 8（`mem_cache/unified_cache/components/full.py:309-321`）；提交 `req.lock`（`prefill_admission.py:1667`）1→2；退出临时锁 2→1。账只在第一下挪
  3. B1：C 同样三下：临时锁 1→2、提交 2→3、退出 3→2，账都不动（只有 0→1 才挪账，`full.py:314-319`）。这一步结束：lock_ref 2，9 / 8
  4. B2：checkpoint B：解 N_shared 的锁 2→1（账不动，`full.py:338-354`）；锁 N_B：N_B 0→1（+2 进 protected）、N_shared 1→2 → 9 / 10；checkpoint C 同理 → 9 / 12【本机验证：`r3_out_lru.txt` 第一部分】
  5. B2–B6：每轮拿 2 个槽，空 11 → 1，树不动
  6. B7：`check_decode_mem` 要 2，空 1 < 2 → `evict_for_alloc(需求 2)`（`managers/schedule_batch.py:1591-1611`；`mem_cache/allocator/base.py:316-320`）
  7. 缺口 = 2 − 1 = 1；配额 = max(1, 已逐出 0 + 全部可逐出 9) = 9（`mem_cache/unified_radix_cache.py:1035-1056, 1447-1486`）
  8. 建堆：可逐出叶子只有 N_A_out（N_A_tail 下面挂着它、不是叶子；N_shared、N_B、N_C 被锁）→ 堆 `[N_A_out]`（`full.py:192-200`；`mem_cache/evict_policy.py:17-19`）
  9. `next`：上一个被逐出的节点为空，不推父节点；弹堆顶 N_A_out（`full.py:202-227`）
  10. 删叶子：槽 [11..17] 进待释放；evictable 9 → 2（`unified_tree_core.py:2233-2256`；`full.py:153-175`）
  11. 从父节点 N_A_tail 上摘掉 → N_A_tail 无锁、无带值孩子 → 进 `evictable_device_leaves`（`unified_tree_core.py:2250-2252, 1806-1811`）
  12. 还槽：`free([11..17])` 拼到尾部 → `free_pages = [32, 11..17]`（`mem_cache/unified_radix_cache.py:1313-1318`；`mem_cache/allocator/token.py:65-75`；拼尾部只在默认 `need_sort=False`、不跑 PD 分离时成立，本演示里如此）
  13. 空 8 ≥ 需求 2 → **这一趟停**；N_A_tail 没进堆，堆随这一趟结束清空（`mem_cache/unified_radix_cache.py:1592-1593`；`full.py:229-232`）
  14. `alloc_for_decode` → B 拿 32、C 拿 11（`mem_cache/allocation.py:784-786`）
  15. 【假设：池子只有 24 槽、C 等 B 结束才进】C 的第 4 次 decode 时堆里同时有 N_A_tail 和 N_B_out（N_A_tail 更旧）→ 弹更旧的 N_A_tail，还 9、10【本机验证：`r3_out_seq24.txt`】
  16. 【假设：直接向树要 9 个槽（`evict(9)`），不经分配路径】这**不是时间线上的状态**：起点是"B、C checkpoint 之后、还没给 BC·D1 拿槽"（空闲 11，`free_pages=[22..32]`；真实一轮里先拿 22、23 才 checkpoint，所以这个状态在时间线里不存在）；而且真走分配路径（`evict_for_alloc` 需求 9）时空闲已 ≥ 9，一个都不会逐出。脚本里：弹 N_A_out（7 个）→ 下一次 `next` 先检查上一个被逐出节点的父节点 N_A_tail，它已成候选 → 推回堆 → 弹出（2 个）→ 够 9 停；`free_pages` 变成 `[22..32, 11..17, 9, 10]`（`full.py:208-219`）【本机验证：`r3_out_lru.txt` 第二部分】
  17. B9：先 release B：插入时解旧锁（N_B 1→0、N_shared 2→1）→ 锁新叶 N_B_out（N_B_out 0→1、N_B 0→1、N_shared 1→2）（`mem_cache/unified_radix_cache.py:2060-2075`）→ 整条解锁（N_B_out、N_B 1→0、N_shared 2→1）（`mem_cache/common.py:501-502`）；再 release C，同样三下：N_shared 1→0→1→0。每段停在 0 时进 evictable，最终 28 / 0（`full.py:338-354`）
- **最值得讲**：锁是"路径计数"不是标志位；账只在 0↔1 时挪；一趟逐出够了就停，所以刚变成叶子的父节点要等下一趟才进堆（32 槽的时间线里就没等到，N_A_tail 一直留到最后）。为什么 A 的输出先走、prompt 留下：A 结束时在 prompt 边界再插了一次，碰了 N_A（第 3 课第 11 步），它比 N_A_out 新。
- 【假设】步：第 15、16 步（裁决只点名了第 15 步；第 16 步是 R3 建议的"同一趟里父节点再入堆"演示，留不留请总负责人定）。

### 8.6 kv · 两级寻址 + 分配 / 归还顺序

- **讲哪件事**：一个 token 的 K/V 怎么从"位置"找到"槽"；行从尾拿、槽从头拿还到尾；同一个物理槽怎么被几条请求共享、又怎么先后属于不同请求。
- **用的数据**：7.5 的 B1、B2、B7、B8 各轮；7.4 的两级寻址例。
- **要画的变量**：`free_pages` 一排格子（头部亮起 = 下一个要被拿走）、`free_slots`（行号）、`req_to_token` 5 行（行 0 灰）× 17 列、`k_buffer[层]` 一列 33 个槽（槽 0 灰）、指示器 `row`、`pos`、`slot`。
- **步骤骨架**
  1. 开机：`free_pages=[1..32]`、`free_slots=[1,2,3,4]`；槽 0、行 0 灰着（占位）（`mem_cache/allocator/token.py:42-46`；`mem_cache/memory_pool.py:526-536`）
  2. A 结束后：`free_pages=[18..32]`，槽 1–17 都在树里
  3. B、C 准入后 `alloc_for_extend`：前缀槽号来自树 `collect_full_device_indices(N_shared)` = [1..8]（`mem_cache/allocation.py:379-400`；`mem_cache/unified_cache/unified_tree_core.py:1266-1282`）
  4. 拿行：`free_slots[-2:] = [3, 4]` → B=3、C=4（`mem_cache/memory_pool.py:580-587`）
  5. 拿槽：先 `make_room(4)`（空 15，够，不逐出），再 `alloc(4)` 取头部 [18, 19, 20, 21]（`mem_cache/static_kv_storage.py:278-288`；`mem_cache/allocator/token.py:56-63`）
  6. 写行 3：`[0:8] ← [1..8]`（抄前缀），`[8:10] ← [18, 19]`；写行 4：`[0:8] ← [1..8]`，`[8:10] ← [20, 21]`（`mem_cache/allocation.py:128-145`；GPU 上是同语义的 triton 内核 `:97-127`）
  7. `out_cache_loc = [18, 19, 20, 21]` 交给 worker：本步 B、C 位置 8、9 的 K/V 写进这 4 个槽
  8. 两级寻址读：第 l 层要 B 位置 5 的 K → `req_to_token[3, 5] = 6` → `k_buffer[l][6]`（A 当年算的那份）；B 位置 9 → 槽 19（FA3 的 `page_table = req_to_token[req_pool_indices, :max_seq_len]`，`layers/attention/flashattention_backend.py:1646-1648`）
  9. B2：`alloc(2)` → [22, 23]；写 `req_to_token[3, 10] = 22`、`req_to_token[4, 10] = 23`（`mem_cache/allocation.py:784-830`）
  10. B3–B6 同理：24/25、26/27、28/29、30/31；剩 [32]
  11. B7：空 [32] 不够 2 → 树逐出 N_A_out → `free([11..17])` 接在尾部 → `[32, 11, 12, …, 17]`（默认 `need_sort=False`，即不跑 PD 分离时；本演示里如此——`mem_cache/kv_cache_configurator.py:3496`、`mem_cache/allocator/token.py:70-73`）
  12. `alloc(2)` 取头部 → [32, 11]：B 拿 32，C 拿 A 曾经用过的 11；写 `req_to_token[3, 15] = 32`、`req_to_token[4, 15] = 11`
  13. B8：[12, 13] → 写到位置 16；剩 [14, 15, 16, 17]
  14. B9 release：B、C 各自 17 个槽全部进树（行被重写成树路径上的槽号，值不变，`mem_cache/unified_radix_cache.py:2055-2058`），`free_kv_row([17,17))` 为空 → 没有槽回池；行 3、行 4 回 `free_slots` 尾部（`mem_cache/common.py:496-511`）
  15. 对照：一条请求若不进树（`checkpoint=False`），`free_kv_row([protected, owned))` 会把它自己那段槽按行里的顺序还回去（`mem_cache/common.py:496-500`）
- **最值得讲**：行从**尾**拿，槽从**头**拿、还到**尾**（还到尾是默认 `need_sort=False` 下、本演示里的行为；PD 分离时还回的槽先存进 `release_pages`，头部不够拿时才合并排序，`mem_cache/allocator/token.py:55-56, 70-71`）；同一个物理槽在几条请求的行里同时出现（共享前缀 1–8），也会先后属于不同请求（槽 11：A 的位置 10 → C 的位置 15）；K/V 本身从不搬家，只有槽号被抄来抄去。
- 【假设】步：无（32 槽、4 行本身是全局【假设】，第 1 步的开场白里说一次）。

### 8.7 worker · 一次前向怎么选路（含采样）

- **讲哪件事**：调度器交来的一批变成 ForwardBatch 时算了什么；prefill 为什么也能用图（分段）；decode 为什么能回放录好的图、批大小对不上时怎么补、补出来的那条写到哪；最后 logits 怎么变成 token。
- **用的数据**：BC·P（4 个 token）算 positions；BC·D1（bs=2）→ 图 bs=2；一步【假设】的 bs=3。
- **要画的变量**：ScheduleBatch 六格 → ForwardBatch 格（箭头表示"借用同一张量"）；positions 带；批大小表一排刻度 + 指针（4 行假设下 [1, 2, 4]，【假设下推断，未实跑】）；静态缓冲 4 条（第 4 条灰）；`raw_bs` / `bs` 两个计数器；KV 池最左边的槽 0、req_to_token 最上面的行 0；每条一排 logits + argmax 指针。
- **步骤骨架**
  1. 接过 ScheduleBatch（BC·P）：`init_new` 不改它，只借（`model_executor/forward_batch_info.py:1058, 1134-1142`）
  2. EXTEND：`extend_prefix_lens=[8,8]`、`extend_seq_lens=[2,2]` 上 GPU，各留一份 CPU 镜像（`:1329-1352`）
  3. `compute_position`：每条 `arange(prefix, prefix+extend)` → [8,9] ‖ [8,9]（torch 版 `:2709-2720`【本机验证】；H100 + fa3 上走 triton 内核 `:2696-2701`【推断：同一公式】）
  4. `extend_start_loc = [0, 2]`：B 的 token 从第 0 个 token 位起、C 从第 2 个起（`:2721-2722`）
  5. `global_num_token_non_padded_cpu = 4`：记下真 token 有几个（`:1480-1504`）
  6. 选路：EXTEND 不是 decode 图模式；prefill 分段图 `can_run_graph`：4 ≤ 8192、桶 4、补齐 ≤ 2 倍 → 走分段图（`model_executor/model_runner.py:2485-2494`；`model_executor/runner/prefill_cuda_graph_runner.py:1663-1686`）【推断】
  7. 分段：线性层等按桶回放，每层注意力在断点处即时执行、只算真 token；嵌入与 logits 在图外（`layers/radix_attention.py:201-240, 260-310`）
  8. logits 只取每条最后一个位置：`cumsum([2,2]) − 1 = [1, 3]` → `[2, 151936]`（`layers/logits_processor.py:1155-1156`）
  9. 采样：`temperature=0` 早在主进程就被改成 `top_k=1`，这里不看温度，只看 `facts.all_greedy`（`sampling/sampling_batch_info.py:45-46, 69-82`）
  10. 贪心 → `sampler_argmax` → `[26194, 21718]`；不做 softmax、不除温度（`layers/sampler.py:200-208`）
  11. 交回 `next_token_ids`（GPU 张量）；loop 把它写进 `buf[3]`、`buf[4]`（`managers/tp_worker.py:843-847`；`managers/scheduler.py:6314`）
  12. 下一轮 BC·D1：`seq_lens=[11,11]` → `positions = seq_lens − 1 = [10,10]`（`model_executor/forward_batch_info.py:1326-1328`；torch 回落版【本机验证】，CUDA 上的 JIT 内核【推断：同一公式】）
  13. decode 图模式 + bs 2 ≤ max_bs → `can_run_graph` 为真（`model_executor/model_runner.py:2440-2444`；`model_executor/runner/decode_cuda_graph_runner.py:996-1018`）
  14. 在批大小表里找 ≥ 2 的最小 → 2，不补（`decode_cuda_graph_runner.py:1801`；`model_executor/runner/base_cuda_graph_runner.py:189-203`）
  15. `fill_from`：把 input_ids / positions / out_cache_loc / req_pool_indices / seq_lens 抄进静态缓冲（图只认固定地址）；图外把 `req_to_token` 行 3、4 的前 11 格抄进 FA3 静态 `page_table`，`cache_seqlens=[11,11]`（`decode_cuda_graph_runner.py:1814-1822`；普通 decode 回放在 `layers/attention/flashattention_backend.py:3895-3909` 调 `_set_decode_page_metadata`，函数本身 `:3711-3758`）
  16. `backend.replay`：整张图一次发射——嵌入 → 28 层 → norm → lm_head；输出只留前 raw_bs 条的 logits；图外 argmax → `[13, 13]`（`decode_cuda_graph_runner.py:2151, 2171-2175`）
  17. 【假设：这一轮有 3 个请求在跑】bs 3 → 表里 ≥ 3 的最小是 **4**，`raw_bs=3, bs=4`；补出的第 4 条：`req_pool_indices=0`、`out_cache_loc=0`、`positions=0`、`seq_lens=1`（FA3 的填充值）【推断：照源码读出——`r4_forward_pieces.py` 是用 `torch.cat` 手拼的数组，没调 SGLang 的 `fill_from`】；图照 4 条跑——第 4 条把一份垃圾 K/V 写进**槽 0**、读 `req_to_token[0, :1]` = 槽 0（行 0 的第 0 格是 0：这一格来自 SGLang 自己建的 `req_to_token`【本机验证】）；输出切回前 3 条，补的那条从未离开图（`decode_cuda_graph_runner.py:1801, 1814-1822`；`model_executor/cuda_graph_buffer_registry.py:667-713`；`flashattention_backend.py:4116-4118`）
  18. 对照卡：nano-vllm 给补的那条填槽号 −1、写 KV 的内核见到 −1 就返回；SGLang 让它真写，写到一个没人用的占位槽里
- **最值得讲**：补出来的那条为什么无害——SGLang 专门留了 req_to_token 的行 0 和 KV 池的槽 0 给它（`mem_cache/memory_pool.py:527-529` 注释"cuda-graph padded batches default req_pool_indices to 0, so dummy reads/writes land here harmlessly"）；采样参数表第 0 列、FutureMap 格 0 同理（`sampling/sampling_params_pool.py:131-133`；`managers/overlap_utils.py:338-339`）。第二点：贪心在源码里就是一次 argmax，平局取下标小的。
- 【假设】步：第 17 步（裁决：不为它造 token 数据）。

### 8.8 qwen3 · 一个 decode token 过一层（以 BC·D1 的 B 那一条为主角）

- **讲哪件事**：一层里数据怎么流；**K/V 写进哪个槽、注意力按哪张表读历史 K/V**；数学只给形状。
- **用的数据**：BC·D1（bs=2，B 是第 0 条、C 是第 1 条）；7.1 的形状；B 的 page_table（= req_to_token 行 3 的前 11 格）`[1..8, 18, 19, 22]`，C 的 `[1..8, 20, 21, 23]`；`out_cache_loc=[22, 23]`。
- **要画的变量**：q / k / v 三条带（形状标签）；`out_cache_loc` 指示器（指向 KV 池里的一个槽）；page_table 的 B 那一条 11 格、每格一根线连到 KV 池的槽；`cache_seqlens` 计数器；KV 池画成"槽 × (8 头 × 128)"的一叠，本层那一片高亮。
- **步骤骨架**
  1. 进层：hidden `(2, 1024)`，残差另带（`models/qwen3.py:666-690`；输入归一化与残差加法合在 `attn_boundary.prepare` 里，只需知道）
  2. `qkv_proj`：`(2, 1024)` → `(2, 4096)`（16×128 + 8×128 + 8×128）（`:372`）
  3. 切开：q `(2, 2048)`、k `(2, 1024)`、v `(2, 1024)`（`:373`）
  4. q、k 每个头各做一次 RMSNorm：H100 上一个 JIT 内核原地做完（`layers/qk_norm.py:100-121`；路由 `models/qwen3.py:424-435`）
  5. RoPE：按 positions [10, 10] 旋转 q、k（`layers/qk_norm.py:245`）
  6. 进 `RadixAttention`：k、v 变形成 `(2, 8, 128)`；decode 不在 prefill 图作用域 → 直接交后端（`layers/radix_attention.py:193-200, 256-258`）
  7. 后端分发：DECODE → `forward_decode`（`layers/attention/base_attn_backend.py:427-433`）
  8. **写**：`KVWriteLoc.loc = out_cache_loc = [22, 23]` → `k_buffer[层][22] = k[0]`、`v_buffer[层][22] = v[0]`；C 写 23（`layers/attention/flashattention_backend.py:2801-2811`；真正写 `k_buffer[层][loc]` 的是 `mem_cache/memory_pool.py:3481-3491` →（JIT 内核可用时）CUDA 上的 `store_cache` 内核 `:272-282`）
  9. 取元数据：`page_table` 的第 0 条 = `req_to_token[3, :11]`；`cache_seqlens[0] = 11`（回放前已填好：普通 decode 回放在 `flashattention_backend.py:3895-3909` 调 `_set_decode_page_metadata`，函数本身 `:3711-3758`）
  10. **读**：`flash_attn_with_kvcache(q (2,16,128), k_cache=k_buffer[层], v_cache, page_table, cache_seqlens=[11,11], causal)`（`flashattention_backend.py:3035-3047`）
  11. 两级寻址画出来：B 的位置 0–7 → 槽 1–8（A·P 写的）、位置 8、9 → 槽 18、19（BC·P 写的）、位置 10 → 槽 22（第 8 步刚写的）
  12. 16 个查询头、8 个 KV 头：每 2 个查询头共用 1 个 KV 头【外部：GQA 由 flash-attn 处理】→ 输出 `(2, 16, 128)` → `(2, 2048)`
  13. `o_proj`：`(2, 2048)` → `(2, 1024)`（`models/qwen3.py:533`）
  14. 注意力后归一化 + 残差（`:699-713`）
  15. MLP：`gate_up_proj` `(2, 6144)` → SiLU(gate)×up `(2, 3072)` → `down_proj` `(2, 1024)`（`models/qwen2.py:117-138`）
  16. 出层；28 层同样；最后 norm → lm_head（复用词嵌入）（`models/qwen3.py:716-719, 756-771, 814-815`）
- **最值得讲**：**两级寻址：位置 → 槽 → 那一层 `k_buffer` 里的那个槽**。B 的位置 0–7 和 A 的位置 0–7 指向同一批槽，所以 B 读到的就是 A 当时算的 K/V——这就是前缀复用在 GPU 上的全部含义，没有拷贝（`flashattention_backend.py:1646-1648` + `:3035-3047`）。第二点：**先写后读**（`:2801-2811` 在 `:3035` 之前），所以第 10 步里位置 10 的槽已经有值；而且 SGLang 连 prefill 也是先写缓存再按表读（`:2054-2067` 在 `:2463` 之前），A·P 和 BC·P 走同一段代码，差别只在 page_table 里的槽号来自哪里——这和 nano-vllm 不同（它无块表的 prefill 直接用刚算的 k/v）。
- 【假设】步：无。

### 8.9 result · 一条请求在调度器这一侧的账

- **讲哪件事**：结果晚一轮到；写回、判结束、checkpoint / release 的时机；先发后放。
- **用的数据**：A 在 A2、A3、A9 三次处理；最后一步用 B、C 在 B9 同时结束。
- **要画的变量**：`A.output_ids`、`finished_reason`、`prefix_len`、`kv_committed_len`、`A.lock` 指向的节点、`kv_ops / release_ops` 小队列、`running_reqs` 名单、发给 Detokenizer 的信封。
- **步骤骨架**
  1. A2：pop A·P；`still_in_batch(A)`：A 在 `running_reqs` → 这一条有效（`managers/scheduler_components/batch_result_processor.py:399-404`；`managers/scheduler.py:5909-5918`）
  2. `copy_done.synchronize()`：只等 A·P 的拷贝（`batch_result_processor.py:445-446`）
  3. `next_token_ids.tolist()` → [12095]（`:474`）
  4. `output_ids.append(12095)`；`update_finish_state`：没停止串、没 EOS、1 < 8（`:560-564`；`managers/req.py:1498-1535`）
  5. 没结束、不是 decode 条 → `kv_ops` 排一个 `checkpoint_kv_cache`（`batch_result_processor.py:588-592`）
  6. `stream_then_release`：先 `stream_output`（非流式、1 % 50 ≠ 0 → 不发）（`:416-429`；`managers/scheduler_components/request_retirer.py:212-225`）
  7. 再执行 `kv_ops`：checkpoint（交 radix：prompt 进树，锁移到 N_A）；`prefix_len = extend_end = 10`（`mem_cache/common.py:292-301`）
  8. `_on_step_processed`：`inflight_steps` 减 1（`managers/scheduler.py:5964-5972`）
  9. A3：pop A·D1；`synchronize`；`output_ids.extend([25521])`；没结束 → decode 中间步什么 KV 操作都不做（`batch_result_processor.py:1341-1343, 1445-1448`）
  10. A4–A8：同上，`output_ids` 长到 7
  11. A9：A 已被剔出运行批，但仍在 `running_reqs`（filter 只改批、不动名单）→ 这一条照常提交（`managers/scheduler.py:5998-5999`）
  12. 第 8 个 13 → `len ≥ 8` → `FINISH_LENGTH(length=8)`，`finished_len=8`（`managers/req.py:1529-1535`）
  13. `release_ops` 排 `_release_finished_req(A, cache=True)`（`batch_result_processor.py:1772-1785, 1878-1897`）
  14. 先 `stream_output([A])`：打包 8 个 id 发出（`:1515-1521`；`managers/scheduler_components/output_streamer.py:587-593`）
  15. 后 `release`：离开 `running_reqs`；`release_kv_cache(checkpoint=True)`（`request_retirer.py:97-118`）
  16. `owned_kv_len = min(17, 18) = 17`：第 8 个 token 没有 K/V（`managers/req.py:930-948`）
  17. radix 接手，次序：17 个 token 进树（checkpoint 里锁先从 N_A 换到新叶 N_A_out：解旧锁、锁新叶，`mem_cache/unified_radix_cache.py:2060-2074`）→ 不归树的那段 `[protected 17, owned 17)` 还池（空，`mem_cache/common.py:496-500`）→ `release_kv_cache` 这才 `unlock`，整条路径归 0（`:501`）→ 多分配的尾巴（无）还池、行 4 还回（`:503-511`）
  18. 对照：轮 B9 B、C 在同一轮结束——`stream_output([B, C])` 一次、一包两条，之后按批里的顺序 release B、C（`output_streamer.py:310-357`）
- **最值得讲**：一是"晚一轮"：本演示（纯文本、默认环境变量，`should_process_last_batch_early` 恒为 False，`managers/scheduler.py:2515-2519, 2558-2582`）下，每一步的结果都在下一轮发射之后才处理，所以 checkpoint（A2）发生时 A·D1 早已发射；二是"先发后放"：`stream_then_release` 让发往 Detokenizer 的包先出门，K/V 再回收（源码只写了顺序，没写理由；没有附加输出时才是这个顺序，`batch_result_processor.py:1507-1509`）。
- 【假设】步：无。

### 8.10 detok · 增量反分词（`stream=True`【演示参数】）

- **讲哪件事**：Scheduler 只给 token id，Detokenizer 怎么用两根游标（参照段起点 `surr_offset`、待读段起点 `read_offset`）把"新增 token"变成"新增文字"；遇到半个 UTF-8 字符（`✨` 被拆成 25521、101）时怎么先发能确定的那部分、下一包再补。
- **用的数据**：A 的 prompt 尾 5 个 id + A 的 8 个输出；按 7.7 的 `stream=True` 表逐包演；第 1 步放默认非流式"一包 8 个"作对照。开场白一句话交代："外层课程是默认非流式，Detokenizer 只收到一包；这里改用 `engine.generate(..., stream=True)`，Scheduler 每轮都发一包，才看得见游标怎么走。"
- **要画的变量**：一条 token 带（`576 The | 6722 capital | 315 of | 9625 France | 374 is ‖ 12095 Paris | 25521 ' �' | 101 '�' | 374 is | …`）；三根指示器 `surr_offset`、`read_offset`、带尾；两段文字框 `surr_text`、`read_text`；`new_text`；文字带上的 `sent_offset` 与 `decoded_text_len`；输出槽 `output_strs`；右边一个小表 `DetokenizeStateTable`。
- **步骤骨架**
  1. 对照：默认非流式时 A 只来一包 8 个 id，`surr=0、read=5`，一次解码出整句、走结束分支，游标不动（`managers/incremental_detokenize.py:238-246`）
  2. 第 1 包到达，带 header：表里新建 A 的状态，token 带上只有 prompt 尾 5 格，`surr=0`、`read=5`（`managers/detokenizer_manager.py:283-288`；`incremental_detokenize.py:146-155`）
  3. `append_row`：连续性检查 0 + 1 == 1；12095 接到带尾（`incremental_detokenize.py:157-178`）
  4. `decode_inputs`：参照段 = 带[0:5]，待读段 = 带[0:6]（`:195-205`）
  5. 两段一起 `batch_decode`：` The capital of France is` / ` The capital of France is Paris`（`managers/detokenizer_manager.py:331-334`）
  6. 相减：`new_text = " Paris"`，不以 � 结尾 → 提交，`surr←5`、`read←6`、`sent←6`；发 ` Paris`（`incremental_detokenize.py:216, 223-229`）
  7. 第 2 包 25521：参照段 [12095]、待读段 [12095, 25521]；解码得 ` Paris` / ` Paris �`（`:195-205`）
  8. `new_text = " �"` 以 � 结尾 → 不提交、游标不动（`:230-233`）
  9. 但发出"可打印前缀"：`find_printable_text(" �")` 截到最后一个空格 → ` `；`sent←7`，此时 `sent − decoded_text_len = 1` 记为欠账（`:52-68, 234-236`）
  10. 第 3 包 101：待读段 [12095, 25521, 101] → ` Paris ✨`；`new_text = " ✨"`，干净（`:216, 223`）
  11. 提交 ` ✨`：`surr←6`、`read←8`（一下跨两格），`decoded_text_len = 8`（`:225-228`）
  12. 扣掉欠账：`pending = 1`，只发 `✨`（空格不重复发）（`:222, 229`）
  13. 第 4 包 374：参照段变成 [25521, 101]（正是那个刚拼好的字）→ ` ✨`，待读 ` ✨ is`，发 ` is`；游标 8 / 9（`:204, 216-229`）
  14. 第 5–7 包同理，每包游标各进一格：9/10、10/11、11/12；发 ` the`、` right`、` answer`
  15. 第 8 包 13 带 `finish_reason=length`：照常接到带尾、参照段 [4226] 与待读段 [4226, 13] 两段都 `batch_decode` 完（`managers/detokenizer_manager.py:331-334`）；然后、调 `step()` 之前，从表里删掉 A 的状态（`:358-359`）——手里的 state 对象还在，`step()` 照样用它
  16. `step()` 走结束分支：`output_str = " Paris ✨ is the right answer" + "."`；按停止串修剪（length 没有，原样）；发 `output_str[28:] = "."`（`incremental_detokenize.py:238-246`；`detokenizer_manager.py:174-182`）
  17. 打包 `BatchStrOutput(output_strs=[...])` 推回主进程；主进程把每段追加成累计文字（`detokenizer_manager.py:428-437`；`managers/tokenizer_manager.py:4132`）
- **最值得讲**：① 为什么要"参照段"：本演示里真正起作用的是**被拆开的字符**——101 单独解是 `"�"`，和左边的 25521 一起解才是 `" ✨"`；所以要带着左边几个 token 一起解码、再减掉参照段的文字，才得到正确的新增文字。对本演示的 Qwen 分词器，前导空格不是问题：12095 单独解就是 `" Paris"`（带空格）【本机验证：用 `r1_detok_timeline.py` 的同一份 `tokenizer.json` 单独解码 12095、101、[25521, 101]】。一般情况下，有的分词器单独解一个 token 会丢前导空格，同一套"带左邻居解再相减"也能处理【外部：分词器行为；HF streamer / vLLM 也这么做】【推断：源码只写了做法，没写理由】。这也是 header 里要带 prompt 尾 5 个 id 的原因——第一个输出 token 也有左邻居。② 第 9 步那个"先发一个空格"：半截字之前的空格是确定的，可以先发；欠账 `pending` 保证下一包不重复发。③ 第 11 步游标一下跨两格：被拆开的字一旦拼好，两个 token 一起进参照段。④ 结束包不走游标逻辑，直接"已提交文字 + 尾巴"整体修剪停止串再发差额——所以默认非流式路径上永远只走这一支。
- 【假设】步：无（`stream=True` 是【演示参数】，不是假设；第 1 步是对照）。

---

## 9. 读者大概会问的问题（照源码答）

### engine · Engine 外壳
- **为什么拆三个进程而不是三个线程？** 源码没说理由（类注释只写了"三部分 + ZMQ 通信"，`entrypoints/engine.py:277-284`）。【推断】分词 / 反分词是 Python CPU 活，放在各自的解释器里，可以不和 Scheduler 主循环抢 GIL。
- **子进程挂了主进程知道吗？** 知道：`SubprocessWatchdog` 每秒查一次，非 0 退出就给自己发 SIGQUIT，启动期的处理器杀整棵进程树（`utils/watchdog.py:231-242`；`entrypoints/engine.py:2122-2128`）；Scheduler 自己抛异常时也会主动 SIGQUIT 父进程（`managers/scheduler.py:8232-8237`）。
- **能在两个线程里同时调 `generate` 吗？** 不能。`generate` 在同一个 `self.loop` 上 `run_until_complete`，第二个线程会撞上"循环已在运行"【外部：asyncio；推断】。要并发就一次传列表（第 4 课），或在自己的协程里用 `async_generate`（`entrypoints/engine.py:554-653`）。

### tok_mgr · TokenizerManager
- **两次 `generate` 之间 Detokenizer 发来的东西怎么办？** 循环只在 `generate` 里转，`handle_loop` 停在 `await recv` 上，包留在 ZMQ 收端队列里等下次转【推断：由 `entrypoints/engine.py:551` 的用法得出】。本演示每次 `generate` 都等到自己的请求结束才返回，中间不会有遗留包。
- **结束时等待单已经从表里删了，醒来的协程从哪拿结果？** 等待协程从一开始就拿着 state 对象本身（`managers/tokenizer_manager.py:3280-3299`），不再查表。
- **非流式请求每 50 个 token 来的中途包会叫醒等待者吗？** 不会：非流式、未结束时只把文字追加进 `state.text`，不进 `out_list`、不响铃（`managers/tokenizer_manager.py:4164-4171, 4282`）。本演示 8 个 token 也根本没有中途包。

### zmq · 三条管道
- **Scheduler 在 TokenizerManager bind 之前就 connect 了，没关系吗？** 没关系【外部：ZMQ 的 ipc connect 可以先于 bind，连上之前会自动重试】。
- **一条请求会不会被收两次或漏收？** PUSH/PULL 是一对一队列，Scheduler 每轮把队列抽干，不限条数（`managers/scheduler_components/request_receiver.py:186-193`；`max_recv_per_poll` 默认 −1，`environ.py:786`）。
- **为什么用 pickle 不用 msgpack？** 默认开关 `SGLANG_USE_PICKLE_IPC=True`（`environ.py:448`），源码没写理由；msgpack 分支仍在（`managers/io_struct.py:3227, 3234-3235`）。

### loop · 调度循环
- **overlap 会不会多算一步？** 按长度结束不会（`managers/scheduler.py:5982-6002`）。EOS / 停止串结束会多发起一条 decode：它的 K/V 在释放时被丢掉、不进树（`mem_cache/common.py:514-529`），它的输出因请求已不在名单上被跳过（`managers/scheduler_components/batch_result_processor.py:1402-1405`）。
- **CPU 到底在哪儿等 GPU？** 我们读到的主路径上，明确的等待点是处理上一步结果时的 `copy_done.synchronize()`（`batch_result_processor.py:445-446, 1341-1342`）。forward 轨道等 schedule 轨道是 GPU 自己的等（`managers/scheduler.py:6261`），CPU 不停。
- **没有请求时 Scheduler 在睡觉吗？** 不睡。默认 `sleep_on_idle=False`，每一轮都去抽一次请求管（`arg_groups/fields/device.py:74`；`managers/scheduler.py:6982, 7996-8001`）。

### future · FutureMap
- **prefill 的结果还没回 CPU，第一个 decode 怎么就发出去了？** 它要的输入 token 在 GPU 上的 `output_tokens_buf[行号]` 里，由 prefill 那一步在同一条 forward 轨道上写入（`managers/overlap_utils.py:176-177, 850-880`）。
- **A、C 都用格 4，C 会不会读到 A 留下的 13？** 不会：C 的第一个 decode 之前，BC·P 已在同一条 forward 轨道上写过格 4【推断：同一流按序执行】。
- 【推断，潜在问题，R2 读代码发现，未实测】`new_seq_lens_buf` 每一步都写（`managers/scheduler.py:6295`），但非投机路径没有地方读它：读它的只有 `resolve_seq_lens_cpu`（`spec_info` 为 None 时直接返回，`managers/overlap_utils.py:751-753`）和投机解码的混合尾巴（`:699-742`）。非投机时每步多一次 GPU 写，CUDA 上还白建了一条 `fwd_prepare_d2h_stream` 和一个 pinned 缓冲（`:365-371`）。

### admit · 准入与预算
- **C 的余额为什么只剩 13，不是空 15 + 可逐出 9 = 24？** 账本先替 B 预留了 11（2 个新槽 + 1 页余量 + 将来的 8 个输出，`managers/scheduler_components/prefill_admission.py:1482-1488`；`mem_cache/prefill_budget.py:429-436`）。池子换成 24 槽，同样的预留让 C 的余额只剩 5，C 就进不来。
- **B、C 命中同一节点，可逐出会被扣两次吗？** 不会：只有锁计数从 0 变 1 时才挪账（`mem_cache/unified_cache/components/full.py:314-319`）。
- **`new_token_ratio` 为什么从 0.7 开始？** 它是"在跑请求还会用掉多少剩余额度"的估计，初值 0.7、每个 decode 轮减约 0.001、空转重置（`managers/scheduler_components/new_token_ratio_tracker.py:20-50`）。为什么是 0.7：源码没说。
- **匹配会不会在排序时就做了？** FCFS 不做：只有"快速匹配"的树才在排序时匹配，Python / Rust 版 TreeCore 都返回 False（`managers/schedule_policies/planner.py:262-266, 318-325`；`mem_cache/unified_cache/unified_tree_core_interface.py:594-596`）。匹配是在准入的候选循环里逐个做的：轮到哪个请求，先匹配它（`managers/scheduler.py:5631`），再算要价、进临时锁、算余额——所以 B1 建账本时树还没劈开，C 匹配时 B 已经提交。
- 【推断，R2 读代码发现；合稿时复核后降级】24 槽对照里，C 被拒时 `batch_is_full` 标志设在空的旧运行批对象上，下一轮运行批被换成 B 的 prefill 批对象，标志随之"丢了"，C 被多评估一次（无害）。合稿复核：`managers/scheduler.py:5359-5362` 明写"空的运行批没人会离开、标志会让准入一直关着"，所以空运行批上的标志本来就会被清掉——这更像有意的设计，不是瑕疵。本时间线（32 槽）不涉及。

### batch · Req / ScheduleBatch
- **prefill 的 id 为什么先放 pinned CPU？** 注释写"H2D is deferred to forward stream"（`managers/schedule_batch.py:982-983`）。理由源码没写；【推断】放在 forward 轨道上拷，调度轨道就不用等它。
- **为什么 `seq_lens = seq_lens + 1` 而不是 `+=`？** 注释"New-tensor avoids racing … refs queued for overlap forward"（`:1771-1772`）：在途那一步还在读旧张量。
- **`filter_batch` 会还显存吗？** 不会，只换列表和张量（`:1839-1923`）；还显存在 `release_kv_cache`。

### radix · 前缀树
- **整条 prompt 都在树里，为什么还要算一个 token？** 匹配上限是 `input_len − 1`（`managers/req.py:1246-1250`），要用最后一个 token 的 logits 采下一个。
- **prefill 结束就插树、decode 中间不插？** 是。checkpoint 的条件是"这条没结束、并且不是 decode 条"，也就是 prefill 之后（`managers/scheduler_components/batch_result_processor.py:588-592`；结束了的走 release），decode 的 token 等 release 时一次插入。好处：还没结束的请求的 prompt 立即可被后来者命中（`mem_cache/common.py:286-301`）；本演示 B 在 A 结束后才来，看不到这个好处。
- **为什么 A 结束后 prompt 节点比输出节点"新"？** `_checkpoint_into_tree` 在 prompt 边界再插一次（注释"so eviction can drop the output KV without the prompt"，`mem_cache/unified_radix_cache.py:2018-2042`），这次插入碰了 prompt 节点。
- 【推断，潜在问题，R3 读代码发现】那次 prompt 再插入把 `priority` 设成 +1（`:2038-2040`），但默认 LRU 只看 `last_access_time`（`mem_cache/evict_policy.py:17-19`），priority 只在 `--radix-eviction-policy priority` 下起作用——默认配置下这个 +1 没有效果，无害。

### lru · 锁与逐出
- **被锁的节点能逐出吗？** 不能；能逐出的叶子要求所有组件 lock_ref = 0（`mem_cache/unified_cache/unified_tree_core.py:2699-2715`）。
- **逐出怎么知道够了？** 带需求的逐出每弹一个就检查"空闲 ≥ 需求"（`mem_cache/unified_radix_cache.py:1430-1437, 1592-1593`）；不带需求的 `evict(num_tokens)` 则逐出到释放够 num_tokens 为止。
- **等待队列会动树吗？** 会：`planner._touch_waiting_prefixes` 对等待请求做一次树匹配（会刷新时间，也可能分裂，`mem_cache/common.py:211-214`），但只在第 0、32、64… 次"有等待者的排序"时做（`managers/schedule_policies/planner.py:370-385`）。本演示：轮 A1 是第 0 次（树空，树形不变，只走一格访问计数），轮 B1 是第 1 次 → 不做（合稿时核过：计数器只在等待队列非空时 +1）。

### kv · KV 池与分配器
- **为什么槽 0、行 0 不用？** 给 CUDA graph 补齐的假请求用：它默认 `req_pool_indices=0`、写槽 0，落在这里不伤人（`mem_cache/memory_pool.py:527-529`；`mem_cache/allocator/token.py:43`）。
- **为什么还回的槽排在队尾、不先用？** 源码没说理由；默认 `need_sort=False` 就是简单拼接（`mem_cache/allocator/token.py:65-75`）。默认的分配器构造路径上，只有 PD 分离时才排序（`need_sort = disaggregation_mode in ("decode","prefill")`，`mem_cache/kv_cache_configurator.py:3496`）。
- **一个 token 占多少显存？** Qwen3-0.6B bf16 每 token 每层 K+V = 8×128×2×2 = 4 KiB，28 层 ≈ 112 KiB【推断：按形状算】。

### worker · 模型执行
- **回放图时 CPU 还要做什么？** 把这一批的输入抄进静态缓冲，并在图外把 page_table / cache_seqlens 填进 FA3 的静态元数据，然后一次 `replay`（`model_executor/runner/decode_cuda_graph_runner.py:1814-1866, 2151`）。图只认固定地址，所以必须"抄进去"。
- **prefill 为什么也能用图？长度每次都不一样。** 按 token 数分桶（4, 8, 12, …），补到最近的桶；补得超过 2 倍就不用图（`model_executor/runner/prefill_cuda_graph_runner.py:205, 1671-1686`）。而且是"分段"的：注意力在断点处即时执行、只算真 token（`layers/radix_attention.py:260-310`）——理由见 10.7 第 8 条（每个档位的图只按一条请求录，多条请求靠把注意力的元数据放在图外支持；这里原来写的【推断】"注意力的形状随长度变、录不进图"是错的）。
- **4 行的小池子下录了哪些图？** 【假设下推断，没有脚本跑过】批大小表会被截到 `req_to_token_pool.size`，只录 [1, 2, 4]（`model_executor/runner/base_cuda_graph_runner.py:88-125`）；第 1 课讲的 36 个是真实配置。本时间线只用到 1 和 2，一次补齐都不发生。
- 【推断，R4 发现，未在 GPU 上核】`ForwardBatch.init_new` 文档要求不改 ScheduleBatch，但 `seq_lens_sum` 为 None 时会回填（`model_executor/forward_batch_info.py:1099-1104`，注释承认是容忍的例外）；`ForwardBatch` 仍是 `@dataclass`（`:509`），与仓库规则 `.claude/rules/no-dataclasses.md` 不一致，属于旧代码豁免。

### qwen3 · 一层 + FA3
- **新 token 的 K/V 是在算注意力之前还是之后写进去的？** 之前：`forward_extend / forward_decode` 开头先 `store`，然后才调内核（`layers/attention/flashattention_backend.py:2054-2067` 在 `:2463` 之前；`:2801-2811` 在 `:3035` 之前）。
- **Qwen3 比 Qwen2 多了什么？** q、k 每个头各一次 RMSNorm（`models/qwen3.py:243-244`；`layers/qk_norm.py:77-139`）；MLP 直接借用 Qwen2 的（`models/qwen3.py:53`）。
- **B 只送了 2 个 token，注意力怎么知道前面还有 8 个？** 这是 BC·P（prefill）：`cache_seqlens = seq_lens = [10, 10]` 告诉内核每条有 10 个历史 K/V（含本步刚写的 2 个），`cu_seqlens_q = [0, 2, 4]` 告诉它每条只有 2 个查询（`flashattention_backend.py:1639, 1669-1674`）。下一轮的 BC·D1（decode，8.8 的主角）是另一组数：每条 1 个查询、`cache_seqlens = [11, 11]`；因果遮罩按"查询是这条序列的最后 2 个位置"对齐【外部：flash-attn 的因果遮罩以 KV 长度右对齐】。

### sampler · 采样
- **`temperature=0` 会除以 0 吗？** 不会：主进程构造 `SamplingParams` 时就改成 `temperature=1.0, top_k=1`（`sampling/sampling_params.py:328-331`），之后走 argmax，根本不除温度。
- **prefill 算了 10 个位置，为什么只出 1 个 token？** logits 只取每条最后一个位置（`layers/logits_processor.py:1155-1156`），前面 9 个位置的隐藏状态不进 lm_head。
- **补出来的那条也会被采样吗？** 不会：decode 图输出先切回真实条数（`model_executor/runner/decode_cuda_graph_runner.py:2171-2175`），采样在图外。采样参数表第 0 列设 `top_k=1` 是给"图里也做采样"的路径准备的【推断：`sampling/sampling_params_pool.py:131-133` 注释】。

### result · 结果处理
- **为什么先发给 Detokenizer 再释放？** `stream_then_release` 的 docstring 只写了顺序（`managers/scheduler_components/request_retirer.py:217`），理由源码没说。
- **A 的第 8 个 token 的 K/V 呢？** 从没算过（没有第 9 次前向），树里只有 17 个（`managers/req.py:930-948`）。
- 【推断，潜在问题，R1 读代码发现】非流式规则用 `len(output_ids) % 50 == 0` 判"整 50"（`managers/scheduler_components/output_streamer.py:615-618`）；流式分支注释专门写了"一步可能追加多个 token（投机解码），可能跨过倍数"并改用"未发数 ≥ interval"（`:600-610`），非流式分支没有同样处理——投机解码一步多 token 时可能跨过 50 的倍数而不发中途包。本演示不涉及。

### detok · Detokenizer
- **为什么 header 只带 prompt 的最后 5 个 token？** `PROMPT_TAIL_LEN = 5`（`managers/incremental_detokenize.py:22`），源码没说为什么是 5。【推断】只需要足够的左邻居让第一个输出 token 解码正确：本演示里左邻居的作用是让被拆开的字符拼得回来（101 单独解是 `"�"`，和 25521 一起才是 `" ✨"`；12095 单独解就是带空格的 `" Paris"`，Qwen 分词器不丢前导空格）【本机验证：同一份 `tokenizer.json` 单独解码】；有的分词器单独解会丢前导空格，左邻居同样能补上【外部】。
- **Detokenizer 怎么知道包没丢、没乱序？** `append_row` 用 Scheduler 报的累计 `completion_tokens` 对账，对不上只打 warning（CI 里抛错），仍然照常解码（`:157-193`）。
- **状态表会无限长吗？** 不会：容量 65536，满了踢最老的（`:260-270`）；结束行和 `DetokenizeReleaseReq` 都会删（`:293-294`；`managers/detokenizer_manager.py:358-359, 475-476`）。

---

### 通读核对（写完后自查的结论）
- 第 6 课引用的数与第 7、8 节一致：A 行 4、槽 1–10 / 11–17；B 行 3、C 行 4；BC·P 槽 18–21；BC·D1 槽 22、23；B7 逐出 N_A_out、B 拿 32、C 拿 11；B8 槽 12、13；最终空闲 [14..17]；evictable/protected 0/0 → 0/10 → 17/0 → 9/8 → 9/12 → 2/12 → 28/0；预算 19<32、11<24、11<13；
  FutureMap 格 3、格 4；positions [0..9]、[10]…[16]、[8,9,8,9]、[10,10]…[16,16]；logits 取的 token 位 [9]、[1,3]；Detokenizer 2 包。
- 每处【演示参数】：采样参数、rid、B/C 用 input_ids 批量调用、detok 场景的 `stream=True`。【假设】：32 槽、4 行、H100、讲 Python 树核、输出 token、token id 与 0.6B 词表一致、两个 lru 假设步、worker 的 bs=3 假设步、admit 的 24 槽假设步。

---

## 10. 统一口径（第一轮评审之后定的；压过前面各节、各场景里与它冲突的说法）

第一轮评审：三位只看截图的读者报了 166 条（严重 5），三位核查员核了 322 条陈述（错 14、说多了 47、出处偏 15）。示例数据没有一个数错；
问题集中在三类：同一件事各处说法不一、镜头拉远后字读不出、代码框和正文脱节。下面是定论，外层课程和十个内部场景都照这个改。

### 10.1 轮号改成数字（最重要的一条改名）
读者把"轮 B1"读成"请求 B 的第 1 轮"——轮号的字母和请求名 A / B / C 撞了。**轮号一律改成数字**：
请求 A 独自跑的那十轮是**轮 1–10**（原 A1–A10），B、C 一起跑的那十轮是**轮 11–20**（原 B1–B10）；两段之间空转的若干轮不编号；每段的最后一轮（轮 10、轮 20）是请求结束后紧接着的那一轮空转，也编号。
不要写"只数有活的轮 / 只给有活的轮编号"——轮 10、轮 20 本身就没活，这句话和它们自相矛盾（第三轮核查指出，三个场景的开场白照抄了）。
对照：A1→1、A2→2、…、A9→9、A10→10；B1→11、B2→12、B6→16、B7→17、B8→18、B9→19、B10→20。
轮 10 和轮 20 是请求结束之后空转的那一轮（没活可排，`new_token_ratio` 重置）；说"A 独自跑的是轮 1–10"时带一句"A 在轮 9 结束，轮 10 空转"。
本文件第 1–9 节仍写着旧轮号，照这张表换算。画面、正文、标注、状态里的轮号全部用新写法"轮 17"，不再出现"轮 B7""A9"这类写法。
前向的名字不变，它们用的是**请求名**：`A·P` = A 的 prefill，`A·D3` = A 的第 3 次 decode，`BC·P`、`BC·D6` = B、C 同批的那一次。
每个场景、每一课第一次出现前向的名字时用一句话解释这个记法。

### 10.2 词
- **发射**：把一次前向交给 GPU（排进 forward 流）。**发出 / 发给**：只指把结果打包发给 Detokenizer。两个词不混用；外层课程里原来写"发出 A·D1"的改成"发射"。
- **forward 流 / copy 流 / schedule 流**：统一叫"流"，不叫"轨道""泳道"（内部场景里把流画成一条道可以，名字仍叫流）。
- **已发射 ≠ 正在算 ≠ 已算完**：调度器只知道"已发射"。写"GPU 多半还在算""不保证已算完"，不写"正在跑""已经算完""GPU 一直有活"。
- **槽、行与源码里的名字相反，第一次出现时必须提醒**：正文的"槽"（KV 池里一个 token 的位置）在源码里叫 page，空闲槽队列叫 `free_pages`；
  正文的"行"（req_to_token 的一行）在源码里叫 slot，空闲行叫 `free_slots`。凡代码框里出现 `free_slots` / `free_pages` 的步，正文或标注里带一句
  "代码里的 slot 是我们说的行，page 是我们说的槽"。
  （这句只对分配器那几处成立——`ReqToTokenPool.free_slots`、`free_pages`。仓库别处的注释也有把槽叫 "token slots" 的，所以只在代码框里真的出现 `free_slots` / `free_pages` 时才提，别处不提；函数名 `alloc_token_slots` 拿的也是槽。对照牌只许说这两个名字，不许写"凡是 slot 都是行"。）
- **位置从 0 数，槽从 1 数**（槽 0 是占位）。同一步里两种编号都出现时写明哪个是哪个；格子上印的数是槽号就标"槽"。
- **条 / 行**：批里的一条请求叫"条"；"行"只指 req_to_token 的一行。
- **剔**：只指"从运行批里拿掉"（请求还在 `running_reqs` 名单上，在途的那一步照常处理）。请求结束后离开叫"释放"，显存不够被请回等待队列叫"退让"，被取消叫"中止"，不用"剔"统称。
- **档位**：prefill 的图是按 token 数分档录的（4、8、12、…），一次 prefill 的 token 数向上凑到最近的档位。**分段图**：prefill 用的图把一层里的计算切成几段，
  段与段之间的"断点"处留给注意力现算。这三个词第一次出现的地方（外层第 1 课录图那一步）就要讲，后面才能用。
- **节点的名字**（N_A、N_A_out、N_shared、N_A_tail、N_B、N_C…）只在"前缀树""锁与逐出"两个场景里用，且第一次出现时配一句描述。
  别的场景和外层课程用描述性的说法："A 的提示那一段""A 的输出那片叶子""三条请求共享的前 8 个 token""A 独有的 France is"。
- **行号**：A 在行 4、B 在行 3、C 在行 4。第一次出现时解释：空闲行从列表尾部拿；A 一条拿走 4；A 还回后 B、C 一次切走尾部两个 [3, 4]，按顺序 B 得 3、C 得 4。
- **prefix_len**：匹配时 = 命中长度；这条请求每次 checkpoint 之后会被更新（A 在轮 2 之后是 10）。它不是"算定不再变"的值，不画成金色；画成金色的只能是之后真的不再变的值。

### 10.3 事实的定论（各处原来说法不一，以这里为准）
1. **每一轮处理的是上一轮发射的那一步**（不是"上上次"）。先发射、后处理这个次序只在本演示（纯文本、默认环境变量、非投机解码）下恒成立，说的时候带"本演示里"。
2. **非流式什么时候发**：默认每 50 个 token 中途发一次、结束时再发一次【默认】。本演示每条只有 8 个 token，所以只在结束时发。不写"非流式中途不发"。
3. **逐出是谁触发的**：轮 17 排 decode 之前的 `check_decode_mem`（要 2 个、只有 1 个）。等到真正分配槽时已经够了，分配本身不逐出。
4. **剔除那一刻**：请求已确认 7 个输出、第 8 个还在途（`7 + 1 ≥ 8`）。不写"凑满 8 个才剔"。按长度结束不多发射一步，在本演示（非 PD 分离、开着 overlap——跳过最后一步 decode 的开关只在 overlap 循环入口打开，`managers/scheduler.py:2493-2495`）下成立。
5. **结束时进树的是什么**：提示的 10 个 token 早在轮 2（checkpoint）就进树了；结束时**新增**的是 7 个输出 token 的那片叶子。此后这条请求在树里共 17 个 token。第 8 个输出没被前向过、没有 K/V。
6. **提示在结束时被"再插一次"**：源码注释写的目的是"在提示边界把节点切开"；它的**效果**之一是提示那一段的访问先后排到了输出之后。
   A 的输出先被逐出的**直接原因**是逐出只从没锁的叶子下手——输出是叶子，提示那一段下面还挂着输出、不是叶子。三处（外层、前缀树、锁与逐出）都照这个说，不写"为了让提示更新"。
7. **准入的次序**：要价在临时锁外面先算；然后进临时锁（锁住这条请求命中的那段）；余额在锁里面算；放行就在锁里提交；最后退出临时锁。轮 11 开头树还没劈开，劈开发生在 B 匹配的时候。
8. **25521 这个 token** = 一个空格 + `✨` 的前两个字节（共 3 个字节）；101 是 `✨` 的第三个字节。单独解 25521 得到 " �"。
9. **Detokenizer**：参照段和"参照段 + 待读段"是**先后两次** `batch_decode` 调用（"batch"指一包里的各条请求）；一条请求结束时，状态在两段都解完之后、调 `step()` 之前删掉；
   释放状态的通知（`DetokenizeReleaseReq`）是 Scheduler 发的、走出 token 管，不是主进程发的。
   **两件事要分开说，不要混**（第二轮复核读者指出三处说法拼不上，上一版这里写"参照段在本演示里的作用是处理被拆开的字符"是错的）：
   - **参照段**（`decode_ids[surr_offset:read_offset]`，上一次已提交的那段 token）的作用：新 token 不单独解，而是接在参照段后面一起解，再减去参照段自己的文字，
     这样新 token 是带着左边的邻居解出来的。有的分词器单独解一个 token 会丢前导空格【外部】；**本演示的 Qwen 分词器下带不带参照段结果都一样**。
   - **被拆开的字符**靠的是另一件事：解出来的新文字以 `�` 结尾就不提交、两根游标都不动（`managers/incremental_detokenize.py:230-236`）；下一包来了，
     待读段 `decode_ids[surr_offset:]` 里同时有 25521 和 101，两个一起解才得到完整的 `✨`。那一刻的参照段仍是 `[12095]`，和 `✨` 无关。
10. **FutureMap 的格子从不清空**：请求结束、行还回去之后，格子里留着旧值（A 结束后格 4 仍是 13），下一条用这一行的请求第一次写入时才被覆盖。"未初始化"只用于开机后从没写过的格子。
11. **回文本管有两个发送方**：Detokenizer（发文字）和 Scheduler（控制类的回包，本演示用不到）。开机时 Scheduler 先连上它，Detokenizer 后连。外层只说 Detokenizer 这一路，并在第 1 课交代一句 Scheduler 也连着。
12. **Scheduler 开机的次序**：先读 config.json 定模型配置 → 接三根管道 → 载分词器 → 建模型、读权重。
13. **两级寻址里的旧值**：一行还回去后行里的旧槽号不清，被后来的请求逐格覆盖；没覆盖到的旧值不会被读到（注意力只读到 `cache_seqlens` 为止【外部】）。
14. **为什么讲 Python 版的树**：线上默认用 Rust 实现的核心（逐个 token 比），Python 版是装不上 Rust 核时的回落实现（倍增窗口 + 二分）；两者接口相同，本演示用到的匹配 / 劈开 / 插入 / 逐出预期结果相同（仓库有跨后端测试，我们没有逐条证明）。
    前缀树场景要在**开头**正面交代这件事，以及"劈在哪、劈开后的树形"与用哪个核无关——不是藏在小注里。
15. **写 req_to_token 的那段代码**：H100 + fa3 上由一个 triton 内核把"前缀段抄槽号、新算段写新槽"一次写完（`mem_cache/allocation.py:118-127`）；
    同一文件 `:128-145` 是不支持 triton 时逐条请求的写法，逻辑相同、好读。代码框用后者时，正文带一句"H100 上由一个内核做同样的事"。
    凡是"代码框给的是同一逻辑的好读版本、实际走的是内核"的地方（positions 的计算同理）都这样交代。
16. **小人站在哪**：发射过程中蓝色小人确实在跑"造 ForwardBatch、选图、把活排进 forward 流"这些 Python，这几步它可以站在模型执行、Qwen3、采样零件上，
    正文写明"这里只是把活排上去，GPU 稍后执行"；发射完它回到调度循环。它不会站在 GPU 的东西上。
17. **行还回去之后**：req_to_token 那一行里的旧槽号留在画面上（源码不清行），只去掉"归谁"的牌子。

### 10.4 标注
- 三条请求的输出 token 和文字都是【假设】（真实模型没跑过）：每一课的开场白标一次，每个场景里第一次出现输出时标一次。prompt 写着"one word"而假设的输出有 8 个 token，是为了演示按长度结束和被拆开的字符。
- KV 池 32 个槽、req_to_token 4 行是【假设】：同样每课、每场景第一次出现时标。"真实配置的数"和"假设下的数"分开说（decode 图 36 种批大小 / 假设下 1、2、4）。
- 演示里碰巧成立的事加"本演示里"（在途最多 2 个、没有请求被拒、只逐出一次、每批的行号不变……）。
- **制作痕迹不许出现在读者看得到的地方**：脚本名（`r3_out_*.txt`）、"脚本只打印了……""本机跑出来是……"、story 的节号、"照此类推见第 x 节"。数据来源写在源文件的注释里，不写进正文和标注。
- 【本机验证】这个标注只留在 story 里，不出现在讲解文字里。

### 10.5 画面和代码框
- **字不小于约 14 像素**。全貌的步只讲布局（"哪块是什么"），不讲细节；讲细节的步把 `view` 推到只框这一步在动的那一块。
  一步里要读者同时看两处相隔很远的东西时，拆成两步，或把其中一处的关键数抄一张小牌放到另一处旁边。
- **假设步不许一步换掉整条时间线**：先用一步交代"假设下的起点是什么样"（全貌），再用后面的步演关键的那一下。
  这条针对的是起点和读者刚看过的画面差得很远的假设（换了池子大小、换了谁先进）。假设只改动上一步画面里的一两样东西时（一根游标的位置、一个要的数），起点就是上一步，一步演完即可。
- **代码框只放这一步正在执行的那几行**（尽量不超过 14 行）。行段里夹着本演示不走的分支（mamba、swa、投机解码、PD）时换一个更窄的行段；
  （更正：`_apply_war_barrier` **不是**不走的分支——它在 CUDA 上默认开，本演示每次发射之后都执行，`managers/utils.py:81-88`。代码框里出现它时照实说它在执行，或用半句话交代它是什么。）
  
  换不了就在正文里用半句话交代"中间那几行本演示不走"。代码里的英文注释如果和正文的说法读起来相反，正文要正面解释。
- 请求的身份除了颜色还要有**读得清的字母**（A / B / C），不能只靠颜色。
- 小人发射完就回到调度循环那边；GPU 上发生的事，小人不陪着。
- 外层课程每一步的画面要看得出"这一步改了什么"：这一步变化的零件状态要落在镜头里，卡片点名的零件别离落脚点太远。

### 10.6 第二轮评审之后补的规矩（压过 10.1–10.5 里与它冲突的说法）

第二轮：三位换了人的复核读者逐条判了首轮的 166 条——解决 145、部分解决 19、没解决 1、改出新问题 1；另报新的"一般"49 条。一位全新读者报了 2 条严重。
没达标的是两项：全新读者的 2 条严重，和"部分解决"19 条（线是 16 条）。第一轮返工把缺的东西都补上了，但补的方式带来了新毛病，下面逐条定规矩。

**讲解**
1. **一步至多讲两件事，正文不超过约 120 个字。** 第一轮返工把读者要的解释都塞进了原来的步里（外层第 4 课"给 B 算账"一步五件事、第 11 步一步八件事；内部场景最关键的几步九、十行）。
   超了就拆步，或把次要的那件挪进一条标注。越是关键的步越要短。
2. **开场白不超过 3 句**（一课 / 一个场景从哪一刻开始、讲到哪一刻、用到的记法里最要紧的一条）。页面现在只在第 1 步完整显示开场白，之后收成一行。
   定义不要堆在开场白里：一个词在哪一步第一次用到，就在那一步用半句话解释。
3. **跨课用到的词，每一课第一次用时都用半句话再说一次**，不能只写"见开机课"。读者会直接跳到某一课（全新读者跳到第 4 课，"档位 / 分段图 / 断点"三个词全没看懂）。
   内部场景同理：别的场景定义过的词，这个场景第一次用时再给半句。
4. **"本演示不走 / 不画 / 不影响"这类旁支，一步至多一条，能不要就不要。** 它们是为了应付"代码框里夹着没讲的分支"加的，加过头了，冲淡了正文。
   优先换一个不夹旁支的代码行段；实在夹着的，只有读者会被那几行绊住时才交代。
5. **准入的预留到底防什么**（两位读者都卡在"预留随之作废，那前面不是白算了"）：账本是**每次真的要挑 prefill 时新建**的（等待队列空、或运行批已满时根本不建——
   本演示轮 12–20 就一次都没建）。新建时先替**已经在跑的请求**各记一笔"还可能再出的 token × `new_token_ratio`"（`scheduler_components/prefill_admission.py:324-333, 406-416`），
   再给每个候选记上它将来最多还要的槽。所以它防的是"**新放进来的 + 已经在跑的**，之后 decode 时一起不够用"；上一次的记账不带过来，每次从在跑请求的实际情况重新估。
   （第三轮核查更正：上一版写"只管这一轮同时放几个进来、防一轮里放进太多"说窄了。主时间线两次建账本时运行批都是空的，所以算账的数字不受影响；24 槽对照里"新账本替在跑的 B 预留 5.6、C 再被拒"才是它跨轮起作用的例子。）
   放进来之后的每一轮 decode，靠的是排 decode 之前的那次检查：空槽不够就向前缀树要（逐出）；还不够时，若有请求在途、即将按长度结束，这一轮先不排 decode、等它释放（`managers/scheduler.py:6007-6012`）；
   再不然才把请求退回等待队列（退让）。后两支本演示都没发生，场景里至多用半句话带过。
   所以"总预留""立即占"是准入时那一本临时账上的两个累计数，不是长期占着的额度（"两本账"留给前缀树的 evictable / protected，别混用）。外层第 4 课和准入场景都照这个讲，不再说"预留作废"，也不说"只管这一轮"。
6. **参照段和被拆开的字符是两件事**，照 10.3 第 9 条的新说法，Detokenizer 场景和外层第 3 课都改。
7. **轮 10、轮 20 是空转的那一轮**：说"A 独自跑的是轮 1–10"时带一句"A 在轮 9 结束，轮 10 空转"。

**代码框**
8. **代码框一律给好读的 Python**；实际由 GPU 上的内核做同一件事时，正文用半句话说明（"H100 上这一步由 GPU 上的一段内核程序一次做完，逻辑相同"）。
   不把 triton 内核的源码放进代码框（外层第 4 课第 7 步现在放的就是，读不懂）；也不单用"triton 内核"这个词而不解释。
   两个分支写的都是 GPU 上的表，不要说成"CPU 上的写法"；统一说"逐条请求的写法"。10.3 第 15 条照此理解。
9. **正文说"这几行"时，那件事必须在代码框里。** 框里只有一行 `return …` 而正文讲的是别处的逻辑，就换行段。

**画面和用词**
10. **名牌上的名字照 10.2**：指槽的名牌写"槽 = 6"，不写 `slot = 6`（源码的 slot 是我们说的行）。函数牌上的请求名和这一步在算的请求要一致（准入第 24 步的牌子写着 B、算的是 C）。
11. **"发出"只指发给 Detokenizer**：发起一次拷贝写"把拷贝排上去"。
12. **prefill 图的 2 倍规则**的准确说法："凑到的档位不超过真实 token 数的 2 倍才用图（不到最小档 4 个的不受此限）"。10 个凑到 12，12 不超过 20，用图。
13. **结论图不要把东西叠在主画面上**：一个场景最后的"全貌 / 对照"步，要么清掉前面的东西再摆，要么只摆对照的那两样。兄弟节点要看得出是兄弟（从同一个父节点分出来，排成一列）。
14. **删东西时不要把残留压进别处**：读者嫌多余的旁支，删就删干净；确有必要的，单独留一条说清楚的标注，不要压成一个括号塞进别的步。

### 10.7 第三轮评审之后补的（压过前面与它冲突的说法）

第三轮：首轮 166 条里上一轮没清掉的 21 条——解决 18、部分解决 3、没解决 0、改出新问题 0；三位复核读者 0 条严重。没达标的是两项：全新读者报了 1 条严重（下面第 1 条），事实核查 335 步里还有 2 处错。

1. **"立即占"（`current_offset`）单独防什么**（全新读者的严重项：这个数每次记账都更新、占标题一半，却始终没说它干什么用）：
   一本账、两个累计数。**总预留**（`total_offset`）= 立即占 + 将来最多还要出的 token，候选的要价就是和"扣掉总预留之后的余额"比；**立即占**（`current_offset`）只累计每次 prefill 一发射就要占的槽
   （要新算的 token 数按页凑整，再加一页余量——默认一页 = 1 个槽，所以 B 记 3、实际拿 2）。本演示的路径上，立即占只在"**还收不收下一个候选**"那一查里被读
   （`mem_cache/prefill_budget.py:268-272`：两个余额都得大于 0）。总预留每次都比立即占加得多，它的余额总是先见底，所以**卡住人的永远是总预留**——对这种账本是结构上必然的，不只是本演示碰巧。
   立即占单独起作用只在本演示不走的几条路上（定长请求 `ignore_eos` 的估法 `:354-357`、分配器另留槽时的复查 `:376-378`、末形检查、dllm）；场景里统一说"另有几条路，本演示都不走"。准入场景在第一次记立即占的那一步就用一句话说清这一点；外层第 4 课同样一句话。
   不许再把立即占说成"这一轮 prefill 马上要拿的槽"而不提那 1 个余量。
   （这一条的上一版写"立即占查的是这次 prefill 现在装不装得下，`can_allocate_prefill`"，是总负责人读错的：本演示建的是 `PrefillBudget`，`requires_final_shape_check = False`（`:189`），
   那个函数在这条路径上根本不被调用。准入场景的返工 agent 对源码时纠正。）
2. **标注的写法**：【假设】【推断】放在句末或单独一条标注里，不夹在句子中间。"【推断：没在 GPU 上跑】"会被读成"这件事没在 GPU 上跑"，一律改成"【读代码得出，没有实测】"。
3. **已发射 ≠ 已算完，格子里的值同理**：FutureMap 的格子在发射时就指定给这一步了，但值要等 GPU 算完才真的在里面。说"格 4 里是 13"的地方，若那一步还在途，写"格 4 将装 A 的下一个 token（GPU 算完才有）"。
   **画面的取法全页统一**：格子里画的是"已发射的那一步将写入的值"（所有场景、所有课都这样画）；正文第一次指着这样一格说话时带半句"画面上的数是它将写入的值，GPU 算完才真的在里面"。
   同理，讲 GPU 上的活（"28 层算完""挑出 12095"）的步，句首带"排上去的活是……"，免得读者以为这一轮里 CPU 已经拿到结果。
4. **FutureMap 的"格"和 req_to_token 的位置别在同一处都叫"格"**：一步或相邻几步里两样都出现时（外层课程、模型执行、Qwen3 一层），req_to_token 一行里的位置叫"第 N 个位置 / 前 11 个位置"。
   只讲表本身的场景（KV 池）把表里的一格叫"格"可以；批场景第 24 步也有 FutureMap 的格，和讲表的第 13 步隔得远，同样不必为统一去改。
5. **decode 图默认允许按批大小补条**（`disable_cuda_graph_padding` 默认 False，`arg_groups/fields/exec_.py:810-813`；读它的是 `model_executor/runner/decode_cuda_graph_runner.py:335`；批里的条数凑到录过的批大小，补的那条读写占位的行 0 / 槽 0）；
   说"默认没开补齐"是错的（第三轮核查，模型执行场景）。本演示的路径上这个开关只管 decode 图（投机解码、beam、CPU 图也读它，都不走）；prefill 的分段图凑档位是另一套规则，照 10.6 第 12 条讲。
   （这一条的上一版把开关挂在 prefill 上，是总负责人写错的，返工的 agent 对源码时纠正。）
6. **24 槽对照里 C 再试几次**：C 被拒后下一轮再试**一次**也不够（余额 8.4），之后运行批立着"已满"的旗，每轮挑 prefill 一开头就返回，直到 B 释放后的下一轮 C 才进。不写"几次再试都不够"。
7. 这一轮的返工**只改点名的那几处**。前两轮的毛病是补过头和删过头来回摆；没被点名的步一个字不动。
8. **分段图为什么在注意力处断开**（第五轮返工时模型执行场景的 agent 对源码纠正）：不是"注意力的形状随已有长度变、录不进固定形状的图"——那是我们推的，错了（非默认的 full 后端就把注意力录进了图）。
   源码的说法（`model_executor/runner/prefill_cuda_graph_runner.py:17-22`，CUDA 上默认的 breakable 后端；"在注意力处断开、注意力的元数据回放时在图外重算"的原话在 `model_executor/runner_backend/breakable_cuda_graph_backend.py:68-71`）：每个档位的图**只按一条请求录**，回放时用真实批的元数据；
   一批有多条请求，靠把注意力要的元数据和最后的 LM head 放在图外跑来支持。档位只定 token 数，不定一批有几条。
   decode 图则是按批大小录的，每条正好 1 个新 token，历史多长只是填进固定大小缓冲里的数（按批大小录：`model_executor/runner/decode_cuda_graph_runner.py:426-431`；长度是填进缓冲的数：`:1377-1378`；默认 full、一个形状一张整图：`:18-19`），所以注意力可以整个录进去【推断：这个"所以"是我们的理解】。给理由就照这个给；不展开就只说"注意力在断点处现算"。
