# nano-vllm · 故事书

仓库：GeeeekExplorer/nano-vllm，提交 bb823b3（"chunked-prefill-refactor" 合并后），21 个 .py 文件共 1450 行，全部读过（含 example.py、bench.py）。

**记号**
- 出处一律写 `文件:起-止`，路径相对于仓库根（如 `nanovllm/engine/scheduler.py:30-52`），行号都对过提交 bb823b3。
- 【假设】= 为了演示而设的数，源码里不是这样或不由源码决定；【演示参数】= 合法的用户传参，但不是默认值；【推断】= 源码没写明、是我根据代码读出来的理由；【外部】= 不在本仓库里的事实（Qwen3-0.6B 的 config.json、分词器、flash-attn 等库的行为），需要时再核对。
- 第 7 节的块号、槽号、哈希登记、引用计数、空闲队列顺序，都用仓库自己的 `Sequence / Scheduler / BlockManager` 代码（换掉 transformers 依赖）实际跑过一遍，和手算一致。

---

## 1. 一句话

nano-vllm 是一个**离线批量推理引擎**：给 Python 程序用，你把一批 prompt 交给 `LLM.generate`，它在一张或几张 GPU 上把它们一起跑完、返回生成的文本（`example.py:9-24`）。它最核心的一件事是：**把 GPU 显存切成固定大小的 KV 块（默认每块 256 个 token），由调度器每一步决定"这一步让哪些序列各算几个 token"，并用块表把每条序列的 KV 散放在这些块里**——于是很多条序列能同时挤在一张卡上，相同前缀的块还能被几条序列共用（`nanovllm/engine/scheduler.py:25-73`，`nanovllm/engine/block_manager.py:26-120`）。

## 2. 范围

**讲**
- 一个请求从 `generate` 进来，被切成 token、排队、分块、送上 GPU、采样、追加、结束的全过程。
- 调度器：prefill 优先、只有排头能被切块（chunked prefill）、decode、抢占。
- KV 块管理：分配、释放、引用计数、前缀缓存的链式哈希。
- 输入打包：`slot_mapping`、`block_tables`、`cu_seqlens` 这些"告诉 GPU 往哪写、从哪读"的数组是怎么算出来的。
- 显存怎么切成块、CUDA graph 怎么录和回放。
- 两张卡（张量并行）时：第二个进程怎么起、命令怎么用共享内存派过去、两卡的半成品怎么用 NCCL 合起来。
- 权重从磁盘怎么按卡切开装进来。

**只点到为止**
- 模型的数学：RMSNorm、旋转位置编码、SiLU 门控、注意力本身的公式——各给一句话和张量形状，不推公式。
- flash-attn、Triton、torch.compile、NCCL 这些库的内部——只说"调用了它、给了它什么、拿回什么"。

**不讲**
- 分词器内部（transformers 的 AutoTokenizer，`nanovllm/engine/llm_engine.py:32`）。
- bench.py 的吞吐数字（`bench.py:8-28` 只是随机长度的压测脚本，可在"认识"一课顺带提一句）。

---

## 3. 进程与线程

### 3.1 源码事实

- **rank 0 进程就是你的 Python 进程。** `LLM` 就是 `LLMEngine`（`nanovllm/llm.py:4-5`），构造时在本进程里建 `ModelRunner(config, 0, self.events)`（`nanovllm/engine/llm_engine.py:31`）、分词器（`:32`）和调度器（`:34`）。调度、分块、采样、分词都只在 rank 0 做。
- **其余 rank 各是一个新进程。** `tensor_parallel_size = N` 时，用 `spawn` 方式起 N−1 个进程，进程入口就是 `ModelRunner(config, i, event)`，每个配一个 `Event`（`nanovllm/engine/llm_engine.py:24-30`）。它们的构造函数最后进入 `self.loop()`，一直不返回，直到收到 `exit`（`nanovllm/engine/model_runner.py:45-48, 61-66`）。
- **每个进程里只有一个干活的线程：主线程。** 源码没有自己建任何线程。rank 0 的主线程就是调用 `generate` 的那个线程（调用方线程）；rank ≥1 的主线程在 `loop()` 里等命令。（torch、NCCL 库内部可能有自己的辅助线程【推断】，`generate` 用的 tqdm 进度条也会起一个监视线程【外部】；都不是本仓库建的，不画。）
- **每个 rank 独占一张 GPU**：`torch.cuda.set_device(rank)`（`nanovllm/engine/model_runner.py:27`）。
- **两条连接，分工不同：**
  1. **控制通道（CPU 侧，单向，rank 0 → 其余）**：一块名为 `"nanovllm"`、大小 2²⁰ 字节（1 MiB）的共享内存 + 每个 worker 一个 `Event`。rank 0 把 `[方法名, 参数…]` pickle 后写进去：前 4 字节是长度（小端），后面是数据，然后把每个 event 置位（`nanovllm/engine/model_runner.py:76-83`）；worker 在 `event.wait()` 上睡，醒来读出、清掉 event、执行同名方法（`:68-74, 61-66`）。
  2. **数据通道（GPU 之间）**：NCCL 进程组，汇合地址写死为 `tcp://localhost:2333`（`nanovllm/engine/model_runner.py:26`）。模型前向里每层两次 `all_reduce`（`nanovllm/layers/linear.py:154-155`），词嵌入一次 `all_reduce`（`nanovllm/layers/embed_head.py:39-41`），输出层一次 `gather` 到 rank 0（`nanovllm/layers/embed_head.py:62-65`）。启动和退出各有一次 `barrier`（`nanovllm/engine/model_runner.py:44, 46, 53`）。
- **没有回程的控制通道**：worker 的 `run` 返回 `None`（`nanovllm/engine/model_runner.py:216-218`），它算出的东西只通过 NCCL 的 `all_reduce / gather` 交回 rank 0。
- **1 卡时**也会建一个只有自己的 NCCL 进程组（`model_runner.py:26` 无条件执行），各层构造时要问 `dist.get_world_size()`（如 `nanovllm/layers/linear.py:23-24`），没有进程组就问不了【推断：源码没写这样做的理由】；所有通信都被 `if tp_size > 1` 跳过，也不建共享内存（`model_runner.py:41`）。

### 3.2 画成板子

**两卡（推荐演示用）**

```
          磁盘：~/huggingface/Qwen3-0.6B/（config.json · 分词器文件 · *.safetensors）
               │读 config/分词器/权重                          │读权重（同一批文件，各取一半）
┌──────────── 板 0 · rank 0 进程（你的进程）───────────┐   ┌──── 板 1 · rank 1 进程（spawn 出来的）────┐
│ 你的代码 example.py（库外、进程内）                    │   │                                         │
│  ┌─ nano-vllm 库区域 ─────────────────────────────┐  │   │  ┌─ nano-vllm 库区域 ───────────────┐   │
│  │ LLMEngine · Sequence · Scheduler · BlockManager │  │   │  │ ModelRunner（派活通道/输入打包/    │   │
│  │ ModelRunner（派活通道/输入打包/显存与 graph）    │  │   │  │   显存与 graph）                   │   │
│  │ Qwen3 模型骨架 · Attention · 并行线性层          │  │   │  │ Qwen3 · Attention · 并行线性层     │   │
│  │ 词表并行 · Sampler · Loader                      │  │   │  │ 词表并行 · Loader                  │   │
│  └─────────────────────────────────────────────────┘  │   │  └──────────────────────────────────┘   │
│  橙色小人 = rank 0 主线程（调用 generate 的线程）       │   │  蓝色小人 = rank 1 主线程（在 loop 里等） │
└───────────────┬─────────────────────┬──────────────────┘   └──────────┬───────────────┬──────────────┘
                │                     └── 共享内存 "nanovllm" 1MiB + Event（命令，单向 →）──┘               │
                │cuda:0                                                                       cuda:1│
             GPU 0 ════════════════ NCCL（all_reduce / gather / barrier）═══════════════════ GPU 1
      （半份权重 · KV 块 · CUDA graph 池）                                      （半份权重 · KV 块 · CUDA graph 池）
```

- 板 1 上**没有** LLMEngine、Scheduler、BlockManager、分词器——这些只在 rank 0。板 1 上的 `Sequence`，除了预热时自己造的那条假序列（`model_runner.py:97`），都是 rank 0 pickle 过来的副本：prefill 时带整段 token 列表，decode 时瘦身到只带最后一个 token（`nanovllm/engine/sequence.py:72-83`）。板 1 也建了 `Sampler` 对象（`model_runner.py:33`），但从不调用（`:218` 只有 rank 0 采样），可以画成灰的。
- 线程颜色：沿用 LevelDB 的约定，**橙 = 调用方线程（rank 0 主线程）**，**蓝 = rank 1 的主线程**。注意蓝色小人在**另一个进程**里，不是同一进程的后台线程——"认识"一课要明说。

**一卡**：只有板 0，没有板 1、没有共享内存和 Event，NCCL 组只有自己；GPU 0 上放整份权重。只有一个橙色小人。

### 3.3 演示用哪种

**建议外层用两卡**：`LLM(path, tensor_parallel_size=2, max_num_batched_tokens=512)`。理由：一卡时只有一个线程、一块板，"派活""all_reduce""gather""每卡只放一半 KV 头"这些都看不见，而 README 的 Key Features 里，Tensor Parallelism 列在优化套件那一条。代价是外层每课都要多画一个蓝色小人——但除了"开机"和"派活"那几步，蓝色小人只是"在旁边同步做同样的事"，画成跟随即可。
内部场景大多与卡数无关（调度器、块管理、序列、输入打包、采样完全一样），只有"并行线性层""词表并行""派活通道"三个场景依赖两卡。

**和 example.py 的差别要明说**：example.py 用的是 1 卡、`enforce_eager=True`（不录 CUDA graph）（`example.py:9`）；演示用 2 卡、`enforce_eager` 取默认 `False`（录 CUDA graph，`nanovllm/config.py:14`），`max_num_batched_tokens=512` 是演示参数（默认 16384，`nanovllm/config.py:9`）。

---

## 4. 模块清单（13 个）

| id | 名字 | 文件 | 管什么 | 内部关键数据结构（真实字段名） |
|---|---|---|---|---|
| engine | LLMEngine（总调度） | `nanovllm/engine/llm_engine.py:15-90`，配 `nanovllm/config.py:6-25`、`nanovllm/sampling_params.py:4-11` | 构造时起进程、建各部件；`generate` 的主循环：加请求 → 反复 `step` → 收结果 | `ps`、`events`、`model_runner`、`tokenizer`、`scheduler`；`Config` 的 `max_num_batched_tokens / max_num_seqs / max_model_len / gpu_memory_utilization / tensor_parallel_size / enforce_eager / kvcache_block_size / num_kvcache_blocks / eos` |
| seq | Sequence（一条请求的账本） | `nanovllm/engine/sequence.py:14-83` | 一条请求的全部 token、算到哪了、占了哪些块、状态 | `seq_id`、`status`（WAITING/RUNNING/FINISHED）、`token_ids`、`last_token`、`num_tokens`、`num_prompt_tokens`、`num_cached_tokens`、`num_scheduled_tokens`、`is_prefill`、`block_table`、`temperature / max_tokens / ignore_eos` |
| sched | Scheduler（调度器） | `nanovllm/engine/scheduler.py:8-92` | 每一步挑序列、定每条算几个 token；块不够就抢占；算完后记账、判结束 | `waiting`、`running`（两个 deque）、`max_num_seqs`、`max_num_batched_tokens`、`eos`、`block_manager` |
| blocks | BlockManager（KV 块管理） | `nanovllm/engine/block_manager.py:8-120` | KV 块的分配/释放/引用计数；满块的链式哈希与前缀命中 | `blocks: list[Block]`（每块 `block_id / ref_count / hash / token_ids`）、`hash_to_block_id: dict`、`free_block_ids: deque`、`used_block_ids: set` |
| channel | ModelRunner · 派活通道 | `nanovllm/engine/model_runner.py:41-89` | rank 0 把"调哪个方法、带什么参数"写进共享内存、敲 event；worker 循环读取执行；退出收尾 | `shm`（SharedMemory "nanovllm"，2²⁰ 字节）、`event`（rank 0 是列表，worker 是单个）、`rank`、`world_size` |
| inputs | ModelRunner · 输入打包 | `nanovllm/engine/model_runner.py:123-193`，`nanovllm/utils/context.py:5-27` | 把一批序列翻译成 GPU 要的扁平数组，放进全局 Context 给注意力层和输出层读 | `input_ids`、`positions`、`cu_seqlens_q / cu_seqlens_k`、`max_seqlen_q / max_seqlen_k`、`slot_mapping`、`context_lens`、`block_tables`；全局 `_CONTEXT` |
| gpumem | ModelRunner · 显存与 CUDA graph | `nanovllm/engine/model_runner.py:91-121, 195-257` | 预热量峰值 → 按剩余显存切 KV 块 → 录 CUDA graph；decode 时回放 | `kv_cache`（形状 `(2, 层数, 块数, 256, 每卡KV头数, 128)`）、`graphs`（dict 批大小→graph）、`graph_bs`、`graph_pool`、`graph_vars`（`input_ids / positions / slot_mapping / context_lens / block_tables / outputs`） |
| model | Qwen3 模型骨架 | `nanovllm/models/qwen3.py:14-216`，配 `nanovllm/layers/layernorm.py`、`rotary_embedding.py`、`activation.py` | 28 层解码层的堆叠；每层：归一化 → 注意力 → 归一化 → MLP；残差单独带着走 | `embed_tokens`、`layers`、`norm`、`lm_head`；每层 `self_attn / mlp / input_layernorm / post_attention_layernorm`；`packed_modules_mapping` |
| attn | Attention（KV 写入 + 注意力） | `nanovllm/layers/attention.py:10-75` | 先把这一步的新 K/V 按 `slot_mapping` 写进缓存，再调 flash-attn 算注意力 | `k_cache`、`v_cache`（指向 `kv_cache` 的一片）、`num_heads`、`num_kv_heads`、`head_dim`、`scale` |
| linear | 并行线性层 | `nanovllm/layers/linear.py:7-156` | 按列切（QKV、gate_up）各算各的；按行切（o_proj、down_proj）算完 `all_reduce` 相加 | `tp_rank`、`tp_size`、`tp_dim`、`weight`、`weight.weight_loader`、`output_sizes`、`num_heads / num_kv_heads / head_size` |
| vocab | 词表并行：Embedding 与 LM Head | `nanovllm/layers/embed_head.py:9-66` | 词表按行切两半；查表后 `all_reduce` 拼回；输出层只取每条序列最后一个位置，`gather` 到 rank 0 | `num_embeddings_per_partition`、`vocab_start_idx`、`vocab_end_idx`、`weight` |
| sampler | Sampler（采样器） | `nanovllm/layers/sampler.py:5-12`，`nanovllm/engine/model_runner.py:190-193` | 按温度缩放 → softmax → 除以指数噪声取最大，得到每条序列的下一个 token | `logits`、`temperatures`、`probs`、`sample_tokens` |
| loader | Loader（权重加载） | `nanovllm/utils/loader.py:8-28` | 逐个读 safetensors 里的张量，按名字找到参数，交给参数自带的 `weight_loader` 切片装入 | `packed_modules_mapping`、`weight_loader`、`default_weight_loader` |

外部资源 id 建议：`gpu0`、`gpu1`、`shm`（共享内存 + Event）、`nccl`、`disk`。

---

## 5. 外部资源

| 资源 | 里面有什么 | 谁在用、怎么接上 |
|---|---|---|
| **GPU（每个 rank 一张）** | ① **权重**：Qwen3-0.6B 约 5.96 亿参数（按第 7.2 节尺寸算），bf16 约 1.2 GB【推断】；两卡时每卡约一半（线性层和词表都切了，RMSNorm 的小向量每卡一份）。② **KV cache**：一整块张量 `kv_cache`，形状 `(2, 28, num_kvcache_blocks, 256, 每卡KV头数, 128)`（`nanovllm/engine/model_runner.py:115`），第 0 维 K/V，第 1 维层；每层的 Attention 拿到 `kv_cache[0, 层]` 和 `kv_cache[1, 层]` 两片（`:116-121`）。③ **CUDA graph**：36 张录像共用一个显存池（`:234-246`）和一组固定输入/输出缓冲 `graph_vars`（`:250-257`）。④ 旋转位置编码的 cos/sin 表（`nanovllm/layers/rotary_embedding.py:29-35`）、运行时激活。 | `ModelRunner.__init__` 设好当前卡（`model_runner.py:27`）、把默认设备改成 cuda（`:30`）再建模型，所以权重直接建在卡上；KV 由 `allocate_kv_cache` 一次性申请（`:103-121`）；写 KV 用 Triton 内核 `store_kvcache_kernel`（`nanovllm/layers/attention.py:10-40`），读 KV 用 flash-attn（`:67-74`）。CPU→GPU 的输入都先放锁页内存再异步拷（如 `model_runner.py:164-168`）；`.tolist()` 把采样结果拷回 CPU，这里 CPU 会等 GPU 算完（`:218`）。 |
| **共享内存 "nanovllm" + Event** | 1 MiB 字节缓冲：前 4 字节长度 + pickle 的 `[方法名, 参数…]` | rank 0 建（`create=True`，`model_runner.py:43`），worker 在 barrier 之后按名字挂上（`:46-47`）；退出时各自 close，rank 0 再 unlink（`:51-55`）。Event 由 `LLMEngine` 用 spawn 上下文创建并传给 worker（`llm_engine.py:26-27`）。只有两卡及以上才有（`model_runner.py:41`）。在 Linux 上它通常表现为 /dev/shm 下的文件【外部：Python SharedMemory 的实现】。 |
| **NCCL 进程组** | GPU 之间的集合通信 | `dist.init_process_group("nccl", "tcp://localhost:2333", ...)`（`model_runner.py:26`）；TCP 只用来汇合，张量走 NCCL【外部】。使用点：`all_reduce`（`linear.py:155`，`embed_head.py:41`）、`gather`（`embed_head.py:64`）、`barrier`（`model_runner.py:44, 46, 53`）、`destroy_process_group`（`:59`）。 |
| **磁盘上的模型目录** | `config.json`、分词器文件、`*.safetensors` | `Config` 断言它是目录并读 `config.json`（`nanovllm/config.py:21, 24`）；`AutoTokenizer.from_pretrained`（`llm_engine.py:32`）只在 rank 0；`load_model` 用 glob 找所有 `*.safetensors`、以 CPU 方式打开逐个读张量（`nanovllm/utils/loader.py:14-16`），每个 rank 各读一遍。example.py 自己也另外加载了一次分词器，用来套聊天模板（`example.py:8, 16-23`）。 |
| **CUDA graph** | 每个批大小一张录好的 decode 前向 | 构造时录（`model_runner.py:36-37, 222-257`），`enforce_eager=True` 时不录；decode 且批大小 ≤512 时回放（`:197-211`）。 |
| **编译出来的 GPU 内核** | Triton 内核（`attention.py:10`）；`@torch.compile` 修饰的 RMSNorm、旋转编码、SiluAndMul、Sampler（`layernorm.py:16, 28`，`rotary_embedding.py:37`，`activation.py:8`，`sampler.py:7`） | 第一次调用时编译【外部：torch.compile / triton 的行为】；预热那次前向会触发大部分编译【推断】。可以只在"开机"一课提一句，不单独画。 |

---

## 6. 外层的几课

每步格式：**线程｜模块｜做了什么｜代码**。线程：橙 = rank 0 主线程，蓝 = rank 1 主线程。数据全部取自第 7 节。

### 第 0 课 · 认识 nano-vllm（无步骤，只有标注）

开场白（建议）：nano-vllm 是一个库，跑在你的进程里。演示用两张卡，所以有两块板：板 0 是你的进程（你的代码 + 整个引擎），板 1 是它替你起的第二个进程，只负责跑另一半模型。板外是两张 GPU、一个共享内存小窗口、GPU 之间的 NCCL 线，以及磁盘上的模型目录。

标注建议：你的代码（`example.py:24` 调 `generate`）｜LLMEngine · 总调度｜Scheduler · 每一步挑谁｜BlockManager · 显存切成块｜ModelRunner · 把活交给 GPU｜板 1 · 第二个进程（只有模型）｜共享内存 · 派命令｜NCCL · 两卡合账｜GPU · 权重 + KV 块｜磁盘 · 模型目录。

### 第 1 课 · 开机：两个进程怎么搭起来（10 步）

| # | 线程 | 模块 | 做了什么 | 代码 |
|---|---|---|---|---|
| 1 | 橙 | 你的代码→engine | 你写 `LLM(path, tensor_parallel_size=2, max_num_batched_tokens=512)`。`LLM` 就是 `LLMEngine`；它从参数里挑出 Config 认识的字段建 Config，并把序列的块大小设成 256。 | `nanovllm/engine/llm_engine.py:17-21` |
| 2 | 橙 | engine | Config 自检：目录存在、块大小是 256 的倍数、卡数 1–8；读 config.json；`max_model_len = min(4096, 40960) = 4096`。 | `nanovllm/config.py:20-25` |
| 3 | 橙 | engine | 用 spawn 起 rank 1 进程，入口就是 `ModelRunner(config, 1, event)`，并给它一个 Event。板 1 和蓝色小人出现。 | `nanovllm/engine/llm_engine.py:22-30` |
| 4 | 橙+蓝 | channel | 两个进程各自加入 NCCL 组（在这里互相等到对方【外部：NCCL 建组的行为】），各自绑定 cuda:0 / cuda:1，把默认精度改 bf16、默认设备改 cuda。 | `nanovllm/engine/model_runner.py:17-30` |
| 5 | 橙+蓝 | model / loader | 各建一份"半宽"的 Qwen3（每卡 8 个注意力头、4 个 KV 头），从磁盘读 safetensors，只留自己那一半。 | `nanovllm/engine/model_runner.py:31-33` |
| 6 | 橙+蓝 | gpumem | 预热：造 1 条 512 个 0 的假序列跑一次 prefill，量出峰值显存。此时 KV 还没分配，不写缓存。 | `nanovllm/engine/model_runner.py:91-101` |
| 7 | 橙+蓝 | gpumem | 按剩下的显存切 KV 块：每块每卡 14 MiB，算出 5 块【假设】；每层的 Attention 领到自己那一片。 | `nanovllm/engine/model_runner.py:103-121` |
| 8 | 橙+蓝 | gpumem | 录 CUDA graph：批大小从 512 往下到 1，共 36 张，共用一个显存池。 | `nanovllm/engine/model_runner.py:238-248` |
| 9 | 橙+蓝 | channel / shm | rank 0 建 1 MiB 共享内存 "nanovllm"，两边过 barrier；rank 1 过了才挂上它，进入 loop 等 event——蓝色小人躺下。 | `nanovllm/engine/model_runner.py:41-48` |
| 10 | 橙 | engine | rank 0 回到 LLMEngine：加载分词器、记下 eos、建 Scheduler（BlockManager 拿到 5 块，空闲队列 [0,1,2,3,4]）、注册退出钩子。 | `nanovllm/engine/llm_engine.py:31-35` |

### 第 2 课 · 请求 A 出第一个 token（engine 第 1、2 步，12 步）

| # | 线程 | 模块 | 做了什么 | 代码 |
|---|---|---|---|---|
| 1 | 橙 | 你的代码→engine | `generate([A, B, C], [spA, spB, spC])`：参数可以每条一份；逐条 `add_request`。 | `nanovllm/engine/llm_engine.py:60-70` |
| 2 | 橙 | engine→seq→sched | 字符串先编码成 token：A 是 767 个；建 Sequence（seq_id 1，WAITING，块表空），排进等待队列 [A, B, C]。 | `nanovllm/engine/llm_engine.py:43-47` |
| 3 | 橙 | engine→sched | 主循环第 1 步：`step` 先问调度器。排头是 A，预算剩 512；A 没有块表 → 问 BlockManager 能不能分、有没有缓存：哈希表还空，没命中，5 块够 3 块 → 返回 0。 | `nanovllm/engine/scheduler.py:30-39` |
| 4 | 橙 | sched | A 要算 767 个，预算只有 512；但它是这一批的第一个，允许切块。 | `nanovllm/engine/scheduler.py:39-43` |
| 5 | 橙 | blocks | 一次给足 3 块 [0, 1, 2]——按全长 767 分，不是按这一步的 512。空闲队列剩 [3, 4]。 | `nanovllm/engine/block_manager.py:75-92` |
| 6 | 橙 | sched | 这一步只算 512 个；A 没算完，留在等待队列排头。回到循环发现预算已是 0 → 停。B、C 这一步没机会。 | `nanovllm/engine/scheduler.py:44-55` |
| 7 | 橙→蓝 | channel | `call("run", [A], True)`：rank 0 把命令写进共享内存、敲 event，不等回音就自己开跑；rank 1 醒来读走，也开跑。 | `nanovllm/engine/model_runner.py:85-89` |
| 8 | 橙+蓝 | inputs | 打包：input_ids = s0…s511，positions 0…511，槽 0…255（块 0）和 256…511（块 1），cu_seqlens = [0, 512]；不需要块表。 | `nanovllm/engine/model_runner.py:129-170` |
| 9 | 橙+蓝 | model→attn | 28 层逐层：先把这 512 个 K/V 写进槽 0…511，再做因果注意力。 | `nanovllm/layers/attention.py:59-70` |
| 10 | 橙+蓝→橙 | vocab→sampler | 只取最后一个位置（第 511 个）算 logits；rank 1 把它那半词表 gather 给 rank 0；rank 0 采样出一个 token，rank 1 返回 None。 | `nanovllm/engine/model_runner.py:214-220` |
| 11 | 橙 | sched→blocks | 记账：块 0、1 已经写满 → 算哈希 h0、h1 登记进表；A 的 prefill 还没完 → **刚采的 token 扔掉**。 | `nanovllm/engine/scheduler.py:81-87` |
| 12 | 橙 | sched | 第 2 步：A 已有块表，剩 255 个；这次算完 → 转 RUNNING 进运行队列（同一步 B、C 也上车，见第 4 课）；采出的 A#1 留下，A 变成 768 个 token。 | `nanovllm/engine/scheduler.py:40-51` |

### 第 3 课 · 一次 decode：三条序列各出一个 token（engine 第 3 步，12 步）

| # | 线程 | 模块 | 做了什么 | 代码 |
|---|---|---|---|---|
| 1 | 橙 | sched | 等待队列空 → 没有 prefill 可做，进 decode：从运行队列依次取 A、B、C。 | `nanovllm/engine/scheduler.py:54-59` |
| 2 | 橙 | blocks | 问能不能再写一个 token：A 现在 768 个，768 % 256 = 0 ≠ 1，不需要新块；B 531、C 11 同理。 | `nanovllm/engine/block_manager.py:103-108` |
| 3 | 橙 | sched | 每条只算 1 个 token，`is_prefill` 置 False；按原顺序放回运行队列 [A, B, C]。 | `nanovllm/engine/scheduler.py:66-73` |
| 4 | 橙→蓝 | channel / seq | 派活时 decode 序列只带最后一个 token，不带整段 token（KV 早在缓存里）。 | `nanovllm/engine/sequence.py:72-83` |
| 5 | 橙+蓝 | inputs | 打包：input_ids [A#1, B#1, C#1]，positions [767, 530, 10]，context_lens [768, 531, 11]，槽 [767, 786, 1034]，块表 [[0,1,2],[0,1,3],[4,-1,-1]]。 | `nanovllm/engine/model_runner.py:172-188` |
| 6 | 橙+蓝 | gpumem | 批大小 3 → 选录好的批大小 4 的 graph；输入抄进固定缓冲，多出的第 4 行槽号填 -1；回放。回放时 CPU 不再逐层调 Python，GPU 照录像执行。 | `nanovllm/engine/model_runner.py:196-211` |
| 7 | 橙+蓝 | attn | 每层：3 个新 K/V 写进槽 767 / 786 / 1034，再按块表读各自的全部历史 K/V。 | `nanovllm/layers/attention.py:59-74` |
| 8 | 橙+蓝 | linear / nccl | 每层两次 `all_reduce`（o_proj 后、down_proj 后），把两卡各算一半的结果加起来。会合的是两张 **GPU**：NCCL 对 CPU 是异步的，这一步还在 CUDA graph 里；两个主线程都不在这里等，rank 0 只在采样结果拷回 CPU（`.tolist()`，`model_runner.py:218`）时才等 GPU。 | `nanovllm/layers/linear.py:152-156` |
| 9 | 橙+蓝 | vocab | graph 外算 logits；rank 1 的半张词表 gather 到 rank 0 拼成整张。 | `nanovllm/layers/embed_head.py:56-66` |
| 10 | 橙 | sampler | rank 0 采样，得到 A#2、B#2、C#2。 | `nanovllm/layers/sampler.py:8-12` |
| 11 | 橙 | sched→blocks | 记账：A 的块 2 刚好写满（a0…a254 + A#1）→ 登记 h2；三条各追加一个 token；都没结束。 | `nanovllm/engine/scheduler.py:81-92` |
| 12 | 橙 | engine | `step` 返回：没有完成的；token 数记成 -3（负号表示这是 decode 步，用来分开统计吞吐）。 | `nanovllm/engine/llm_engine.py:49-55` |

### 第 4 课 · 前缀缓存命中：B 只算 18 个 token（engine 第 2 步，以 B 为主角；末尾跳到第二次 generate）（11 步）

| # | 线程 | 模块 | 做了什么 | 代码 |
|---|---|---|---|---|
| 1 | 橙 | sched | 第 2 步：先排 A 剩下的 255 个；预算还剩 257。 | `nanovllm/engine/scheduler.py:40-47` |
| 2 | 橙 | blocks | 轮到 B：取 B 的第 0 块（s0…s255）算哈希 = h0，表里有 → 块 0，内容逐个比对一致 → 命中 1 块；块 0 正被 A 用着，所以不用占新块。 | `nanovllm/engine/block_manager.py:62-70` |
| 3 | 橙 | blocks | 第 1 块：以 h0 为前缀再算 = h1 → 块 1 → 命中 2 块。B 共 3 块，最后一块不查。空闲 2 块 ≥ 还需 1 块 → 返回 2。 | `nanovllm/engine/block_manager.py:62-73` |
| 4 | 橙 | sched | B 只需算 530 − 2×256 = 18 个，≤ 257，放行。 | `nanovllm/engine/scheduler.py:35-43` |
| 5 | 橙 | blocks | 分配：块 0、1 的引用计数 1→2，B 的块表先记 [0, 1]；再从空闲队列拿新块 3；B 的 `num_cached_tokens` = 512。 | `nanovllm/engine/block_manager.py:75-92` |
| 6 | 橙 | sched | B 排上 18 个、转 RUNNING；C 也排上 10 个（块 4）。这一步一共 283 个 token。 | `nanovllm/engine/scheduler.py:44-52` |
| 7 | 橙+蓝 | inputs | B 只送 18 个 token，位置 512…529，槽 768…785；因为 K 的总长 1307 > Q 的总长 283，打包时带上块表。 | `nanovllm/engine/model_runner.py:138-163` |
| 8 | 橙+蓝 | attn | 先写新 K/V；因为带了块表，注意力的 K/V 直接从缓存读：B 的 18 个查询各自看到位置 0 到自己（因果），最多 530 个键，其中 512 个在块 0、1 里——是第 1 步替 A 写下的。 | `nanovllm/layers/attention.py:59-70` |
| 9 | 橙+蓝 | vocab | 只取三条序列各自最后一个位置：下标 [254, 272, 282]。 | `nanovllm/layers/embed_head.py:56-60` |
| 10 | 橙 | blocks | 记账：B 这一步没有写满新块（530 // 256 = 2，起点也是 2）→ 不登记新哈希；B 得到 B#1。 | `nanovllm/engine/block_manager.py:110-113` |
| 11 | 橙 | blocks | **跳时间：所有请求都结束后，又调了一次 generate，请求 D。** 块 0、1 已经没人用（引用计数 0，在空闲队列里），但哈希还在表里 → D 照样命中，把它们从空闲队列里摘出来。 | `nanovllm/engine/block_manager.py:83-88` |

### 第 5 课 · 显存不够：抢占（engine 第 4、5 步，11 步）

| # | 线程 | 模块 | 做了什么 | 代码 |
|---|---|---|---|---|
| 1 | 橙 | sched→blocks | 第 4 步 decode，取出 A：769 % 256 = 1，新 token 要进一个新块；空闲 0 块 → 不行。 | `nanovllm/engine/scheduler.py:58-60` |
| 2 | 橙 | sched | 运行队列里还有 [B, C] → 抢占队尾的 C（最后进来的那个）。 | `nanovllm/engine/scheduler.py:60-62` |
| 3 | 橙 | sched→blocks | C 退回 WAITING、重新算 prefill；它的块 4 引用计数归 0 → 回空闲队列 [4]；块表清空；C 插回等待队列最前面。C 已生成的 2 个 token 留在它的 token 列表里。 | `nanovllm/engine/scheduler.py:75-79` |
| 4 | 橙 | sched→blocks | 再问一次：A 现在能写了 → 拿到块 4，块表 [0, 1, 2, 4]。 | `nanovllm/engine/scheduler.py:60-70` |
| 5 | 橙 | sched | 取出 B：532 个，不用新块 → 排上。本步只有 [A, B]。 | `nanovllm/engine/scheduler.py:58-73` |
| 6 | 橙+蓝 | inputs / gpumem | 批大小 2 → 批大小 2 的 graph；A 的新 K/V 写进槽 1024（块 4 的第 0 格），B 的写进槽 787。 | `nanovllm/engine/model_runner.py:177-181` |
| 7 | 橙 | sched→blocks | 记账：B 拿到第 3 个 token，等于它的 max_tokens 3 → 结束；倒着释放它的块 [3, 1, 0]：块 3 归 0 回空闲队列，块 1、0 只是从 2 减到 1（A 还在用）。 | `nanovllm/engine/scheduler.py:88-92` |
| 8 | 橙 | engine | `step` 把 (2, [B#1, B#2, B#3]) 交回主循环，记进结果表。 | `nanovllm/engine/llm_engine.py:84-86` |
| 9 | 橙 | sched→blocks | 第 5 步：等待队列有 C → 先做 prefill。C 有 12 个 token，要 1 块，空闲 [3] 够 → 给块 3；这一步 12 个全排上 → C 当场转 RUNNING，进运行队列 [A, C]。 | `nanovllm/engine/scheduler.py:30-52` |
| 10 | 橙+蓝 | inputs / attn | C 的 12 个 token（10 个 prompt + 2 个之前生成的）全部重算，写进槽 768…779。它原来的块 4 从没写满、没有哈希，也早给了 A，所以没有缓存可用。这一步 A 停着等（prefill 优先）。 | `nanovllm/engine/model_runner.py:138-161` |
| 11 | 橙 | sched | 记账：C 得到 C#3，追加到它的 token 列表（13 个）。 | `nanovllm/engine/scheduler.py:81-89` |

---

## 7. 全局示例数据（所有场景共用；用不到的可以不提，但不许改）

### 7.1 配置

| 项 | 值 | 性质 |
|---|---|---|
| 模型 | `~/huggingface/Qwen3-0.6B/` | 照 example.py:7 |
| 卡数 `tensor_parallel_size` | 2 | 【演示参数】（默认 1，`nanovllm/config.py:13`；example.py 用 1） |
| `enforce_eager` | False（录 CUDA graph） | 默认值（`nanovllm/config.py:14`；example.py 传了 True） |
| `max_num_batched_tokens`（一步最多算多少 token） | **512** | 【演示参数】（默认 16384，`nanovllm/config.py:9`）。调小是为了让 A 被切块、B 晚一步上车从而能命中前缀缓存 |
| `max_num_seqs` | 512 | 默认值（`config.py:10`） |
| `max_model_len` | 4096 | 默认 4096 与模型的 40960 取小（`config.py:11, 25`） |
| `gpu_memory_utilization` | 0.9 | 默认值（`config.py:12`） |
| `kvcache_block_size`（每块 token 数） | **256** | 默认值，且必须是 256 的倍数（`config.py:17, 22`）——所以演示**不缩小块**，示例 prompt 做长 |
| KV 块总数 `num_kvcache_blocks` | **5（每卡都是 5）** | 【假设】。真实值由空闲显存算出（`model_runner.py:113`），量级是几百到几千块（两卡每卡每块 14 MiB：24 GB 的卡约 1400 块，80 GB 的约 5000 块）【推断，取决于显卡】。这个字段虽在 Config 里，但传了也会被这里覆盖 |
| 预热 | 1 条 512 个 0 的假序列 | 由演示参数推出：`min(512, 4096) = 512`，`min(512 // 512, 512) = 1`（`model_runner.py:94-97`）。默认参数下是 4 条 × 4096 |
| CUDA graph 批大小 | 1, 2, 4, 8, 16, 32, …, 512，共 36 个 | 由默认 `max_num_seqs` 推出（`model_runner.py:226, 234`） |

### 7.2 模型尺寸（Qwen3-0.6B）【外部：来自模型的 config.json，不在本仓库】

28 层；hidden 1024；注意力头 16、KV 头 8、head_dim 128；MLP 中间维 3072；词表 151936；`max_position_embeddings` 40960；`tie_word_embeddings` = true；bf16；`attention_bias` = false（所以有 q_norm / k_norm，`nanovllm/models/qwen3.py:68-70, 133`）。
按这些尺寸算参数量 ≈ 5.96 亿（其中词嵌入 1.56 亿）。

**两卡切分后每卡**（由 `linear.py`、`embed_head.py`、`qwen3.py:29-38` 算出）：
- 注意力头 8、KV 头 4；`q_size` = 1024，`kv_size` = 512；QKV 输出 2048 行：q 占 [0, 1024)、k 占 [1024, 1536)、v 占 [1536, 2048)（`linear.py:111, 117-125`）。
- o_proj：每卡输入 1024 → 输出 1024，算完 all_reduce。
- gate_up：每卡 3072 行：gate 占 [0, 1536)、up 占 [1536, 3072)（`linear.py:89-90`）；down_proj：每卡输入 1536 → 输出 1024，算完 all_reduce。
- 词表：每卡 75968 行；rank 0 管 [0, 75968)，rank 1 管 [75968, 151936)（`embed_head.py:21-23`）。
- 一次前向的通信：词嵌入 1 次 all_reduce + 每层 2 次 × 28 = 57 次 all_reduce，输出层 1 次 gather。

### 7.3 KV 块的大小

- 每块字节数 = 2（K 和 V）× 28 层 × 256 token × 每卡 KV 头数 × 128 × 2 字节（`model_runner.py:112`）。
  - 一卡：KV 头 8 → **28 MiB / 块**（29,360,128 字节）。
  - 两卡：KV 头 4 → **每卡 14 MiB / 块**（14,680,064 字节）。同一个块号在两张卡上都存在，各存一半的 KV 头。
- `kv_cache` 张量（两卡、每卡）：`(2, 28, 5, 256, 4, 128)`，共 70 MiB。
- 算出 5 块的**假想**数字（每卡，【假设】，只为让公式落地）：total = 2048 MiB，used = 1720 MiB，peak = 640 MiB，current = 590 MiB（current 不会小于每卡权重 568.5 MiB + 旋转编码表 20 MiB）→ 2048×0.9 − 1720 − 640 + 590 = 73.2 MiB → 73.2 // 14 = **5**（`model_runner.py:106-113`）。
- **槽号** = 块号 × 256 + 块内位置（`model_runner.py:154-160, 181`）。5 块共 1280 个槽：块 0 = 槽 0–255，块 1 = 256–511，块 2 = 512–767，块 3 = 768–1023，块 4 = 1024–1279。

### 7.4 请求

token id 都是**示意**（真实 id 由分词器决定）。命名：系统提示的 token 记 s0…s511，A 的问题 a0…a254，B 的问题 b0…b17，C 的 c0…c9；生成的 token 记 A#1、A#2…。

| 请求 | 文字（示意） | token 数 | SamplingParams | seq_id |
|---|---|---|---|---|
| **S（共享前缀）** | 系统提示："你是某品牌洗衣机的客服助手。以下是产品手册：……"（套好聊天模板后恰好 512 个 token，【假设】；S 一直包到用户那一轮的开头 `<|im_start|>user\n` 为止，A、B 的问题从这之后才不同，所以前 512 个 token 逐个相同） | 512 = 2 整块 | — | — |
| **A** | S + "我的洗衣机报 E21，下面是面板记录和操作经过：……（一长段）这是怎么回事？" | 767 = 512 + 255 | temperature 0.6，max_tokens 256（照 example.py:11） | 1 |
| **B** | S + "保修期多长？过了保修期还能免费修吗？"（问题 + 模板收尾 `<|im_end|>\n<|im_start|>assistant\n` 共 18 个） | 530 = 512 + 18 | temperature 0.6，max_tokens **3**【演示参数：让 B 早点结束、腾出块】 | 2 |
| **C** | "自我介绍"（仿 example.py:13 的 "introduce yourself"，那句套模板后是 11 个），套聊天模板，无系统提示 | 10 | temperature 0.6，max_tokens **8**【演示参数】 | 3 |
| **D**（尾声，第二次 generate） | S + 另一个 20 token 的问题 | 532 = 512 + 20 | temperature 0.6（之后不追） | 4 |

- seq_id 从 1 开始，因为预热时那条假序列用掉了 0（`model_runner.py:97`，`sequence.py:16, 19`）。
- 【假设】A、B、C 都没有提前采到 EOS，各自写满自己的 max_tokens。
- 三条请求在一次 `generate` 里按 A、B、C 的顺序加入（`llm_engine.py:69-70`）。
- 真实 token 号举例（只给词表并行场景用）：C 的第一个 token 是 `<|im_start|>` = 151644【外部，需核对】，在 rank 1 那半词表里（151644 − 75968 = 75676）；C 的第二个 token "user" = 872【外部，落在 rank 0 那半】。eos 是分词器的 eos_token_id（`llm_engine.py:33`），Qwen3 是 `<|im_end|>` = 151645【外部，需核对】。

### 7.5 每个块装着什么

| 块 | 内容（位置） | 第一次被谁拿到 | 哈希 |
|---|---|---|---|
| 0 | s0…s255（位置 0–255） | A，第 1 步 | **h0** = xxh64(s0…s255)，第 1 步记账时登记 |
| 1 | s256…s511（位置 256–511） | A，第 1 步 | **h1** = xxh64(h0 的 8 字节小端 ‖ s256…s511)，第 1 步登记 |
| 2 | a0…a254（位置 512–766）+ A#1（位置 767） | A，第 1 步 | **h2** = xxh64(h1 ‖ a0…a254, A#1)，第 3 步记账时登记（这一步 A#1 的 K/V 写进第 255 格，块满了） |
| 3 | 先是 B 的 b0…b17 + B#1、B#2（位置 512–531）；第 5 步起给了 C：c0…c9, C#1, C#2 … | B，第 2 步；C，第 5 步 | 从不满，没有哈希 |
| 4 | 先是 C 的 c0…c9 + C#1（位置 0–10）；第 4 步起给了 A：A 的位置 768 起 | C，第 2 步；A，第 4 步 | 在本例里从不满，没有哈希 |

哈希计算：`compute_hash(token_ids, prefix)`，有前缀时先喂前缀的 8 字节小端，再喂 token 数组的字节（`block_manager.py:35-41`）。块换主人时只清元数据，不清显存里的旧 K/V（`block_manager.py:20-23, 43-51`；第 5 步刚结束时块 3 的第 12–19 格仍是 B 的旧数据，不会被读到，因为长度只到 12；第 6–10 步 C 依次覆盖第 12–16 格，之后只剩第 17–19 格是 B 的）【推断】。

### 7.6 逐步时间线（engine 的 step 编号）

| step | 类型 | 本步的序列（已缓存 → 本步算几个，块表） | 本步 token 数 | 之后：空闲队列 / 引用计数(块0..4) / 哈希表 | 之后：各序列长度、状态 |
|---|---|---|---|---|---|
| 开机后 | — | — | — | 空闲 [0,1,2,3,4] / 0,0,0,0,0 / {} | 等待 [A,B,C] |
| **1** | prefill | A（0 → 512，[0,1,2]）——切块，只算前 512 | 512 | [3,4] / 1,1,1,0,0 / {h0→0, h1→1} | A 767（已算 512），仍在等待排头；采到的 token 扔掉。B、C 没排上（预算用光） |
| **2** | prefill | A（512 → 255，[0,1,2]）；B（**命中 512** → 18，[0,1,3]）；C（0 → 10，[4]） | 283 | [] / 2,2,1,1,1 / {h0,h1} | A 768、B 531、C 11，全部 RUNNING；运行 [A,B,C] |
| **3** | decode | A、B、C 各 1 个（批 3 → graph 4） | 3 | [] / 2,2,1,1,1 / {h0, h1, **h2→2**} | A 769、B 532、C 12 |
| **4** | decode | A 要新块、空闲 0 → **抢占 C**（块 4 回空闲）→ A 拿块 4，块表 [0,1,2,4]；B 1 个（批 2） | 2 | B 结束、释放 → [3] / 1,1,1,0,1 / {h0,h1,h2} | A 770；**B 结束**（533 个，产出 3 个）；C 12，WAITING；等待 [C]，运行 [A] |
| **5** | prefill | C（0 → 12，[3]）——全部重算；A 本步不动 | 12 | [] / 1,1,1,1,1 / {h0,h1,h2} | C 13，RUNNING；运行 [A,C] |
| 6–10 | decode | A、C（批 2） | 2 | 第 10 步 C 结束 → [3] / 1,1,1,0,1 | 第 10 步 **C 结束**（18 个，产出 8 个） |
| 11–258 | decode | 只有 A（批 1） | 1 | 第 258 步 A 结束，倒序释放 [4,2,1,0] → 空闲 **[3,4,2,1,0]** / 全 0 / {h0→0, h1→1, h2→2} 仍在 | 第 258 步 **A 结束**（1023 个，产出 256 个）。A 不会再要新块：最长 1023 < 4×256 |
| 尾声 | prefill | 第二次 generate：D（命中块 0、1，**从空闲队列里摘出**；新块 3）→ 块表 [0,1,3]，算 20 个 | 20 | 空闲 [4,2] / 1,1,0,1,0 | D 的 seq_id 是 4 |

- **完成顺序** B（第 4 步）→ C（第 10 步）→ A（第 258 步）；`generate` 按 seq_id 排序后返回 **[A, B, C]**（`llm_engine.py:88`）。
- **每步调度器挑了谁**：1 = [A(切块)]；2 = [A, B, C]；3 = [A, B, C]；4 = [A, B]（C 被抢占）；5 = [C]；6–10 = [A, C]；11–258 = [A]。

### 7.7 每步送上 GPU 的数组（rank 0、rank 1 完全相同）

| step | input_ids | positions | slot_mapping | 其余 |
|---|---|---|---|---|
| 1 | s0…s511 | 0…511 | 0…255（块 0）, 256…511（块 1） | cu_seqlens_q = cu_seqlens_k = [0, 512]；max_seqlen 512；**无块表**；取 logits 的下标 [511] |
| 2 | a0…a254, b0…b17, c0…c9（共 283） | 512…766, 512…529, 0…9 | 512…766（块 2）, 768…785（块 3）, 1024…1033（块 4） | cu_seqlens_q = [0, 255, 273, 283]；cu_seqlens_k = [0, 767, 1297, 1307]；max_seqlen_q 255、max_seqlen_k 767；1307 > 283 → **块表** [[0,1,2],[0,1,3],[4,-1,-1]]；logits 下标 [254, 272, 282] |
| 3 | A#1, B#1, C#1 | 767, 530, 10 | 767, 786, 1034 | context_lens [768, 531, 11]；块表 [[0,1,2],[0,1,3],[4,-1,-1]]；用批大小 4 的 graph，第 4 行槽号 -1、context_len 0 |
| 4 | A#2, B#2 | 768, 531 | 1024, 787 | context_lens [769, 532]；块表 [[0,1,2,4],[0,1,3,-1]]；批大小 2 的 graph |
| 5 | c0…c9, C#1, C#2 | 0…11 | 768…779（块 3） | cu_seqlens = [0, 12]；无块表；logits 下标 [11] |
| 6 | A#3, C#3 | 769, 12 | 1025, 780 | context_lens [770, 13]；块表 [[0,1,2,4],[3,-1,-1,-1]]；批大小 2 的 graph |

派活时的 Sequence 瘦身（`sequence.py:72-74`）：第 3 步 A 被 pickle 成 `(768, 767, 767, 1, [0,1,2], A#1)`，即 (num_tokens, num_prompt_tokens, num_cached_tokens, num_scheduled_tokens, block_table, last_token)；第 1、2、5 步是 prefill，带的是整段 token 列表。

### 7.8 采样小例子【假设：词表缩成 4 个词，噪声值是假设的一次抽样】

第 3 步 A 那一行，temperature 0.6：
- logits [2.0, 1.0, 0.5, −1.0] ÷ 0.6 → [3.333, 1.667, 0.833, −1.667]
- softmax → [0.783, 0.148, 0.064, 0.005]
- 指数噪声 E = [2.5, 0.2, 0.9, 0.4] → 概率 ÷ E = [0.313, 0.739, 0.071, 0.013] → 最大是第 1 个词（概率只有 0.148 的那个）
- 换一次噪声 E′ = [0.8, 0.9, 1.5, 0.6] → [0.978, 0.164, 0.043, 0.009] → 第 0 个词

---

## 8. 每个模块的内部场景该演什么

每个场景都按第 7 节的数据取数。步骤骨架是"一步只做一件事"的粒度；循环演前两三轮，其余"照此类推"。

### 8.1 engine · LLMEngine：generate 的主循环

- **讲哪件事**：一次 `generate` 从收下三条 prompt 到按顺序交回三段文字，中间就是"问调度器 → 交给 GPU → 记账"转 258 圈。
- **用的数据**：A/B/C、7.6 的时间线、完成顺序 B→C→A。
- **步骤骨架**
  1. 构造：从参数里只挑 Config 的字段（`nanovllm/engine/llm_engine.py:18-20`）
  2. 把序列的块大小设成 256（`:21`）
  3. 起 rank 1，记进 `ps`、`events`（`:22-30`）
  4. 建 rank 0 的 ModelRunner（`:31`，内部见 8.5–8.7）
  5. 分词器、`config.eos`（`:32-33`）
  6. 建 Scheduler，注册退出（`:34-35`）
  7. `generate`：开进度条；单个 SamplingParams 会被复制成列表，本例传的就是列表（`:66-68`）
  8. 逐条 `add_request`：编码 → Sequence → 进等待队列（`:69-70, 43-47`）
  9. 循环条件：等待和运行都空才停（`:73, 57-58`；`scheduler.py:19-20`）
  10. 第 1 步 `step`：调度 → 本步 token 数 512（`:49-51`）
  11. `call("run")` 拿回 token；`postprocess` 记账（`:52-53`）
  12. 只收已结束的序列：第 1 步没有（`:54`）
  13. 吞吐：正数记 prefill、负数记 decode（`:51, 76-79`）
  14. 第 4 步：收到 (2, B 的 3 个 token)（`:84-86`）
  15. 跳时间：第 10 步收到 C、第 258 步收到 A（`:84-86`）
  16. 按 seq_id 排序 [1, 2, 3] → 解码成文字返回（`:88-90`）
- **最值得讲**：完成顺序是 B、C、A，返回顺序却是 A、B、C——结果先放在以 seq_id 为键的字典里，最后排序（`:85, 88`）。顺带：seq_id 从 1 开始，因为预热那条假序列用掉了 0（`model_runner.py:97`）。

### 8.2 seq · Sequence：一条请求的账本

- **讲哪件事**：A 的各个计数器在第 0–4 步怎么变；顺带 C 被抢占后账本剩下什么。
- **用的数据**：A（767 → 768 → 769 → 770）、C 的抢占。
- **步骤骨架**
  1. 建 A：seq_id 1、WAITING、token_ids 767 个、last_token a254、num_tokens = num_prompt_tokens = 767、num_cached_tokens 0、num_scheduled_tokens 0、is_prefill True、block_table []（`nanovllm/engine/sequence.py:18-31`）
  2. `num_blocks` = (767 + 255) // 256 = 3（`:55-57`）
  3. `last_block_num_tokens` = 767 − 2×256 = 255（`:59-61`）
  4. `block(0)` = token_ids[0:256] = s0…s255（`:63-65`）
  5. 第 1 步：调度器写入 block_table [0,1,2]、num_scheduled_tokens 512（`scheduler.py:45-46`）
  6. prefill 时 pickle 带整段 token（`:72-74`）
  7. 记账：num_cached_tokens 0→512，num_scheduled_tokens 归 0，token 扔掉（`scheduler.py:84-87`）
  8. 第 2 步：num_scheduled_tokens 255 → status RUNNING（`scheduler.py:46-51`）
  9. `append_token(A#1)`：token_ids 768 个、last_token A#1、num_tokens 768（`:67-70`）
  10. `num_completion_tokens` = 768 − 767 = 1（`:43-45`）
  11. 第 3 步：is_prefill 置 False（`scheduler.py:68`）；pickle 只带 last_token（`:72-74`）
  12. rank 1 那边还原：token_ids 是空列表、last_token = A#1（`:76-83`）
  13. 第 3 步后 num_tokens 769 → num_blocks = 4，但块表还只有 3 个；第 4 步 `may_append` 才补上块 4（`:55-57`；`block_manager.py:106-108`）
  14. C 被抢占：status WAITING、is_prefill True、块表清空、num_cached_tokens 0（`scheduler.py:75-79`；`block_manager.py:100-101`）
  15. 但 C 的 token_ids 仍是 12 个，num_prompt_tokens 仍是 10 → completion_token_ids = [C#1, C#2]（`:47-53`）
- **最值得讲**：decode 时派给 rank 1 的序列不带 token 列表、只带最后一个 token——因为之前所有 token 的 K/V 已经在 GPU 的块里，rank 1 只需要"新 token 是谁、写到哪、读哪些块"（`:72-83`；`model_runner.py:177-181`）。

### 8.3 sched · Scheduler：每一步挑谁

- **讲哪件事**：第 1–5 步的五次决定：切块、命中、decode、抢占、重算。
- **用的数据**：7.6 的前五行。
- **步骤骨架**
  1. 初始：等待 [A,B,C]、运行 []、预算 512（`nanovllm/engine/scheduler.py:10-17`）
  2. 第 1 步：看排头 A，remaining = 512（`:30-34`）
  3. A 无块表 → `can_allocate` → 0 块命中（`:35-38`）
  4. 要算 num_tokens = 767 − 0 = 767（`:39`）
  5. 767 > 512，但本批还空 → 允许切块（`:42-43`）
  6. 分块；本步算 min(767, 512) = 512；累计 512（`:44-47`）
  7. 0 + 512 ≠ 767 → 不出等待队列，但进本批名单（`:48-52`）
  8. 再看排头（还是 A）：remaining = 0 → 停；返回 prefill 批（`:30-34, 54-55`）
  9. 第 2 步：A 已有块表 → num_tokens = 767 − 512 = 255（`:40-41`）
  10. 算完 → RUNNING，移进运行队列（`:46-51`）
  11. B：命中 2 块 → num_tokens 18 ≤ 257（`:35-43`）
  12. C：10 ≤ 239 → 也排上；本批 283（`:35-52`）
  13. 第 3 步：等待空 → decode，依次取 A、B、C，各 1 个（`:57-70`）
  14. `extendleft(reversed(...))`：按原顺序放回运行队列前面（`:72`）
  15. 第 4 步：A 要新块不行 → 运行队列非空 → 抢占队尾 C（`:59-62`）
  16. `preempt(C)`：退回等待队列最前（`:75-79`）
  17. 再问 A 能写了 → `while … else` 的 else 分支：排上 A（`:60, 66-70`）
  18. 记账：B 达到 max_tokens → FINISHED、释放、移出运行队列（`:81-92`）
  19. 第 5 步：等待里有 C → 只做 prefill，A 这步不动（`:30-55`）
- **最值得讲**：抢占挑的是运行队列**队尾**（最后进来的）C，不是当前要块的 A 自己（`:61-62`）；只有运行队列已经空了，才抢占自己（`:63-65`）。第二个值得一提的：只有本批的第一条能被切块（`:42` 的注释），所以第 1 步 A 一条就吃满预算，B、C 都得等。

### 8.4 blocks · BlockManager：KV 块与前缀缓存

- **讲哪件事**：5 个块在第 1–5 步和尾声里怎么被分出、共享、登记哈希、释放、再被命中。
- **用的数据**：7.5、7.6 的空闲队列 / 引用计数 / 哈希表列。
- **步骤骨架**
  1. 初始：5 块、空闲 [0..4]、已用 {}、哈希表 {}（`nanovllm/engine/block_manager.py:28-33`）
  2. 第 1 步 `can_allocate(A)`：A 有 3 块，只查前 2 块；第 0 块算出 h0，表里没有 → 停（`:58-67`）
  3. 空闲 5 ≥ 需要 3 → 返回 0（`:71-73`）
  4. `allocate`：`_allocate_block` 从空闲队列左边取 0，引用计数置 1，记进已用（`:90-91, 43-51`）；照此取 1、2
  5. 第 1 步记账 `hash_blocks(A)`：起点 0 // 256 = 0，终点 512 // 256 = 2（`:110-113`）
  6. 块 0：h0 = 哈希(s0…s255)，登记 h0→0，块里记下 token（`:114-120, 35-41`）
  7. 块 1：h1 = 哈希(h0 ‖ s256…s511)，登记 h1→1（`:115-120`）
  8. 第 2 步 `can_allocate(B)`：第 0 块 → h0 → 块 0 → token 逐个相等 → 命中 1；块 0 在已用里 → 新块需求 3→2（`:62-70`）
  9. 第 1 块 → h1 → 块 1 → 命中 2；需求 2→1；不查最后一块（`:62-70`）
  10. 空闲 2 ≥ 1 → 返回 2（`:71-73`）
  11. `allocate(B, 2)`：块 0、1 在已用里 → 引用计数各 +1 = 2（`:78-84, 89`）
  12. 新块：取 3；num_cached_tokens = 512（`:90-92`）
  13. C 取块 4；空闲 []（`:43-51`）
  14. 第 3 步记账：A 的起点 767 // 256 = 2，终点 768 // 256 = 3 → 块 2 登记 h2（前缀取块 1 的哈希）（`:110-120`）
  15. 第 4 步 `can_append(A)`：769 % 256 = 1 → 需要 1 块，空闲 0 → False（`:103-104`）
  16. 释放 C：块 4 计数 1→0 → 回空闲队列尾 [4]（`:94-101, 53-56`）
  17. `may_append(A)`：取块 4 接在 A 块表后（`:106-108`）
  18. 释放 B，**倒着**走 [3, 1, 0]：块 3 归 0 回空闲；块 1、0 只减到 1（`:94-99`）
  19. 跳时间：A、C 都结束后空闲 [3, 4, 2, 1, 0]，三个哈希仍在表里（`:94-101`；表项只在块被重新分走时删掉（`:47-48`），或被后来算出同一哈希的块覆盖（`:120`））
  20. 尾声 D：块 0、1 命中但不在已用里 → 需求不减，空闲 5 ≥ 3 → 2；分配时引用计数置 1，并从空闲队列里摘掉（本例它们恰好在队尾）（`:83-88`）；新块从左边取 3 → 空闲 [4, 2]（`:90-91`）
- **最值得讲**：**哈希是一条链**——每块的哈希把前一块的哈希也喂进去（`:39, 114, 118`），所以同样 256 个 token，只有当它前面的所有内容也一样时才算命中；命中后还要逐个比 token，防哈希碰撞（`:66`）。第二个点：释放的块**不清哈希**，只是排回空闲队列尾，所以"没人用但还有内容"的块能被后来的请求捡回（D）；而且释放是倒着走的，序列靠后的块先进空闲队列、先被重新分走，靠前的公共前缀块留得最久（`:95`）【推断：源码没写这样做的理由】。

### 8.5 channel · ModelRunner 派活通道

- **讲哪件事**：第 3 步的一条 `run` 命令，怎么从 rank 0 到 rank 1；以及没有回程。
- **用的数据**：第 3 步的 [A, B, C]、A 的瘦身状态 `(768, 767, 767, 1, [0,1,2], A#1)`。
- **步骤骨架**
  1. 开机时：rank 0 建 1 MiB 共享内存，进 barrier（`nanovllm/engine/model_runner.py:42-44`）
  2. rank 1 过 barrier 才挂上（保证挂的时候它已经存在），进入 loop（`:45-48`）
  3. rank 1：`read_shm` → `event.wait()`，睡下（`:61-63, 68-70`）
  4. rank 0：`call("run", [A,B,C], False)`：自己是 rank 0 且多卡 → 先写共享内存（`:85-87`）
  5. pickle `["run", [A,B,C], False]`——每条序列按 `__getstate__` 瘦身（`:78`；`sequence.py:72-74`）
  6. 前 4 字节写长度 n（小端）（`:79-80`）
  7. 后面写 n 字节数据（`:81`）
  8. 给每个 worker 的 event 置位（`:82-83`）
  9. rank 0 不等回音，直接执行自己的 `run`（`:88-89`）
  10. rank 1 醒来：读长度、反序列化（`:71-72`；`sequence.py:76-83`）
  11. 清 event（`:73`）
  12. rank 1 执行同名方法 `run`（`:64, 88-89`）
  13. 两张 GPU 在模型里第一次 `all_reduce` 处会合（第一次在词嵌入，`embed_head.py:41`；之后每层两次，`linear.py:154-155`）。会合的是 GPU 上的内核，不是 CPU 线程：NCCL 对 CPU 是异步的，rank 0 主线程只在 `.tolist()` 处等 GPU（`model_runner.py:218`）
  14. rank 1 的 `run` 返回 None，回到循环再睡（`:216-218, 61-63`）
  15. 退出：`call("exit")` → rank 1 执行完 `exit` 跳出循环；两边 close、barrier，rank 0 unlink，销毁进程组（`:50-59, 65-66`；`llm_engine.py:37-41`）
- **最值得讲**：这条通道**只有去程**。rank 0 写完不等确认就开跑，也不担心下一条命令盖掉 rank 1 还没读的这条——因为 rank 0 跑完这一步之前，必须和 rank 1 在 NCCL 的 all_reduce / gather 上会合，而 rank 1 能走到那里，说明它早已读完命令、清了 event【推断：源码没写这个理由，但流程如此】。rank 1 的计算结果也不走这条通道，走 NCCL 的 gather。

### 8.6 inputs · ModelRunner 输入打包

- **讲哪件事**：把一批序列翻译成 GPU 能直接用的几条扁平数组：读什么 token、在第几位、K/V 写进哪个槽、从哪些块读。
- **用的数据**：第 1 步（跨两块的槽号循环）、第 2 步（三条序列 + 块表）、第 3 步（decode）。
- **步骤骨架**
  1. 第 1 步 A：start = 0（已缓存数），seqlen_q = 512，end = 512，seqlen_k = 512（`nanovllm/engine/model_runner.py:139-142`）
  2. input_ids += s0…s511，positions += 0…511（`:143-144`）
  3. cu_seqlens_q / k 各追加 512（`:145-146`）
  4. 槽号循环：起始块 0、结束块 (512 + 255) // 256 = 2（`:151-152`）
  5. i = 0：是起始块，起点 0 + 0；不是最后一块 → 终点 256 → 槽 0…255（`:154-161`）
  6. i = 1：起点 256；是最后一块 → 终点 1×256 + 512 − 256 = 512 → 槽 256…511（`:154-161`）
  7. K 总长 = Q 总长 → 不带块表（`:162`）
  8. 第 2 步：A start 512、q 255、k 767；input a0…a254，positions 512…766；槽 512…766（`:139-161`）
  9. B：start 512、q 18、k 530；槽 768…785（块表第 2 项是块 3）（`:139-161`）
  10. C：q 10、k 10；槽 1024…1033（`:139-161`）
  11. cu_seqlens_q [0,255,273,283]，cu_seqlens_k [0,767,1297,1307]；max 255 / 767（`:145-148`）
  12. 1307 > 283 → 建块表，短的用 -1 补齐：[[0,1,2],[0,1,3],[4,-1,-1]]（`:162-163, 123-127`）
  13. 全部放锁页内存、异步拷上 GPU（`:164-168`）
  14. 存进全局 Context（`:169`；`nanovllm/utils/context.py:21-23`）
  15. 第 3 步 decode：input [A#1, B#1, C#1]，positions = 长度 − 1 = [767, 530, 10]（`:177-179`）
  16. context_lens = [768, 531, 11]（`:180`）
  17. 槽号 = 最后一块 × 256 + 最后一块里的 token 数 − 1：A 2×256+256−1 = 767；B 3×256+19−1 = 786；C 4×256+11−1 = 1034（`:181`）
  18. 块表 + Context；跑完清空 Context（`:186-187, 219`；`context.py:25-27`）
- **最值得讲**：**槽号就是"块号 × 256 + 块内位置"**——块表是逻辑块 → 物理块的翻译表，槽号是翻译后的物理地址。KV cache 每层被看成一条 5×256 个槽的长条，写入内核只认槽号（`attention.py:28`）；块与块首尾相连靠的是 `kv_cache` 的形状（`model_runner.py:115`），`attention.py:38` 只断言一个槽里的数是连续的。第二个点：prefill 只有在"要读的 K 比这一步新算的多"时才带块表（第 2 步：B 要读 A 留下的 512 个，A 要读自己第 1 步写的 512 个），否则 K/V 直接用刚算出来的（`:162`）。

### 8.7 gpumem · ModelRunner 显存与 CUDA graph

- **讲哪件事**：开机时显存怎么一层层被占满（权重 → 预热峰值 → KV 块 → graph 池），以及 decode 时 graph 怎么回放。
- **用的数据**：7.1 的预热、7.3 的块大小与假想显存数、第 3 步批大小 3。
- **步骤骨架**
  1. 预热前清缓存、清峰值记录（`nanovllm/engine/model_runner.py:92-93`）
  2. seq_len = min(512, 4096) = 512；条数 = min(512 // 512, 512) = 1（`:94-96`）
  3. 1 条 512 个 0 的假序列跑 prefill；它没有块表，KV 也还没分配，不写缓存（`:97-100`；`:149-150`；`attention.py:62`）
  4. 读显存：总量、空闲 → used = total − free（`:106-107`）
  5. 读峰值和当前占用（`:108-109`）
  6. 每卡 KV 头 = 8 // 2 = 4；head_dim 128（`:110-111`）
  7. 每块字节 = 2×28×256×4×128×2 = 14 MiB（`:112`）
  8. 块数 = (2048×0.9 − 1720 − 640 + 590) MiB // 14 MiB = 5【假想数字】（`:113`）
  9. 申请 `kv_cache (2, 28, 5, 256, 4, 128)`（`:115`）
  10. 逐层分发：第 n 个 Attention 拿到 `kv_cache[0, n]`、`kv_cache[1, n]`（`:116-121`）
  11. 录 graph：最大批 512、每条最多 16 块；建固定缓冲（`:226-233`）
  12. 批大小表 [1,2,4,8,16,…,512]，共 36 个（`:234`）
  13. 从 512 往下逐个：设 Context → 先空跑一次 → 再录，录进同一个池（`:238-246`）
  14. 留下固定缓冲 `graph_vars`（`:250-257`）
  15. 第 3 步：decode、非 eager、批 3 ≤ 512 → 挑 ≥3 的最小批大小 4（`:197-202`）
  16. 把输入抄进固定缓冲；槽号整条先填 -1、context_lens 先清零，再抄前 3 行（`:203-210`）
  17. 回放；graph 外算 logits，只取前 3 行（`:211-212`）
  18. 对照：第 1、2、5 步是 prefill，从不走 graph（`:197-198`）
- **最值得讲**：**多出来的第 4 行为什么槽号要填 -1**——graph 是按批大小 4 录的，会照样处理第 4 行；写 KV 的内核见到 -1 就直接返回（`attention.py:23`），否则这行垃圾数据会写进某个真实的槽，弄脏别人的 KV。第二个点：KV 块数 = 总显存×0.9 − 已用 − (峰值 − 当前)，减掉的"峰值 − 当前"就是预热量出来的那段临时激活，要给以后的前向留着（`:113`）。【推断】从最大批开始录，是为了让共享的显存池一开始就按最大的需要分好，小的直接复用。

### 8.8 model · Qwen3 模型骨架（数学点到为止）

- **讲哪件事**：一个 token 的向量怎么穿过 28 层；残差是单独带着走的。
- **用的数据**：第 3 步 decode 的 3 个 token、7.2 的尺寸（两卡、每卡视角）。
- **步骤骨架**
  1. 词嵌入：3 个 token → (3, 1024)（`nanovllm/models/qwen3.py:178`；细节在 8.11）
  2. 第 0 层：残差还是空 → 只做 RMSNorm，残差 = 原输入（`:152-153`）
  3. RMSNorm：转 float、求平方均值、乘 1/√(均值+eps)、乘权重（`nanovllm/layers/layernorm.py:16-26`）
  4. QKV 投影：每卡 (3, 2048)，切成 q 1024 / k 512 / v 512（`qwen3.py:77-78`）
  5. 变形成头：q (3, 8, 128)，k、v (3, 4, 128)（`:79-81`）
  6. Qwen3 特有：q、k 每个头再做一次 RMSNorm（`:82-84`）
  7. 旋转位置编码：按位置 [767, 530, 10] 查 cos/sin 表，旋转 q、k（`:85`；`rotary_embedding.py:37-48, 6-14`）
  8. 注意力 → decode 时是 (3, 1, 8, 128)，再展平成 (3, 1024)（`:86`；`attention.py:72`；细节在 8.9）
  9. o_proj：每卡 (3, 1024) 的半成品 → all_reduce → 完整（`:87`；细节在 8.10）
  10. post_attention_layernorm(hidden, residual)：先加残差、存成新残差，再归一化（`:157`；`layernorm.py:28-40`）
  11. MLP：gate_up 每卡 (3, 3072) → SiLU(gate)×up → (3, 1536) → down_proj + all_reduce → (3, 1024)（`:113-117`；`activation.py:8-11`）
  12. 本层返回 (hidden, residual)——**没有把 MLP 的输出加回残差**（`:158-159`）
  13. 第 1 层：input_layernorm(hidden, residual) 在这里才做加法（`:154-155`）
  14. 照此类推共 28 层（`:180-181`）
  15. 最后一次 norm 同样带着残差（`:182`）
  16. 交给输出层算 logits（`:212-216`）
- **最值得讲**：**残差加法被挪进了下一个 RMSNorm**——每层输出 (hidden, residual) 两个张量，加法在下一个归一化里和归一化一起做（`layernorm.py:28-40`），两个操作合成一个编译过的函数（`@torch.compile`，`:28`）。另提一句：28 层共用同一个旋转编码对象，因为 `get_rope` 带了 `lru_cache`（`rotary_embedding.py:51`）。

### 8.9 attn · Attention：先写缓存，再算注意力

- **讲哪件事**：一层注意力里，新 K/V 写进哪些槽、注意力又从哪里读 K/V；prefill（第 1、2 步）和 decode（第 3 步）三种走法。
- **用的数据**：第 2 步的 283 个 token 和槽号、第 3 步的 3 个槽；rank 0 视角（每卡 4 个 KV 头）。
- **步骤骨架**
  1. 这一层拿着 `k_cache`、`v_cache`：(5, 256, 4, 128)（`nanovllm/layers/attention.py:57`；`model_runner.py:119-120`）
  2. 第 2 步进来：q (283, 8, 128)，k、v (283, 4, 128)；从 Context 取槽号（`:59-61`）
  3. 缓存不空 → `store_kvcache`：N = 283 行，每行 D = 4×128 = 512 个数（`:62-63, 33-40`）
  4. 内核第 0 号程序：槽 = 512 → 把 A 位置 512 的 k 写到 k_cache 的第 512 槽（`:21-30`）
  5. 第 254 号 → 槽 766；第 255 号（B 的第一个）→ 槽 768；照此类推（`:21-30`）
  6. C 的 10 行 → 槽 1024…1033
  7. prefill 且带块表 → 把 k、v 换成整块缓存（`:64-66`）
  8. `flash_attn_varlen_func`：A 的 255 个查询，各自看位置 0 到自己（因果），经块表 [0,1,2] 去读（`:67-70`）
  9. B 的 18 个查询：看 530 个键，其中 512 个在块 0、1（A 第 1 步写的）
  10. C 的 10 个查询：只在块 4
  11. 对照第 1 步：没有块表 → k、v 就用刚算的 512 行，不从缓存读（`:64-70`）
  12. 第 3 步 decode：写 3 个新 K/V 到槽 767、786、1034（`:63`）
  13. graph 补出的第 4 行槽号 -1 → 内核直接返回（`:23`）
  14. `flash_attn_with_kvcache`：q 变成 (3, 1, 8, 128)，按 context_lens [768, 531, 11] 和块表读（`:71-74`）
  15. 返回 o（`:75`）
- **最值得讲**：**为什么先写缓存再算**（`:63` 在 `:64-74` 之前）——带块表的 prefill 和所有 decode，K/V 都是从缓存里读的；这一步新 token 自己的 K/V 也必须在里面，所以得先写进去，注意力才看得到"自己"。【外部】8 个查询头共用 4 个 KV 头（分组查询注意力），由 flash-attn 处理。

### 8.10 linear · 并行线性层（两卡）

- **讲哪件事**：一层里的四个大矩阵怎么切到两张卡上、哪里要通信。
- **用的数据**：7.2 的两卡切分、第 3 步的 3 个 token。
- **步骤骨架**
  1. 每个线性层记下自己是第几卡、共几卡，权重形状 (输出, 输入)，并挂上专用的装载函数（`nanovllm/layers/linear.py:12-31`）
  2. 按列切：输出维除以 2（`:54-63`）
  3. QKVParallelLinear：总输出 (16 + 2×8)×128 = 4096 → 每卡 2048；每卡 8 个头、4 个 KV 头（`:96-112`）
  4. 装 q_proj (2048, 1024)：按行切两半取第 rank 份 → 放进 [0, 1024)（`:114-119, 126-128`）
  5. 装 k_proj (1024, 1024)：取一半 (512, 1024) → 放进 [1024, 1536)（`:120-122, 126-128`）
  6. 装 v_proj → [1536, 2048)（`:123-128`）
  7. 前向：各卡 x (3, 1024) × 自己的 2048 行 → (3, 2048)，不通信（`:72-73`）
  8. 按行切 o_proj：输入维 2048 除以 2 → 每卡权重 (1024, 1024)，取输入维的一半（`:131-140, 142-150`）
  9. 前向：每卡用自己那 8 个头的输出 (3, 1024) 乘 → 得到 (3, 1024) 的**部分和**（`:153`）
  10. `all_reduce`：两卡部分和相加，两边都得到完整结果（`:154-155`）
  11. gate_up：两个 3072 → 每卡 3072 行：gate 在 [0,1536)、up 在 [1536,3072)（`:76-93`）
  12. down_proj：输入 3072 → 每卡 1536，再 all_reduce（`:131-156`；`qwen3.py:105-109`）
  13. 合计：每层 2 次 all_reduce × 28 层 + 词嵌入 1 次 = 57 次（由代码数出）
- **最值得讲**：**"先按列切、再按行切"成对出现，所以每对只需要一次通信**——按列切的输出天然就是按行切需要的那一半输入，中间不用交换；只在按行切之后加一次。第二个点：按行切时偏置只在 rank 0 加（`:153`），不然 all_reduce 会把偏置加两遍——但 Qwen3 的 o_proj、down_proj 写死了 `bias=False`（`qwen3.py:52, 108`），所以本例里这条规则不起作用，要照实说。

### 8.11 vocab · 词表并行：Embedding 与 LM Head

- **讲哪件事**：词表切成两半时，查表和算输出各怎么拼回来；prefill 为什么只算最后一个位置。
- **用的数据**：C 的两个 token `<|im_start|>`(151644，【外部】) 和 "user"(872，【外部】)；第 2 步的 cu_seqlens_q；第 3 步的 3 行。
- **步骤骨架**
  1. 151936 // 2 = 75968；rank 0 管 [0, 75968)，rank 1 管 [75968, 151936)（`nanovllm/layers/embed_head.py:17-24`）
  2. 装载：按行切取自己那段（`:27-32`）
  3. 查表输入 [151644, 872]；rank 0 的掩码 [否, 是]，rank 1 的 [是, 否]（`:35-36`）
  4. 减去起点并乘掩码：rank 0 → [0, 872]；rank 1 → [75676, 0]（`:37`）
  5. 各自查表（`:38`）
  6. 不归自己管的那行清零（`:40`）
  7. all_reduce 相加 → 两卡都得到两行完整的向量（`:41`）
  8. 输出层：权重和词嵌入是同一份（`qwen3.py:202-203`）
  9. 第 2 步 prefill：只取 cu_seqlens_q[1:] − 1 = [254, 272, 282] 三行（`:58-60`）
  10. 每卡算 (3, 75968) 的 logits（`:61`）
  11. gather 到 rank 0，拼成 (3, 151936)；rank 1 得到 None（`:62-65`）
  12. 对照第 3 步 decode：每条本来就只有一行，不用挑（`:58`）
- **最值得讲**：**查表用 all_reduce、输出用 gather**——查表时每个 token 只在一张卡上查得到、另一张给 0，加起来就是完整的；输出时两卡各算半张词表的分数，是要**拼接**而不是相加，而且只有 rank 0 采样，所以只收到 rank 0（`:41` 对 `:64-65`）。第二个点：prefill 算 283 个位置，但只有每条序列最后一个位置的分数有用，其余 280 行根本不进输出层（`:59-60`）。

### 8.12 sampler · Sampler

- **讲哪件事**：一行 logits 怎么变成一个 token。
- **用的数据**：7.8 的 4 词小例子；第 3 步 A 那一行。
- **步骤骨架**
  1. 只在 rank 0：收集每条的温度 [0.6, 0.6, 0.6]（`nanovllm/engine/model_runner.py:190-193, 216`）
  2. logits 转 float 并除以温度：[2.0, 1.0, 0.5, −1.0] → [3.333, 1.667, 0.833, −1.667]（`nanovllm/layers/sampler.py:9`）
  3. softmax → [0.783, 0.148, 0.064, 0.005]（`:10`）
  4. 抽一组指数分布的噪声 E = [2.5, 0.2, 0.9, 0.4]【假设的一次抽样】（`:11`）
  5. 噪声下限 1e-10，防止除以 0（`:11`）
  6. 概率 ÷ 噪声 → [0.313, 0.739, 0.071, 0.013]（`:11`）
  7. 取最大 → 第 1 个词（`:11`）
  8. 换一组噪声 E′ = [0.8, 0.9, 1.5, 0.6] → 第 0 个词【假设】（`:11`）
  9. `.tolist()` 拷回 CPU——rank 0 主线程在这里等 GPU 算完（`model_runner.py:218`）
  10. 规则：温度必须 > 1e-10，不支持贪心（`nanovllm/sampling_params.py:10-11`）
- **最值得讲**：**"除以指数噪声再取最大"就等于按概率抽样**——每个词抽一个 Exp(1) 噪声，p/E 最大的那个被选中的概率恰好是 p【外部：指数竞争/Gumbel-max 的数学结论】。好处是不用算累加和、不用二分查找，一次逐元素除法加一个 argmax。例子里概率 0.148 的词也会被抽中，说明不是贪心。

### 8.13 loader · 权重加载

- **讲哪件事**：rank 1 怎么从磁盘上的整份权重里只装进自己那一半。
- **用的数据**：Qwen3-0.6B 的张量名【外部：HF 命名惯例】、7.2 的切分。
- **步骤骨架**
  1. 拿到模型的"拆装表"：q/k/v_proj → qkv_proj 的 "q"/"k"/"v"；gate/up_proj → gate_up_proj 的 0/1（`nanovllm/utils/loader.py:13`；`qwen3.py:187-193`）
  2. 找到所有 `*.safetensors`（`loader.py:14`）
  3. 以 CPU 方式打开（`:15`）
  4. 张量名 `model.layers.0.self_attn.q_proj.weight` 含 "q_proj" → 改名为 `…qkv_proj.weight`，分片 "q"（`:16-20`）
  5. 找到参数，调它的装载函数（`:21-23`）
  6. QKV 装载（rank 1）：q_proj 按行切两半取后一半（原第 1024–2047 行）→ 放进本卡 [0, 1024)（`linear.py:114-119, 126-128`）
  7. `mlp.gate_proj.weight` → gate_up_proj 分片 0（`:17-24`；`linear.py:87-93`）
  8. `self_attn.o_proj.weight` → 拆装表里没有 → 走 `for … else`（`:25-28`）
  9. o_proj 的装载：按输入维取后一半（`linear.py:142-150`）
  10. `model.embed_tokens.weight` → 按行取 [75968, 151936)（`embed_head.py:27-32`）
  11. `input_layernorm.weight`、`q_norm.weight` → 没有专用装载函数 → 整份照抄（`:8-9, 27`）
  12. lm_head：和词嵌入共用同一份数据（`qwen3.py:202-203`）
- **最值得讲**：Python 的 **`for … else`**：拆装表里任何一个键匹配上就 `break`，一个都没匹配上才走 `else` 按原名装（`:17-28`）。第二个点：每张卡都把每个张量**整份**读到 CPU，再切出自己那一半（`:15, 23, 28` 配合各装载函数里的 `narrow / chunk`），所以两卡时磁盘上的文件被读了两遍【推断】。

---

## 9. 读者大概会问的问题（照源码答）

### engine · LLMEngine
- **generate 跑的时候能再塞新请求吗？** 这个函数不行：它先把全部 prompt 加进去（`llm_engine.py:69-70`），然后一直循环到全空（`:73`）。`add_request` 和 `step` 是公开方法（`:43, 49`），自己写循环可以边加边跑【推断：源码没有这样的示例】。
- **为什么返回顺序和完成顺序不一样？** 结果按 seq_id 排序后返回（`:88`）。
- **多线程同时调 generate 安全吗？** 源码没有任何锁，也没说；按代码看不安全【推断】。

### seq · Sequence
- **seq_id 为什么不是从 0 开始？** 计数器是类级别的（`sequence.py:16`），预热时造的假序列先用掉了（`model_runner.py:97`）；默认参数下会用掉 4 个。
- **被抢占后，已经生成的 token 会丢吗？** 不会。`preempt` 只清块表和已缓存数（`scheduler.py:75-79`；`block_manager.py:100-101`），token 列表不动；重新 prefill 时把它们和 prompt 一起重算（第 5 步 C 的 12 个）。
- **decode 时 rank 1 拿不到完整 token 列表，不出问题吗？** 不需要：decode 只用最后一个 token、长度和块表（`model_runner.py:177-181`）；`__setstate__` 把 token 列表设成空（`sequence.py:81-83`）。
- **块大小改成 512，rank 1 会不会算错？** 可能会。`Sequence.block_size = config.kvcache_block_size` 只在 rank 0 的 LLMEngine 构造里执行（`llm_engine.py:21`）；spawn 出来的 rank 1 重新导入模块，类属性仍是默认的 256（`sequence.py:15`），而它的 ModelRunner 用的是配置里的块大小（`model_runner.py:20`）。decode 时 rank 1 用 `last_block_num_tokens`（按 256 算）拼槽号（`model_runner.py:181`），和 rank 0 算出的就对不上。本例块大小就是默认 256，不受影响。【推断：读代码得出，没有实跑；由做 Sequence 内部场景的 agent 发现、总负责人核过代码】

### sched · Scheduler
- **prefill 和 decode 会在同一步里混着做吗？** 不会。只要这一步排上了任何 prefill，就直接返回，decode 留到下一步（`scheduler.py:54-55`）；所以第 5 步 A 停了一步。
- **为什么被抢占的是 C，不是 A？** 抢占取运行队列的队尾（`:62`），也就是最近进来的；只有运行队列已空才抢占自己（`:63-65`）。源码没说为什么选队尾【推断：先来的请求优先完成】。
- **max_num_batched_tokens 管 decode 吗？** 不管。decode 只受 `max_num_seqs` 限制（`:58`）；预算只在 prefill 循环里用（`:32`）。

### blocks · BlockManager
- **A、B 前缀相同，为什么第 1 步不能一起算、共享块？** 哈希是在一步**跑完之后**的记账里才登记的（`scheduler.py:83`；`block_manager.py:110-120`），同一步里分配时表里还没有它们。本例里 B 能命中，是因为预算只有 512，A 被切块，第 1 步结束时块 0、1 已经登记。用默认预算 16384、且块足够时（比如真实的上千块），A、B、C 会在第 1 步一起 prefill，B **不会**命中，各占各的块。（若仍按本例只有 5 块，第 1 步 A 拿走 3 块后只剩 2 块，B 要 3 块，`can_allocate` 返回 -1，B 和排在它后面的 C 都排不上，`scheduler.py:36-38`。）
- **最后一块为什么不查缓存？** `can_allocate` 只查到倒数第二块（`block_manager.py:62`）。源码没写理由。【推断】若整段 prompt 都命中，这一步就没有 token 要算，也就拿不到下一个 token 的 logits；留下最后一块，保证至少算一个。
- **哈希撞了怎么办？** 命中后还要逐个比对块里记下的 token，不一样就当没命中（`:66`）。

### channel · 派活通道
- **rank 1 算的东西怎么交回 rank 0？** 不经过共享内存。rank 1 的 `run` 返回 None（`model_runner.py:216-218`）；它的贡献在前向里通过 all_reduce 和 gather 交给 rank 0（`linear.py:155`，`embed_head.py:64`）。
- **1 MiB 的共享内存够吗？** 源码不检查长度（`model_runner.py:76-81`）。prefill 时每条序列带整段 token 列表，批很大时可能超过；超过会在写缓冲时出错【推断：Python memoryview 切片赋值长度不符会报错】。
- **同一台机器上能同时开两个 LLM 吗？** NCCL 的汇合端口 2333 无条件写死（`model_runner.py:26`），连两个单卡实例都会冲突；两卡时共享内存名 "nanovllm" 也写死（`:43`）【推断】。

### inputs · 输入打包
- **槽号是什么？** 块号 × 256 + 块内位置（`model_runner.py:154-160, 181`），即 KV 在缓存里的扁平下标。
- **positions 为什么从 512 开始？** 从"已缓存数"开始（`:139, 144`）；第 2 步的 A 和 B 都已有 512 个在缓存里。
- **为什么要用全局 Context，而不是当参数传？** 源码没说。【推断】让模型前向保持 `(input_ids, positions)` 这一个签名，CUDA graph 录制和普通调用都用它；注意力层和输出层自己去 Context 里取（`attention.py:60`，`embed_head.py:57`）。

### gpumem · 显存与 CUDA graph
- **块数能不能自己指定？** Config 有 `num_kvcache_blocks` 字段（`config.py:18`），但 `allocate_kv_cache` 会无条件覆盖它（`model_runner.py:113`）；能调的是 `gpu_memory_utilization`。
- **两张卡算出来的块数一定一样吗？** 不一定。每个进程用自己卡的空闲显存各算各的（`:106-113`），调度器用的是 rank 0 的（`llm_engine.py:31, 34`）；源码没有核对两边是否一致。本例【假设】两边都是 5。
- **prefill 为什么不用 CUDA graph？** 源码条件就是 prefill、eager 或批大于 512 都直接跑（`model_runner.py:197`）。【推断】prefill 的 token 数每步都不同，形状不固定，不适合录像。

### model · Qwen3 骨架
- **卡数为什么最多 8？** Config 断言 1–8（`config.py:23`）；另外注意力头数和 KV 头数必须能被卡数整除（`qwen3.py:31, 34`），Qwen3-0.6B 的 KV 头是 8【外部】。
- **这个引擎能跑别的模型吗？** 代码里只有 Qwen3 一个模型类，`ModelRunner` 直接建它（`model_runner.py:31`）。

### attn · Attention
- **K/V 存几份？** 每层一份 K、一份 V，都是 `kv_cache` 的切片（`model_runner.py:119-120`）；两卡时每卡只存自己那 4 个 KV 头。
- **块换主人时会清零吗？** 不会。只重置块的元数据（`block_manager.py:20-23`），显存里的旧值留着，但读的范围由长度和块表限定，读不到【推断】。

### linear · 并行线性层
- **为什么每层只通信两次？** 每对"按列切 → 按行切"只在按行切之后 all_reduce 一次（`linear.py:154-155`）：注意力一对（qkv_proj → o_proj），MLP 一对（gate_up_proj → down_proj）。
- **ReplicatedLinear 用在哪？** 定义了（`linear.py:37-51`），Qwen3 没用到。

### vocab · 词表并行
- **prefill 时为什么只算最后一个位置的 logits？** 只需要下一个 token；`cu_seqlens_q[1:] − 1` 正好是每条序列在这一批里的最后一行（`embed_head.py:58-60`）。
- **切块的中途那次 logits 怎么处理？** 照样算、照样采样，但在记账时被扔掉（`scheduler.py:86-87`）。

### sampler · Sampler
- **能用 temperature=0 做贪心吗？** 不能，构造参数时就会断言失败（`sampling_params.py:11`）。
- **有 top-k / top-p 吗？** 没有，SamplingParams 只有 temperature、max_tokens、ignore_eos（`sampling_params.py:6-8`）。

### loader · 权重加载
- **lm_head 的权重从哪来？** 和词嵌入共用同一块数据（`qwen3.py:202-203`，前提是 `tie_word_embeddings` 为真，0.6B 是【外部】）。检查点里有没有单独的 lm_head 张量，源码没说。
- **加载时会检查有没有漏装的参数吗？** 不会。只遍历文件里的张量（`loader.py:16`），没有反过来核对模型的参数是否都装到了。

---

### 通读核对（写完后自查的结论）
- 第 6 课里引用的数字（A 767 / B 530 / C 10；块表 [0,1,2]、[0,1,3]、[4]、A 第 4 步变 [0,1,2,4]、C 第 5 步 [3]；槽 767/786/1034、1024/787、768…779；logits 下标 [254, 272, 282]；空闲队列 [3,4] → [] → [4] → [] → [3] → []；h0/h1 第 1 步、h2 第 3 步）与第 7、8 节一致，且与用仓库代码跑出来的结果一致。
- 每处"演示参数 / 假设"：卡数 2、预算 512、5 块、B 的 max_tokens 3、C 的 max_tokens 8、不提前出 EOS、S 恰好 512 个 token、token id 示意、采样噪声、算出 5 块的显存数字——都已在第 7 节标出。

---

## 10. 统一口径（第一轮评审后定的，所有场景照此写；和前面冲突时以这里为准）

**词（第一次出现的场景里要先给定义，或写"见 XX 零件"）**
- **轮 和 步**：引擎主循环调一次 `step()` 叫**第 N 轮**（第 1 轮切块、第 2 轮前缀命中、第 3 轮 decode、第 4、5 轮抢占，一直到第 258 轮）；"第 N 步"只用来指讲解里的小步骤。不说"第 N 圈"，不说"引擎第 N 步"。本节以上各节里的"第 N 步（engine 的 step 编号）"一律按"第 N 轮"读。
- **分段算 和 KV 块**：A 的提示词分两轮算（chunked prefill）叫"分段算 / 切成两轮"，不叫"切块"；"块"只指 KV 块。
- **位置**：token 在它那条序列里是第几个（从 0 数）。**槽**：KV 缓存里的物理地址，槽号 = 块号 × 256 + 块内位置。**块表**：一条序列的"第几段 → 哪个物理块"的翻译表。三者不能混用；例：A#1 的位置是 767，槽也是 767，只因为 A 的第 2 段恰好在块 2；B#1 位置 530、槽 786。
- **切法一律说"切输出维 / 切输入维"**，不单说"行切 / 列切"。weight 的形状是 (输出, 输入)：ColumnParallel（qkv_proj、gate_up_proj）切输出维 = 切 weight 的第 0 维；RowParallel（o_proj、down_proj）切输入维 = 切 weight 的第 1 维。要提"列切 / 行切"这两个名字时，先说清它们是按 y = x·Wᵀ 的说法，并且只当类名用。
- **词表查表**一律说成：两卡各管半本，查得到的查、查不到的那行清零，然后 all_reduce **相加**（不是"拼"，也不是"由 rank 0 给出"）。**输出层打分**一律说成：两卡各算半张分数，gather 到 rank 0 **拼接**，rank 1 得到 None。
- 下标、项号一律**从 0 数**，并在第一次用到时写明"（从 0 数）"。

**谁在干活**
- 小人 = CPU 上的主线程。它**发起** GPU 上的活（调模型前向 / 回放 graph），但不陪着每个算子走。模型内部的场景（qwen3、attention、linear、vocab）里，小人站在发起这次前向的函数牌旁边，GPU 上的算子用"这一步在读写的东西"的橙色表示，不移动小人。
- 两卡会合（all_reduce / gather / barrier）时，会合的是两张 GPU 上的内核【外部：NCCL 对 CPU 是异步的】；小人不站在会合点上。rank 0 主线程只在 `.tolist()`（model_runner.py:218）处等 GPU；rank 1 主线程派完 GPU 的活就回去睡，不等 GPU 算完。
- B 这类"这一步就能把剩下的都排上"的序列，在**调度时**当场转 RUNNING（scheduler.py:48-51），不是算完之后。

**标注（缺了就是"说多了"）**
- 卡数 2、预算 512、B/C 的 max_tokens 3/8 → 【演示参数】；5 个 KV 块、S 恰好 512 个 token、示意的 token id、假想显存数、采样噪声 → 【假设】；"不提前采到结束符"→【假设】。
- Qwen3-0.6B 的尺寸（28 层、16/8 头、hidden 1024、词表 151936、40960、bf16、tie_word_embeddings）、HF 张量名、151644/151645/872 → 【外部】。
- PyTorch / NCCL / flash-attn / torch.compile / Triton 的行为、"指数噪声取最大 = 按概率抽样"→【外部】。
  但代码里直接调用的张量 API 的字面语义（view、narrow、chunk、unsqueeze、广播、contiguous、.float() 另做副本、softmax 本身的定义）不用标——读者看代码就看得到；要标的是代码里看不见的行为：异步执行、通信流怎么排、编译后的内核、flash-attn / NCCL 内部、模型配置里的数。
- "真实块数是几百到几千" → 【推断】。源码没写理由的"为什么" → 【推断】或"源码没说"。
- decode 走 CUDA graph **有条件**：没开 enforce_eager 且批不超过 512（model_runner.py:197）。
- C 重算没有缓存可借的原因：C 只有 1 块，而最后一块从不查缓存（block_manager.py:62）；何况块 4 从没写满、没有哈希，也早给了 A。

**画面**
- 每一步的 `view` 只框这一步真正在动的那一块；正文和标注里提到的数字，画面上要能找到。
- 圆点和引线不能盖住要读的数字；墨色算式板不能压住数据格。
- 金色只表示"已算定、不再变的值"（装好的权重、登记好的哈希、返回值都算）；场景里别的颜色（零件主色的深浅）在开场白里用一句话说清各代表什么，不要另起含义。
