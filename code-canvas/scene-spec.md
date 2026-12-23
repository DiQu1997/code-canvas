# 动画场景（scene.json）——缩放画布的最上层

`zoom.json` 旁边放一个 `scene.json`，画布打开时最上层就是一个**会动的系统图**，而不是静态框图：

- **实体有状态**：线程在跑还是阻塞在哪、队列里此刻有哪些条目、日志的游标在哪、预算被谁吃掉多少、块池里哪些格子归谁。
- **主角是同一个物体**，从出现到结束一直在画面上：沿连线移动、停在队列里、被线程取走。读者跟的是它。
- **每一步都从上一个画面动画过去**，并且带着这一步的代码：侧栏显示对应的伪代码和源码，可以一键放大到那几行。
- **放大某个实体** → 进到它对应模块的内部结构图 → 函数卡 → 伪代码 / 源码。

渲染器 `template/zoom.html`，构建和检查 `build_zoom.py`，截图 `zoom_shot.js`。完整例子：`scenes/kafka.json`（一个请求穿过线程和队列）、`scenes/vllm.json`（调度循环的一拍）、`scenes/radix.json`（一棵树被匹配、分裂、插入、淘汰）、`scenes/toolbox.json`（一次两级查表：格子里的值、游标、区间、指针、查表、计数、栈都用到）、`scenes/toolbox-wait.json`（一次会超时的异步调用：锁、铃、Future、通道、定时器都用到）、`scenes/toolbox-time.json`（错开一轮的调度循环：时间线、关卡、版本都用到）、`scenes/toolbox-links.json`（小键值库的有序表和会过期的 LRU 缓存：链表、跳表、堆、哈希表都用到）、`scenes/toolbox-bytes.json`（一条消息写进日志：环、日志的记录、记录布局、调用栈都用到）、`scenes/toolbox-math.json`（一次前向和采样：张量、分布、分档、图都用到）、`scenes/toolbox-flow.json`（一个请求走过事件循环：循环、流水线、分派、状态机都用到）——**先读和你这次故事形态最接近的那个再动手**。

---

## 1. 你要做的判断

0. **故事形态决定画面中心**（调研的 `shape.kind`）。读者问的是什么，什么就在画面正中、占最大的一块：
   - `flow` / `loop`：主角是穿过系统的那个东西。画面是执行者和队列，主角在它们之间移动。
   - `structure`：主角是**数据结构本身**。把它画成它自己（树就用 `tree` 实体），放在正中；请求只是来触发操作的人。
     每一步是这个结构的一次变化——多一个节点、劈开一个节点、计数加一、摘掉一片叶子——而不是"请求走到了下一站"。
   - `lifecycle`：主角是一个会变状态的对象。它的状态（在哪个队列里、被谁拿着、标签写着什么）每一步都看得见。
   把数据结构画成"请求路过的一个方框"，或者用一张表去凑一棵树，是这张图最容易犯、代价最大的错。
1. **画哪些实体（6–11 个）**。只画主角会碰到的、而且有状态可看的东西：线程 / 进程 / 循环（谁在执行）、队列和表（东西停在哪）、外部角色（请求从哪来、结果到哪去）、资源（预算、批次、块池、日志）。一个函数不是实体；"谁在执行它"才是。
2. **主角是谁**。一个请求、一个任务、一条记录。它派生出来的东西（闭包、响应、子任务）也是 Item，在派生的那一步 `spawn`。
3. **每种关系怎么动**。调用 = 过去再回来（`pulse` + `back`）；交接 = 放进队列、停留、被另一个执行者取走（两次 `move`，分在两步或两拍）；回调 = 闭包被存起来，之后由**另一个**执行者调用（`cb` 连线先隐藏，被调用的那一步才 `wire` 画出来）；跨进程 = `ipc` 连线。
4. **一步讲一件事（10–20 步）**。一步 = 读者能用一句话复述的一个变化。同一步里先后发生的两件事分成两拍（`beats` 的两项）。
5. **每一步对应哪几行代码**。`at: {card, line, line2}` 指向 zoom.json 里的一张卡。画面上发生的事必须就是这几行做的事。发生在仓库之外的步骤（客户端发请求）可以不写 `at`。
6. **实体放大到哪个模块**。`module` 填 zoom.json 的模块 id；多个实体可以指向同一个模块。外部角色不填。
7. **数值**。画面上每个数都要能在代码或例子的设定里找到出处。为演示做的假设（"假设池子此刻满了"）写在那一步的 `text` 里，说明这是设定。

> 实体、Item 和操作的名字以 `toolbox.md`（统一词汇表）为准；这里是 2D 已经做出来的那一部分。

## 2. 格式

坐标是一张约 1300 × 650 的虚拟画布，渲染器整体缩放到屏幕。实体之间留 ≥ 50 的空隙给连线和标签；实体不能重叠（`group` 除外，它是包住别的实体的虚线框）。

```jsonc
{
 "title": "Kafka：P7 的一生", "subtitle": "一句话说清这场动画讲什么",
 "intro": "开始之前显示的一段话：画面上是谁、主角是谁（≤ 120 字）",
 "items": {
   "P7": {"label": "P7", "color": "c1"},                       // 普通胶囊
   "cb": {"label": "λ 回调", "color": "c3", "kind": "closure"}, // 闭包：虚线胶囊
   "A":  {"label": "A", "color": "c2", "kind": "req"},          // 带进度条的请求：用 tok 设置 done / total
   "F1": {"label": "F1", "color": "c3", "kind": "future"},      // 以后才有值：空心虚线 → 实心带值 / 红色带 ✕
   "g1": {"kind": "gray", "color": "c6"}                        // 无名的"别的请求"
 },
 "entities": [ /* 见下表 */ ],
 "wires": [
   {"id": "w_enq", "a": ["proc", "r", 0.45], "b": ["reqq", "l"], "kind": "queue", "label": "put"},
   {"id": "w_cb", "a": ["purg", "b"], "b": ["h6", "b", 0.6], "kind": "cb", "label": "onComplete → 调用闭包", "hidden": true}
 ],
 "setup": [ /* 开场前就成立的状态：一组 op，不动画 */ ],
 "steps": [
   {"text": "放进全局的 requestQueue，然后 mute 这条连接……", "value": "conn muted", "tick": "第 N 拍",
    "focus": ["proc", "reqq"],
    "at": {"card": "proc_recv", "line": 1019, "line2": 1021},
    "beats": [
      [{"op": "move", "item": "P7", "to": ["reqq"], "via": "w_enq"}],
      [{"op": "var", "ent": "proc", "k": "连接", "v": "muted"}, {"op": "state", "ent": "proc", "s": "idle", "on": "poll(300)"}]
    ]}
 ]
}
```

颜色：`c1` 琥珀 · `c2` 蓝 · `c3` 紫 · `c4` 青绿 · `c5` 红 · `c6` 绿。主角用 `c1`。

### 实体

所有实体都有 `id` `type` `x` `y` `w` `h` `title`，可选 `sub`（一行小字）、`kind`（左上角的小标签，如 `network thread`）、`module`、`vars`（初始的 名: 值）。

| type | 画成什么 | 特有字段 | 常用大小 |
|---|---|---|---|
| `thread` | 执行者：线程 / 进程 / 主循环。底边有状态徽标（running / blocked on X / 自定义），中间一个"手里拿着什么"的槽 | `state`: `run` `blocked` `idle`；`on`: 阻塞在哪 / 空闲时在干什么 | 200 × 135 |
| `external` | 外部角色（客户端、别的机器、内核）。虚线框，也有一个槽 | | 150 × 120 |
| `queue` | 队列 / 列表。横向时队首在右；`"dir": "v"` 竖向时队首在上 | `cap`: 容量（显示 n / cap 和填充条），`capShow`: 填充条按多少算满；`count: false` 不显示个数 | 横 210 × 46；竖 180 × 150–190 |
| `stack` | 后进先出：竖着摞，新来的在最上面。**只有顶上那个能 `move` 走或 `gone`**，从中间拿是 ERROR | `cap`: 容量（显示 n / cap 和填充条），`capShow`；`count: false` 不显示个数 | 120 × 118（放得下 3 个；放不下时藏起最底下的） |
| `map` | 键 → 值的表：几行，每行一个 key，后面放 Item | `rows: [{"id": "w", "label": "orders-0"}]` | 235 × 150 |
| `log` | 只追加的日志。有 `append` 时画成一条带子，记录一段段接着放，下面标偏移；没有时只是一条刻度轴和上面的几个游标（offset、水位） | `range: [min, max]`，`cursors: [{"id","label","color","at","side"}]`（`at` 是轴上的值；`side`: `"t"` 画在轴上方（默认）/ `"b"` 下方，避免两个游标同值时重叠；有 `append` 时可以不写，写了就从 `range` 的开头起）；`blockSize`: 一块多大，画出块的分界；`onFull`: 一块剩下的地方放不下一条记录时，`split`（切开接着写，默认）/ `pad`（填掉剩下的，从下一块写起） | 只有游标 235 × 150；有记录 550 × 160，`range` 别留太多空，一条记录至少占 30 宽才写得下名字 |
| `array` | 一排或一张带下标的格子。格子里可以写值（`put`），也可以表示这格归谁（`batch` / `alloc`：GPU 批次、块池、槽位），两样可以同时有 | `cols` `rowsN`；`rowLabels: [...]` 每行的名字（左边）；`colLabels: [...]` 每列的名字（上边），或 `index: true` 自动标 0、1、2…；`cursors`: 同 `log`，但 `at` 是格子（AT）；`count: false` 不显示空闲数（格子里写的是值而不是归属时写上它） | 330 × 90–120；要写值的，每格 ≥ 26 宽、≥ 24 高 |
| `counter` | 一个会跳的数：引用计数、余额、版本号 | `value`: 初始的数（默认 0）；`unit`: 跟在数后面的单位 | 190 × 104 |
| `tree` | 一棵树，画成树：节点自动排版，父子连线。节点可以随步骤新增、改写、换父节点（分裂）、删除 | `nodes: [{"id", "label", "parent"?, "note"?, "tag"?, "color"?}]` 开场时就有的节点（空树写 `[]`）。`label` 节点上的字（≤ 14 字）；`note` 下面一行小字；`tag` 左上角的小标签（计数、状态，如 `ref 1`）；`color` 整个节点上色 | 300–360 × 260–320（同一层最多 4 个节点、最多 4 层） |
| `capacity` | 一条会被分段吃掉的预算 | `total` | 330 × 30 |
| `lock` | 一把锁：锁身里是拿着它的人，右边是排队的人（带序号）。没人拿时锁是开着的 | `kind`: `mutex`（默认）/ `rw`（牌子上标 R / W）/ `spin`（排队的牌子上有个转着的圈）；`permits: n`（只对 `mutex`）= 信号量，同时能进 n 个，显示"已用 / n" | 170–190 × 96–100 |
| `bell` | 一个铃，等着的人排在下面 | `kind`: `cond`（默认，条件变量：摇过不留痕迹）/ `event`（摇过就一直响着，后来的直接过，直到 `reset`）/ `latch`（要写 `count: n`，摇一次减 1，到 0 才放行：WaitGroup / Barrier） | 170 × 96–110 |
| `channel` | 一根管子，入口在左、出口在右，中间是缓冲的格子；到两头的连线**自动画**，不用写 `wires` | `from` / `to`: 发送方 / 接收方的实体 id，或 id 数组；`cap`: 缓冲几格，0 或不写 = 无缓冲；`kind`: `chan`（默认）/ `pipe`（跨进程）/ `net`（网络） | 260 × 64 |
| `timer` | 一只秒表，圆环是剩余时间，空闲时是灰的 | `kind`: `once`（默认）/ `every`（周期，旁边显示触发过几次） | 130 × 110 |
| `timeline` | 几条道 × 时间：谁在什么时候做了什么。左边一列道名，上面一行栏名 | `lanes: [{"id": "cpu", "label": "Scheduler"}]`；`cols`: 几栏；`colLabels`: 栏名（省了标 1、2、3…）；`split: 2`: 每栏再分成先后几份（一栏里有先后两件事时用，见下面的 COL） | 560 × (40 + 46 × 道数)；要写消息的标签时每条道给到 60 高 |
| `gate` | 关卡：两个数放上去比，每条规则一盏灯，右边一根栏杆是总的结论（抬起 = 通过，放下 = 不通过，半抬 = 还没查完） | 二选一。`rules: [{"id": "mem", "a": "要价", "cmp": "<", "b": "余额"}]`，`cmp` 是 `<` `<=` `==` `!=` `>=` `>`；或 `votes: {"of": 5, "need": 3}`（数票，画成 `of` 个圆点） | 280 × (60 + 40 × 规则数)；数票 260 × 110 |
| `version` | 旧的不动，另建新的，指针一换：几个版本横着排，“当前”的标签指着其中一个；在建的是虚线，旧的变淡，谁还在看就把谁的牌子挂在下面 | `versions: [{"id": "v1", "label": "[10]", "note": "v1 · 轮 1 建"}]`；`current`: 开场时的当前版本（其余的算旧的） | 380 × 130；放不下时最早的缩成“…+n”，当前的不会被缩掉 |
| `list` | 链表：方框一个接一个，中间是箭头，头尾标着 HEAD / TAIL；一行放不下就折到下一行 | `nodes: [{"id": "n1", "label": "k1", "note"?, "color"?}]` 开场的顺序，第一个是头（空的写 `[]`）；`double: true` 双向，两根箭头 | 每个节点约占 80–115 宽，一行放 4 个给 490 × 130；每多一行加 74 高 |
| `skiplist` | 跳表：左边满高的头塔，右边 NIL，中间每个节点一座塔，最底下写 `key`；每一层用箭头把相邻的塔连起来 | `levels`: 最高几层；`nodes: [{"id": "a", "key": 3, "h": 1, "label"?}]`，`key` 是数，从小到大、不重复；`h` 是塔有几层（1…`levels`）；有 `label` 就写 `label` | (100 + 64 × 节点数) × (80 + 30 × 层数)，如 600 × 214 |
| `heap` | 堆（优先队列）：上面一棵树，下面一排带下标的数组，同一个元素两处同色 | `kind`: `min`（默认）/ `max`；`items: [{"id": "t1", "key": 5, "label"?}]` 按数组顺序，必须已经是堆；最多 15 个 | ≤ 7 个 300 × 290；更多 420 × 300 |
| `hashtable` | 哈希表的**内部**：左边一列带下标的桶。拉链：桶右边挂着链；开放寻址：每格里是键和值，旁边小字写它的本位。右上角显示几项 / 几个桶 | `buckets`: 几个桶；`scheme`: `chain`（拉链，默认）/ `probe`（开放寻址，线性探测）；`entries: [{"key": "k1", "value": "→ n1", "hash": 5}]` 开场的项（可省）。`hash` 由你给，落到哪个桶是 `hash % buckets` | 330 × (80 + 26 × 最多时的桶数)；一条链上每多一项加 100 宽 |
| `ring` | 首尾相接的一圈格子，0 号在最上面，顺时针数。环形缓冲：格子里写值，外侧标着读、写位置，中间写"几 / 几格"和空 / 满。时间轮、一致性哈希：东西挂在外侧，游标是圆心出来的一根指针 | `slots`: 几格（≥ 24 时画成刻度，只标有东西的位置）；`full`: 满了再写时 `error`（报错，默认）/ `overwrite`（盖掉最早的）；`cursors`: 同 `log`，`at` 是位置，没有 `side` | 环形缓冲 270 × 310；外侧挂东西的 320 × 300 |
| `record` | 一样东西按字段切开的一条横带：每段写字段名、值和大小，分界处写偏移，右上角写总大小。宽度按大小成比例，太小的有最小宽度，特别大的中间折断 | `fields: [{"id", "label", "size", "fields"?}]`，偏移由工具累加；`fields` 可以再嵌套一层，里面的 `size` 之和必须等于外层；字段 `id` 不能带点；`unit`: 单位（默认"字节"）；`cursors`: 同 `log`，`at` 是偏移 | 540 × 125；有上方的游标加 28；要 `zoom` 的再加 89（带一个游标、能展开的是 540 × 240） |
| `callstack` | 调用栈：一帧一个扁框，往上长，左边函数名，右边局部变量；最上面那帧加粗，它在跑。放不下时最底下的缩成"…+n 帧" | `frames: [{"id", "fn", "vars"?}]` 开场就在栈上的，第一个在最底下（可省） | 340 × (56 + 34 × 帧数)，放 5 帧给 250 |
| `tensor` | 带形状的张量块。1 维一排格子，2 维行 × 列，3 维前后错开叠着的几层（最前面是第 0 层，只有它的数看得见，最多画 3 层）。右上角写形状，每一维的名字和大小写在对应的边上。某一维超过 8 时只画前 6 格、一个"…"和最后一格 | `shape`: 1–3 维，如 `[4, 6]`；`dims`: 各维的名字，如 `["条", "词"]`（可省）；`values`: 嵌套数组，形状要和 `shape` 一样（省了就只有形状）；`heat: true` 按数值大小着色 | (40 + 每列 26–40) × (80 + 每行 16–28)，如 [4, 6] 给 285 × 190；带 `label` 的 `slice` 再高 16；有 `sub` 再高 16；3 维每多一层加 12 |
| `dist` | 一排柱子（分数或概率），下面是名字，上面是值；多于 8 根横着画。会按 `u` 抽的，最底下有一条各占多少的带子，▼ 是 `u` 落在哪 | `items: [{"id", "label", "v"}]`；`unit`: 分数的单位（softmax 之后自动显示成 %） | 每根 45–50 宽，6 根 310 × 280；不按 `u` 抽的矮 46；横着画的 (60 + 每根 15–25) 高 |
| `buckets` | 一把刻度尺：档位均匀排开（不成比例），数值落在两档之间，一段弧线连到它归的那一档，弧上写补了多少 | `marks`: 从小到大、不重复；`mode`: `up`（往上凑，默认）/ `down`（往下落）；`maxRatio`: 档 ÷ 数值 超过它就不用这一档；`unit` | 330 × 140；同时站着几个数值，每多一个加 42 高 |
| `graph` | 节点和有向边，自动分层排版（一个节点排在它所有前驱的后面），跨层的边从节点旁边绕过去，回边从外侧绕回来。走过的变实、左上角是第几个走到的；左下角虚线圈里是拓扑序；`tag` 在右下角 | `nodes: [{"id", "label", "note"?, "tag"?, "color"?}]` 最多 16 个；`edges: [["a", "b"]]`；`dir`: `LR`（默认）/ `TB`；`order`: `topo` / `reverse`，`visit` 必须按它走（可省）；`cyclic: true` 才允许有环 | `LR`：每层 90–140 宽，同层每个节点 52 高，4 层一行 580 × 140；`TB`：每层 70–100 高，同层每个节点 70–100 宽 |
| `loop` | 一圈站点，顺时针，第一站在正上方；标记停在当前那一站，中间写第几圈；这一圈被跳过的站是淡的 | `stations: [{"id", "label"}]`，3–8 个；`by`: 一个 `thread` 的 id，标记上印它的标题（省了写“当前”） | 4 站 330 × 245；8 站 400 × 300 |
| `pipeline` | 一排阶段，从左到右，Item 停在它所在的阶段里。`onion` 时每个阶段上下两道：上面进去、下面出来，最里面那个只有一道，画成拐弯 | `stages: [{"id", "label"}]`，2–7 个；`onion: true`；`exclusive: true`：一个阶段（onion 是一道）同时只能有一个 | 每个阶段 90–160 宽、间隔 26，高 130；`onion` 180。并排停几个 Item 的阶段要放得下它们 |
| `dispatch` | 上面一个分派点，写着看的是什么和刚才那一次的值；下面几条支路，线上写条件，支路头上写分到几个；刚选中的那条亮着 | `by`: `match` / `hash` / `round`；`key`: 看的是什么（`round` 不用写）；`branches: [{"id", "label"}]`，2–6 条，`match` 时每条还要写 `when`（一组值，或 `{"lo": 0, "hi": 100}`），最多一条写 `"default": true` | 每条支路 110–130 宽，高 210；有 Item 停上去的 260 |
| `statemachine` | 一排状态，一排放不下折成两排；当前的亮着，刚走过的那条弧亮着、触发条件加粗。从左到右的弧走上面，从右到左的走下面，自己到自己的是一个小圈；终点画双线框 | `states: [{"id", "label"}]`，2–8 个；`transitions: [{"from", "to", "on"}]`，最多 12 条，`on` 是触发条件；`start`；`final: [状态id]`（可省） | 一排：每个状态 90–160 宽，高 200；两排 440–560 × 330 |
| `group` | 包住几个实体的虚线框：线程池、进程边界 | | 比里面的实体每边多 20，上边多 30 |

`queue` / `stack` / `array` / `capacity` / `channel` / `timeline` 的标题画在框的**上方**（占 ~34 高），`sub` 和 `vars` 画在框的**下方**——排位置时把这两条空间留出来。`thread` 的 `vars` 也在框下方。

`array` 的行列名、游标和区间的标签都画在 `h` **以内**：列名占 15；会有游标经过的行，游标那一侧多占 28；会有区间的行，下面多占 15。
`h` ≥ 行数 × 每行格子的高 + 这几项（格子剩不到 16 高时报 ERROR）。指针从上方落到第一行时停在列名上面；它会穿过框上方的标题，
所以标题写短，别让指针落到标题正下方的那几格。

**位置**。`AT` 是 `array` 里的一格：平铺下标（整数，行优先），或 `[行, 列]`。`REF` 是画面上任何一个位置：
`[array, AT]`、`[map, 行id]`、`[tree, 节点id]`、`[list, 节点id]`、`[skiplist, 节点id]`、`[heap, 元素id]`、`[hashtable, 键]`、`[log, 记录id]`、`[record, 字段id]`（展开着的那个字段里面的写 `"data.k"`）、`[callstack, 帧id]`、`[tensor, 下标数组]`（如 `["logits", [0, 1]]`，长度等于维数）、`[graph, 节点id]`，或 `[任意实体]`（指整个实体）。
`COL` 是 `timeline` 的一栏，从 1 数：`2` 是第 2 栏整栏；写了 `split` 时 `[2, 1]` 是第 2 栏的第 1 份、`[2, 2]` 是第 2 份。

Item 可以放在 `thread` `external`（槽里）、`queue`、`stack`、`map`（要写行：`["purg", "w"]`）、`tree`（要写节点：`["tree", "n2"]`，贴在节点右上角——表示"谁正指着 / 锁着这个节点"）、`list` 和 `graph`（同样写节点：`["lru", "n2"]`）、`channel`（只能用 `send` 进、`recv` 出；`spawn` 可以摆开场就在缓冲里的）、`pipeline`（只能用 `advance` 进）、`dispatch`（只能用 `choose` 进）里；不能放在 `log` `array` `capacity` `counter` `group` `lock` `bell` `timer` `timeline` `gate` `version` `skiplist` `heap` `hashtable` `ring` `record` `callstack` `tensor` `dist` `buckets` `loop` `statemachine` 里（要让 `array` 的一格属于某个 Item，用 `put` 的 `who` 或 `alloc`）。

### 等待和同步

**谁等、谁拿到、谁被叫醒由规矩算出来，场景里不写。** 只写"W2 来拿锁"，拿到了还是排队由重放决定；读到的画面和文字对不上，就是故事本身不合规矩。

- `who`：一个 `thread` / `external` 的 id，或一个 Item 的 id。画成小牌子。
- `who` 是 `thread` 时状态自动变：开始等 → `blocked`，`on` 是被等的那样东西的标题；拿到、直接通过、被叫醒 → `run`。之后仍可以用 `state` 改。
- **睡着的线程什么也做不了**：它被放行之前再让它拿锁、放锁、等、收、发，都是 ERROR。
- 锁：放掉之后队首自动拿到；`rw` 队首连着的几个读者一起进，写者在排队时后来的读者排在它后面。
- 通道：有人等在出口 → 直接交到第一个手里；缓冲有空 → 进缓冲；否则发送方带着 Item 停在入口。收走一个，等得最久的那个自动进去。关上之后剩下的还能取完；还有人等在入口时不能关；等在出口的人在关上时醒来，两手空空。
- Future 是 Item，像别的 Item 一样 `spawn` / `move` / `gone`。把它放在等它的人的正上方或正下方，或者左边，虚线不会压住行名。有值时挂着的回调亮一下消失；失败时回调不触发，直接撤掉。

### 时间、关卡和版本

**过不过、换没换成、能不能丢由规矩算出来，场景里不写。** `who` 的约定同上一节。

- 时间线：同一条道上的块不能重叠；“现在”只能往后挪；消息不能到得比发得早，也不能发给自己那条道。同一栏里先后两件事用 `split`，比如 `split: 2` 时先 `"col": [2, 1]`、后 `"col": [2, 2]`；跨着栏的块写 `"col": [1, 2], "to": [2, 1]`。同一件事（发射、计算、处理）用同一个 `who`，颜色就把它串起来了。
- 关卡：数填进去，过不过由 `cmp` 算。文字里说了结论就写上 `expect`，数和文字对不上会报 ERROR。有一条不过就放下；全查过且全过才抬起。数票：赞成 ≥ `need` 抬起；赞成 + 还没投的 < `need` 放下。
- 版本：只有还没当过“当前”的能 `edit`；当前的、或者还有人 `pin` 着的不能 `drop`。`label` 是内容，版本的名字（v1、v2）写进 `note`。
- 关卡里的数是手填的，不会自动去读 `capacity` / `counter`：自己保证和画面上的那个数一致。

### 链式结构、堆和哈希表

**落在哪、走哪条路、谁上浮谁下沉由规矩算出来，场景里不写。** 只写"放进一个键是 2 的"。它们的节点是结构自己的，不是 Item；`id`（哈希表是 `key`）是一段文字，不能重复。

- 找：走过的路留在画面上（找到绿，没找到红），直到这个实体的下一次 `insert` / `remove` / `find` / `rehash`，或 `"off": true`。文字里说了找没找到就写上 `expect`，和算出来的不一样报 ERROR。没找到本身不算错。
- 跳表：从头塔最高层出发，下一个的 `key` 不超过要找的就往右，否则往下，到底层走不动为止。新节点的塔高 `h` 由你给，真实实现里是抛硬币，文字里说明是设定。
- 堆：新来的放末尾再上浮；出去的位置由末尾那个补上，再上浮或下沉。相等不交换；两个孩子相等挑左边的。一次交换演一下。
- 哈希表：拉链接在链的末尾；开放寻址从本位往后找第一个空位（到头绕回 0），墓碑可以复用。开放寻址里拿掉一项会留下**墓碑**：找的时候遇到墓碑继续往后，遇到从没用过的空位才停。键已经在表里时 `insert` 只改它的值。`rehash` 按原来插入的先后重新放，墓碑不带过去。同一个键每次给的 `hash` 必须一样。
- 还有指针（`point`）指着、或者还有 Item 贴着的节点不能拿掉：先 `"off": true` / 先把 Item 挪走。
- 几样东西拼起来：LRU 缓存 = `hashtable` + `list`，每一项用 `point` 从 `[hashtable, 键]` 指到 `[list, 节点id]`；命中 = `find` + `tofront`，淘汰 = 拿掉尾巴那个，两边都 `remove`。把 `list` 放在 `hashtable` 右边、略高一点，箭头就从下面进到节点，不压标题。

### 环、日志、记录和调用栈

**写到哪一格、落在哪个偏移、在哪里切开、哪一帧在跑由规矩算出来，场景里不写。** 只写"追加一条 43 字节的"。`who` 的约定同"等待和同步"一节：是 Item 就按它的颜色，是 `thread` / `external` 就把名字写在值下面。

- 环形缓冲：写在写位置，取走读位置上那个（最早的），两个位置都是到头绕回 0。读、写位置重合时可能是空也可能是满，看中间写的几 / 几格。满了再 `enq`：`error` 报错；`overwrite` 盖掉最早的那个，**读位置也往前一格**。文字里说了取出来的是谁就写上 `expect`。
- 环上挂东西：`find` 从 `from` 出发顺时针走，第一个 `node` 就是结果（`from` 自己有就是它），`key` 不算。走过的弧留在画面上，直到这个实体的下一次 `enq` / `deq` / `place` / `unplace` / `find`，或 `"off": true`。游标永远顺时针转过去：从 6 到 1 经过 7 和 0。
- 日志：偏移接在末尾。`split` 先用掉这一块剩下的，余下的接着写进下一块（可以跨几块），几段同色，中间有一个"接着的"记号；`pad` 把剩下的填掉（斜线），从下一块开头写起，比一整块还大的放不下，报错。块从偏移 0 数起。切开的每一段不另加头：真实实现里有，文字里说明。
- 有 `append` 的日志，游标不能越过末尾，也不能回到已经丢掉的地方。`truncate` 只能停在某条记录的开头或末尾，还有游标指在前面时不能丢。
- 记录：每个字段的大小之和 = 它 `append` 进日志时的 `size`，自己保证对得上。里面的字段有值而外层没写时，外层显示里面几个值。
- 调用栈：只有最上面那一帧在跑，所以 `local` 不写是哪一帧。`throw` 从上往下一帧帧弹，直到 `catch` 那一帧；不写 `catch` 就全弹掉，标红"没人接"，直到这个栈的下一个操作。
- 还有指针指着的记录、帧、展开的字段不能拿掉（`truncate`、`return` / `throw`、收起）：先 `"off": true`。

### 张量、分布、分档和图

**形状对不对得上、归哪一档、抽到哪一个、谁在谁前面由规矩算出来，场景里不写。** 只写"这两个相乘""按 0.7 抽一个"。

- 张量：产生新张量的操作（`take` `split` `concat` `add` `matmul`）都写进**事先声明好**的另一个 `tensor`，形状对不上报 ERROR，报错里写出各个形状。它原来的值全部换掉。参与的都有值才算得出值，否则结果也只有形状。`take` 是例外：来源里有值的格子带过去，空的还是空的。
- 状态里存的是没有四舍五入的数，画面上最多 3 位有效数字（1234.5 显示成 1230）：演示用的数选小一点、整一点。`take` 的目标是整个张量，写不进另一个张量的某一行；要"取一行放进第 2 行"，先 `take` 到一个一行的张量，再用 `put` 一格格写，数自己保证一致。
- `reshape` 按先行后列的顺序重排，去掉上面所有的 `slice` 框；变了以后原来各维的名字不再显示。
- 分布：先分数，`softmax` 之后是概率。`scale` 和 `score` 只能用在分数上，`cut` 的 `p` 和 `pick` 的 `u` 只能用在概率上。相等时都是声明靠前的优先。`cut` 掉的变灰，不再参与；已经是概率时，留下的重新归一。没有"变回分数"的操作，要演下一轮就再放一个 `dist`。
- `pick` 的随机数 `u` 由你给，文字里说明是设定；抽到谁由工具算，文字里说了就写上 `expect`。概率累加时相差不到 1e-9 算相等。
- 分档：落不进（比最大的档还大）和补得太多（超过 `maxRatio`）都标红，不算错；文字里说了归哪一档就写上 `expect`，说了用不上就写 `"expect": null`。
- 图：改了节点或边，`sort` 的序号和 `find` 的环就清掉；走过的和标记留着，直到 `mark … off`。还连着边的节点不能 `unnode`，先把边去掉。
- `dist` 里的柱子和 `tensor` 里的数是各写各的，不会自动同步：自己保证一致。

### 循环、流水线、分派和状态机

**下一站是哪、轮数加不加、归哪条支路、有没有这条转换由规矩算出来，场景里不写。** 只写"往前走一站""来了一个 GET"。文字里说了走到哪，就写上 `expect`（`go` 没有：它本来就要写清走哪条），和算出来的不一样报 ERROR。站、阶段、支路的 `id` 不能带斜杠。

- 循环：第一次 `advance` 到第一站，第 1 圈开始；从最后一站再走就是下一圈。`to` 指前面的站 = 中间的跳过；指当前站或后面的站 = 代码里的 `continue`：这一圈剩下的不走了，进下一圈。新的一圈（包括第 1 圈）直接落在中间某一站时，它前面的几站也算跳过。跳过的站到下一圈恢复。`break` 之后不能再走；还没开始不能 `break`。
- 循环的 `by` 那个线程睡着时（在锁、铃、通道、Future 上等），`advance` 和 `break` 都是 ERROR。手写的 `state` 不算睡着，所以“线程停在等事件这一站”用 `state: idle` 表达，标记照样停在那里。
- 流水线：`advance` 一个不在里面的 Item 就是进第一个阶段，已经在里面就往前一个。不能跳阶段。走完最后一个阶段才能 `move` 拿出来；半路没了（被过滤、被拒绝）用 `gone`。流水线停顿 = 这一拍不写它的 `advance`；`exclusive` 时下一站还占着就 `advance` 是 ERROR。一拍里的 op 是按写的顺序算的：几个一起往前时，先写走在前面的那个。
- `onion`：到最里面之后再 `advance` 就掉头，一层层退出来，退到第一个阶段“出来”那一道才能 `move` 拿走。中间某一层自己应答了、里面的不再执行，用 `turn` 就地掉头；最里面那层不用 `turn`。
- 不带 `item` 的 `advance` / `turn` 走的是一个无名标记（没有主角、只看执行到哪一段时用），规矩一样，也占一个位置。它拿不出来，所以一个流水线只能让它走一遍；要演几遍就用 Item。
- 分派：`match` 按写的先后找第一条对得上的（范围是 `lo` ≤ 值 < `hi`，只比数字；`7` 和 `"7"` 不相等），都对不上才走 `default`；`hash` 的哈希值由你给，落到第 `hash % 支路数` 条，同一个 `key` 每次给的必须一样；`round` 轮流，到头绕回。带 `item` 的停在支路头上，一条最多 2 个，下一步用 `move`（去处是 `pipeline` 就直接 `advance`）送走。
- 状态机：只能走声明过的转换，走不通时报错里列出此刻能走的几条。从一个状态到另一个有两条路时写 `on` 说清是哪条。到了 `final` 就不能再走。
- 分派的结果、流水线里算出的应答、状态机的状态各写各的，不会自动同步：同一件事引起的几样变化写在同一步里。

### 连线

`a` / `b`：`[实体, 边, 位置]`，边是 `l r t b`，位置 0–1（默认 0.5）。`kind`：`call` 调用 · `queue` 入队 / 出队 · `ret` 回程（虚线）· `cb` 回调（点线）· `ipc` 跨进程 · `data` 数据。`label` ≤ 12 字；`lt` 标签在线上的位置（0–1）；`bend` 弯曲程度（默认 0.4）；`hidden: true` 初始不显示。

### 状态变化（op）

一步的 `beats` 是一个数组，每项是一拍；一拍是一组**同时**发生的 op。

| op | 作用 |
|---|---|
| `{"op":"spawn","item":T,"at":[E]}` | Item 出现在实体 E |
| `{"op":"move","item":T,"to":[E],"via":W}` | 移到 E；`via` 沿这条连线走（`"rev": true` 反向走）；队列里 `"front": true` 插到队首 |
| `{"op":"gone","item":T}` | 消失 |
| `{"op":"set","item":T,"set":{"done":480,"total":1000,"tag":"PREEMPTED"}}` | `req` 类 Item 的进度和头顶的标签 |
| `{"op":"state","ent":E,"s":"run｜blocked｜idle","on":"requestQueue"}` | 线程状态 |
| `{"op":"var","ent":E,"k":"连接","v":"muted"}` | 实体下方的 名: 值（数字会滚动过去） |
| `{"op":"put","ent":E,"at":AT,"v":"18","who":T}` | `tensor` 上 `at` 是下标数组、`v` 是数、没有 `who`。`array`：往 `array` 的一格写一个值（短文本或数字），那一格闪一下；`who` 可省，给了就按它的颜色着色（不算占用，不影响空闲数） |
| `{"op":"clear","ent":E,"at":AT}` | 清掉一格的值（归属不动）；`tensor` 上 `at` 是下标数组 |
| `{"op":"cursor","ent":E,"id":"hw","at":1005}` | 游标滑到新位置：`log` 上是值，`array` 上是 AT，`ring` 上是位置（顺时针转过去），`record` 上是偏移（0 到总大小） |
| `{"op":"span","ent":E,"id":"pre","from":0,"to":7,"color":"c2","label":"借来的"}` | 把一段（含两端）框起来，标签在下面。`array` 上是一行里的第几格，二维加 `"row": r`；`log` 上是轴上的值，`record` 上是偏移。同一个 `id` 再发就是改它，只写要改的字段；`"off": true` 去掉 |
| `{"op":"point","id":"p1","from":REF,"to":REF,"color":"c3","label":"…"}` | 一根带箭头的弯线，从一个位置指向另一个。同一个 `id` 再发就是改指向，只写要改的字段；`"off": true` 去掉。两端有一个不在 `focus` 里就变淡 |
| `{"op":"lookup","path":[REF, REF, REF],"color":"c1"}` | 一个亮点沿路径一站一站走，每站闪一下；两站之间已经有同向的指针就沿着它走。走完不留痕迹 |
| `{"op":"count","ent":E,"by":1}` / `{"op":"count","ent":E,"set":3}` | `counter` 加减 / 直接改成 |
| `{"op":"transfer","from":E1,"to":E2,"n":8}` | 挪账：写着 8 的小块从 E1 飞到 E2，一个减 8、一个加 8；不够减是 ERROR |
| `{"op":"cas","ent":E,"expect":5,"set":6}` | 比较再换：`counter` 此刻等于 `expect` 才改成 `set`，闪绿；不等就不变，闪红并短暂显示“看到的是 5，其实是 7”。成不成由重放算；可选 `"ok": true｜false` 是你的断言，和算出来的不一样报 ERROR |
| `{"op":"segs","ent":E,"segs":[["A",1],["B",2047]]}` | `capacity` 被谁占了多少（`[]` 清空） |
| `{"op":"batch","ent":E,"segs":[["A",1],["B",63]]}` | `array` 从头按顺序填格子（`[]` 清空） |
| `{"op":"alloc","ent":E,"who":"C","n":8}` | `array` 里给 who 分 n 个空格；`"hashed": true` 只取带标记的空格；`"hash": true` 分到的格子打上标记 |
| `{"op":"free","ent":E,"who":"C"}` / `{"op":"hash","ent":E,"who":"C"}` | 释放 who 的格子（标记保留）/ 给 who 的格子打标记 |
| `{"op":"acquire","ent":L,"who":W}` / `{"op":"release","ent":L,"who":W}` | 来拿锁（`rw` 必须加 `"mode":"r"` 或 `"w"`）/ 放锁（必须正拿着） |
| `{"op":"wait","ent":B,"who":W}` | 到铃边等；`event` 正响着、`latch` 已到 0 时直接通过 |
| `{"op":"ring","ent":B}` / `{"op":"reset","ent":B}` | 摇铃：`cond` 叫醒等得最久的一个，加 `"all": true` 全叫醒；`event` 全叫醒并一直响着；`latch` 减 1 / 让 `event` 不再响；`reset` 用在 `gate` 上是清空（灯灭，数字和票清掉） |
| `{"op":"await","item":F,"who":W}` | 等一个 Future：从 W 到它画一根虚线。已经有值或失败就直接通过 |
| `{"op":"then","item":F,"label":"记日志"}` | 往 Future 上挂一个回调 |
| `{"op":"resolve","item":F,"v":"13"}` / `{"op":"reject","item":F,"v":"超时"}` | 有值 / 失败，等它的人都醒。只能发生一次 |
| `{"op":"send","ent":C,"item":T,"who":S}` / `{"op":"recv","ent":C,"who":R}` | 发 / 收。`who` 省略 = `from` / `to`；那一头是数组时必写 |
| `{"op":"close","ent":C}` | 关上通道 |
| `{"op":"arm","ent":T,"for":"5 s"}` / `{"op":"tick","ent":T,"left":0.4}` | 上弦（再来一次 = 重新计时）/ 走到还剩 40%（示意，只能变少） |
| `{"op":"fire","ent":T}` / `{"op":"cancel","ent":T}` | 到点：`once` 回到空闲，`every` 自动重新上弦 / 取消。到点触发的事（如 `reject`）另写一个 op |
| `{"op":"fill","ent":T,"id":"a1","lane":"cpu","col":COL,"to":COL,"label":"发射 1","who":X,"color":"c2"}` | `timeline` 的一条道上放一块，从 `col` 到 `to`（含两端；`to` 省略 = 只占 `col`）。`who` 是 Item 时按它的颜色，否则按 `color`。同一个 `id` 再发就是改它，只写要改的字段（把 `to` 延长 = 还在算） |
| `{"op":"unfill","ent":T,"id":"a1"}` / `{"op":"now","ent":T,"col":2}` | 去掉一块 / “现在”挪到第 2 栏（整栏，不分份） |
| `{"op":"msg","ent":T,"id":"m1","from":["cpu",COL],"to":["gpu",COL],"label":"发射"}` | 从一条道到另一条道的一根箭头。`"lost": true` 半路断掉带 ✕；同一个 `id` 再发就是改它；`"off": true` 去掉 |
| `{"op":"check","ent":G,"rule":"mem","a":19,"b":32,"expect":true}` | 把两个数填进 `gate` 的一条规则，亮绿 / 亮红。只有一条规则时 `rule` 可省；`expect` 可省 |
| `{"op":"vote","ent":G,"who":X,"yes":true}` | 给数票的 `gate` 投一票，每人一次 |
| `{"op":"fork","ent":V,"id":"v2","from":"v1","label":"[11]","note":"…"}` / `{"op":"edit","ent":V,"id":"v2","label":"[11, 11]"}` | `version` 从 `from` 长出一个在建的 / 改在建的那个的 `label`、`note` |
| `{"op":"swap","ent":V,"to":"v2"}` / `{"op":"drop","ent":V,"id":"v1"}` | “当前”换到 v2，原来那个变旧 / 丢掉一个旧的 |
| `{"op":"pin","ent":V,"id":"v1","who":X}` / `{"op":"unpin","ent":V,"id":"v1","who":X}` | X 还看着 / 不看了这个版本 |
| `{"op":"node","ent":E,"id":N,"parent":P,"label":"…"}` | `tree` 里新增一个节点（从父节点长出来）。`parent` 省略 = 根。可带 `note` `tag` `color`。`graph` 也用它加节点，不写 `parent` |
| `{"op":"node","ent":E,"id":N,"set":{"label":"…","tag":"ref 2"}}` | `list` 的节点也用它改字，`set` 里只能有 `label` `note` `color`；`graph` 的还可以改 `tag`。`tree`：改一个已有的节点：`label` `note` `tag` `color`，或 `parent`（换父节点）。**分裂** = 同一拍里新增上半截节点 + 把原节点 `set` 到它下面并改 `label` |
| `{"op":"unnode","ent":E,"id":N}` | 删掉一个节点：`tree` 的必须已经没有孩子，`graph` 的必须已经没有连着的边 |
| `{"op":"insert","ent":L,"id":"n4","label":"k4","after":"n2"}` | `list`：插在 `n2` 后面；或不写 `after`，写 `"at":"head"` / `"at":"tail"`（两者恰好写一个）。可带 `note` `color` |
| `{"op":"insert","ent":S,"id":"c","key":5,"h":2}` | `skiplist`：位置按 `key` 算，塔高 `h` 由你给。可带 `label` |
| `{"op":"insert","ent":T,"key":"k9","value":"…","hash":13}` | `hashtable`：放进 `hash % buckets` 号桶；键已经在就改它的值 |
| `{"op":"remove","ent":E,"id":"n2"}` | `list` `skiplist` `heap` 拿掉一个；`hashtable` 写 `"key":"k9"` 而不是 `id`；`buckets` 拿掉一个数值 |
| `{"op":"tofront","ent":L,"id":"n3"}` | `list`：挪到头（LRU 的“碰一下”）；已经在头就只闪一下 |
| `{"op":"find","ent":S,"key":7,"expect":true}` / `{"op":"find","ent":T,"key":"k9","hash":13}` | 在 `skiplist` / `hashtable` 里找，路径由工具算并留在画面上；`expect` 可省。`{"op":"find","ent":E,"off":true}` 清掉路径 |
| `{"op":"find","ent":R,"from":11,"expect":"n2"}` | `ring`：从位置 11 顺时针找第一个 `node`；`expect` 可省。一个 `node` 都没有报 ERROR；`"off":true` 同上 |
| `{"op":"find","ent":G,"cycle":true,"expect":true}` | `graph`：找环，找到的第一个环高亮并留着，没有就显示"没有环"；`expect` 可省，`"off":true` 同上 |
| `{"op":"enq","ent":R,"v":"m1","who":X}` / `{"op":"deq","ent":R,"expect":"m1"}` | `ring`：写进写位置 / 取走最早的一个；`who`、`expect` 可省 |
| `{"op":"place","ent":R,"id":"n1","at":5,"label":"节点 A","kind":"node"}` / `{"op":"unplace","ent":R,"id":"n1"}` | `ring`：在位置 5 外侧挂一个牌子，`kind` 是 `node` 或 `key`（默认）；同一个位置可以挂几个 / 拿掉 |
| `{"op":"append","ent":L,"id":"r5","size":35,"label":"put k=v","who":X}` | `log`：接在末尾写一条，偏移和怎么切由工具算；`label`（省了写 `id`）、`who` 可省 |
| `{"op":"truncate","ent":L,"to":70}` | `log`：把偏移 70 之前的丢掉 |
| `{"op":"write","ent":R,"field":"len","v":"35"}` | `record`：把值填进一个字段，`"v": ""` 清掉；里层的字段写 `"field":"data.k"` |
| `{"op":"zoom","ent":R,"field":"data"}` / `{"op":"zoom","ent":R,"off":true}` | `record`：在下面展开一个字段的里层（一次一个）/ 收起 |
| `{"op":"call","ent":C,"id":"f2","fn":"append(rec)","vars":{"size":35}}` | `callstack`：压一帧，`vars` 可省 |
| `{"op":"return","ent":C,"v":"ok","into":"n"}` | `callstack`：弹掉最上面一帧。`v`（返回值，落到下面那一帧）、`into`（存进下面那一帧的哪个变量）可省 |
| `{"op":"local","ent":C,"k":"written","v":35}` | `callstack`：改（或新加）最上面那一帧的一个局部变量 |
| `{"op":"throw","ent":C,"v":"IOError","catch":"f1"}` | `callstack`：一帧帧弹到 `f1` 接住（不能是最上面那帧）；不写 `catch` = 没人接 |
| `{"op":"push","ent":H,"id":"t9","key":2,"label":"…"}` / `{"op":"pop","ent":H,"expect":"t9"}` | `heap`：放进去（上浮）/ 堆顶出去（末尾的补上，下沉）；`expect` 可省，是你说出去的那个 |
| `{"op":"rekey","ent":H,"id":"t3","key":1}` | `heap`：改一个元素的 `key`，按需要上浮或下沉 |
| `{"op":"rehash","ent":T,"buckets":8}` | `hashtable`：换成更多的桶，每一项重新落位 |
| `{"op":"slice","ent":T,"id":"s1","dim":0,"from":2,"to":2,"label":"最后一个位置","color":"c2"}` | `tensor`：把第 `dim` 维（从 0 数）上从 `from` 到 `to`（含两端）的一片框起来，`label` 写在下面。同一个 `id` 再发就是改它，只写要改的字段；`"off": true` 去掉 |
| `{"op":"take","ent":SRC,"dim":0,"index":2,"into":DST}` | `tensor`：取出第 `index` 片放进 `DST`，`DST` 的形状必须是 `SRC` 去掉那一维 |
| `{"op":"split","ent":SRC,"dim":1,"into":[A,B]}` / `{"op":"concat","ent":DST,"dim":0,"from":[A,B]}` | `tensor`：沿一维切成几块 / 拼起来。那一维的大小加起来要相等，其余各维相同 |
| `{"op":"add","ent":DST,"from":[A,B]}` | `tensor`：逐格相加，三个形状相同；`B` 是 1 维、长度等于 `A` 的最后一维时加到每一行，要写 `"broadcast": true` |
| `{"op":"matmul","ent":DST,"from":[A,B]}` | `tensor`：[n, k] · [k, m] → [n, m] |
| `{"op":"reshape","ent":T,"shape":[2,12]}` | `tensor`：换形状，总格数不变 |
| `{"op":"score","ent":D,"id":"rome","v":3.4}` / `{"op":"scale","ent":D,"div":0.7}` | `dist`：改一根柱子的分数 / 所有分数除以一个大于 0 的数（温度） |
| `{"op":"softmax","ent":D}` | `dist`：分数变成概率，只能做一次 |
| `{"op":"cut","ent":D,"top":3}` / `{"op":"cut","ent":D,"p":0.9}` | `dist`：只留最高的 3 个 / 从高到低累加，留到 ≥ 0.9 为止 |
| `{"op":"pick","ent":D,"how":"max","expect":"paris"}` / `{"op":"pick","ent":D,"u":0.62,"expect":"rome"}` | `dist`：挑最高的 / 按概率抽，`u` 从 0 到 1（不含 1），按声明的先后累加，第一个超过 `u` 的就是；`expect` 可省 |
| `{"op":"land","ent":B,"id":"b1","v":3,"label":"这一批 3 条","expect":4}` | `buckets`：一个数值落到刻度尺上，归哪一档由工具算；`label`、`expect` 可省 |
| `{"op":"edge","ent":G,"from":"a","to":"b","label":"…"}` | `graph`：加一条边（不能重复；没写 `cyclic` 时不能连出环）；`"off": true` 去掉 |
| `{"op":"sort","ent":G}` | `graph`：算拓扑序，写在各节点上；几个都能排时先排声明靠前的 |
| `{"op":"visit","ent":G,"id":"mul"}` | `graph`：走到一个节点。`order: "topo"` 时它的前驱、`reverse` 时它的后继必须都走过了 |
| `{"op":"mark","ent":G,"ids":["a","b"],"color":"c5","label":"还活着"}` | `graph`：给一组节点上色，`label` 写在图的上方；`{"op":"mark","ent":G,"off":true}` 清掉所有标记和"走过了" |
| `{"op":"advance","ent":L,"to":"timers","expect":"timers"}` | `loop`：走到下一站，或 `to` 指的那一站；`to`、`expect` 可省 |
| `{"op":"break","ent":L}` | `loop`：退出循环 |
| `{"op":"advance","ent":P,"item":T,"expect":"auth"}` | `pipeline`：Item 进第一个阶段 / 往前一个阶段（`onion` 的回程是往外一层）；`item` 省略 = 无名标记，`expect` 可省 |
| `{"op":"turn","ent":P,"item":T}` | `pipeline` 的 `onion`：在这一层就地掉头往外；`item`、`expect` 同上 |
| `{"op":"choose","ent":D,"key":"FETCH","item":T,"hash":7,"expect":"fetch"}` | `dispatch`：选一条支路。`hash` 只在 `by: "hash"` 时写，而且必写；`round` 不用写 `key`；`item`、`expect` 可省 |
| `{"op":"go","ent":M,"on":"冷却到点"}` / `{"op":"go","ent":M,"to":"half"}` | `statemachine`：走一条转换，写触发条件或写去哪；都写时必须指同一条 |
| `{"op":"pulse","wire":W,"back":true}` | 一个点沿线过去（`back` 再回来）= 一次调用 |
| `{"op":"wire","id":W}` / `{"op":"wire","id":W,"show":false}` | 画出 / 隐藏一条连线 |
| `{"op":"flash","ent":E,"color":"c5"}` | 实体闪一下（判断发生在这里、失败、满足） |
| `{"op":"run","ent":E}` | `array` 上扫过一道光（GPU 在跑） |

`who` 可以是 Item 的 id 或 `"other"`（灰色，别的请求）。

### 一步（step）

`text`：这一步发生了什么，用例子的具体值讲，≤ 120 字。`value`：最关键的一个值。`tick`：阶段标签（"第 N 拍"）。`focus`：这一步点亮哪些实体（其余变淡；手机上镜头对准它们）——写上这一步涉及的 2–4 个。`at`：对应的代码。`beats`：画面上的变化。

## 3. 调研里的机制 → 固定画法

调研的 `mechanisms[].pattern` 已经说了每个机制是什么。按下表画，不要每次重新发明；表里没有固定画法的，用最接近的实体凑，
并在 `meta.judgment.skipped` 里写明"这个机制没有合适的画法、缺什么"。

| pattern | 动画场景里 | 模块结构图里（zoom-spec 的 primitive） |
|---|---|---|
| `tree` | `tree` 实体；`node` / `unnode` 表达插入、分裂、删除 | `flow`（它的几个操作怎么互相调用） |
| `queue` | `queue` 实体；按大小出队的（优先队列、谁先过期、谁先跑）用 `heap` | 字段图标 `queue` |
| `stack` | `stack` 实体 | 字段图标 `stack` |
| `map` | `map` 实体，一行一个 key；要讲它内部怎么分桶、冲突、扩容时用 `hashtable`；有序的、按层跳着找的用 `skiplist` | 字段图标 `map` |
| `pool` | `array` 实体；`alloc` / `free` | 字段图标 `pool` |
| `ring` | `ring` 实体。环形缓冲用 `enq` / `deq`，满了怎样写 `full`；时间轮：任务用 `place`，"现在"是一个 `cursor`；一致性哈希：节点和键用 `place`，归谁用 `find` | 字段图标 `ring` |
| `counter` | `counter` 实体，`count`；几个数之间挪账用 `transfer`；是一条会被吃掉的预算用 `capacity`。顺带一提的数放在实体的 `vars` 里 | 字段图标 `scalar` |
| `log` | `log` 实体，写一条用 `append`，回收用 `truncate`，读到 / 刷到哪用 `cursor`，一段范围用 `span`。要讲一条记录、一个文件头或协议头里面有什么，用 `record`：`write` 填字段，`zoom` 展开正文 | 字段图标 `array` |
| `thread` `coroutine` | `thread` 实体；挂起 = 在 `lock` / `bell` / `channel` 上等，或 `await` 一个 Future（状态自动变）；等的东西不在画面上才手写 `state: blocked` + `on`。它在跑一个循环时旁边放一个 `loop`，`by` 写它的 id；它自己有几个状态来回转时放一个 `statemachine` | `loop` 或 `statemachine` |
| `loop` | `loop` 实体：`advance` 走一站，`to` 跳过或 `continue`，`break` 退出；`by` 写执行它的那个 `thread`。要比先后、看哪一圈和哪一圈错开，用 `timeline`：一栏一圈，一条道一个执行者，一圈里的几站用 `split` | `loop` |
| `pipeline` | `pipeline` 实体：一条直线的几个阶段，`advance` 往前；中间件、装饰器、拦截器这种进去一层层、出来反着一层层的写 `onion: true`，提前应答用 `turn`；一段一次只容一个的写 `exclusive: true`。有分叉或汇合的（计算图、构建图）用 `graph`：`sort` 定顺序，`visit` 一步步走，反向传播写 `order: "reverse"`；每一步进出的数据用 `tensor`。要看几件活在哪一栏时间里在哪一站（比先后）用 `timeline`：一条道一站 | `pipeline` |
| `dispatch` | `dispatch` 实体，`choose`：按类型、按值的范围（分片）用 `by: "match"`，按哈希分片用 `"hash"`，轮流用 `"round"`。查表式的（虚函数表、路由表、注册表）不用它：那是 `map` + `lookup`。按大小往上或往下凑一档（批大小、内存的大小等级、量化）用 `buckets` 的 `land`；按分数挑一个（采样、按权重选）用 `dist` 的 `pick` | `dispatch` |
| `statemachine` | `statemachine` 实体，`go` 走一条转换；没声明的转换走不了。超过 8 个状态或 12 条转换的，先只留这个故事走到的那几个。要找环、排先后的不是状态机，用 `graph`。只有一两个状态的写在 `thread` 的 `vars` 里 | `statemachine` |
| `call` | 一个执行者调另一个：`pulse` + `back`。一层层调进去、递归、异常往外传：`callstack` 实体，`call` / `return` / `throw` | 边 |
| `enqueue` | 两次 `move`：放进队列，另一个执行者取走 | 边连到字段 |
| `callback` | 挂在 Future 上的用 `then`；单独存起来、由另一个执行者调用的用 `closure` 类 Item + 先隐藏的 `cb` 连线 | 虚线边 |
| `refcount` | `counter` 实体，`count` 加减；计数的是树节点时用节点的 `tag`；数的是“谁还看着这个旧版本”时用 `version` 的 `pin` / `unpin`（归零才能 `drop`） | 字段图标 `scalar` |
| `lock` | `lock` 实体，放在被保护的东西旁边，用一根 `data` 连线连过去；`acquire` / `release`。锁的是树的一个节点时用节点的 `tag` | 字段图标 `lock` |
| `evict` | `unnode`（树、图）/ `gone`（Item）+ `free`（把格子还回 `array`）/ `drop`（丢掉没人看的旧版本）；LRU = `hashtable` + `list`，拿掉尾巴那个；按时间过期用 `heap`，`pop` 出最早到点的 | `flow` |
| `retry` | 出错后在哪一层接住再来用 `callstack` 的 `throw` + `catch`；等多久再试用 `timer`（`arm` → `fire`），第几次用 `counter` 或 `vars`，重发用 `send` / `move` 再走一遍；要看每次隔多久、哪次丢了，用 `timeline` 的 `msg`（`lost`）。比较再换失败后重来 = 两次 `cas` | 没有固定画法 |
| `switch` | “够不够 / 是不是才放行”用 `gate`。上下文切换：两个 `callstack`（各是一个任务的栈）+ 一个 `record`（保存的寄存器）——换出 = 用 `write` 把现场存进 `record`，换入 = 从那里读回来；谁在跑由两个 `thread` 的 `state` 说，或用 `version` 的 `swap` 换“当前”。`callstack` 自己不知道它的任务有没有被换下，换下的那个最上面一帧仍然加粗，靠 `focus` 和文字分清。其余的分支没有固定画法 | 没有固定画法 |
| `linked` | `list` 实体；`insert` / `remove` / `tofront`；别处指着它的某个节点用 `point`。不是一条链、而是互相指来指去的一片对象，用 `graph` | 没有固定画法 |
| `other` | 没有固定画法。先看是不是这几种：“另建一份再换指针”（写时复制、快照发布、冻结）用 `version`；数票过半用 `gate` 的 `votes`；死锁 = `graph`（`cyclic: true`，一个线程一个节点，谁等谁一条边）+ `find` 找环；垃圾回收的标记清除 = `graph`，从根出发 `visit`，活着的 `mark`，没标到的先去掉边再 `unnode`；模块依赖、构建顺序 = `graph` 的 `sort`；矩阵运算、嵌入查表、注意力 = `tensor`（注意力的权重写 `heat: true`）；打分和采样 = `dist` | 没有固定画法 |

## 4. 检查

```bash
python3 build_zoom.py zoom.json --repo <仓库根> --out zoom.html   # scene.json 自动并入；0 ERROR
node zoom_shot.js zoom.html shots/                                # s-step-N.png：每一步结束时的画面，逐张看
```

`build_zoom.py` 会重放整个场景：未知的实体 / 连线 / Item、还没 spawn 就用的 Item、不存在的格子 / 行 / 节点 / 游标、从栈的中间拿、不够减的 `transfer`、没拿着锁就放、睡着的线程又做事、Future 有值之后再给值、往关上的通道里发、没上弦就触发、时间线上的块重叠或消息倒流、关卡的数和 `expect` 不符、改已经发布的版本、丢还有人看的版本、`cas` 的结果和 `ok` 不符、`find` / `pop` 的结果和 `expect` 不符、开场就不是堆、跳表没按 `key` 排好、同一个键两次的 `hash` 不同、拿掉还有指针指着的节点、节点、桶或环上的牌子多到画不下、往满的环里写、从空的环里取、记录写出 `range`、游标越过日志末尾、`truncate` 停在一条记录中间、字段大小加起来对不上、写进没有的字段、空栈上 `return` / `local` / `throw`、`catch` 不在栈上、张量的形状对不上、下标或 `slice` 越界、已经是概率又 `softmax`、还是分数就按概率抽或截、`pick` / `land` / `find` 的结果和 `expect` 不符、图里连出没有声明的环、有环还 `sort`、没按 `order` 走、拿掉还连着边的节点、图里的节点太多画不下、循环退出后又走、它的线程睡着时又走、没有那一站、`advance` / `turn` / `choose` 的落点和 `expect` 不符、流水线走完还走、没走完就拿出来、下一个阶段被占着（`exclusive`）、不是 `onion` 或已经往外走还 `turn`、分派什么都对不上又没有 `default`、两条 `default`、状态机里没有这条转换、只写 `to` 而有两条路、从终点再走、同一个状态上两条触发条件相同的转换、站点 / 阶段 / 支路 / 状态 / 转换的个数画不下、一个阶段或一条支路上停得太多、实体重叠、`at` 指向不存在的卡或行，都报 ERROR。

看截图时查：Item 是不是停在该停的地方；连线和标签有没有压在实体上或互相重叠（调 `a` / `b` 的边和位置、`lt`、实体间距）；`vars` 有没有和下方的实体撞上；每一步点亮的实体是不是就是文字在讲的那几个；线程状态和文字是否一致（文字说"阻塞在队列上"，徽标就得是 blocked）。

**不可商量**：build 0 ERROR；每一步的画面和它 `at` 指向的代码说的是同一件事；设定和示例值在 `intro` 或 `text` 里说明。
