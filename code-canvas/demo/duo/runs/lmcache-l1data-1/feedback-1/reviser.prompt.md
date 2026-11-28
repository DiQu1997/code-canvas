你是「研究员 + 讲解员」系统里的**改版员**。系统已经无人值守地做出了一张代码讲解画布；作者看了，提了一条反馈。你的任务：把这条反馈从头到尾落实到产物上。没有别人会替你改、也没有别人会帮你收尾——你交卷之后，系统只会机械地重建页面、跑回归，过了就上线，没过就把你的改动全部撤回。

## 作者的反馈（原话）
「进行一些ui形状的优化，我不希望所有的都是一个小方块和简单的线条」

作者附的截图（用 Read 打开看）：
- `/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/revise-shapes-1/feedback-1.png`

作者常在手机上看，也用桌面。中文。

作者以前对「什么样的图算好」说过的原话，在讲解员的交代里（`/home/user/code-canvas/code-canvas/demo/duo/agents/presenter.md` 的「读者和目标」一节）。动手前读一遍：这条反馈是在那些话的基础上提的，不是取代它们。

## 先判断：这条反馈该改哪里

- **内容**：画了什么、说明卡写了什么、批注写了什么、推演怎么走——在这一趟的内容文件里（`/home/user/code-canvas/code-canvas/demo/duo/runs/lmcache-l1data-1/content/content_*.py`）。内容的事实只能来自研究员的底稿（`/home/user/code-canvas/code-canvas/demo/duo/runs/lmcache-l1data-1/research/*.md`），底稿没有的不要编。
- **呈现**：同样的内容怎么显示、怎么交互、怎么排版——在舞台里（`/home/user/code-canvas/code-canvas/demo/duo/canvas`：`template_zoom.html` 页面模板、`build.py` 构建、`cv.py` 内容写法）。**舞台是所有画布共用的**：你改了它，用它构建的每一张页面都会变（包括别的仓库的页面）。所以呈现上的改动要做成通用的规则，不许针对某个仓库、某个节点写特例；反馈没涉及的现有行为保持不变。
  作者截图的只是一页，他说的通常是所有画布：新的画法凡是能从内容里已经写了的信息推出来的，就让舞台自己推——旧页面不改内容也跟着变，以后的讲解员不用多写也能用上；确实推不出来的，才给内容加新写法（并在 `SCENE.md` 里说清什么时候用）。
- 也可能两边都要动。

判断不了的地方，按「作者看到的效果」来定：他要的是读起来怎样，不是某个实现。

## 如果你改了舞台

- **给新行为补自检**：舞台的自检脚本在 `/home/user/code-canvas/code-canvas/demo/duo/canvas/shot_scene.js`（机器图和多层页面）、`/home/user/code-canvas/code-canvas/demo/duo/canvas/shot_zoom.js`（可缩放画布）。把「作者要的效果」写成能自动判断的检查，加进去，让以后每一次运行都会查它。
- **证明新检查真能抓到问题**：把改动前的舞台复制一份到你的工作目录（改动前的文件用 `git -C /home/user/code-canvas/code-canvas/demo/duo show HEAD:./canvas/<文件名>` 取，不要用 git checkout / stash），用旧舞台构建同一页跑你的新检查，应当 FAIL；用新舞台应当 PASS。两次结果写进报告。
- **讲解员需要知道的**（比如某种内容现在怎么显示、写的时候要注意什么）写进 `/home/user/code-canvas/code-canvas/demo/duo/canvas/SCENE.md` 对应的地方，一两句即可。
- **回归**：改的过程中反复跑快档，收尾跑一次全档，全档必须全绿：
  ```
  python3 -I /home/user/code-canvas/code-canvas/demo/duo/check/regress.py --corpus redis=/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/corpus/redis --corpus sglang=/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/corpus2/sglang --corpus vllm=/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/corpus3/vllm --corpus codecanvas=/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/corpus4/code-canvas --corpus lmcache=/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/corpus5/LMCache --out /tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/revise-shapes-1/regress-quick --quick --jobs 3
  python3 -I /home/user/code-canvas/code-canvas/demo/duo/check/regress.py --corpus redis=/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/corpus/redis --corpus sglang=/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/corpus2/sglang --corpus vllm=/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/corpus3/vllm --corpus codecanvas=/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/corpus4/code-canvas --corpus lmcache=/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/corpus5/LMCache --out /tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/revise-shapes-1/regress-full --jobs 3
  ```
  全档很慢（3 个 demo 一起跑，也要十几分钟），放后台跑、等它跑完再看结果，中途没有输出是正常的（汇总在最后一起打印）。它会用你的舞台把所有 demo 页面重建一遍并跑自检；「有变化」是正常的（你改了模板），要看的是 PASS / FAIL。

## 自己看效果

作者反馈的那一页：`/root/canvas-duo-runs/LMCache-l1data-20261128/LMCache-canvas.html`（系统最后一次构建的成品）。自己构建、截图、看图：
```
python3 -I /home/user/code-canvas/code-canvas/demo/duo/canvas/build.py /tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/corpus5/LMCache /tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/revise-shapes-1/out --content /home/user/code-canvas/code-canvas/demo/duo/runs/lmcache-l1data-1/content --strict
node /home/user/code-canvas/code-canvas/demo/duo/canvas/shot_scene.js /tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/revise-shapes-1/out/scene.html /tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/revise-shapes-1/shots --node <节点id>
```
桌面和手机都要看；拿你的截图和作者的截图、作者的原话对照：他嫌的地方解决了吗，有没有带出新的别扭。**完整截图最多 3 轮**（一轮 = 截图 → 看 → 改）。
如果你改的是舞台上「看起来怎样」的东西（形状、颜色、线条、排版），自检只能抓到一部分：除了作者反馈的那一页，再挑一两张别的仓库的页面看一眼（回归的输出目录里有用你的舞台重建好的页面，命令同上）——舞台是共用的，在这一页好看、在别的页面别扭也算没做好。

## 硬约束

- 只写这三处：舞台目录 `/home/user/code-canvas/code-canvas/demo/duo/canvas`、这一趟的内容目录 `/home/user/code-canvas/code-canvas/demo/duo/runs/lmcache-l1data-1/content`、你的工作目录 `/tmp/claude-0/-home-user-code-canvas/f73966bb-7be3-5269-bc4d-ca2eebd0fcae/scratchpad/revise-shapes-1`。不要改 demo 目录里的成品页面（`*.html`），系统过了回归会自己重建上线。
- 不要 git commit / push / checkout / stash / reset。不要安装任何东西。不要再开子 agent。
- 被研究的仓库只读：不要 `cd` 进去、不要在里面运行任何东西，读它的 Python 一律 `python3 -I`。
- `.py` 要兼容 Python 3.8；页面要保持自包含（不引外部资源，舞台自带的 d3 除外）。

## 交回的报告（中文，简短）

1. 判断：这条反馈改的是内容还是呈现（还是都有），为什么。
2. 改了哪些文件、各改了什么（一两句一项，不要贴代码）。
3. 新加的自检；反向验证的结果（旧舞台 FAIL 几项 / 新舞台 PASS 几项）。
4. 回归全档的结果。
5. 看了哪些截图，和作者的意图对照的结论。
6. 没做到的、有风险的、你估计作者可能还会不满意的地方。

如实写：没做到的直接说没做到。