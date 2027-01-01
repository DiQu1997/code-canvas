# AGENTS.md — 在本仓库工作的规程

> 新 session 必读顺序：本文件 → ROADMAP.md（计划与进度）→ HANDOFF.md（完整认知：
> 定位、设计理由、被否方案、协作文化细节）。改动前先跑下面的环境自检。

## 项目一句话

**AI 写代码，画布是人保持指挥权的地方。** Code Canvas 把读代码/审改动/批计划
变成 2D 交互画布：预览地图（逻辑分组）→ 深潜画布（真实代码）→ 计划/diff 画布
（同底图对照）。产物自包含 HTML，宿主是云盒子上的 hub。

## 环境

- 云盒子：`ssh -i ~/.ssh/diqu-oci.key ubuntu@129.146.63.59`（Python 3.8！代码须兼容）
- Hub（tailscale 域内）：`http://100.74.9.77:8340/`，systemd 服务 `canvas-hub`
- 部署：`rsync code-canvas/ → ~/code-canvas/`；serve.py 变更后 `sudo systemctl
  restart canvas-hub`；模板变更**无需**重渲染存量画布（serve 时自动重渲染）
- 本机测试依赖：playwright（连同 playwright-core）、esbuild（连同 @esbuild/darwin-arm64）、three 都是
  `code-canvas/node_modules/` 里的真目录（不进 git；npm 因系统时钟证书问题装不了包，这几个是从本机别处拷来的，
  **别删这个目录**——删了没法重装。版本和来历见 `code-canvas/mock/3d/tools/env.sh` 开头）；chromium 用
  `CANVAS_TEST_CHROMIUM="$HOME/Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"`

## 环境自检（改动前全绿）

```bash
cd code-canvas
python3 validate.py demo/nano-vllm.json                 # 0 errors
python3 render.py demo/nano-vllm.json /tmp/t.html
node tests/interactions.mjs demo/nano-vllm.html         # 60 PASS
node tests/mobile.mjs demo/nano-vllm.html               # 24 PASS（手机卡片流）
node tests/note-follow.mjs                              # 4 PASS
node tests/personalize.mjs demo/nano-vllm.html          # 6 PASS
node tests/hub.mjs                                      # 96 PASS
node tests/plan.mjs                                     # 18 PASS
python3 tests/extract_test.py                           # 19 PASS + 2 SKIP（部分依赖 /tmp clone，缺则 SKIP）
python3 tests/embed_test.py                             # 4 PASS（上下文嵌入契约）
node tests/overview.mjs                                 # 19 PASS（算法总览板：校验/升级合并/交互）
node tests/evidence.mjs                                 # 16 PASS（事实可信层：证据分级/待核实/业务对象/步卡/依据核对）
node tests/walk.mjs                                     # 18 PASS（逐段带读：覆盖校验/段内导航/讲解卡/手机交替排版）
node tests/scenario.mjs                                 # 28 PASS（情境推演 + 黑盒：校验/依据核对/单步/调用处标注/总览入口/手机流）
python3 tests/video_test.py                             # 12 PASS（视频脚本校验契约；渲染需本机 manim venv）
node tests/zoom.mjs                                     # 28 PASS（缩放图：函数卡逐段展开 / 缩放步进 / 故事落点 / 手机；场景里的树随步骤增删、分裂）
python3 tests/research_test.py                          # 9 PASS（调研闸门：依据、函数行段、词表与槽位）
python3 tests/review_test.py                            # 32 PASS（检查回路：核查与反驳要有站得住的依据、改坏回滚、复核逐条、没改干净再来一轮、卡片预算、明确不讲、超预算先裁、文字预算、确认过的范围传给读者和修改方）
python3 tests/scope_test.py                             # 7 PASS（范围检查点：确认 / 取消 / 裁决后改调研再确认 / 改坏回滚 / 已确认不再问 / 没人理超时）
python3 tests/auth_test.py                              # 11 PASS（提交前探测登录：过期就拒绝并给出重新登录的命令；已失败的任务标“登录过期”）
node tests/highlight.mjs                                # 9 PASS（主画布的语法高亮器：跨行 docstring / 块注释、Python 的 // 不是注释、高亮不改动一个字）
python3 tests/scene_names_test.py                       # 12 PASS（动画场景的词汇契约：实体 / Item / 操作只认 toolbox.md 的名字，旧名字被拒绝；场景重放时每个操作对得上）
python3 tests/toolbox_test.py                           # 46 PASS（第一批工具的校验契约：array 的值、cursor、span、point、lookup、counter、stack——每个操作指到的格子 / 行 / 节点 / 游标都得在，栈只能动顶上那个，挪账不够减报错）
node tests/toolbox.mjs                                  # 33 PASS（第一批工具在页面上：值写进格子、游标、区间、指针、计数、栈顶；往回跳画面回到那一步；手机）
python3 tests/toolbox_wait_test.py                      # 91 PASS（等待和同步的校验契约：lock / bell / Future / channel / timer 的规矩由重放算出来——排队、自动拿到、只叫醒一个、通道满了等在入口、给两次值报错）
node tests/toolbox_wait.mjs                             # 39 PASS（等待和同步在页面上：持有者和排队者、自动阻塞的线程、Future 的三种样子、通道缓冲、定时器；往回跳画面回到那一步；手机）
python3 tests/toolbox_time_test.py                      # 104 PASS（时间线 / 关卡 / 版本 / cas 的校验契约：关卡过不过按比较符算、数票的三种结局；改当前的或旧的版本报错、还被看着的不能丢；时间线上重叠、时间倒流报错）
node tests/toolbox_time.mjs                             # 40 PASS（时间线 / 关卡 / 版本在页面上：块和箭头的位置、“现在”线、灯和栏杆、当前 / 在建 / 旧的版本；往回跳画面回到那一步；手机）
python3 tests/toolbox_links_test.py                     # 159 PASS（链表 / 跳表 / 堆 / 哈希表的校验契约：堆的上浮下沉和相等挑左、跳表查找的路径、哈希落桶 / 拉链 / 探测绕回 / 墓碑 / 扩容后的位置、链表的三种插法）
node tests/toolbox_links.mjs                            # 52 PASS（链表 / 跳表 / 堆 / 哈希表在页面上：节点顺序、塔高和查找路径、树和数组两处一致、各桶里的键、指到链表节点的指针；往回跳；手机）
python3 tests/toolbox_bytes_test.py                     # 174 PASS（环 / 日志 / 记录布局 / 调用栈的校验契约：环形缓冲绕回、满和空、覆盖时读位置跟着走、顺时针找节点；日志的偏移、跨块切段、填充、回收；记录的偏移累加和嵌套；只有最上面一帧能改、出错弹到接住的那一帧）
node tests/toolbox_bytes.mjs                            # 52 PASS（环 / 日志 / 记录布局 / 调用栈在页面上：各格的值和读写标记、被切开的记录是两段、字段里的值和展开的里层、帧数和局部变量；往回跳；手机）
python3 tests/toolbox_math_test.py                      # 265 PASS（张量 / 分布 / 分档 / 图的校验契约：每种张量操作的形状规矩和带值时的结果；softmax 之和为 1、两种 cut 的留法和重新归一、按 u 抽到哪一个；落到哪一档、落不进、补太多；图的分层、拓扑序、违反顺序报错、找环）
node tests/toolbox_math.mjs                             # 77 PASS（张量 / 分布 / 分档 / 图在页面上：格子数和形状标注、slice 的框、柱子和被挑中的那根、标记归的档、节点的序号；往回跳；手机）
python3 tests/toolbox_flow_test.py                      # 171 PASS（循环 / 流水线 / 分派 / 状态机的校验契约：下一站和轮数、跳站和 continue、退出后不能再走；不能跳阶段、onion 掉头、没走完不能拿出来、exclusive 时下一站被占；match 的先后和范围、hash 取模、轮转；没声明的转换走不了、终点之后不能再走）
node tests/toolbox_flow.mjs                             # 57 PASS（循环 / 流水线 / 分派 / 状态机在页面上：标记在哪一站、轮数、被跳过的站是淡的；Item 在哪个阶段的哪一道；选中的支路和计数；当前状态和刚走的弧；往回跳；手机）
python3 tests/toolbox_share_test.py                     # 101 PASS（Item 的三个动词的校验契约：copy 的副本和原件各走各的；fanout 的订阅者从当前显示的连线算、没人订阅消息就丢；borrow 借着的时候原件不能动、独占和别的借用互斥、借的 Item 消失自动归还）
node tests/toolbox_share.mjs                            # 39 PASS（拷贝 / 广播 / 借用在页面上：副本在哪、带不带记号；借用线连着谁、计数是几、独占的样子；每个订阅者手里是哪一份；往回跳；手机）
python3 tests/toolbox_rpc_test.py                       # 110 PASS（rpc 和 compare 的校验契约：请求丢了调用方还在等、重复到达没有去重就执行两次、有去重认出来不再执行、应答按请求号对、没人等的应答算迟到、超时之后才能重试；五种实体各自“一处不同”的含义、形状不同、只在一边、比完一边变了就作废）
node tests/toolbox_rpc.mjs                              # 44 PASS（跨机器的调用和并排比在页面上：连线两头小牌上的字、执行次数和警示色、迟到的记号；比较的描边落在哪、结论牌、作废后清掉；往回跳；手机）
python3 tests/course_test.py                            # 17 PASS（分层教程的校验契约：模块自带场景时场景和结构图二选一、要有最上层、函数卡挂在场景实体上恰好一次、报错写清是哪个模块；场景文件拼进页面）
node tests/course.mjs                                   # 83 PASS（分层教程在页面上：进哪一页底部就放哪一段、各停在各的步、走完接下一段、函数卡回来不丢；点进去和直接出现画得一样（比像素）；箭头停在框边、没点亮的部件上的牌子变淡、手机竖屏五行文字）
node tests/toolbox_parity.mjs                           # 49 PASS（对拍，在 Node 里跑、不开浏览器：所有带规矩的工具，固定种子的随机操作串，状态核心的重放和校验器的重放逐步比状态，一处不同就失败）
node tests/scene_core.mjs                               # 30 PASS（状态核心：模板里圈出来的 sceneCore 在没有 DOM 的 Node 里能跑；十个场景 Node 重放和页面重放深度相等；页面播放时画面上读到的状态和快照一致）
node tests/scene_events.mjs                             # 72 PASS（状态核心的事件，只用 Node：34 个写死的小场景，产出的事件序列整条相等；71 种事件每种都被用到，并且和 scene-core.md 的表对得上）
node tests/scene_events_fuzz.mjs                        # 25 PASS（事件只有一份实现，没有第二份可对拍：用对拍的那批随机场景，拿每条事件去对它前后的两个状态，说发生了的必须是状态显示的）
mock/3d/tools/walk_cases.sh                             # 37 个场景逐行全过（改 3D 的播放器或视图时跑；要四十分钟上下，机器忙时更久）：九个示范场景、三个原有场景、tools/cases/ 里 25 个专考“一拍里几件事”的小场景，逐步核对“画面 = 状态”和“该演的事件都演了、先后对”；最后打出 81 种事件各演没演过
```

## 工具链（code-canvas/）

| 工具 | 职责 |
|---|---|
| extract.py | 结构层机械提取（函数卡/call 线/diff 映射/布局，零 LLM 毫秒级；--merge 增量保留叙事） |
| preview.py | 目录级机械摘要（研究材料，不是产物；--recommend 一次轻 LLM） |
| embed_context.py | 画布上下文全文嵌入（溯源核对/行漂移修正/子目录根定位；serve 生成收尾自动跑） |
| check_refs.py | 依据机械核对：[文件, 行, 符号] 须在仓库里成立，核不过的剔除，依据剔光的步卡降级推断（agent 自查 + 服务端入库前兜底） |
| video.py / video-spec.md | 精读带读视频：agent 写 video.json（幕+旁白），video.py 校验（py3.8）/ 渲染（Manim + macOS say 配音，本机） |
| merge_upgrade.py | 升级合并：事实层（代码/行号/卡/线/步骤结构）逐字段锁死 → 修剪编造变量 → validate → 写回（serve 升级任务收尾用） |
| preview-spec.md | 研究型预览地图规程（逻辑分组，agent 研究产物） |
| validate.py | 渲染前强制关卡（ERROR=结构坏必须清零；warn=预算提示逐条自查） |
| render.py | JSON → 自包含 HTML |
| compare.py | 计划 vs diff 同底图对照（--repo 文件覆盖核对防瞒报；exit 2=有偏离） |
| serve.py | 单画布问答桥 / --hub 常驻服务（生成/问答/下载/删除；只绑 tailscale IP） |
| scene_core.mjs | 动画场景的状态核心在 Node 里的入口：规矩只有一份，在 `template/zoom.html` 里用 `SCENE_CORE_BEGIN` / `SCENE_CORE_END` 圈出来的 `sceneCore`（不碰 DOM）；这个文件按标记取出来执行。`replay(scene)` 给每一步之后的状态，`trace(scene)` 另给每一步的事件（规矩替作者决定了、操作里没写的事）。对拍测试和 3D 构建用它，不开浏览器。说明和事件清单在 `scene-core.md` |
| tutorials/ | 分层动画教程：一个仓库一个目录（`zoom.json` 放模块和函数卡、`scene.json` 最上层、`scenes/` 每个模块一段），`build_zoom.py` 构建成一个自包含页面，同一份场景另出 3D 页（`3d/`）。源码 clone 在各自的 `.src/`，不进 git。第一个是 `tutorials/layerfs/`：示例数字由 `model.py`（用 Python 重写的编码算法）算，`python3 -I model.py` 自检 |
| hooks/ | 计划闭环闸门（**已验证、未挂载**——作者裁决：耗 token，等日用价值明确） |
| eval/run.py | 零上下文考试（改 SKILL.md 必跑一张考卷对基线；不许为过题加提示） |

## 质量闸门（每次交付）

1. validate 0 ERROR；渲染后**截图自检**过 SKILL.md 六条清单（顺序走步，不用 #sN 直达）
2. 五套 Playwright 全绿；改渲染器必重渲染全部 demo
3. 卡片代码溯源：深潜类画布 ≥90% token 流可溯源（重排须披露；预览地图是索引物除外）
4. **独立核验 agent 产物**（考生/施工/研究 agent 的输出都要抽查核实，如实报告）
5. git：每步工作 commit + push（`Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`）；
   交付后更新 ROADMAP.md 进度日志

## 协作文化（作者明确要求）

- 中文交流，产物中文优先；作者常在手机看结果（hub 是第一交付面）
- 作者抛方向 → 给**有立场的推荐**（不罗列选项）→ 确认后**自主执行到底**，中途不问琐事
- **诚实高于一切**：测试结果如实报、失败不粉饰、发现自己踩了自己写的失败模式要明说
- token 纪律：作者对成本敏感——重活先给预览/预估，能机械做的不用 LLM
- 宁滥勿缺：交接类文档把理由和被否方案一起写
