# 动画场景（scene.json）——缩放画布的最上层

`zoom.json` 旁边放一个 `scene.json`，画布打开时最上层就是一个**会动的系统图**，而不是静态框图：

- **实体有状态**：线程在跑还是阻塞在哪、队列里此刻有哪些条目、日志的游标在哪、预算被谁吃掉多少、块池里哪些格子归谁。
- **主角是同一个物体**，从出现到结束一直在画面上：沿连线移动、停在队列里、被线程取走。读者跟的是它。
- **每一步都从上一个画面动画过去**，并且带着这一步的代码：侧栏显示对应的伪代码和源码，可以一键放大到那几行。
- **放大某个实体** → 进到它对应模块的内部结构图 → 函数卡 → 伪代码 / 源码。

渲染器 `template/zoom.html`，构建和检查 `build_zoom.py`，截图 `zoom_shot.js`。完整例子：`scenes/kafka.json`（一个请求穿过线程和队列）、`scenes/vllm.json`（调度循环的一拍）、`scenes/radix.json`（一棵树被匹配、分裂、插入、淘汰）、`scenes/toolbox.json`（一次两级查表：格子里的值、游标、区间、指针、查表、计数、栈都用到）、`scenes/toolbox-wait.json`（一次会超时的异步调用：锁、铃、Future、通道、定时器都用到）——**先读和你这次故事形态最接近的那个再动手**。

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

颜色：`c1` 琥珀 · `c2` 蓝 · `c3` 紫 · `c4` 青绿 · `c5` 红 · `c6` 灰。主角用 `c1`。

### 实体

所有实体都有 `id` `type` `x` `y` `w` `h` `title`，可选 `sub`（一行小字）、`kind`（左上角的小标签，如 `network thread`）、`module`、`vars`（初始的 名: 值）。

| type | 画成什么 | 特有字段 | 常用大小 |
|---|---|---|---|
| `thread` | 执行者：线程 / 进程 / 主循环。底边有状态徽标（running / blocked on X / 自定义），中间一个"手里拿着什么"的槽 | `state`: `run` `blocked` `idle`；`on`: 阻塞在哪 / 空闲时在干什么 | 200 × 135 |
| `external` | 外部角色（客户端、别的机器、内核）。虚线框，也有一个槽 | | 150 × 120 |
| `queue` | 队列 / 列表。横向时队首在右；`"dir": "v"` 竖向时队首在上 | `cap`: 容量（显示 n / cap 和填充条），`capShow`: 填充条按多少算满；`count: false` 不显示个数 | 横 210 × 46；竖 180 × 150–190 |
| `stack` | 后进先出：竖着摞，新来的在最上面。**只有顶上那个能 `move` 走或 `gone`**，从中间拿是 ERROR | `cap`: 容量（显示 n / cap 和填充条），`capShow`；`count: false` 不显示个数 | 120 × 118（放得下 3 个；放不下时藏起最底下的） |
| `map` | 键 → 值的表：几行，每行一个 key，后面放 Item | `rows: [{"id": "w", "label": "orders-0"}]` | 235 × 150 |
| `log` | 一条刻度轴上的几个游标（offset、水位） | `range: [min, max]`，`cursors: [{"id","label","color","at","side"}]`（`at` 是轴上的值；`side`: `"t"` 画在轴上方（默认）/ `"b"` 下方，避免两个游标同值时重叠） | 235 × 150 |
| `array` | 一排或一张带下标的格子。格子里可以写值（`put`），也可以表示这格归谁（`batch` / `alloc`：GPU 批次、块池、槽位），两样可以同时有 | `cols` `rowsN`；`rowLabels: [...]` 每行的名字（左边）；`colLabels: [...]` 每列的名字（上边），或 `index: true` 自动标 0、1、2…；`cursors`: 同 `log`，但 `at` 是格子（AT）；`count: false` 不显示空闲数（格子里写的是值而不是归属时写上它） | 330 × 90–120；要写值的，每格 ≥ 26 宽、≥ 24 高 |
| `counter` | 一个会跳的数：引用计数、余额、版本号 | `value`: 初始的数（默认 0）；`unit`: 跟在数后面的单位 | 190 × 104 |
| `tree` | 一棵树，画成树：节点自动排版，父子连线。节点可以随步骤新增、改写、换父节点（分裂）、删除 | `nodes: [{"id", "label", "parent"?, "note"?, "tag"?, "color"?}]` 开场时就有的节点（空树写 `[]`）。`label` 节点上的字（≤ 14 字）；`note` 下面一行小字；`tag` 左上角的小标签（计数、状态，如 `ref 1`）；`color` 整个节点上色 | 300–360 × 260–320（同一层最多 4 个节点、最多 4 层） |
| `capacity` | 一条会被分段吃掉的预算 | `total` | 330 × 30 |
| `lock` | 一把锁：锁身里是拿着它的人，右边是排队的人（带序号）。没人拿时锁是开着的 | `kind`: `mutex`（默认）/ `rw`（牌子上标 R / W）/ `spin`（排队的牌子上有个转着的圈）；`permits: n`（只对 `mutex`）= 信号量，同时能进 n 个，显示"已用 / n" | 170–190 × 96–100 |
| `bell` | 一个铃，等着的人排在下面 | `kind`: `cond`（默认，条件变量：摇过不留痕迹）/ `event`（摇过就一直响着，后来的直接过，直到 `reset`）/ `latch`（要写 `count: n`，摇一次减 1，到 0 才放行：WaitGroup / Barrier） | 170 × 96–110 |
| `channel` | 一根管子，入口在左、出口在右，中间是缓冲的格子；到两头的连线**自动画**，不用写 `wires` | `from` / `to`: 发送方 / 接收方的实体 id，或 id 数组；`cap`: 缓冲几格，0 或不写 = 无缓冲；`kind`: `chan`（默认）/ `pipe`（跨进程）/ `net`（网络） | 260 × 64 |
| `timer` | 一只秒表，圆环是剩余时间，空闲时是灰的 | `kind`: `once`（默认）/ `every`（周期，旁边显示触发过几次） | 130 × 110 |
| `group` | 包住几个实体的虚线框：线程池、进程边界 | | 比里面的实体每边多 20，上边多 30 |

`queue` / `stack` / `array` / `capacity` / `channel` 的标题画在框的**上方**（占 ~34 高），`sub` 和 `vars` 画在框的**下方**——排位置时把这两条空间留出来。`thread` 的 `vars` 也在框下方。

`array` 的行列名、游标和区间的标签都画在 `h` **以内**：列名占 15；会有游标经过的行，游标那一侧多占 28；会有区间的行，下面多占 15。
`h` ≥ 行数 × 每行格子的高 + 这几项（格子剩不到 16 高时报 ERROR）。指针从上方落到第一行时停在列名上面；它会穿过框上方的标题，
所以标题写短，别让指针落到标题正下方的那几格。

**位置**。`AT` 是 `array` 里的一格：平铺下标（整数，行优先），或 `[行, 列]`。`REF` 是画面上任何一个位置：
`[array, AT]`、`[map, 行id]`、`[tree, 节点id]`，或 `[任意实体]`（指整个实体）。

Item 可以放在 `thread` `external`（槽里）、`queue`、`stack`、`map`（要写行：`["purg", "w"]`）、`tree`（要写节点：`["tree", "n2"]`，贴在节点右上角——表示"谁正指着 / 锁着这个节点"）、`channel`（只能用 `send` 进、`recv` 出；`spawn` 可以摆开场就在缓冲里的）里；不能放在 `log` `array` `capacity` `counter` `group` `lock` `bell` `timer` 里（要让 `array` 的一格属于某个 Item，用 `put` 的 `who` 或 `alloc`）。

### 等待和同步

**谁等、谁拿到、谁被叫醒由规矩算出来，场景里不写。** 只写"W2 来拿锁"，拿到了还是排队由重放决定；读到的画面和文字对不上，就是故事本身不合规矩。

- `who`：一个 `thread` / `external` 的 id，或一个 Item 的 id。画成小牌子。
- `who` 是 `thread` 时状态自动变：开始等 → `blocked`，`on` 是被等的那样东西的标题；拿到、直接通过、被叫醒 → `run`。之后仍可以用 `state` 改。
- **睡着的线程什么也做不了**：它被放行之前再让它拿锁、放锁、等、收、发，都是 ERROR。
- 锁：放掉之后队首自动拿到；`rw` 队首连着的几个读者一起进，写者在排队时后来的读者排在它后面。
- 通道：有人等在出口 → 直接交到第一个手里；缓冲有空 → 进缓冲；否则发送方带着 Item 停在入口。收走一个，等得最久的那个自动进去。关上之后剩下的还能取完；还有人等在入口时不能关；等在出口的人在关上时醒来，两手空空。
- Future 是 Item，像别的 Item 一样 `spawn` / `move` / `gone`。把它放在等它的人的正上方或正下方，或者左边，虚线不会压住行名。有值时挂着的回调亮一下消失；失败时回调不触发，直接撤掉。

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
| `{"op":"put","ent":E,"at":AT,"v":"18","who":T}` | 往 `array` 的一格写一个值（短文本或数字），那一格闪一下；`who` 可省，给了就按它的颜色着色（不算占用，不影响空闲数） |
| `{"op":"clear","ent":E,"at":AT}` | 清掉一格的值（归属不动） |
| `{"op":"cursor","ent":E,"id":"hw","at":1005}` | 游标滑到新位置：`log` 上是值，`array` 上是 AT |
| `{"op":"span","ent":E,"id":"pre","from":0,"to":7,"color":"c2","label":"借来的"}` | 把一段（含两端）框起来，标签在下面。`array` 上是一行里的第几格，二维加 `"row": r`；`log` 上是轴上的值。同一个 `id` 再发就是改它，只写要改的字段；`"off": true` 去掉 |
| `{"op":"point","id":"p1","from":REF,"to":REF,"color":"c3","label":"…"}` | 一根带箭头的弯线，从一个位置指向另一个。同一个 `id` 再发就是改指向，只写要改的字段；`"off": true` 去掉。两端有一个不在 `focus` 里就变淡 |
| `{"op":"lookup","path":[REF, REF, REF],"color":"c1"}` | 一个亮点沿路径一站一站走，每站闪一下；两站之间已经有同向的指针就沿着它走。走完不留痕迹 |
| `{"op":"count","ent":E,"by":1}` / `{"op":"count","ent":E,"set":3}` | `counter` 加减 / 直接改成 |
| `{"op":"transfer","from":E1,"to":E2,"n":8}` | 挪账：写着 8 的小块从 E1 飞到 E2，一个减 8、一个加 8；不够减是 ERROR |
| `{"op":"segs","ent":E,"segs":[["A",1],["B",2047]]}` | `capacity` 被谁占了多少（`[]` 清空） |
| `{"op":"batch","ent":E,"segs":[["A",1],["B",63]]}` | `array` 从头按顺序填格子（`[]` 清空） |
| `{"op":"alloc","ent":E,"who":"C","n":8}` | `array` 里给 who 分 n 个空格；`"hashed": true` 只取带标记的空格；`"hash": true` 分到的格子打上标记 |
| `{"op":"free","ent":E,"who":"C"}` / `{"op":"hash","ent":E,"who":"C"}` | 释放 who 的格子（标记保留）/ 给 who 的格子打标记 |
| `{"op":"acquire","ent":L,"who":W}` / `{"op":"release","ent":L,"who":W}` | 来拿锁（`rw` 必须加 `"mode":"r"` 或 `"w"`）/ 放锁（必须正拿着） |
| `{"op":"wait","ent":B,"who":W}` | 到铃边等；`event` 正响着、`latch` 已到 0 时直接通过 |
| `{"op":"ring","ent":B}` / `{"op":"reset","ent":B}` | 摇铃：`cond` 叫醒等得最久的一个，加 `"all": true` 全叫醒；`event` 全叫醒并一直响着；`latch` 减 1 / 让 `event` 不再响 |
| `{"op":"await","item":F,"who":W}` | 等一个 Future：从 W 到它画一根虚线。已经有值或失败就直接通过 |
| `{"op":"then","item":F,"label":"记日志"}` | 往 Future 上挂一个回调 |
| `{"op":"resolve","item":F,"v":"13"}` / `{"op":"reject","item":F,"v":"超时"}` | 有值 / 失败，等它的人都醒。只能发生一次 |
| `{"op":"send","ent":C,"item":T,"who":S}` / `{"op":"recv","ent":C,"who":R}` | 发 / 收。`who` 省略 = `from` / `to`；那一头是数组时必写 |
| `{"op":"close","ent":C}` | 关上通道 |
| `{"op":"arm","ent":T,"for":"5 s"}` / `{"op":"tick","ent":T,"left":0.4}` | 上弦（再来一次 = 重新计时）/ 走到还剩 40%（示意，只能变少） |
| `{"op":"fire","ent":T}` / `{"op":"cancel","ent":T}` | 到点：`once` 回到空闲，`every` 自动重新上弦 / 取消。到点触发的事（如 `reject`）另写一个 op |
| `{"op":"node","ent":E,"id":N,"parent":P,"label":"…"}` | `tree` 里新增一个节点（从父节点长出来）。`parent` 省略 = 根。可带 `note` `tag` `color` |
| `{"op":"node","ent":E,"id":N,"set":{"label":"…","tag":"ref 2"}}` | 改一个已有的节点：`label` `note` `tag` `color`，或 `parent`（换父节点）。**分裂** = 同一拍里新增上半截节点 + 把原节点 `set` 到它下面并改 `label` |
| `{"op":"unnode","ent":E,"id":N}` | 删掉一个节点（必须已经没有孩子） |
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
| `queue` | `queue` 实体 | 字段图标 `queue` |
| `stack` | `stack` 实体 | 字段图标 `stack` |
| `map` | `map` 实体，一行一个 key | 字段图标 `map` |
| `pool` `ring` | `array` 实体；`alloc` / `free`；`ring` 的读写位置用 `cursor` | 字段图标 `pool` / `ring` |
| `counter` | `counter` 实体，`count`；几个数之间挪账用 `transfer`；是一条会被吃掉的预算用 `capacity`。顺带一提的数放在实体的 `vars` 里 | 字段图标 `scalar` |
| `log` | `log` 实体，游标用 `cursor`，一段范围用 `span` | 字段图标 `array` |
| `thread` `coroutine` | `thread` 实体；挂起 = 在 `lock` / `bell` / `channel` 上等，或 `await` 一个 Future（状态自动变）；等的东西不在画面上才手写 `state: blocked` + `on` | `loop` 或 `statemachine` |
| `loop` `pipeline` `dispatch` `statemachine` | 执行它的那个 `thread` 实体；循环走到哪一站写在 `vars` 里 | 同名的 primitive |
| `call` | `pulse` + `back` | 边 |
| `enqueue` | 两次 `move`：放进队列，另一个执行者取走 | 边连到字段 |
| `callback` | 挂在 Future 上的用 `then`；单独存起来、由另一个执行者调用的用 `closure` 类 Item + 先隐藏的 `cb` 连线 | 虚线边 |
| `refcount` | `counter` 实体，`count` 加减；计数的是树节点时用节点的 `tag` | 字段图标 `scalar` |
| `lock` | `lock` 实体，放在被保护的东西旁边，用一根 `data` 连线连过去；`acquire` / `release`。锁的是树的一个节点时用节点的 `tag` | 字段图标 `lock` |
| `evict` | `unnode`（树）/ `gone`（Item）+ `free`（把格子还回 `array`） | `flow` |
| `retry` | 等多久再试用 `timer`（`arm` → `fire`），第几次用 `counter` 或 `vars`，重发用 `send` / `move` 再走一遍；"一次重试"本身没有固定画法 | 没有固定画法 |
| `switch` `linked` `other` | 没有固定画法 | 没有固定画法 |

## 4. 检查

```bash
python3 build_zoom.py zoom.json --repo <仓库根> --out zoom.html   # scene.json 自动并入；0 ERROR
node zoom_shot.js zoom.html shots/                                # s-step-N.png：每一步结束时的画面，逐张看
```

`build_zoom.py` 会重放整个场景：未知的实体 / 连线 / Item、还没 spawn 就用的 Item、不存在的格子 / 行 / 节点 / 游标、从栈的中间拿、不够减的 `transfer`、没拿着锁就放、睡着的线程又做事、Future 有值之后再给值、往关上的通道里发、没上弦就触发、实体重叠、`at` 指向不存在的卡或行，都报 ERROR。

看截图时查：Item 是不是停在该停的地方；连线和标签有没有压在实体上或互相重叠（调 `a` / `b` 的边和位置、`lt`、实体间距）；`vars` 有没有和下方的实体撞上；每一步点亮的实体是不是就是文字在讲的那几个；线程状态和文字是否一致（文字说"阻塞在队列上"，徽标就得是 blocked）。

**不可商量**：build 0 ERROR；每一步的画面和它 `at` 指向的代码说的是同一件事；设定和示例值在 `intro` 或 `text` 里说明。
