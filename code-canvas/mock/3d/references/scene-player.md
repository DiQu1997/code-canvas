# 3D 场景播放器：直接播 2D 的场景脚本

**一套词汇、两个渲染器。** 同一份 `scenes/*.json`（格式见 `scene-spec.md`，词汇见 `toolbox.md`），2D 由 `template/zoom.html` 画，3D 由这里画。做 3D 页面不用再为每个场景手写代码。

**3D 不实现规矩。** 栈只能动顶上那个、哪几格被分走、锁给谁——这些 2D 已经写了两份（`build_zoom.py` 的 `replay_scene`，`template/zoom.html` 的 `init` / `apply`），有对拍测试管着。构建时用它们把每一拍之后的状态算好、嵌进页面；3D 只把状态摆出来。改规矩只改 2D 那边，3D 重新构建就行。

## 构建和检查

```bash
cd mock/3d
tools/build_scene.sh ../../scenes/toolbox.json ../3d-toolbox.html   # 构建时会打开一次 Chromium
source tools/env.sh
node tools/walk_scene.cjs ../3d-toolbox.html <截图目录>              # 每步一张 step-NN.png，逐张看
```

| 文件 | 做什么 |
|---|---|
| `tools/build_scene.py` | 重放场景、算出 `states`、打 WARN、装页面 |
| `scene3d.js` | 播放器：镜头、步进、Item、连线、指针、只在动画里出现的效果、`snapshot()` |
| `scene_views.js` | 每种实体怎么画 |
| `scene_page.html` | 页面模板 |
| `tools/walk_scene.cjs` | 测试：播放到达 = 直接跳到 = 构建时的状态；打断不留残影 |

**状态从哪来。** `replay_scene` 判断合不合规矩（有 ERROR 就构建失败），但它只返回线程状态、计数、栈、Item 在哪个实体。格子里的值、归属、游标、区间、指针、连线、行、节点、队列里的先后，它内部有一部分，没有返回。所以完整的状态取自 2D 页面的 `__zoom.replay`（`tests/toolbox_parity.mjs` 用的同一个入口）；两份都有的那几样逐拍核对，对不上就构建失败。`states[0]` 是开场，之后每一拍一个。

## 视图的接口

坐标：1 个单位 = 2D 画布上的 40；`x` 向右，`z` 朝读者，`y` 向上；每个实体以自己占地（`w` × `h`）的中心为原点。

```js
VIEWS.queue = {
  make(V) {},                  // 造不会变的部分，加进 V.group；写上 V.h（多高，指针从上面跨过去）
  show(V, x, o) {},            // 摆成状态 x。o.play 有值就从现在的样子过渡过去，没有就瞬间到位；o.ids 是里面的 Item，o.beat 是这一拍的操作
  read(V) {},                  // 现在画着什么：从 3D 物体上读，不许从状态里抄（测试靠它）
  spot(V, at, toward) {},      // 指针落在哪
  find(V, x, z) {},            // 反过来：这个点上是哪个格子 / 行 / 节点
  seat(V, slot, i, sizes) {},  // 第 i 个 Item 坐在哪
};
```

除了 `make` 都可以不写，用默认的（`BASE`）。两条规矩：

- 会变的东西一律挂在 `V.dyn` 上，用 `sync`（按签名增、删、换）或 `slide`（位置会滑动的）增删。瞬间到位 = 先清空再摆，所以打断动画不会留下残影。
- 动画只用 `o.play(毫秒, k => …, 延迟)`，不要自己 `setTimeout` 或 `await`：跳走时播放器把没放完的全部作废，别的计时方式作废不掉。`props.js` 里的道具因此没有直接用（它们的动画走 `kit.js` 的 `tween`，不能作废；尺寸也是固定的，不能按 `w` `h` 来），只沿用了造型。

**加一个新视图**：视图按组分文件，放在 `views/<组>.js`（`views/index.js` 把它们都引进来）。在自己那一组的文件里写 `VIEWS.<type> = { … }`——构建脚本靠这一行认出它有视图，WARN 自动消失。
共用的小工具（`text` `sync` `slide` `put` `slab` `tally` `headIn` `cursors` `bands` …）从 `scene_views.js` 引。除了视图还有几个登记口，都在 `scene_views.js` 里：

| 登记口 | 用来做什么 |
|---|---|
| `ITEMS.<kind> = { size(d), make(K, d), state?(st, id) }` | Item 的一个新种类（Future）。`state` 返回的字段并进 `d`，状态变了 Item 就重画 |
| `ORDER.<type> = (g, V) => 数` | `snapshot()` 里这种实体里的 Item 按什么排（默认从左到右） |
| `OVERLAYS.push({ show(X, st, o), read?(X) })` | 跨实体的东西（从等的人连到一个 Item 的线）。画在 `X.group` 上，跳走时会被清空；`read` 的返回值并进 `snapshot().over` |
| `CAPS.<name> = true` | 告诉构建脚本某样东西有画法了：`future`、`logRecords` |

测试里的预期同样按组分文件：`tools/expect/<组>.cjs`，导出 `ents`（每种实体在 `snapshot().ents[id]` 里该有哪些字段）、`slotted`（Item 贴在节点上的那几种）、
`items`（Item 新种类上印着的字）、`refs`（指针落在它身上时读回来的位置）、`over`。`walk_scene.cjs` 自动把它们都读进来，不用改它。

## 现在支持什么

- **实体**：`thread` `external` `group` `queue` `stack` `array` `map` `counter` `capacity` `tree` `log`（轴、游标、区间）。`vars` 写在实体前面。
- **Item**：普通、`closure`、`gray`、`req`（进度条）；`tag`。出现、消失、搬动、改牌子。
- **操作**：`spawn` `move` `gone` `set` `state` `var` `put` `clear` `cursor` `span` `point` `lookup` `count` `transfer` `cas` `segs` `batch` `alloc` `free` `hash` `node` `unnode` `pulse` `wire` `flash` `run`。
- `lookup` `pulse` `transfer` `flash` `run` 放完不留东西，从两个状态的差里看不出来，由 `scene3d.js` 的 `effects` 直接看这一拍的操作。

**不支持的**：没有视图的实体画成灰色占位块（写着类型名和标题，Item 照样能放上去、指针指到整块），构建时打一行 WARN。`log` 的记录不画、Future 画成普通 Item，也各打一行 WARN。

## 页面上的接口

`window.__scene3d`：`ready`；`steps`；`go(i)`（下一步就播放，别的步直接跳；放完或被打断时 resolve）；`jump(i)`；`at()`（从 0 数，-1 = 开场）；`snapshot()`；`errors`。
