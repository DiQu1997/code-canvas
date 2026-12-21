# 场景数据格式与引擎契约

一个项目 = `projects/<项目>/` 下三样东西：`story.md`（研究 + 全局示例数据 + 统一口径，给人和 agent 看）、`scene.json`（总负责人写）、
`models/*.js`（每个模型一个文件，文件名即模型名）。引擎（`stage.js`、`kit.js`、`page.html`、`build.py`）不含任何项目内容——
零件 id、项目名都不许写进引擎；需要按零件区分的画法，用零件的字段（`kind`、`socket`……）表达。

## scene.json

```jsonc
{
  "title": "nano-vllm", "subtitle": "一句话",
  "repo": "owner/name", "commit": "bb823b3",            // build.py 会核对本地仓库 HEAD 是这个提交
  "howto": [["板子", "一个进程……"], …],                  // 第 0 课右栏"这块板子怎么看"（含方括号标注的含义）
  "not_covered": "这一版不讲：……",
  "threads": { "caller": {"label": "…", "color": "#ff5c00", "home": "app"},     // caller 一律橙
               "r1":     {"label": "…", "color": "#1971c2", "home": "channel1"} },
  "boards": [ {"id": "r0", "label": "名 · 类别", "x": 0, "z": 0, "w": 26.4, "d": 16, "h": 0.4, "color": "#243049"} ],
  "zones":  [ {"id": "lib0", "on": "r0", "label": "库名", "sub": "…", "x":…, "z":…, "w":…, "d":…, "h": 0.22, "color": "#3f5a8c",
               "labelAt": {"x":…, "z":…, "w":…, "d":…}} ],     // 垫高区 = 库；库外、板上 = 调用方代码
  "parts": [ {"id": "sched", "kind": "chip", "on": "lib0", "label": "Scheduler", "sub": "副标题",
              "x":…, "z":…, "w":…, "d":…, "color": "#f59f00", "model": "scheduler",
              "state": {…默认状态…}, "hidden": false, "socket": false, "flat": "far"} ],
  "links":  [ {"from": "r0", "to": "shm", "at": 1.4, "d": 2.6} ],  // 两头在 x 方向隔开就横着走，否则竖着；at 是另一方向的起点
  "lessons": [ {
      "title": "第 1 轮：……", "intro": "……",
      "callouts": [ {"at": "app" | "@线程", "title": "…", "text": "…"} ],   // 只用于没有步骤的第 0 课（全景导览），不超过 7 张
      "absent": ["@r1", "kv0", …],          // 这一课开头还不存在的零件 / 线程（线程第一次走动时出现；零件用 fx show 出现）
      "state":  { "blocks": {…} },          // 这一课开头各零件的状态（每课从时间线上不同的点开始）
      "steps": [ {
          "thread": "caller", "at": "sched" | ["engine", "sched"],     // 主角线程和它这一步的落点（列表 = 依次跳过）
          "also": [ {"thread": "r1", "at": ["inputs1"]} ],             // 同一时刻别的线程也在动
          "title": "…", "text": "…", "code": ["文件", 起, 止],         // 代码由 build.py 从仓库逐字取
          "fx": [ ["set", "sched", {…}], ["show", "kv0", {"from": "gpumem"}], ["hide", "imm"] ],
          "cards": [ ["sched", "预算 512"], ["blocks", "引用计数"] ]  // 这一步讲哪 1–4 条图例（按 title 点名）
      } ] } ]
}
```

- **kind**：`board` `zone` `shelf` `mark` 是"地面"，不能点、不会被抬起（`shelf` 是板外的大底座——磁盘、GPU——上面可以摆别的零件，
  `on` 指向它；`mark` 是印在地上的一行字）；其余（`pad` `chip` `port` `res` `file` `gmem` …）是普通零件，名字只影响你自己的组织。
- **零件的其余字段**：`label` / `sub` 名字和副标题；`model` 模型文件名（文件还没有时引擎用 slab 方块顶着）；`h` 传给模型的高度
  （板子 / 垫高区就是厚度）；`flat: "far"` 给大底座用：名字印在远端一条窄边上，中间留给摆在上面的零件；`hidden: true` 开场不出现，
  等某一步 `fx show` 它；`socket: true` 在它脚下画一圈虚线框（"这里会放 / 放过一个东西"，比如冻结的内存表那一格；摆在 shelf 上的
  是暖灰，其余是冷灰）。垫高区的 `labelAt` 是库名印在哪个矩形里。
  `rot: 90 | 180 | 270` 把零件绕竖轴转（模型的 +x 转到世界的 +z 是 90）；`w`、`d` 写转完之后占的地方。同一个模型摆在几处、
  方向各不相同时用它（例如单向管道：模型统一画成"从 −x 端进、+x 端出"，场景里按实际流向转）。
- **线程颜色**：`caller` 一律橙 `#ff5c00`（内部场景的"这一步在读写"也用它，左下角颜色图例读的就是它）；其余线程自己定色，
  别用金、墨、深灰这几个内部场景里有含义的颜色。
- **镜头**：每一步框住主角落点 + `cards` 点名的零件。`also` 线程的落点不会被硬框进来——要读者看它，就在 cards 里点它那边的零件。
  cards 点得太散，镜头会拉得很远；选卡片时顺便决定了取景。
- **卡片不能剧透**：图例讲的是零件的一般事实，某一课里还没发生的事（释放、换主人……）的那条图例，别在那一课点名。
- **状态契约**由总负责人在 `parts[].state` 里定死（字段、取值、默认），每课开头用 `lessons[].state` 补齐。字段名不要用 `ref`
  （图例出处的保留字，build.py 按 `ref:` 计数）。同一模型的复制品（两块板上的同一列）靠 `state.rank` 区分高亮色。

## 模型文件（models/<模型>.js）

```js
export const demo = [{…}, {…}];          // 预览时各摆一份的状态
export default function (K, opts) {      // opts { w, d, color, label, sub, threads, h?, flat? }；threads 是 { 线程id: 颜色 }
  return { group, top, stand: [x, z], set(state, animate) {…},
           legend: [ { at: [x, y, z], title: '≤8 字', text: '≤40 字', ref: ['文件', 起, 止] } ] };
}
export function deep(K, opts) {          // 可选：零件内部场景
  return { group, size: [w, d], height, title, intro,
           steps: [ { title, text, code: ['文件', 起, 止], state: {…}, view: [x0, z0, x1, z1, 高?], notes: [ { at, title, text } ] } ],
           set(state, animate) {…} };
}
```
造型和内部场景的规则全在 `model-spec.md`（第一到八节造型，第九到十一节内部场景、评审规则、颜色定稿）。

## build.py 的关卡（构建失败就是没过）

- 仓库 HEAD 必须是 `commit`；每一步落点、`also`、`absent`、课开头 `state` 指到的零件 / 线程必须存在；`fx` 只认 show / hide / set。
- `cards` 点名的图例 title 必须在那个零件的模型文件里存在。
- 外层每一步的 `code` 和每个 deep 步的 `code: ['文件', 起, 止]` 都从仓库逐字取出（写成常量或别的样子读不到就报错）。
  取出时做语法高亮（Pygments，按文件扩展名选语言）：整个文件一起分词再切出那几行，所以从 docstring 或多行字符串中间起头的代码框颜色也对；
  构建时逐行断言高亮后的文字和原文一字不差。页面数据里 `src` 的每一行已经是 HTML（`<span class="k">…`），颜色在 `page.html` 的 `.code pre` 下。
- 图例 `ref:` 必须写成字面量，个数和 `ref:` 出现次数一致，且指到仓库里存在的行。
- 输出：`图例出处 N 条`、`零件内部的步骤 N 步`、`M 步代码逐字取自 …`。

## 引擎已有的能力（不用再做）

自由转视角（左键拖动，右键 / Shift 平移，俯 / 斜两个按钮，q e w s t r 键）；多块板子、多线程同步、任意方向排线；
放大有绝对尺度上限（场景再大，零件放大后也一样大）；旧步编号每个零件只留最近一个；内部场景的编号圆圈在动画停下后按最终画面
找空地、引线停在物体边上；字永远画在半透明壳之上；卡片出处只印文件名；内部场景左下角固定显示颜色图例。
