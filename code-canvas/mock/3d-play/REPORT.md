# 3D 探索游戏 · 第一步：前提验证报告

结论：**前提成立，而且比预想的强。** 池子大小 12–40 共 29 个值，全部由 SGLang 自己的调度循环跑完，没有一个跑不通；
32 槽和 24 槽的结果与已有材料对表 106 项，全部一致。

## 1. 跑的是什么

原来的复算脚本（`.review/check/`）里，树、分配器、行表是 SGLang 的真代码，但**"调度器"是手写的调用顺序**：
谁先准入、同批还是先后、哪一轮逐出，是人照着源码排的（所以只有 `same 32`、`seq 24` 这种"事先知道答案"的参数能跑）。
换一个池子大小，答案就变了，手写的顺序不能用。

这一趟把手写的那一层换掉了：`sim/harness.py` 是 SGLang `Scheduler` 的一个子类，只替换构造函数（不加载模型），
然后**直接运行 `Scheduler.event_loop_overlap()`**。于是下面这些全是仓库自己的代码在做决定，一行没改：

| 决定什么 | 跑的是 |
|---|---|
| 每一轮的次序（收请求 → 排 → 发射 → 处理上一步的结果） | `Scheduler.event_loop_overlap`（`managers/scheduler.py:2493-2556`） |
| 请求进门：长度检查、`max_new_tokens` 按池子裁剪 | `handle_generate_request` / `init_req_max_new_tokens` / `validate_input_length` |
| 准入：要价、余额、放行 / 被拒、记账、还收不收下一个 | `_get_new_batch_prefill_raw` + `PrefillAdder` + `PrefillBudget` |
| 排队次序 | `SchedulePlanner`（fcfs） |
| 前缀匹配、劈节点、加锁解锁、两本账 | `Req.init_next_round_input` + `UnifiedRadixCache` + Python 版 `UnifiedTreeCore` |
| 分槽、分行、写 req_to_token | `ScheduleBatch.prepare_for_extend / prepare_for_decode` + `TokenToKVPoolAllocator` + `ReqToTokenPool` |
| decode 前的容量检查、逐出、退让 | `update_running_batch` + `check_decode_mem` + `retract_decode` |
| 结果处理：记 token、判结束、checkpoint、先发后放 | `SchedulerBatchResultProcessor` + `RequestRetirer` |
| `new_token_ratio` 的衰减和重置 | `NewTokenRatioTracker` + `on_idle` |

## 2. 不是真代码的部分（完整清单）

1. **GPU**：`run_batch` 被替换。它用 SGLang 的 `_on_step_launch` 做发射记账，然后直接返回【假设】的下一个 token（story §7.3 的表）。
   三条请求都按长度结束、没有 EOS，所以 **token 是什么不影响任何一个调度决定**——换一组 token，轨迹里只有 token 列会变。
2. **请求到达**：`ingest_requests` 被换成脚本——A 先到；A 结束并空转一轮后，B、C 作为一条消息同时到，B 在前。到达之后走的是真的入口。
3. **运行时配置**：本机没有 msgspec，`server_args` 建不出来，配置是手填的（`sim/config_table.py`，32 项）。
   其中 26 项是字段默认值，`sim/audit_config.py` 会从 `arg_groups/fields/*.py` 的声明里重新抽一遍对比（现在全部一致）；
   6 项是解析后的值（H100 上的 `chunked_prefill_size=8192`、`attention_backend=fa3`、overlap 开、非 Mamba 模型的三个派生开关），各自写了出处。
   读到没列出的配置项会直接报错，不会悄悄给默认值。
4. **调度器的属性**：50 个，手填在 `Harness._fill_attributes`，每个标了 `scheduler.py` 里设置它的行号。没设的属性被读到会报错。
5. **旁观者组件换成空壳**：指标、负载发布、性能剖析、不变量检查、健康检查、GC、KV 事件发布、DP 注意力适配器、n-gram 嵌入（后两个在本配置下原样返回，已对源码）。
   输出流也是空壳——它只记"这一轮把哪几条结束的请求发给了 Detokenizer"。
6. **导入**：`stubs.py`（沿用原来的）把没装的第三方包换成桩；另外切掉 9 个 SGLang 模块（GPU 内核、模型层、LoRA、DP）才能在 Mac 上导入 `scheduler.py`。
7. 沿用 story 的两条【假设】：前缀树讲 Python 版核心（线上默认 Rust 版）；写 req_to_token 走逐条请求的 torch 分支（H100 上是 triton 内核，写入相同）。

记录轨迹用的是"只旁观"的包装：调原函数、记下参数和结果，不把任何东西喂回循环（`sim/trace.py`）。

## 3. 对表结果（`python3 sim/verify.py`，106 项全部一致）

**32 槽 对 story §7.5 / §7.4**（空闲槽、evictable / protected 两列是直接从 story 的表格里解析出来比的，其余是照表抄成期望值）：
共 20 轮；每一轮的空闲槽列表、两本账、req_to_token 两行的内容、树形和每个节点的 lock_ref；A / B / C 的要价（19、11、11）、余额（32、24、13）、
记账后的总预留 / 立即占；账本只在轮 1、轮 11 建；B 的匹配劈节点、C 的不劈；18 次发射的轮号和批；唯一一次逐出在轮 17、逐出的是槽 11–17；
轮 17 B 拿槽 32、C 拿槽 11；最终两行的 17 个槽号；最终访问先后的六个节点次序；`new_token_ratio` 每一轮的值；两包分别在轮 9、轮 19 发出；轮 10、轮 20 空转。

值得单独说的一点：story 里**轮次是【推断】**（研究员和两名核查员各自读源码推出来的）。这次是真的循环跑出来的，逐轮相同——那条推断现在有了实跑的证据。

**24 槽 对 `r3_out_seq24.txt` 和 `r2_budget.py --with-24`**（都是直接读那两个脚本的输出比的）：
三次释放之后的状态（两本账 + 空闲槽列表）；三次逐出的槽号和发生在第几次 decode；A / B / C 各自拿到的全部槽号及先后、行号；
五次算账的要价、余额、结论（C 在轮 11 余额 5 被拒、轮 12 余额 8.4 再被拒、轮 20 余额 16 放行）；轮 12 的账本替在跑的 B 预留 8 × 0.7 = 5.6；
此后运行批标着"已满"，轮 13–19 一次账本都没建。

验证脚本写的过程中它报过 2 处不一致，查下来都是我写期望值写错了（一处漏解析了参考输出里 A 的 decode 行；一处把"已满"旗子所在的对象想错了），轨迹本身没问题。照实记一笔：它确实会报错，不是只会说"一致"。

## 4. 29 个池子大小各发生了什么（全部来自真代码）

| 池子 | 轮数 | 进门 | C 的准入 | 逐出 | 备注 |
|---|---|---|---|---|---|
| 12–15 | 6–8 | **三条都被拒**：提示 10 个 token 超过上限 `池子 − 6` | — | 0 | 被拒的请求仍会走一次 1 个占位 token 的 prefill 才结束（源码就是这样处理的） |
| 16–19 | 17–26 | 放行，但 `max_new_tokens` 被裁成 `池子 − 12`（4、5、6、7） | 被拒两次，等 B 结束才进 | 3 次 | 每条只出 4–7 个 token |
| 20–25 | 29 | 出满 8 个 | 轮 11、12 被拒，轮 20 进 | 3 次 | 24 槽 = story 里的对照 |
| 26 | 29 | 同上 | 同上 | 2 次 | |
| 27 | 21 | 同上 | **轮 11 被拒，轮 12 就进** | 2 次 | story 里没有的情形 |
| 28–30 | 21 | 同上 | 同上 | 1 次 | |
| 31–34 | 20 | 同上 | **与 B 同批** | 1 次 | 32 槽 = story 的主时间线 |
| 35–40 | 20 | 同上 | 同批 | **0 次** | 17 + 9 + 9 = 35，正好装下 |

- **退让（retract）一次都没有**，任何池子大小下都没有请求跑到一半被请回等待队列。准入的预留把它挡在了前面。
- 27–30 那一档是新发现：C 第一次被拒是因为账本替 B 预留了 11（要新算的 2 + 1 页余量 + 将来的 8 个输出）；
  下一轮 B 已经在跑，新账本只替它留"还可能再出的 8 个 × 0.7 = 5.6"，余额就够了。这正好是"预留每次重估"的活例子。
- 12–15 那一档也是读源码时没人注意过的：过长的请求不是在门口直接丢掉，而是被换成 1 个占位 token、照常走一趟 prefill 再以 abort 结束，
  而且那 1 个占位 token（连同它后面抢先发射的那 1 个输出位置）还会留在前缀树里。

## 5. 没验证的 / 要小心的

- 只验证了**池子大小**这一个旋钮。请求条数、前缀重叠、`max_new_tokens` 没试；驱动脚本的结构不妨碍加（到达脚本和 token 表是参数），但每加一个旋钮都要重新过一遍"读到没列出的配置 / 属性就报错"这道闸。
- 字段默认值不等于解析后的值：已知会被解析改写的 6 项单独核对过，其余 26 项都是"功能关着"的布尔 / None，我的判断是默认即终值，没有逐项去读解析钩子。
- `req_to_token` 的行数固定 4 行没动。
- 逐出走的是 Python 版树核心；Rust 版在这些小例子上应当同结果（story 的同一条假设），没有实测。
- 这套驱动绑定在 `sgl-project/sglang@adda3cac78` 上：属性名和行号都是对这个提交填的，换提交要重新走一遍。

## 6. 怎么重跑

```bash
cd code-canvas/mock/3d-play/sim
python3 trace.py 27          # 打印某个池子大小的逐轮日志
python3 trace.py all         # 重新生成 traces.json（每个池子大小一个新进程，约 2 分钟）
python3 verify.py            # 对表
python3 audit_config.py      # 复核手填配置
```

需要 `mock/3d/projects/sglang/.src`（只读，不进 git）和本机的 torch。
