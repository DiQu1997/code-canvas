# 场景的状态核心

动画场景的规矩——谁排队、谁被叫醒、堆怎么换、键落到哪个桶——都在一个函数里：`sceneCore(S)`，
在 `template/zoom.html` 的 `/*SCENE_CORE_BEGIN*/` 和 `/*SCENE_CORE_END*/` 之间。它吃一份场景（格式见 `scene-spec.md`），
算出每一步之后的状态，以及这一步里规矩替作者决定了什么。它不碰页面、不管画法和尺寸，所以同一段文字在浏览器和 Node 里都能跑。

**为什么留在模板里**：模板被十几处直接读来填数据，本身就是完整的页面。单独放一个文件，要么每一处都多一道拼装，要么存两份代码。
现在只有一份，Node 那边由 `scene_core.mjs` 按两个标记取出来执行。

**改规矩要改两处**：`build_zoom.py` 的 `replay_scene`（校验器）用 Python 写了同一套规矩。`node tests/toolbox_parity.mjs` 逐步比两份的状态。
事件只有核心这一份，没有第二份可比，靠 `node tests/scene_events.mjs` 里写死的场景守着：加一种事件，要在那里写一条，也要在下面的表里加一行（测试会查两边对得上）。

## 在 Node 里用

```js
import { trace, replay } from './scene_core.mjs';
const { states, events } = trace(scene);   // replay(scene) 就是 trace(scene).states
```
```bash
node scene_core.mjs scenes/toolbox.json            # 打出 states
node scene_core.mjs scenes/toolbox.json --trace    # 打出 {states, events}
```

- `states[0]` 是开场（`setup` 之后），`states[i]` 是第 i 步之后。字段见核心里 `state =` 那段注释。
- `events[i]` 是从 `states[i-1]` 走到 `states[i]` 时发生的事；`events[0]` 是 `setup` 产出的。两串一样长。
- 3D 页面要的是每一拍一份：`mock/3d/tools/build_scene.py` 先把场景改成一拍一步再算。视图里的 `o.events` 是这一拍的事件，直接跳到某一步时是空数组。

## 事件的约定

- 一条事件是 `{ ev: 名字, op: 第几个操作, … }`。`op` 是这一步里的第几个操作，各拍的操作按先后排成一串，从 0 数（3D 那边一拍一步，所以是这一拍里的第几个）。
- **只记操作里没写的后果。**只看这一个操作和场景的声明、不跑规矩，就能知道会发生的，不是事件：渲染器本来就看得到操作。
- **真的发生了才发。**本来就在跑的线程不发 `woken`，本来就在最前的节点不发 `movedFront`，结论没变不发 `verdict`。
- 只放 id 和数（外加 `why` `reason` `how` 这类固定的词），不放显示用的文字和排版。两处例外：回调只有名字、没有 id，`labels` 放的是名字；状态机的 `on` 是转移的名字。
- 实体叫 `ent`，执行者叫 `who`，Item 叫 `item`。下标和 `place` 都从 0 数。没有的写 `null`；标了 `?` 的字段不适用时不出现。
- 同一个操作里先后是：工具自己的事在前，因此停下或继续的线程（`blocked` / `woken`）在后。
- 事件是加出来的，状态里的 `last` `swaps` `found` `cas` 照旧：它们是画面上要一直亮着的东西。

## 事件清单

| 工具 | 事件 | 字段 | 什么时候发 |
|---|---|---|---|
| 线程 | `blocked` | who, on | 线程停下来等；`on` 是它等的实体、Future 或跨机器调用的 id |
| 线程 | `woken` | who, by | 原来停着或空闲的线程跑起来了；`by` 是让它跑的实体、Future 或跨机器调用（应答到了，或者 `timeout`）|
| Item | `fanned` | item, to:[ent], copies:[item], wires:[wire] | 每次 `fanout`：给了谁，各是哪一份（`原件@实体`），各沿哪条连线。三个数组一样长，按连线声明的先后；没人订阅时都是空的 |
| Item | `unborrowed` | item, who, left, auto | `who` 不借 `item` 了，还有 `left` 个人借着。`auto`：操作里没写，是借的那个 Item 消失了（`gone`，或被 `fanout` 掉），替它还的 |
| 跨机器调用 | `ran` | id, wire, n | 被调方执行了 `id` 这次调用，这是第 `n` 次。`dup` 到了两遍又没有 `dedup` 时一个操作发两条 |
| 跨机器调用 | `deduped` | id, wire | 又到了一遍，被调方认出来，没有再执行（连线写了 `dedup`） |
| 跨机器调用 | `completed` | id, attempt | 调用方拿到了应答，它此刻在第 `attempt` 次尝试上（不是说应答答的是哪一次） |
| 跨机器调用 | `late` | id | 应答到了，但调用方已经拿到过，或者超时之后没有重试：丢掉 |
| 并排比 | `compared` | a, b, what, same, diff:[{at, how}], onlyA:[at], onlyB:[at] | 每次 `compare` 的结论。`what`：比的是 `values`，还是只能比 `shape`（张量）。`at` 是 REF 的第二项；`how`：`value` / `label` / `parent` / `both`（树：标签和父节点都不同）/ `items`（表的一行） |
| 并排比 | `stale` | a, b, by | 比过的两边有一边变了，结论作废；`by` 是变了的那个（两边同时变时是 `a`）。这个操作的别的事件都在它前面 |
| lock | `granted` | ent, who, mode? | 没等就拿到。`mode` 只有读写锁有 |
| lock | `queued` | ent, who, mode?, place | 拿不到，排在第 `place` 个 |
| lock | `handed` | ent, from, to:[who] | 放锁时交给了排队的人；读写锁可能一次放进几个。没人接就不发 |
| bell | `passed` | ent, who | 已经响着 / 已经归零，没等就过 |
| bell | `queued` | ent, who, place | 排队等铃 |
| bell | `rang` | ent, woken:[who], left? | 每次 `ring`：叫醒了谁（可能一个也没有）。`left` 只有 latch 有：还差几下 |
| bell | `opened` | ent | latch 数到 0 |
| Future | `awaited` | item, who, ready | 每次 `await`；`ready`：来的时候已经有结果了 |
| Future | `settled` | item, ok, woken:[who] | 有了值或失败 |
| Future | `called` | item, labels | 成功：挂着的回调被调用；成功之后再 `then` 的那一个立刻被调用 |
| Future | `dropped` | item, labels | 失败：挂着的回调没调用就清掉；失败之后再 `then` 的那一个也不会被调用 |
| channel | `delivered` | ent, item, from, to | 有接收者等着，直接交到他手里 |
| channel | `buffered` | ent, item, from | 放进缓冲 |
| channel | `stopped` | ent, item, who | 满了，发送者带着 Item 停在入口 |
| channel | `received` | ent, item, who, from? | 收到。`from`：没有缓冲时，直接从停在入口的这个发送者手里拿 |
| channel | `refilled` | ent, item, from | 缓冲空出的位置给了等最久的发送者 |
| channel | `waiting` | ent, who | 空的，接收者等着 |
| channel | `closed` | ent, woken:[who] | 关闭，等着的接收者全部放走 |
| timer | `fired` | ent, count, rearmed | 响了第 `count` 次；`rearmed`：又重新开始计时 |
| gate | `checked` | ent, rule, ok | 一条规则比出了结果 |
| gate | `voted` | ent, who, yes, count | 来了一票；`count` 是到现在为止的赞成票数 |
| gate | `verdict` | ent, from, to | 结论变了（`open` / `shut` / `wait`），包括 `reset` 让它回到 `wait` |
| version | `replaced` | ent, old, new | 当前版本换了 |
| version | `unpinned` | ent, id, who, left | 不看了；这个版本还有 `left` 个人看着 |
| counter | `cas` | ent, ok, was | 每次 `cas`：成没成，当时的值 |
| array | `allocated` | ent, who, cells, evicted | 分到哪几格，按分到的先后。`evicted`：其中原来留着缓存、这次被收走的 |
| array | `freed` | ent, who, cells | 放掉了哪几格 |
| array | `hashed` | ent, who, cells | 哪几格新打上了缓存标记 |
| list | `linked` | ent, id, prev, next | 接进来，前后是谁 |
| list | `unlinked` | ent, id, prev, next | 摘掉，原来的前后是谁 |
| list | `movedFront` | ent, id, from | 从第 `from` 个挪到最前 |
| skiplist | `searched` | ent, key, path, hit | 查找走过的路：`[节点或 null（头塔）, 第几层]` |
| skiplist | `inserted` | ent, id, after, h | 插在谁后面（`null`：最前），塔高 |
| heap | `popped` | ent, id | 弹出的是谁 |
| heap | `tookLast` | ent, id, to | 弹出 / 删除之后，末尾那个补到第 `to` 格 |
| heap | `swapped` | ent, a, b, ids | 每交换一次一条。`ids[0]` 从 `a` 到 `b`（正在上浮或下沉的那个），`ids[1]` 反过来 |
| hashtable | `placed` | ent, key, home, slot, probes | 新键落下。`probes`：看过的槽，从 `home` 到 `slot`；拉链时三样都是那个桶 |
| hashtable | `updated` | ent, key | 键已经在，换了值 |
| hashtable | `tombstone` | ent, key, slot | 探测法删除，留下墓碑 |
| hashtable | `searched` | ent, key, path, hit | 探测：看过的槽。拉链：桶号，然后是比过的键 |
| hashtable | `rehashed` | ent, from, to, moves:[{key, from, to}] | 桶数从几到几，每个键从哪个槽 / 桶到哪个，按重新放入的先后；没挪地方的也在里面 |
| ring | `enqueued` | ent, slot, wrapped | 写进哪格；`wrapped`：写位置跟着绕回 0 |
| ring | `overwrote` | ent, slot | 满了，这格里最旧的没了；在 `enqueued` 之前发 |
| ring | `dequeued` | ent, slot, wrapped | 读走哪格；`wrapped`：读位置跟着绕回 0 |
| ring | `found` | ent, from, at, id, wrapped | 顺时针找到的节点；`wrapped`：途中过了 0 |
| log | `padded` | ent, from, to | 块里剩下的放不下，填掉 |
| log | `appended` | ent, id, segs:[[a, b]] | 写在哪；跨块时切成几段 |
| log | `truncated` | ent, to, dropped:[id] | 回收到 `to`，丢了哪几条 |
| callstack | `returned` | ent, frame, into | 哪一帧返回了，回到哪一帧（`null`：栈空了） |
| callstack | `unwound` | ent, gone:[id], caughtBy | 出错，从上往下弹掉的帧，谁接住（`null`：没人接） |
| tensor | `computed` | ent, how, from | `add` / `matmul` 真的算出了数（两边的值都齐）；只有形状时不发 |
| tensor | `moved` | ent, from, to, dim, range | `take` / `split` / `concat` 的一块从哪个张量到哪个，一块一条。`range` 是它在 `ent`（大的那个）里沿 `dim` 的 [起, 止) |
| tensor | `reshaped` | ent, from, to | 形状从什么变成什么 |
| dist | `cut` | ent, dropped, kept | 这一刀去掉了谁、留下谁（早先去掉的不算） |
| dist | `normalized` | ent | 去掉几个之后，剩下的概率重新凑成 1；`softmax` 自己的归一不发 |
| dist | `picked` | ent, id, how | 选中了谁；`how`：`max` / `u` |
| buckets | `landed` | ent, id, mark, waste | 落到哪一档，和它差多少 |
| buckets | `rejected` | ent, id, reason | 没落下：`range` 没有合适的档，`ratio` 补得太多 |
| graph | `relayered` | ent, layers:{id: n} | 边或节点变了，哪些原有的节点换了层 |
| graph | `sorted` | ent, order | 排出的次序 |
| graph | `cycle` | ent, ids | 找环的结论：环上的节点，`null` 是没有环 |
| graph | `visited` | ent, id, n | 第 `n` 个被走到（从 1 数） |
| graph | `forgot` | ent | 图变了，之前的次序 / 找环结论作废 |
| loop | `skipped` | ent, stations | 跳过了哪几站。`continue` 跳过的在 `newRound` 之前，新一轮开头跳过的在它之后 |
| loop | `newRound` | ent, round | 新的一轮，第几轮 |
| loop | `arrived` | ent, station, round | 每次 `advance` 停在哪站 |
| loop | `left` | ent, rounds | 离开循环，一共几轮 |
| pipeline | `turnedBack` | ent, item, stage, auto | 在哪一层折返；`auto`：到了最里层自己折返，否则是操作里的 `turn` |
| pipeline | `advanced` | ent, item, from, to, dir | 从哪一层到哪一层（`from` 是 `null`：刚进来），到了之后往里 `in` 还是往外 `out`。`item` 是 `null`：没有 Item 的标记 |
| dispatch | `routed` | ent, item, key?, branch, why | 走哪条支路；`why`：`match` 对上了 / `default` 默认 / `hash` 取余 / `round` 轮到 |
| statemachine | `transitioned` | ent, from, to, on | 走了哪条转移；自己到自己也发 |

没有事件的：queue、stack、map、tree、capacity、timeline、record，以及 `copy` `borrow` `uncompare` `cursor` `span` `point` `lookup` `wire` `pulse` `flash`——后果就是操作里写的那些。
