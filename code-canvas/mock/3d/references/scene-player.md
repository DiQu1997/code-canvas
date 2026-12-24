# 3D 场景播放器：直接播 2D 的场景脚本

**一套词汇、两个渲染器。** 同一份 `scenes/*.json`（格式见 `scene-spec.md`，词汇见 `toolbox.md`），2D 由 `template/zoom.html` 画，3D 由这里画。做 3D 页面不用再为每个场景手写代码。

**3D 不实现规矩。** 栈只能动顶上那个、哪几格被分走、锁给谁——这些 2D 已经写了两份（`build_zoom.py` 的 `replay_scene`，`template/zoom.html` 里用 `SCENE_CORE_BEGIN` / `SCENE_CORE_END` 圈出来的 `sceneCore`），有对拍测试管着。构建时用它们把每一拍之后的状态算好、嵌进页面；3D 只把状态摆出来。改规矩只改 2D 那边，3D 重新构建就行。

## 构建和检查

```bash
cd mock/3d
tools/build_scene.sh ../../scenes/toolbox.json ../3d-toolbox.html   # 不开浏览器，不到一秒
source tools/env.sh
node tools/walk_scene.cjs ../3d-toolbox.html <截图目录>              # 每步一张 step-NN.png，逐张看
tools/walk_cases.sh                                                 # 全部场景（示范页、原有的、tools/cases/）构建到临时目录再逐个走查，二十多分钟
```

| 文件 | 做什么 |
|---|---|
| `tools/build_scene.py` | 重放场景、算出 `states`、打 WARN、装页面 |
| `scene3d.js` | 播放器：镜头、步进、Item、连线、指针、只在动画里出现的效果、`snapshot()` |
| `scene_views.js` | 每种实体怎么画 |
| `scene_page.html` | 页面模板 |
| `tools/walk_scene.cjs` | 测试：播放到达 = 直接跳到 = 构建时的状态；打断不留残影；动画演的是事件说的那几件、先后对 |
| `tools/cases/*.json` | 动画的回归用例：示范页里碰不到的情况（一拍里两次、排队交接、失败、折返……），`subtitle` 写着各自在考什么 |
| `tools/walk_cases.sh` | 全部场景走一遍，每个一行，有失败就以非零退出；最后打出每种事件演没演过 |

**状态从哪来。** `replay_scene` 判断合不合规矩（有 ERROR 就构建失败），但它只返回线程状态、计数、栈、Item 在哪个实体。格子里的值、归属、游标、区间、指针、连线、行、节点、队列里的先后，它内部有一部分，没有返回。所以完整的状态取自 `sceneCore`——2D 页面用的那一份，Node 里用 `scene_core.mjs` 按标记从模板里取出来执行（`tests/toolbox_parity.mjs` 用的同一个入口），不开浏览器；两份都有的那几样逐拍核对，对不上就构建失败。`states[0]` 是开场，之后每一拍一个。

## 视图的接口

坐标：1 个单位 = 2D 画布上的 40；`x` 向右，`z` 朝读者，`y` 向上；每个实体以自己占地（`w` × `h`）的中心为原点。

```js
VIEWS.queue = {
  make(V) {},                  // 造不会变的部分，加进 V.group；写上 V.h（多高，指针从上面跨过去）
  show(V, x, o) {},            // 摆成状态 x。o.play 有值就从现在的样子过渡过去，没有就瞬间到位；o 里还有什么见下面
  read(V) {},                  // 现在画着什么：从 3D 物体上读，不许从状态里抄（测试靠它）
  spot(V, at, toward) {},      // 指针落在哪：[x, y, z]。第四个数写 'front' = 指针从前面的过道绕进来（一排节点、前面空着的用，免得弧线从左右邻居的字上划过）
  find(V, x, z) {},            // 反过来：这个点上是哪个格子 / 行 / 节点
  seat(V, slot, i, sizes) {},  // 第 i 个 Item 坐在哪
};
```

`show` 的 `o`：

| 字段 | 是什么 |
|---|---|
| `play` | `play(毫秒, k => …, 延迟, ev)`；直接跳到这一步时没有值。`ev`：这段动画在演哪条事件，见下面 |
| `beat` | 这一拍的操作（直接跳到时是空的） |
| `events` | 这一拍里规矩决定了什么，按先后（清单和字段见 `scene-core.md`；直接跳到时是空的）。`op` 是 `beat` 里的第几个 |
| `ids` | 在它里面的 Item，从队首 / 栈底数起 |
| `slots` | 同一批 Item 按 slot 分好、带着大小：`{ slot: [{ id, w, h, d }] }` |

叠加层的 `show(X, st, o)` 拿到 `play` `beat` `events`。

除了 `make` 都可以不写，用默认的（`BASE`）。`V` 上现成的：`V.e`（实体的声明）、`V.ops`（整个场景里对它的操作）、`V.walk`（它在每一拍之后的状态，要全程用同一把尺的看这个）、
`V.name(id)`（牌子上印的名字：Item 印标签，实体印标题，和 2D 的 `nameOf` 一样）、`V.who(id)`（Item 的颜色）、`V.isItem(id)`。规矩：

- **摆成什么样只看状态**：`o.play` 没有值时，画面只由 `x` 决定。
- **演什么看事件**：规矩算出来的后果（谁被叫醒、堆换了哪几次、走了哪条弧）看 `o.events`；操作自己写明的（`pulse` `flash` `lookup` `transfer`、`move` 的 `via`、新版本从哪分出来）看 `o.beat`。
  不许自己记上一个状态去猜刚才发生了什么；要"从现在的样子过渡过去"，读画面上现有的物体。"画着的和该画的是不是同一样"（`sync` 的签名、`userData.shown`）只用来决定要不要重画，不用来决定演什么。
- **一拍里同一种事件有几条，就按先后一条条演**，一拍总共压在两秒半以内（`pace`）。中间的样子从事件推：从最后的状态倒推回去再顺着放（堆、链表、调用栈），或从现在画着的往后推（锁、铃、循环、环形缓冲、哈希表、格子、版本前面的牌子）。
  每一段都摆到那时候的样子，最后一段摆到 `x`：动画的终点取自它那一段的状态，不取自事件里的旧位置，不然后面还有别的事时会停错地方。
- **出现又没了的、结论没变的，也要演**：一拍里来了又走的东西短暂地出现再离开；又做了一遍、结论还是原来的，让灯闪一下、序号再点一遍。放完不留东西。
- **演哪条事件，动画自己说**：演某条事件的那段动画，把 `o.events` 里的那个对象（或几个的数组）传给 `o.play` 的第四个参数；由几段组成的，至少领头的那段要传。
  交给别的函数去放的：`as(o, ev)` 得到一个"放什么都算在演 ev"的 `o`；`sync` 的每一项可以写第三个 `[签名, 造, ev]`（换上它的那一下），`retire` 的最后一个参数 `{ 名字: ev }`（它的退场），`later(o, 毫秒, fn, ev)`（换上去的那一下就是动画，后面没有别的了）。
  写在真正演它的那一段上，不要写在旁边的通用过渡上，不然那段动画没了也查不出来。自己包一层 `play` 的，第四个参数要原样传下去。
- **没有自己的动画的事件**写进 `scene_views.js` 的 `QUIET`：`'实体类型.事件名': 具体的理由`（没有 `ent` 的：带 `item` 的写 `future`，只有 `who` 的写 `thread`）。
  一种事件要么在表里，要么每次出现都有动画声明演它，没有第三种。该有动画而没有的不许写进去。
- 会变的东西一律挂在 `V.dyn` 上，用 `sync`（按签名增、删、换）或 `slide`（位置会滑动的）增删。瞬间到位 = 先清空再摆，所以打断动画不会留下残影。
- 动画只用 `o.play(毫秒, k => …, 延迟)`，不要自己 `setTimeout` 或 `await`：跳走时播放器把没放完的全部作废，别的计时方式作废不掉。`props.js` 里的道具因此没有直接用（它们的动画走 `kit.js` 的 `tween`，不能作废；尺寸也是固定的，不能按 `w` `h` 来），只沿用了造型。

**加一个新视图**：视图按组分文件，放在 `views/<组>.js`（`views/index.js` 把它们都引进来）。在自己那一组的文件里写 `VIEWS.<type> = { … }`——构建脚本靠这一行认出它有视图，WARN 自动消失。
共用的小工具（`text` `sync` `slide` `put` `slab` `tally` `headIn` `cursors` `bands` …）从 `scene_views.js` 引。演动画用的几个也在那里：
`as(o, ev)` 见上；`happened(V, o, 名字…)` 这个实体这一拍里叫这几个名字的事件；`later(o, 毫秒, fn)` 过一会儿再做（跳走时一样作废，没有动画就马上做）；`pace(o, 总毫秒)` 太长就整个放快的 `o`；
`gap(n)` 几个 Item 先后动身隔多久；`passing(V, o, 东西, 毫秒, (东西, k) => …, 延迟, ev)` 只在动画里出现、放完就拿掉的；`layer(V, 名字)` `V.dyn` 里单独的一层——同一层上分几次调 `sync` 会互相删东西，各自增删的就各用一层（`read` 里也从那一层读）。
除了视图还有几个登记口，都在 `scene_views.js` 里：

| 登记口 | 用来做什么 |
|---|---|
| `ITEMS.<kind> = { size(d), make(K, d), state?(st, id) }` | Item 的一个新种类（Future）。`state` 返回的字段并进 `d`，状态变了 Item 就重画 |
| `ORDER.<type> = (g, V) => 数` | `snapshot()` 里这种实体里的 Item 按什么排（默认从左到右） |
| `OVERLAYS.push({ show(X, st, o), read?(X) })` | 跨实体的东西（从等的人连到一个 Item 的线）。画在 `X.group` 上，跳走时会被清空；每样东西在 `userData.ends` 里写两头各在哪个实体，播放器按这一步的 `focus` 调暗它，淡入淡出照常用 `userData.fade`；`read` 的返回值并进 `snapshot().over` |
| `CAPS.<name> = true` | 告诉构建脚本某样东西有画法了：`future`、`logRecords` |

测试里的预期同样按组分文件：`tools/expect/<组>.cjs`，导出 `ents`（每种实体在 `snapshot().ents[id]` 里该有哪些字段）、`slotted`（Item 贴在节点上的那几种）、
`items`（Item 新种类上印着的字）、`refs`（指针落在它身上时读回来的位置）、`over`。`walk_scene.cjs` 自动把它们都读进来，不用改它。

## 走查怎么核对动画

播放器在每段声明了事件的动画**第一次真的跑起来**时记一笔（`told()`）：这一拍的第几条事件、离这一拍开始多少毫秒。毫秒取的是它排定的开始时刻，不受掉帧影响。走查每一步多一条"该演的事件都演了、先后对"，逐拍核对：

- 这一拍的每条事件，要么在 `QUIET` 里，要么有动画演了它；动画声明的必须是这一拍的事件；在 `QUIET` 里的不许又有动画声明。
- 同一样东西的几条事件（按 `ent`；没有的按 `item` 或 `who`），后面的不能比前面的先开始（同时可以）。
- 直接跳到某一步：什么都不许演。

**它分不出来的**：动画声明在演某条事件、但演的内容不对（交接给了甲，牌子却是乙的）；几段里只有领头的在、后面的没了；几条事件合在一段动画里（流水线的 Item 一口气走几段、循环的新一圈和到站）各自演到哪；不同实体之间的先后。这些还是要看中途的截图。

加一种事件或者改了动画，在 `tools/cases/` 里补一个会碰到它的小场景（场景格式不变，用 `title` / `subtitle` 说清在考什么），跑 `tools/walk_cases.sh`，看最后那份覆盖里它在不在"演过"。

## 现在支持什么

- **实体**（`toolbox.md` 的 39 个工具都有视图）：
  - `scene_views.js`：`thread` `external` `group` `queue` `stack` `array` `map` `counter` `capacity` `tree`，`log` 的轴、游标、区间。`vars` 写在实体前面。
  - `views/wait.js`：`lock` `bell` `channel` `timer`，Item 的种类 `future`，等待线。
  - `views/time.js`：`timeline` `gate` `version`。
  - `views/links.js`：`list` `skiplist` `heap` `hashtable`。
  - `views/bytes.js`：`ring` `record` `callstack`，`log` 的记录。
  - `views/math.js`：`tensor` `dist` `buckets` `graph`。
  - `views/flow.js`：`loop` `pipeline` `dispatch` `statemachine`。
- **Item**：普通、`closure`、`gray`、`req`（进度条）、`future`；`tag`。出现、消失、搬动、改牌子。
- **连线**：场景里写的，加上 `channel` 两头自动带出来的（id 是 `通道<发送方`、`通道>接收方`，和 2D 一样，`pulse` / `via` 可以点名它们）。
- `lookup` `pulse` `transfer` `flash` `run` 放完不留东西，由 `scene3d.js` 的 `effects` 直接看这一拍的操作；`cas` 成没成看事件。各组视图里只在动画里出现的东西（摇铃的波纹、堆的上浮下沉、回调飞起来）看 `o.events`。
- **Item 怎么走**：`move` 带 `via` 的沿那条连线；通道的（`delivered` `buffered` `stopped` `received`）沿通道两头的连线、中间穿过管子，`refilled` 从入口平着滑进去；流水线里一拍走几段的，每一段都到一下；其余的跳过去。事件点了名的几个按先后动身。
- **镜头**：框住这一步 `focus` 点名的实体，加上这一步里状态变了的实体（没点名但在变的也得看得见）。
- **调暗**：每帧按"原来的样子 × 有多暗 × 淡入淡出"算材质。两帧之间用 `K.paint` 或动画改过颜色 / 透明度的，以改过的为"原来的样子"。

**不支持的**：没有视图的实体画成灰色占位块（写着类型名和标题，Item 照样能放上去、指针指到整块），构建时打一行 WARN——现在只有以后新加的 2D 实体会走到这里。

**已知的缺口**（2026-12-23）：`slide` 不能带延迟；`sync` 带延迟时，新东西在等的那段时间里看不见却挡着后面的；`find(V, x, z)` 不带高度（摞着的张量层靠落点的偏移分开）；
`refs` 只拿得到实体的声明，拿不到当前的形状（`reshape` 之后）；
同一样东西上叠着两段 `slide` 会抢（要接着走的，隔开 700 毫秒再调）；一拍里几个操作时，线程的状态牌、`vars`、Item 的样子一开始就是最后的样子，只有工具自己的动画是一件件来的。

**走查会报、还没改的**（2026-12-23 用临时场景试出来的，都是一拍里几件事凑在一起；`tools/cases/` 里没有收。都不在那一轮要修的清单上，所以没动）：
- 先后反了：图里一拍走到两个节点再删一条边，换层（`relayered`）从一开始就在滑，抢在第二次 `visited` 前面。
- 出现了又没了，所以没得演：分布挑完同一拍又改了分布（`picked`）；换两次版本，中间那个同一拍就被丢掉（`replaced`）；跳表插入又删除（`inserted`）；分档落下又拿走（`landed`）；环上找到的节点同一拍就摘掉（`found`）。
- 几次合成了一次：分布一拍里切两刀，只有最后那次重新归一有动画（`normalized`）。

## 页面上的接口

`window.__scene3d`：`ready`；`steps`；`go(i)`（下一步就播放，别的步直接跳；放完或被打断时 resolve）；`jump(i)`；`at()`（从 0 数，-1 = 开场）；`snapshot()`；`told()`（最近放的这一步，每一拍演了哪几条事件：`[{ i, ev, at }]`；直接跳到时是空的）；`quiet`（`QUIET` 那张表）；`errors`。
