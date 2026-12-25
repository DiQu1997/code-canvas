# 工具箱：统一词汇表（第 2 版，2026-12-22 作者定稿）

> 一套词汇，两个渲染器。2D 的动画场景（`scene-spec.md`）和 3D 的道具（`mock/3d/props.js`）画的是同一批东西，这份表把它们合成一套。
> 第 2 版的范围：**不只是三个已交付仓库里用到的，而是一般代码库里会遇到的**——包括环形缓冲、Future、各种锁、通道、定时器、
> 一致性协议这类"高级的东西"（作者要求：做完整）。
> **这是词汇表，不是最终格式**：字段和操作只列到"知道它能干什么"的程度，定稿后再写进 `scene-spec.md`。

## 0. 两层：工具和机制

"完整"如果理解成"每个概念一个工具"，会有一百多个工具，做不完也记不住。所以分两层：

- **工具**（第 1 节，39 个）：需要自己的一套画法的东西。判断标准：它有别的工具拼不出来的**形状**或**规矩**——环形缓冲要绕回、Future 有"还没有值"这个状态、
  堆既是树又是数组。
- **机制**（第 3 节，153 个）：代码库里实际遇到的东西，每个给一个 CS 名字、一句话说明、**用哪几个工具怎么拼**。LRU 缓存 = Map + Linked list + Capacity；
  令牌桶 = Capacity + Timer；Raft = State machine + Counter + Log + Gate。机制不需要新画法，只需要一张固定的配方。

调研阶段从机制目录里选名字（它取代 `research-spec.md` 现在的 24 种类型），按配方就知道画面上摆哪几个工具。目录里没有的走 `other`，写明缺什么；
同一种"缺"出现第二次，就补进目录。

**三条画法规矩**：讲规矩（先进先出、后进先出）用实物；讲关系（键 → 值、这格指向那格）平铺加箭头；讲数量（预算、余额、占了多少）用条或管。

**3D 一列从 2026-12-22 起指"场景脚本播放器"**（`mock/3d/scene3d.js`，直接播放 2D 的场景 JSON）里有没有这种实体的视图；之前指的是 `mock/3d/props.js` 里手写的道具。

**状态**：`有` = 已是固定构件；`半` = 有一部分（比如只在静态结构图里有、动画场景里没有）；`凑` = 靠一行小字、标签或手画凑的；`无` = 没有。
标 ● 的是三个已交付项目里实际用到过的。

## 1. 工具（39 个）

### 1.1 谁在执行（3）

| 工具 | 是什么 | 操作 | 选项 | 2D | 3D |
|---|---|---|---|---|---|
| **Thread** ● | 一个执行者。看得见它在跑、在等什么、手里拿着什么 | `state` `var` | `kind`: 线程 / 进程 / 协程 / 任务（协程挂起时，现场留在它身上） | 有 | 有 |
| **External** ● | 仓库之外的角色：调用方、别的机器、内核、磁盘、GPU | — | — | 有 | 有 |
| **Group** ● | 包住几个东西的边界 | — | `kind`: 进程 / 线程池 / 库 / **节点**（一台机器、一个副本） | 有 | 有 |

### 1.2 容器（16）

| 工具 | 是什么 | 操作 | 选项 | 2D | 3D |
|---|---|---|---|---|---|
| **Array** ● | 一排或一张带下标的格子。格子里放值，或者格子归谁（一池可复用的资源） | `put` `get` `clear`；`alloc` `free`；`grow`（装满了换一块更大的，拷过去）；`flash` | 一维 / 二维；`bits`（位图）；`mask`（盖住不算的格子）；列名（当表用） | 有 | 有 |
| **Ring** | 首尾相接的一圈格子：环形缓冲、时间轮、哈希环 | `put` `get`，游标走到头**绕回**；`place`（把一个节点 / 键放到环上的某个位置） | `head` `tail` 两个游标；满 / 空怎么判 | 有 | 有 |
| **Queue** ● | 先进先出 | `push` `shift` | `cap`；`deque`（两头都能进出） | 有 | 有 |
| **Stack** ● | 后进先出 | `push` `pop` | `cap` | 有 | 有 |
| **Call stack** | 调用栈：一帧一帧摞着，每帧有自己的局部变量 | `call`（压一帧）`return`（弹一帧）`unwind`（异常一路弹到有人接） | 每帧显示哪几个变量 | 有 | 有 |
| **Heap** ● | 优先队列。既画成一棵树，也画成一排数组，两个视图对得上 | `push`（上浮）`pop`（下沉） | 小顶 / 大顶 | 有 | 有 |
| **Linked list** ● | 带 next 的节点链 | `insert` `unlink` `moveToFront` | 单向 / 双向 | 有 | 有 |
| **Skip list** ● | 多层的有序链表，高层跳着走 | `search`（从最高层往下）`insert`（抛硬币定层数） | 最高几层 | 有 | 有 |
| **Map** ● | 键 → 值的逻辑表（不关心里面怎么存） | `put` `get` `remove` | `set`（只有键） | 有 | 有 |
| **Hash table** ● | 哈希表的**内部**：键 → 哈希 → 桶 → 桶里的链或探测 | `hash` `probe` `insert` `rehash`（扩容搬家，可以分批搬） | 拉链 / 开放寻址；负载因子 | 有 | 有 |
| **Tree** ● | 一棵树，画成树 | `add` `split` `remove` `relabel` `mark` `rotate`（平衡树旋转）`walk`（沿路径走） | 节点里放一个值 / **一排键**（B 树）；边上带标签（字典树 / 前缀树） | 有 | 有 |
| **Graph** | 节点和有向边，自动排版 | `addNode` `addEdge` `visit` `mark` `order`（拓扑序）`remove` | 有向无环 / 有环；节点里可以放 Record | 有 | 有 |
| **Log** ● | 只追加的序列，分块；放不下就切段 | `append` `cut` `truncate` | `blockSize` | 有 | 有 |
| **Record** ● | 一样东西按字段切开，每段带名字和大小。可以嵌套：文件 → 块 → 记录 → 字段 | `fill` `flash` 某一段、`zoom` 进某一段 | 字节数 / 位数；定长 / 变长 | 有 | 有 |
| **Tensor** ● | 带形状的张量块 | `slice` `pickRow` `split` `add` `matmul` `reshape` | 各维的名字；`heat`（按数值着色） | 有 | 有 |
| **Capacity** ● | 一条会被分段吃掉的预算 | `set` `fits`（放不下的露在外面） | `marks`（高低水位线） | 有 | 有 |

### 1.3 容器上的位置和关系（6）

| 工具 | 是什么 | 挂在谁身上 | 操作 | 2D | 3D |
|---|---|---|---|---|---|
| **Cursor** ● | 读到哪、写到哪、执行到哪 | Array、Ring、Log、Record | `move` | 有 | 有 |
| **Span** ● | 一段着色的区间：借来的前缀、滑动窗口、键范围 | Array、Log、一条轴 | `set` `grow` `slide` | 有 | 有 |
| **Pointer** ● | 这一格指向那一格 | 任意两个格子 / 节点 | `grow` `retarget` `pulse` | 有 | 有 |
| **Lookup** ● | 一次多级查表：沿 Pointer 一跳一跳走到底 | 几个 Array / Map / Tree | `lookup(路径)` | 有 | 有 |
| **Counter** ● | 一个会跳的数；几个数之间挪账（总数不变）叫 Ledger | 任何东西旁边 | `inc` `dec` `transfer` `cas`（比较再换：看到的还是原来的值才改，否则重来） | 有 | 有 |
| **Version** ● | 旧的不动，另建新的，指针一换 | 任何容器 | `fork` `swap`；`chain`（一串带时间戳的旧版本） | 有 | 有 |

### 1.4 等待和同步（5）

| 工具 | 是什么 | 操作 | 选项 | 2D | 3D |
|---|---|---|---|---|---|
| **Lock** ● | 一把锁挂在被保护的东西上：谁拿着、谁排着队等 | `acquire` `release` | `kind`: 互斥 / 读写（多个读者或一个写者）/ 自旋（等的人原地转）；`permits: n`（信号量：能同时进 n 个） | 有 | 有 |
| **Bell** ● | 一个在等，另一个摇铃叫醒：条件变量、Event、信号 | `wait` `ring`（叫一个 / 全叫醒） | 带不带条件；`count`（数到 0 才放行：Latch / WaitGroup / Barrier） | 有 | 有 |
| **Future** ● | 一个"以后才有值"的占位：现在是空的，谁都可以先拿着它；有值了，等它的人被叫醒、挂在它上面的回调被调用 | `create` `await`（挂上去等）`resolve` `reject` `then`（挂回调） | Promise / Future / 异步结果句柄 | 有 | 有 |
| **Channel** ● | 两个执行者之间的通道：满了发的人等，空了收的人等 | `send` `recv` `close` | 无缓冲（必须面对面交）/ 有缓冲 `cap`；`kind`: 进程内 / 跨进程管道 / 网络连接 | 有 | 有 |
| **Timer** | 一个倒计时：到点触发一件事 | `arm` `fire` `cancel` | 一次 / 周期（心跳）；超时；租约到期 | 有 | 有 |

### 1.5 控制和时间（8）

| 工具 | 是什么 | 操作 | 选项 | 2D | 3D |
|---|---|---|---|---|---|
| **Loop** ● | 一圈站点，标记绕着走，走完一圈轮数加一 | `advance`（带 `to`：跳过中间的站，或 `continue` 进下一圈）`break` | `by`：哪个线程在跑它；事件循环（站点之一是"取下一个事件"） | 有 | 有 |
| **Pipeline** ● | 一串有先后的阶段，不能跳、不能倒着走 | `advance` `turn`（在这一层就地掉头：中间件自己应答了） | `onion`（进去一层层、出来反着一层层：中间件、装饰器）；`exclusive`（一个阶段同时只容一个：流水线停顿） | 有 | 有 |
| **Dispatch** ● | 按条件分到几条支路，归哪条由工具算 | `choose` | `by`：`match`（按类型，或按值的范围）/ `hash`（哈希值由作者给，落到 `hash % 支路数`）/ `round`（轮转）。查表式的（虚函数表、路由表）不用它，那是 Map + Lookup | 有 | 有 |
| **State machine** ● | 一排状态，亮着的是当前状态，转换带触发条件；没声明的转换走不了 | `go`（写触发条件，或写去哪） | `final`（终点，到了不能再走） | 有 | 有 |
| **Gate** ● | 两个数放上去比，亮通过 / 不通过；可以串成一排关卡 | `check` | `votes`（数票，过半才过：法定人数） | 有 | 有 |
| **Timeline** ● | 几条道 × 时间：谁在什么时候做了什么 | `fill` 某道某栏、`now`、`send`（从一条道到另一条道的一根箭头 = 时序图） | 按轮分栏 / 按时间连续；箭头可以丢、可以超时 | 有 | 有 |
| **Buckets** ● | 一把刻度尺，数值落到某一档 | `drop(值)` | 往上凑到最近一档 / 按大小分级（内存分配的大小等级） | 有 | 有 |
| **Distribution** ● | 一排高低不同的柱子（概率、分数、权重），从里面挑一个 | `set` `pick`（取最高 / 按概率抽）`scale`（除温度）`cut`（只留前几个） | — | 有 | 有 |

### 1.6 会走的东西（1）

| 工具 | 是什么 | 种类 | 2D | 3D |
|---|---|---|---|---|
| **Item** ● | 从出现到结束一直在画面上的主角和它派生的东西 | 普通；带进度的请求；闭包（存起来以后由别人调用）；无名的"别的请求"；一批（几个 Item 捆在一起） | 有 | 有 |

## 2. 动词（所有工具共用，14 行）

| 动词 | 意思 | 2D | 3D |
|---|---|---|---|
| `spawn` / `gone` | 出现 / 消失 | 有 | 有 |
| `move` | 搬过去，原处不留；可以沿一条线走 | 有 | 有 |
| `copy` | 拷一份过去，原件留着；之后两份各走各的 | 有 | 有 |
| `fanout` | 一份变成给每个订阅者各一份（广播、发布）。订阅者由工具算：从它所在的实体出去、当前显示着的连线；没人订阅消息就丢 | 有 | 有 |
| `borrow` / `unborrow` | 原件不动，连一根线，计数加一；借着的时候原件不能动，`mut` 是独占 | 有 | 有 |
| `split` / `merge` | 一个劈成几个 / 几个并成一个（分片、拼批、归并） | 凑 | 凑 |
| `set` | 改牌子、改进度、改标签 | 有 | 有 |
| `call` | 过去再回来 = 一次同步调用（`pulse` + `back`；跨机器的用 `rpc`） | 有 | 有 |
| `rpc` / `reply` / `timeout` | 跨机器的调用：请求和应答可能丢、可能重复到达（这次的运气由作者给）；被执行了几次、应答算不算迟到由工具算。连线声明 `dedup` = 被调方记得见过的请求号 | 有 | 有 |
| `enqueue` | 交接：放下，另一个执行者取走 | 有 | 有 |
| `callback` | 闭包先存起来，之后由别人调用（挂在 Future 上的用 `then`；单独存起来的用 `closure` 类 Item） | 有 | 有 |
| `flash` | 闪一下：判断发生在这里 | 有 | 有 |
| `fail` | 这一步失败了（抛异常、返回错误、超时） | 凑 | 无 |
| `compare` / `uncompare` | 两个同类型的实体并排比，工具算出哪里不同并一直标着（array / record / tensor / tree / map）；比完一边变了，结论自动作废 | 有 | 有 |

## 3. 机制目录（用工具拼）

每行：名字 · 一句话 → 配方。一个机制只在最贴切的一类里出现一次。

### 3.1 线性结构和缓冲
| 机制 | 是什么 | 配方 |
|---|---|---|
| 动态数组（Vector / slice） | 会自己变长的数组 | Array + `len` / `cap` 两个 Cursor；满了 `grow` |
| 环形缓冲（Circular buffer）| 定长、写满了从头覆盖或等待 | Ring + `head` / `tail` Cursor |
| 双端队列（Deque） | 两头都能进出 | Queue（`deque`） |
| 优先队列 | 每次取最小 / 最大的 | Heap |
| 位图（Bitmap / Bitset） | 一位一个开关 | Array（`bits`） |
| 字节缓冲（Buffer） | 一块字节，读到哪、写到哪 | Record 或 Array + 读 / 写两个 Cursor |
| 缓冲链（Buffer chain / iovec） | 几块缓冲串起来当一块用 | Linked list，节点是 Record |
| 滑动窗口 | 一段区间在序列上往前滑 | Span（`slide`）挂在 Array / Log 上 |
| 迭代器 / 生成器 | 记着走到哪，一次给一个 | Cursor；生成器再加 Thread（协程） |
| Rope / 分片字符串 | 长文本切成片，用树管着 | Tree，叶子是 Record |

### 3.2 查找结构
| 机制 | 是什么 | 配方 |
|---|---|---|
| 哈希表 ● | 键 → 值，内部靠哈希分桶 | 只讲用法：Map；讲内部：Hash table |
| 渐进式扩容（Incremental rehash） | 扩容时新旧两张表并存，分批搬 | Hash table × 2 + Cursor（搬到第几个桶） |
| LRU / LFU 缓存 ● | 满了丢最久 / 最少用的 | Map + Linked list（LFU 用 Heap 或 Buckets）+ Capacity |
| 布隆过滤器 | 可能在 / 一定不在 | Array（`bits`）+ 几根 Pointer（k 个哈希） |
| 字典树 / 前缀树（Trie / Radix）● | 按前缀一段段往下找 | Tree（边上带标签）；节点分裂用 `split` |
| 二叉搜索树 / 红黑树 / AVL | 有序、自平衡 | Tree + `rotate` |
| B 树 / B+ 树 | 一个节点一页、一页一排键 | Tree（节点里一排键）+ `split` / `merge`；叶子之间加 Pointer |
| 跳表 ● | 多层有序链表 | Skip list |
| 倒排索引 | 词 → 出现在哪些文档 | Map，值是 Array |
| 稀疏索引 → 数据块 ● | 先查索引定位到块，再在块里找 | Lookup：Array（索引）→ Record（块） |
| 多级页表 / 多级地址翻译 ● | 一个地址拆成几段，一级级查 | Record（把地址切开）+ Lookup 过几张 Array |
| 一致性哈希 | 节点和键都落在一个环上，键归顺时针第一个节点 | Ring（`place`） |
| 并查集（Union-Find） | 谁和谁是一伙的 | Array（存父节点）+ Pointer；或 Tree |
| 区间树 / 线段树 | 按区间查 | Tree，节点上挂 Span |
| 默克尔树 | 每个节点是孩子的哈希 | Tree + `compare`（两棵树比哪里不同） |

### 3.3 内存和资源
| 机制 | 是什么 | 配方 |
|---|---|---|
| 对象池 / 槽池 / 块池 ● | 一池可复用的资源 | Array（`alloc` / `free`） |
| 空闲链表 ● | 空着的那些串成一条链 | Linked list 或 Stack，指向 Array 里的空格 |
| Arena / 撞针分配器 | 一大块内存，指针往前推就是分配 | Record + Cursor |
| Slab / 大小分级分配 | 按大小分几档，每档一个池 | Buckets + 每档一个 Array |
| 伙伴分配 | 一块对半劈，还回来再合并 | Tree（`split` / `merge`）或 Record |
| 引用计数 ● | 数着有几个人在用，归零才回收 | Counter 挂在被数的东西上；`borrow` |
| 垃圾回收：标记清除 / 三色标记 | 从根出发能走到的留下，其余回收 | Graph（`visit` `mark` `remove`） |
| 分代回收 | 新对象一区，活得久的搬到老区 | 两个 Array + `move` |
| 写时复制（Copy-on-write）● | 先共用，要改的人才另拷一份 | Version（`fork`）+ `borrow` |
| 快照 / 多版本（MVCC） | 每次改留一个带时间戳的版本，读的人看自己那个时刻的 | Version（`chain`）+ Cursor（读的人看到哪个版本） |
| 缓冲池 / 页缓存 | 磁盘页在内存里的缓存，满了换出 | Map（页号 → 帧）+ Array（帧）+ 淘汰策略（见 LRU；时钟算法用 Ring） |
| 句柄表（文件描述符表） | 小整数 → 内核对象 | Array + Pointer |
| 共享内存 / mmap ● | 两个进程看同一块内存 | Record 或 Array，放在两个 Group 的边界上 |
| 配额 / 预算 ● | 最多能用多少 | Capacity |
| 水位线 / 背压 | 高于高水位就让上游停，低于低水位再放 | Capacity（`marks`）+ Gate |

### 3.4 存储和编码
| 机制 | 是什么 | 配方 |
|---|---|---|
| 预写日志（WAL）● | 先把要做的事追加进日志，再真的做 | Log + Cursor（已刷盘到哪） |
| 记录格式 / 文件格式 / 协议头 ● | 一样东西的字节布局 | Record |
| 变长编码（varint）/ 校验和 | 小数用少字节；末尾带校验 | Record（变长字段）+ `compare` |
| 分块的文件（数据块 / 索引块 / 文件尾）● | 一个文件按用途分几段 | Record（嵌套） |
| LSM 树 ● | 内存里攒一批 → 写成有序文件 → 分层归并 | Skip list 或 Tree（内存表）+ Version（冻结）+ 每层一排带 Span 的 Item + `merge` |
| 归并（k 路归并）/ 压缩合并 ● | 几个有序序列并成一个 | 几个 Array 各一个 Cursor + Heap（挑最小的）+ `merge` |
| 清单 / 版本编辑 ● | 一行记一次变化，重放得到当前状态 | Log + Version |
| 检查点 | 把当前状态整个存一份，日志从这里往后才需要 | Version + Log 的 Cursor |
| 原子改名切换 ● | 先写新文件，再一下子改名 | Version（`swap`） |
| 序列化 / 消息包 ● | 对象压成字节，带长度和类型 | Record；过 Channel 时当 Item |
| 列存 / 行存 | 一列一列存 vs 一行一行存 | Array（二维）+ Span 标出一次读哪些 |

### 3.5 并发和同步
| 机制 | 是什么 | 配方 |
|---|---|---|
| 互斥锁 / 临界区 ● | 一次只让一个进 | Lock |
| 读写锁 | 多个读者，或者一个写者 | Lock（读写） |
| 自旋锁 | 等的时候不睡，原地转 | Lock（自旋） |
| 信号量 | 最多同时进 n 个 | Lock（`permits`） |
| 条件变量 / Event ● | 等一个条件成立，被别人叫醒 | Bell |
| Latch / WaitGroup / Barrier | 等够 n 件事做完才放行 | Bell（`count`） |
| Future / Promise ● | 以后才有的值 | Future |
| async / await ● | 写起来像顺序，等的时候把线程让出来 | Thread（协程）+ Future + Loop（事件循环） |
| 协程 / 用户态线程 ● | 自己挂起、被别人恢复 | Thread（协程） |
| 上下文切换 | 保存现场、换栈、恢复 | 两个 Call stack + Record（保存的寄存器）+ Version（`swap`） |
| 通道（Go chan / mpsc）● | 两个执行者之间传东西，满了空了会等 | Channel |
| 管道 / 套接字 ● | 跨进程 / 跨机器的通道 | Channel（跨进程 / 网络） |
| 原子操作 / CAS | 看到的还是原来的值才改，否则重来 | Counter 或 Pointer + `cas` |
| 无锁队列 / 无锁栈 | 靠 CAS 改指针，不加锁 | Linked list + `cas` |
| 线程池 / 工作池 ● | 几个执行者从一个任务队列里取活 | Group（线程池）+ 几个 Thread + Queue |
| 工作窃取 | 自己的队列空了，去偷别人队尾的 | 每个 Thread 一个 Queue（`deque`）+ `move` |
| Actor / 邮箱 | 每个执行者一个信箱，一次处理一封 | Thread + Queue |
| 事件循环 / Reactor（epoll）● | 一个线程转圈：等事件 → 分派 → 处理 | Loop + Queue（就绪的）+ Map（句柄 → 处理函数） |
| 定时器堆 / 时间轮 | 一大堆定时器，谁先到点 | Heap（按到期时间）或 Ring（按槽）+ Timer |
| 死锁 / 等待图 | 你等我、我等你 | Graph，找环 |
| 读-拷贝-更新（RCU）/ 发布新版本 | 读的人不加锁，写的人另建一份再换 | Version（`fork` `swap`）+ Counter（还有几个读者在看旧的） |
| 线程本地存储 ● | 每个线程一份 | Map（线程 → 值），或直接画在每个 Thread 身上 |

### 3.6 控制流
| 机制 | 是什么 | 配方 |
|---|---|---|
| 主循环 ● | 每圈固定几站 | Loop |
| 阶段流水 ● | 一串先后的阶段 | Pipeline |
| 中间件 / 拦截器 / 装饰器链 | 一层层进去，再一层层出来 | Pipeline（`onion`） |
| 分派 / 路由 ● | 按类型、按条件分路 | Dispatch |
| 虚函数表 / 跳转表 | 按类型查表找到要调的函数 | Array + Lookup |
| 状态机 ● | 显式状态和转换 | State machine |
| 条件检查 / 准入 ● | 满足才放行 | Gate |
| 函数调用和递归 | 一层层调进去，一层层返回 | Call stack |
| 异常 / 展开 | 出错后一路往外找接的人 | Call stack（`unwind`）+ `fail` |
| 回调 / 闭包 ● | 存起来，以后由别人调用 | Item（闭包）+ `callback` |
| 钩子 / 插件注册表 | 名字 → 一串处理函数 | Map，值是 Array；触发时 `fanout` |
| 观察者 / 发布订阅 | 一发多收 | Map（主题 → 订阅者）+ `fanout` |
| 重试 / 退避 | 失败后等一会儿再试，越等越久 | Timeline + Timer + `fail` |
| 超时 / 取消 | 到点还没好就放弃 | Timer + Future（`reject`） |
| 熔断 | 连着失败就先不试了，过一阵再探 | State machine（关 / 开 / 半开）+ Counter + Timer |
| 依赖注入 / 工厂 | 要什么由外面给 | Map（类型 → 造法）+ Pointer |
| 配置层叠 | 默认值被一层层覆盖 | 几个 Map 摞着 + Lookup（从上往下找到为止） |

### 3.7 调度和流量控制
| 机制 | 是什么 | 配方 |
|---|---|---|
| 运行队列 / 调度器 ● | 谁下一个跑 | Queue（先来先服务）/ Heap（按优先级）/ Tree（按虚拟时间）+ Thread |
| 时间片 / 抢占 ● | 跑一阵就让给别人，或被请下来 | Timeline + Timer；`move` 回 Queue |
| 拼批（Batching）● | 几个凑成一批一起做 | `merge` 成 Item（一批）+ Array（批里并列的几排数） |
| 补齐 / 掩码 ● | 长短不一的凑成一样长，假的那部分盖住 | Array（`mask`）；凑到哪一档用 Buckets |
| 准入控制 ● | 资源够才放进来 | Gate + Capacity |
| 令牌桶 / 漏桶（限流） | 按固定速度发令牌，有令牌才能过 | Capacity + Timer + Gate |
| 防抖 / 节流 | 短时间内只算一次 | Timeline + Timer |
| 负载均衡 | 一批请求分给几个后端 | Dispatch（轮转 / 哈希 / 最少连接用 Counter） |
| 优先级继承 / 饥饿 | 低优先级的一直轮不到 | Heap + Timeline |

### 3.8 分布式
| 机制 | 是什么 | 配方 |
|---|---|---|
| 节点 / 副本 | 一台机器上的一份 | Group（节点） |
| 远程调用（RPC） | 跨机器的调用，会丢会超时 | `rpc` + Timer |
| 消息队列 / 主题 / 分区 | 生产者追加，消费者各自记着读到哪 | 每个分区一条 Log + 每个消费者一个 Cursor |
| 日志复制 | 主的日志抄给从的 | 每个节点一条 Log + Cursor（已提交到哪）+ `rpc` |
| 共识（Raft / Paxos） | 多数同意才算数 | 每个节点：State machine + Counter（任期）+ Log；Gate（`votes`）；Timeline 看先后 |
| 选主 / 心跳 / 租约 | 定期报平安，超时就重选 | Timer（周期 / 租约）+ State machine |
| 分片 / 分区 | 数据按键分到不同节点 | Dispatch（按哈希 / 按范围）+ Span 或 Ring |
| 两阶段提交 / Saga | 先问大家行不行，都行再一起做 | Timeline（`send`）+ Gate（全票） |
| 向量时钟 / 逻辑时钟 | 不靠墙上的钟来排先后 | 每个节点一个 Array 或 Counter + `merge`（逐项取大） |
| Gossip | 每轮随机告诉几个邻居 | Graph + `mark` 一轮轮扩散 |
| 幂等 / 去重 | 同一个请求来两次只做一次 | Map（请求号 → 结果）+ Gate |
| 握手 / 协议往来 | 两边一来一回 | Timeline（`send`）+ 两边各一个 State machine |

### 3.9 数值和机器学习
| 机制 | 是什么 | 配方 |
|---|---|---|
| 张量运算 ● | 切片、相加、相乘、变形 | Tensor |
| 嵌入查表 ● | 编号 → 一行向量 | Lookup 进 Tensor 的一行 |
| 模型的层 ● | 一层层往上算 | Pipeline，每站进出一个 Tensor |
| 注意力 ● | 当前这个去看前面所有的，各看多少 | Tensor（`heat`）：一行对多行的权重 |
| KV 缓存 ● | 算过的中间结果存下来，后面直接读 | Array（槽）+ Lookup（请求表 → 槽）+ `borrow` |
| 打分和采样 ● | 每个候选一个分，挑一个 | Distribution |
| 计算图 / 自动求导 | 算的过程记成一张图，反着走一遍得梯度 | Graph（`order` 正着走、反着走） |
| 录制回放的图（CUDA graph / 编译后的图）● | 一串操作录下来，以后整串回放 | Pipeline（录）+ Buckets（挑哪一张）+ Map |
| 异步发射到设备 ● | 指令排进设备的队列就返回，结果以后才有 | Queue（设备的流）+ Future + Timeline |
| 主机和设备之间拷贝 ● | CPU ↔ GPU | `copy`，跨 Group / External |
| 多卡切分与汇合 ● | 一个矩阵切给几张卡，各算一部分再合起来 | Tensor（`split` `add`）+ `rpc` 或 Channel |
| 量化 / 分桶 | 连续的值落到有限几档 | Buckets |

### 3.10 语言运行时和编译器
| 机制 | 是什么 | 配方 |
|---|---|---|
| 词法分析 | 字符流切成记号 | Array（字符）+ Cursor → Array（记号） |
| 语法树（AST） | 代码的树形结构 | Tree |
| 符号表 / 作用域链 | 名字从里层往外层找 | 几个 Map 串成 Linked list + Lookup |
| 中间表示 / 控制流图 | 基本块和它们之间的跳转 | Graph，节点里是 Record |
| 编译的各趟（Pass） | 一趟趟改写 | Pipeline + Version（每趟一个新版本）+ `compare` |
| 字节码虚拟机 | 一条条取指令执行 | Array（指令）+ Cursor（执行到哪）+ Stack（操作数）+ Call stack |
| 类型推断 / 合一 | 未知的类型逐步被定下来 | Graph 或 并查集；Future 当"还不知道的类型" |
| 模块依赖 / 构建图 | 谁依赖谁，按什么顺序建 | Graph（`order`） |
| 即时编译缓存 | 编过的存起来下次直接用 | Map + Gate（命中没有） |

### 3.11 网络和 I/O
| 机制 | 是什么 | 配方 |
|---|---|---|
| 连接 ● | 两端之间的一条通路 | Channel（网络） |
| 连接池 | 连接用完不关，还回池里 | Array（`alloc` / `free`） |
| 分帧（长度前缀）● | 字节流里怎么切出一条条消息 | Record + Cursor |
| 协议解析状态机 | 读一点、状态走一步 | State machine + Cursor |
| 流 / 分块传输 ● | 一段段到 | Item 一个个过 Channel；接收方 Log + Cursor |
| 零拷贝 | 不搬数据，只交出引用 | `borrow`（对比 `copy`） |
| 就绪通知（select / epoll） | 内核告诉你哪些能读写了 | Map（句柄 → 兴趣）+ Queue（就绪的） |

### 3.12 数据库和查询
| 机制 | 是什么 | 配方 |
|---|---|---|
| 表 | 行和有名字的列 | Array（二维，带列名） |
| 索引 → 行 | 先查索引，再回表 | Tree（B+ 树）+ Lookup → Array |
| 查询计划 | 一棵算子树，上面的向下面的要数据 | Tree，Item 自下而上流；每个节点一个 Cursor |
| 连接（Join） | 两张表按键配对 | 两个 Array + Pointer；哈希连接加 Hash table |
| 事务 | 一组改动要么都做要么都不做 | Log + Version + Gate（提交 / 回滚） |
| 隔离级别 / 可见性 | 这个事务看得见哪个版本 | Version（`chain`）+ Cursor |
| 锁表 | 资源 → 谁锁着、谁等着 | Map，值是 Lock |

### 3.13 前端和界面
| 机制 | 是什么 | 配方 |
|---|---|---|
| 组件树 / DOM 树 | 界面的树形结构 | Tree |
| 虚拟 DOM 差异 | 新旧两棵树比，只改不同的 | 两棵 Tree + `compare` |
| 单向数据流（动作 → 状态 → 视图） | 改状态只有一条路 | Loop 或 Pipeline + Version（每次一个新状态） |
| 事件冒泡 / 捕获 | 事件沿着树往上 / 往下传 | Tree（`walk`） |
| 订阅 / 响应式依赖 | 值变了，依赖它的自动重算 | Graph + `fanout` |
| 渲染流水（布局 → 绘制 → 合成） | 一帧的几个阶段 | Pipeline + Timeline（一帧的预算用 Capacity） |
| 任务调度（分片渲染） | 大活切小，让出主线程 | Queue 或 Heap + Timeline |

## 4. 覆盖检查：拿十个知名仓库对一遍

这一节**凭我对这些项目的了解**写的，没有去读它们的源码；用来检查目录有没有明显的缺口，不是事实陈述。

| 仓库 | 它的核心机制 → 目录里的名字 |
|---|---|
| Redis | 渐进式扩容的哈希表；跳表；事件循环；追加日志和快照；LRU / LFU 淘汰；紧凑编码（Record） |
| Kafka | 分区日志；消费位移（Cursor）；日志复制；请求队列和线程池；时间轮；消费者组（Dispatch） |
| Linux 调度器 | 红黑树的运行队列；时间片和抢占；上下文切换；自旋锁；定时器 |
| Go 运行时 | 协程；工作窃取；通道；三色标记回收；网络轮询（Reactor）；定时器堆 |
| PostgreSQL | B+ 树；多版本；预写日志；缓冲池（时钟算法 = Ring）；锁表；查询计划 |
| etcd / Raft | 共识；日志复制；选主和心跳；快照（检查点）；法定人数 |
| nginx | 事件循环；连接池；协议解析状态机；缓冲链；负载均衡；中间件阶段 |
| React | 组件树；虚拟 DOM 差异；任务调度（堆）；钩子（Linked list）；优先级位图；单向数据流 |
| LLVM / 一个编译器 | 语法树；控制流图；各趟；符号表；依赖图 |
| PyTorch | 张量；计算图；按类型分派；异步发射到设备；数据加载的工作池 |
| （已交付）LevelDB / nano-vllm / SGLang | 全部在目录里，标了 ● |

十个仓库对下来没有发现目录里放不进去的机制。**这不等于没有缺口**：它只说明我想得到的都放进去了。

## 5. 改名对照（不留旧名）

已改的标 ✓（2026-12-22：渲染器、校验器、规程、三个例子、两个夹具一起改；旧名字校验时直接报错）。
Log 上的 `markers` / `mark` 也已并进 `cursors` / `cursor` ✓（第一批工具时改的）。

| 现在的名字 | 在哪 | 统一后 | 为什么 |
|---|---|---|---|
| `token`（声明处 `tokens`、操作里的 `tok`、改属性的操作 `tok`）✓ | 2D 场景 | **Item**（`items`、`item`、操作 `set`）| 讲推理引擎时和模型的 token 撞名 |
| `store` ✓ | 2D 场景 | **Map**（`map`）| 用 CS 术语 |
| `grid` ✓ | 2D 场景 | **Array**（`array`）| 同上；和结构图的排版原语 `grid` 也撞名 |
| `bar` ✓ | 2D 场景 | **Capacity**（`capacity`）| 和 3D 同名 |
| `ext` ✓ | 2D 场景 | **External**（`external`）| 写全 |
| 竖着的 `queue` ✓ | 2D 场景 | **Stack**（`stack`） | 栈不是队列。第一批工具时新做了后进先出的实体：只有顶上那个能拿走 |
| State ✓ | 词汇表 | **State machine**（`statemachine`）| 和线程的操作 `state` 撞名；调研词表和结构图的原语本来就叫 `statemachine` |
| Loop 的 `step` / `round` ✓ | 词汇表 | `advance` / （轮数由工具算）/ `break` | `step` 和场景的"一步"撞名；往前走一站和 Pipeline 是同一个动作，共用 `advance` |
| 结构图的字段图标 | 2D 结构图 | 按第 1 节的名字 | 结构图和动画场景用同一套。**改了一部分** ✓：纯别名去掉了（`table` → `map`、`wheel` → `ring`、`bitmap` → `array`）；`pool` `set` `flag` `list` `scalar` 画的图形不同，等对应的工具做出来再并 |
| 调研的 24 种 `pattern` | `research-spec.md` | 第 3 节机制目录的名字 | 调研标什么，画面就用什么配方。**还没改**：要连 `check_research.py` 和它的测试一起改，而且目录里的配方得先有工具可用 |

## 6. 建议的先后

39 个工具，现在（2026-12-23）2D 和 3D 全部是固定构件。还没做的是第 2 节的五个动词（第四批下半）。做的顺序按"多少机制要靠它"排：

1. **统一名字**：改 2D 的场景格式、三个例子和测试。不加新能力。
2. **第一批（表和关系）——2D 已做完（2026-12-22），示范页 `demo/toolbox.html`；3D 已跟进（`mock/3d-toolbox.html`）**：Array 补全（格子里放值、行列标签）、Cursor（连同把 Log 上的 `markers` / `mark` 改叫 `cursors` / `cursor`）、Span、Pointer 连到格子、Lookup、Counter（含挪账）、Stack。
   目录里约一半的配方要用到这几个。Version 原来排在这一批，挪到第二批：它要拿一个真实的例子（LevelDB 内存表冻结）来定画法，凭空定容易定歪。
3. **第二批（等待和时间）——2D 已做完（2026-12-22）：上半 Lock、Bell、Future、Channel、Timer，示范页 `demo/toolbox-wait.html`；下半 Timeline、Gate、Version，示范页 `demo/toolbox-time.html`。3D 已跟进（2026-12-23，`mock/3d-toolbox-wait.html`、`mock/3d-toolbox-time.html`）**：Lock、Bell、Future、Channel、Timer、Timeline、Gate、Version。并发、分布式、异步这三大类靠它们。
4. **第三批（形状特殊的容器）——2D 已全部做完（2026-12-22）：第一段 Linked list、Skip list、Heap、Hash table（`demo/toolbox-links.html`）；第二段 Ring、Log、Record、Call stack（`demo/toolbox-bytes.html`）；第三段 Tensor、Distribution、Buckets、Graph（`demo/toolbox-math.html`）。3D 已跟进（2026-12-23，`mock/3d-toolbox-links.html`、`-bytes.html`、`-math.html`）**：Ring、Heap、Linked list、Hash table、Skip list、Graph、Call stack、Record、Log、Tensor、Distribution、Buckets。
5. **第四批——上半 2D 已做完（2026-12-23），示范页 `demo/toolbox-flow.html`；3D 已跟进（`mock/3d-toolbox-flow.html`）**：把 Loop / Pipeline / Dispatch / State machine 从静态图变成能在动画场景里走的。
   **下半**：动词 `copy` `fanout` `borrow` 的 2D 已做完（2026-12-24），示范页 `demo/toolbox-share.html`；`rpc` `compare` 的 2D 也已做完（2026-12-24），示范页 `demo/toolbox-rpc.html`。3D 已跟进这五个（2026-12-24，`mock/3d-toolbox-share.html`、`mock/3d-toolbox-rpc.html`）。
6. 每一批都是 2D 先做，3D 跟进；每做完一批，把机制目录里已经"拼得出来"的配方各做一个最小的示范，确认配方是对的。

## 7. 没验证的

- **机制目录来自我的知识，不是来自对仓库的调查。** 只有标 ● 的在三个已交付项目里见过。第 4 节的对照也是凭了解写的。
- **配方没有一个画出来试过。** "LRU = Map + Linked list + Capacity"在纸面上成立，画面上三样东西怎么摆、读者看不看得懂，要做了才知道。
  有些配方很可能要回头改，或者发现它其实需要自己的工具。
- **哪些该是工具、哪些该是配方，是我的判断。** 可以争的几处：Hash table 和 Map 分开、Call stack 和 Stack 分开、信号量并进 Lock、
  时序图并进 Timeline、Distribution 单独成工具。
- **2D 现有实体好不好用我没有第一手判断**：只读了三份规程里的表和三个例子的统计，没有重新看渲染出来的样子。
- 一份脚本能否完全共用于 2D 和 3D（坐标、镜头、摆放），要做到 3D 跟进时才知道。
- 39 个工具全做完是很大的工作量，我没有估过；第 6 节只排了先后，没有排时间。
