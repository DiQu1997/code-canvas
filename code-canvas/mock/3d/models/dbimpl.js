// models/dbimpl.js —— DBImpl：总调度。比喻：一块台座，后角立着一把大挂锁，前沿摆着五块朝外的指向牌（四金一灰）。
//
// 部件 → 源码
//   台座            class DBImpl 本体：自己不存数据，只握指针和状态            db/db_impl.h:29
//   大挂锁          port::Mutex mutex_（"State below is protected by mutex_"）  db/db_impl.h:173-174
//     合上 + 线程色   MutexLock l(&mutex_) / mutex_.Lock()：这个线程正拿着锁      db/db_impl.cc:1124,1156（Get）1212,1247（Write）690（BackgroundCall）
//     打开 + 中性色   mutex_.Unlock()：读内存表和文件、写日志和内存表时都放开    db/db_impl.cc:1145（Get）1235（Write）
//   四块金色指向牌   锁管着的四个指针成员，尖头朝向板上对应的那个零件：
//     log_          log::Writer* log_（连同 WritableFile* logfile_）           db/db_impl.h:180,182
//     mem_          MemTable* mem_                                             db/db_impl.h:177
//     imm_          MemTable* imm_ GUARDED_BY(mutex_)                          db/db_impl.h:178
//     versions_     VersionSet* const versions_ GUARDED_BY(mutex_)             db/db_impl.h:200
//   一块灰色指向牌   TableCache* const table_cache_：自带同步，不归这把锁管      db/db_impl.h:167-168
//   （writers_ 在板上另有零件，这里不画）
//   锁孔（正反各一个）只是"这是一把锁"的图形记号，不对应单独的成员。
//
// 状态 { locked: false|true, holder: null|"caller"|"bg" }，默认 { locked:false, holder:null }
//   locked=false  锁梁抬起并甩到一侧，锁身金属灰
//   locked=true   锁梁落下扣进锁身，锁身变成 holder 那个线程的颜色（caller 橙 / bg 蓝；没给 holder 时深灰）
export const demo = [
  { locked: false, holder: null },
  { locked: true, holder: 'caller' },
  { locked: true, holder: 'bg' },
];

const METAL = '#ced4da', STEEL = '#868e96', GOLD = '#e0b34a';

export default function dbimpl(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE;
  const group = new T.Group();
  const H = 0.2; // 台座厚度
  group.add(K.box(w, H, d, color, 0.16));

  // ---- 大挂锁：立在后角（-x, -z），正面朝默认相机（+x+z 对角线）----
  const BW = 1.7, BH = 0.54, BD = 0.8;       // 锁身 宽 / 高 / 厚
  const S = 0.94, RC = S / 2, R = 0.11;      // 锁梁 两腿间距 / 圆弧半径 / 管半径
  const E = 0.03, LIFT = 0.14, SWING = (150 * Math.PI) / 180;
  const lock = new T.Group();
  lock.position.set(-1.0, H, -1.0);
  lock.rotation.y = Math.PI / 4;
  group.add(lock);

  const body = K.box(BW, BH, BD, METAL, 0.16, { glow: 0.3 }); // 正面背光，带一点自发光，线程色才认得出
  lock.add(body);
  for (const f of [1, -1]) { // 正反两面各一个锁孔：相机转到背面时它仍然是一把锁
    const hole = K.cyl(0.12, 0.03, K.INK, { edges: false, seg: 20 });
    hole.rotation.x = f * Math.PI / 2;
    lock.add(K.at(hole, 0, 0.35, f * BD / 2));
    lock.add(K.at(K.box(0.1, 0.22, 0.03, K.INK, 0.02, { edges: false }), 0, 0.1, f * (BD / 2 + 0.015)));
  }

  // 锁梁：固定腿在右（+x），活动腿在左；以固定腿为轴转动。坐标相对轴心（锁身顶面）。
  const k = 0.5523 * RC, yTop = E + RC;
  const V = (x, y) => new T.Vector3(x, y, 0);
  const path = new T.CurvePath();
  path.add(new T.LineCurve3(V(0, -0.4), V(0, E)));
  path.add(new T.CubicBezierCurve3(V(0, E), V(0, E + k), V(-RC + k, yTop), V(-RC, yTop)));
  path.add(new T.CubicBezierCurve3(V(-S + RC, yTop), V(-S + RC - k, yTop), V(-S, E + k), V(-S, E)));
  path.add(new T.LineCurve3(V(-S, E), V(-S, -0.1)));
  const shackle = K.solid(new T.TubeGeometry(path, 56, R, 12, false), METAL);
  const pivot = new T.Group();
  pivot.position.set(S / 2, BH, 0);
  pivot.add(shackle);
  lock.add(pivot);

  // ---- 指向牌：贴着前沿，尖头朝向板上真实的那个零件。金色 = 归大锁管；灰色 = 不归大锁管 ----
  const TH = 0.08, HW = 0.23, TIP = 0.3;
  const tag = (len, col) => {
    const s = new T.Shape();
    s.moveTo(0, -HW); s.lineTo(len - TIP, -HW); s.lineTo(len, 0); s.lineTo(len - TIP, HW); s.lineTo(0, HW); s.closePath();
    const g = new T.ExtrudeGeometry(s, { depth: TH, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    return K.solid(g, col);
  };
  // +x 沿，从后到前和板上的顺序一致：log::Writer / mem_ / imm_ / TableCache
  const LX = 1.45, x0 = w / 2 - 0.05 - LX, ZS = [-1.5, -0.5, 0.5, 1.5];
  [['log_', GOLD], ['mem_', GOLD], ['imm_', GOLD], ['table_cache_', STEEL]].forEach(([name, col], i) => {
    group.add(K.at(tag(LX, col), x0, H, ZS[i]));
    group.add(K.at(K.silk(name, LX - TIP, HW * 2, { ink: K.inkOn(col) }), x0 + (LX - TIP) / 2 + 0.03, H + TH + 0.012, ZS[i]));
  });
  // +z 沿：versions_（VersionSet 在 DBImpl 的 +z 一侧）
  const LZ = 1.4, z0 = d / 2 - 0.05 - LZ, VX = -0.72, tv = tag(LZ, GOLD);
  tv.rotation.y = -Math.PI / 2;
  group.add(K.at(tv, VX, H, z0));
  group.add(K.at(K.silk('versions_', HW * 2, LZ - TIP, { ink: K.INK, rot: true }), VX, H + TH + 0.012, z0 + (LZ - TIP) / 2 + 0.03));

  // ---- 名字：沿 z 印在台座正中一长条上，从锁脚下一直到前沿 ----
  if (label) group.add(K.at(K.silk(label, 0.95, 2.8, { ink: K.inkOn(color), sub, rot: true }), 0.025, H + 0.012, 0.6));

  // ---- 图例 ----
  const onLock = (x, y, z) => new T.Vector3(x, y, z).applyEuler(lock.rotation).add(lock.position).toArray();
  const legend = [
    { at: onLock(-BW / 2 + 0.3, BH, 0), title: '一把大锁',
      text: '它保护的是这些指针和状态：换内存表、换日志、改文件清单，一次只许一个线程动。',
      ref: ['db/db_impl.h', 173, 174] },
    { at: onLock(S / 2, BH + E + 0.05, 0), title: '慢活不拿锁',
      text: '写日志、写内存表、读文件前先放开锁，别的线程这时能读、能排队。',
      ref: ['db/db_impl.cc', 1230, 1235] },
    { at: [x0 + LX - TIP * 0.6, H + TH, ZS[1]], title: '握着的指针',
      text: 'DBImpl 自己不存键值数据，数据在它用指针握着的内存表、日志等模块里。',
      ref: ['db/db_impl.h', 177, 182] },
    { at: [x0 + LX - TIP * 0.6, H + TH, ZS[3]], title: '不归锁管',
      text: '表文件缓存自带同步，用它不需要拿这把大锁。',
      ref: ['db/db_impl.h', 167, 168] },
  ];

  // ---- 状态 ----
  const cur = { lift: LIFT, ang: SWING, col: new T.Color(METAL) };
  const apply = () => {
    pivot.position.y = BH + cur.lift;
    pivot.rotation.y = cur.ang;
    K.paint(body, '#' + cur.col.getHexString());
  };
  let gen = 0;
  function set(state, animate) {
    const st = state || {};
    const locked = !!st.locked;
    const to = {
      lift: locked ? 0 : LIFT,
      ang: locked ? 0 : SWING,
      col: new T.Color(locked ? (threads && threads[st.holder]) || STEEL : METAL),
    };
    const my = ++gen;
    if (!animate) { cur.lift = to.lift; cur.ang = to.ang; cur.col.copy(to.col); apply(); return; }
    const from = { lift: cur.lift, ang: cur.ang, col: cur.col.clone() };
    K.tween(450, (t) => {
      if (my !== gen) return;
      // 开锁：先抬再甩；上锁：先甩回再落下——活动腿不会穿过锁身
      const a = locked ? Math.min(1, t / 0.7) : Math.max(0, (t - 0.3) / 0.7);
      const l = locked ? Math.max(0, (t - 0.7) / 0.3) : Math.min(1, t / 0.3);
      cur.ang = from.ang + (to.ang - from.ang) * a;
      cur.lift = from.lift + (to.lift - from.lift) * l;
      cur.col.copy(from.col).lerp(to.col, t);
      apply();
    });
  }
  set({}, false);

  return { group, top: H, stand: [-1.42, 1.15], set, legend };
}

// ───────────────────────────── 进入内部 ─────────────────────────────
// 讲两件事：写之前要过的一排关卡（MakeRoomForWrite），和一次写入里大锁什么时候拿、什么时候放（Write）。
// 分三段，每段只摆这一段用到的道具；换段的那一步地板换色、左下角横幅换字：
//   ① 线程 A 写 kiwi 这一次怎么过关     ② 很久以后内存表攒满的那一次怎么换表     ③ 回到写 kiwi 那一次，看大锁的时间线
//
// 部件 → 源码
//   后面一排亭子      MakeRoomForWrite 里那串 if / else if，一个亭子一个条件；亭顶两行 = 条件 + 成立了会怎样   db/db_impl.cc:1337-1366
//   最右边的亭子      最后的 else：换表                                                             db/db_impl.cc:1366-1402
//   亭子前的窄台      平时写“第 N 关”；正在判断的那一步换成墨色结果牌“看到的值 → 结论”，下一步就收走
//   亭子背后的长墙    while (true)：没有 break 就回到第一关重新判断                                   db/db_impl.cc:1336
//   橙色圆片          正在执行的线程（进函数的前提：拿着大锁、排在队首）                              db/db_impl.cc:1329-1330
//   栏杆              抬起 = 这一圈里这个条件不成立，已经走过去
//   金色牌子 / 舌片   已经记下的值：bg_error_、has_imm_、logfile_number_、mem_、imm_、logfile_、log_，  db/db_impl.h:177-182, 196, 203
//                    “后台任务排上没有”（background_compaction_scheduled_），局部变量 new_log_number、lfile   db/db_impl.cc:1369-1370
//   橙色边框          这一步正在读或正在改的那样东西
//   一排竖卡          第 0 层的文件数 versions_->NumLevelFiles(0)，12 格，前两格是现有的两个文件；    db/dbformat.h:31, 34
//                    深色两格 = 第 8、第 12 个
//   薄块 + 矮墙       内存表：块的高度 = ApproximateMemoryUsage()，墙顶 = write_buffer_size（默认 4MB） include/leveldb/options.h:83
//                    （高度只是示意，没有按比例：4KB 对 4MB 是千分之一）
//   半透明的空块      nullptr：imm_ 没有指着任何表
//   扁块              日志文件 000041.log / 000047.log
//   蓝色圆片          后台线程
//   大挂锁            mutex_；合上 + 橙色 = 调用方线程拿着（和板上那把一个画法）                     db/db_impl.h:174
//   时间线（第三段）  DBImpl::Write 里 A 依次做的事：深色格 = 锁合着，浅色格 = 锁放开，              db/db_impl.cc:1212, 1215, 1235, 1247, 1277
//                    灰色窄块 = 拿锁 / 放锁的那一下（1215 行那两块是 cv.Wait 里面替它放、替它拿回）
//   橙色台子 + 箭头   游标：这一步走到时间线的哪几项（那几项被台子垫高一截）
//   一托四格的圆片    写队列 writers_：左边是队首；压扁的圆片 = 在自己的条件变量上睡着                db/db_impl.cc:1213-1216, 1260-1274
//
// 数据：规程里的全局示例数据。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const T = K.THREE, group = new T.Group();
  const color = opts.color, CALL = opts.threads.caller, BGC = opts.threads.bg, INK = K.INK;
  const PAPER = '#fffaf0', GOLD = '#e0b34a', GREY = '#ced4da', DGREY = '#868e96', WHITE = '#ffffff';
  const CALL2 = K.shade(CALL, 1.6), floorC = K.shade(color, 1.85), floor2C = K.shade(color, 1.5), laneC = K.shade(color, 1.3), wallC = K.shade(color, 0.7);

  // ── 尺寸
  const W = 21.4, D = 11, FT = 0.12;
  // 第一、二段。从后往前（z 从小到大）：长墙、亭子、窄台、车道、一排牌子、一排实物（带舌片）
  const GX = [-8.3, -4.9, -1.5, 1.9, 5.3], GW = 3.1;        // 五道关卡的 x、亭子宽
  const EX = 8.7, EW = 3.2;                                 // else 亭子
  const ZWALL = -4.95, WALLD = 0.8, WALLH = 1.0;
  const ZB = -3.6, BD = 1.9, BH = 0.85;                     // 亭子
  const ZCT = -2.25, CD = 0.8, CH = 0.4;                    // 窄台
  const ZL = -1.15, LD = 1.2;                               // 车道
  const ZV = 0.0, VD = 0.8, VW = 3.0;                       // 牌子那一排
  const ZK = 2.3, KD = 1.2, ZF = ZK + KD / 2;               // 实物那一排，和它们的正面
  const XA = -0.9, XB = 2.2, TW = 2.4, HLOW = 0.1, HFULL = 0.64, HLIM = 0.5;   // 两张内存表的位置；宽；几乎空 / 攒满时的高；上限（墙顶）
  const XL1 = 6.4, XL2 = 9.0, LW = 2.2, LH = 0.3;           // 两个日志文件
  const TX = -5.2, SP = 0.5, TRW = 12 * SP, TRD = 1.3;      // 第 0 层的文件格：中心、一格的宽、总宽、深
  const XNUM = 8.45, NUMW = 3.7, XCHIP = 9.2, XBG = 4.35;
  const XIN = -10.15, XELSE = 7.6, XOUT = GX[2] - 0.95, WALKX = (k) => GX[k] - 1.0;
  const LKX = -9.6, LKZ = 2.3, LBX = -9.1, LBZ = 3.8;       // 大锁和它的名牌（第一、二段）
  // 第三段：后排正中是大锁，中间一条时间线，前排是写队列和这次写入碰到的几样东西
  const LK3X = 0, LK3Z = -4.2, LB3X = 3.0, LB3Z = -4.2;
  const ZT = -1.9, CELLD = 1.8, ZQ = 1.6, ZOUT = 3.35;
  const XBATCH = -4.5, XSEQ = 4.2, XLOG3 = 7.0, XMEM3 = 9.45;
  const slotQ = (i) => -1.725 + i * 1.15, outX = (j) => 0.1 + j * 1.15;

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 几行字平铺在 w × d 的面上；rot 时字沿 z 排，各行并排
  function text(lines, w, d, ink, rot) {
    const g = new T.Group();
    lines = [].concat(lines);
    const n = lines.length;
    lines.forEach((t, i) => g.add(rot
      ? K.at(K.silk(t, (w - 0.06) / n, d - 0.1, { rot: true, ink }), (i - (n - 1) / 2) * (w - 0.06) / n, 0, 0)
      : K.at(K.silk(t, w - 0.1, (d - 0.06) / n, { ink }), 0, 0, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return g;
  }
  // 一块印着字的平板，原点在底面中心
  function plate(lines, w, d, col, o = {}) {
    const g = new T.Group(), h = o.h ?? 0.08;
    g.add(K.box(w, h, d, col, o.r ?? 0.05));
    g.add(K.at(text(lines, w, d, o.ink || K.inkOn(col), o.rot), 0, h + 0.012, 0));
    return g;
  }
  // 同一个位置上的几种写法，一次只显示一种
  function swap(parent, variants, x, y, z) {
    const m = {}, g = put(parent, new T.Group(), x, y, z);
    for (const k of Object.keys(variants)) m[k] = put(g, variants[k], 0, 0, 0);
    const show = (key) => { for (const k of Object.keys(m)) m[k].visible = k === String(key); };
    show.g = g;
    return show;
  }
  // 指针变量：垫在实物脚下的一圈套环 + 从正面伸出来的舌片，印着变量名。原点 = 实物正面底边的中点。
  // 实物都很矮，所以套环做成垫在底下的一圈边；outer 的那个大一圈、矮一点，两个变量指着同一个实物时是里外两圈
  function tag(name, col, cx, bw, o = {}) {
    const g = new T.Group(), w = o.w ?? 0.7, len = o.len ?? 1.4, grow = o.outer ? 0.52 : 0.26, h = o.outer ? 0.045 : 0.06;
    if (!o.bare) g.add(K.at(K.box(bw + grow, h, KD + grow, col, 0.1), 0, 0, -KD / 2));
    g.add(K.at(K.box(w, 0.07, len, col, 0.05), cx, 0, len / 2));
    g.add(K.at(K.silk(name, w - 0.04, len - 0.1, { rot: true, ink: K.inkOn(col) }), cx, 0.082, len / 2));
    return noShadow(g);
  }
  // “这一步正在读 / 正在改这个”：垫在东西底下的一圈橙边。名字登记在 frames 里，状态的 hot 里点到名的才显示
  const frames = {};
  const frame = (name, parent, w, d, x, z, y = FT) => { frames[name] = put(parent, noShadow(K.box(w + 0.3, 0.03, d + 0.3, CALL, 0.1, { edges: false })), x, y, z); };

  // ── 地板、横幅（三段各一句，表示现在讲的是哪个时间）
  const floor = K.box(W, FT, D, floorC, 0.2);
  group.add(floor);
  const BANX = -5.9, BANW = 9.0, ZBAN = 4.95;
  const banner = swap(group, {
    1: noShadow(plate('① 这一次：线程 A 写 kiwi，过关卡', BANW, 0.75, color)),
    2: noShadow(plate('② 很久以后的另一次写入：内存表攒到了 4MB', BANW, 0.75, color)),
    3: noShadow(plate('③ 回到 A 写 kiwi 那一次：看大锁的起落', BANW, 0.75, color)),
  }, BANX, FT, ZBAN);

  // ══ 第一、二段的道具，都挂在 gate 底下
  const gate = put(group, new T.Group(), 0, 0, 0);
  put(gate, noShadow(K.box(21.0, 0.04, LD, laneC, 0.05)), -0.15, FT, ZL);

  // ── 长墙：while (true)
  const WX = (GX[0] - GW / 2 + EX + EW / 2) / 2, WLEN = EX + EW / 2 - (GX[0] - GW / 2);
  put(gate, K.box(WLEN, WALLH, WALLD, wallC, 0.05), WX, FT, ZWALL);
  const wallTop = put(gate, noShadow(K.box(WLEN - 0.1, 0.04, WALLD - 0.1, wallC, 0.04, { edges: false })), WX, FT + WALLH, ZWALL);
  const WALLTXT = '←  没有 break，就回到第 1 关重新判断 · while (true)';
  const wallTxt = swap(gate, {
    off: K.silk(WALLTXT, 13, WALLD - 0.12, { ink: WHITE }),
    on: K.silk(WALLTXT, 13, WALLD - 0.12, { ink: INK }),
  }, WX, FT + WALLH + 0.052, ZWALL);

  // ── 五道关卡：亭子（条件 + 成立了会怎样）、窄台（平时“第 N 关”，判断的那一步换成墨色结果牌）、栏杆
  const GATES = [
    ['后台出过错吗', '出过 → 带着错返回', { res: 'OK → 没出过错' }],
    ['第 0 层到 8 个吗', '到了 → 睡 1 毫秒', { res: '2 对 8 → 没到' }],
    ['内存表有地方吗', '≤ 4MB → break', { yes: '4KB 对 4MB → 有地方', no: '超过 4MB → 没地方' }],
    ['冻结表还在吗', '在 → 睡下等', { res: '空指针 → 没有冻结表' }],
    ['第 0 层到 12 个吗', '到了 → 睡下等', { res: '2 对 12 → 没到' }],
  ];
  const counters = GATES.map(([q, rule, res], k) => {
    put(gate, K.box(GW, BH, BD, color, 0.06), GX[k], FT, ZB);
    put(gate, text([q, rule], GW, BD, WHITE), GX[k], FT + BH + 0.012, ZB);
    const body = put(gate, K.box(GW, CH, CD, GREY, 0.05), GX[k], FT, ZCT);
    const v = { idle: text('第 ' + (k + 1) + ' 关', GW, CD, INK) };
    for (const key of Object.keys(res)) v[key] = text(res[key], GW, CD, WHITE);
    return { body, show: swap(gate, v, GX[k], FT + CH + 0.012, ZCT) };
  });
  // else：换表
  put(gate, K.box(EW, BH, BD, K.shade(color, 1.25), 0.06), EX, FT, ZB);
  put(gate, text(['都不成立：换表', '开新日志，换新表'], EW, BD, WHITE), EX, FT + BH + 0.012, ZB);
  const elseBody = put(gate, K.box(EW, CH, CD, GREY, 0.05), EX, FT, ZCT);
  const elseShow = swap(gate, { idle: text('最后的 else', EW, CD, INK), now: text('正在换表', EW, CD, INK) }, EX, FT + CH + 0.012, ZCT);
  // 栏杆：立柱在车道前沿（抬起来不挡后面窄台上的字），横杆横在车道上；抬起 = 已经走过去
  const booms = GX.map((x) => {
    put(gate, K.box(0.16, 0.6, 0.16, INK, 0.03), x + 1.7, FT, ZL + LD / 2 + 0.05);
    const pivot = put(gate, new T.Group(), x + 1.7, FT + 0.52, ZL + LD / 2 + 0.05);
    put(pivot, K.box(0.12, 0.12, LD + 0.05, PAPER, 0.03), 0, -0.06, -(LD + 0.05) / 2);
    return pivot;
  });

  // ── 线程（在关卡前走的那个圆片）、break 出口、else 里的局部变量
  const walker = put(gate, new T.Group(), 0, FT + 0.04, ZL);
  walker.add(K.cyl(0.46, 0.34, CALL));
  const walkerShow = swap(walker, { A: K.silk('A', 0.7, 0.7, { ink: WHITE }), W: K.silk('写', 0.7, 0.7, { ink: WHITE }) }, 0, 0.352, 0);
  const exitG = put(gate, new T.Group(), GX[2], FT, ZV);
  exitG.add(noShadow(K.box(VW, 0.08, VD, color, 0.05)));
  exitG.add(K.at(K.silk('break 出口', 1.9, VD - 0.1, { ink: WHITE }), 0.5, 0.092, 0));
  frame('chip', gate, 2.1, 1.1, XCHIP, ZL, FT + 0.04);
  const chip = put(gate, noShadow(plate(['new_log_number', '= 47'], 2.1, 1.1, GOLD)), XCHIP, FT + 0.04, ZL);

  // ── 牌子那一排
  frame('bg', gate, VW, VD, GX[0], ZV);
  const bgP = put(gate, noShadow(plate('bg_error_ = OK', VW, VD, GOLD)), GX[0], FT, ZV);
  frame('hasimm', gate, VW, VD, GX[3], ZV);
  const hasImm = swap(gate, { f: noShadow(plate('has_imm_ = false', VW, VD, GREY)), t: noShadow(plate('has_imm_ = true', VW, VD, GOLD)) }, GX[3], FT, ZV);
  frame('sched', gate, 2.5, VD, GX[4], ZV);
  const sched = swap(gate, { f: noShadow(plate('后台任务：没排', 2.5, VD, GREY)), t: noShadow(plate('后台任务：已排上', 2.5, VD, GOLD)) }, GX[4], FT, ZV);
  const bgPuck = put(gate, new T.Group(), XBG, FT, ZK);
  bgPuck.add(K.cyl(0.42, 0.34, BGC));
  bgPuck.add(K.at(K.silk('后台', 0.7, 0.7, { ink: WHITE }), 0, 0.352, 0));
  bgPuck.add(K.at(noShadow(plate('等大锁', 1.5, 0.6, GREY)), 0, 0, 1.0));

  // ── 第 0 层的文件：12 格，前两格是现有的两个文件（卡顶印着文件名）；第 8、第 12 格是深色的，前面各插一块牌
  const tray = put(gate, new T.Group(), 0, 0, 0);
  const slotX = (i) => TX + (i - 5.5) * SP, ZFLAG = ZK + TRD / 2 + 0.45, L0FILES = ['000039.ldb', '000036.ldb'];
  frame('tray', tray, TRW, TRD + 0.1, TX, ZK);
  put(tray, K.box(TRW, 0.06, TRD + 0.1, DGREY, 0.05), TX, FT, ZK);
  for (let i = 0; i < 12; i++) {
    const mark = i === 7 || i === 11;
    put(tray, K.box(SP - 0.08, 0.5, TRD, i < 2 ? PAPER : mark ? INK : GREY, 0.03, i < 2 ? {} : { opacity: mark ? 0.6 : 0.45 }), slotX(i), FT + 0.06, ZK);
    if (i < 2) put(tray, K.silk(L0FILES[i], SP - 0.1, TRD - 0.08, { rot: true }), slotX(i), FT + 0.572, ZK);
  }
  const flagX = (i) => slotX(i) + SP / 2 - 0.85;
  put(tray, noShadow(plate('8 个：放慢', 1.7, 0.62, color)), flagX(7), FT, ZFLAG);
  put(tray, noShadow(plate('12 个：停写', 1.7, 0.62, color)), flagX(11), FT, ZFLAG);
  put(tray, noShadow(plate('第 0 层：现有 2 个表文件', VW, VD, PAPER)), GX[1], FT, ZV);

  // ── 内存表：块高 = 已用的内存；块后面一堵矮墙，墙顶 = 上限（放在后面才不挡块上的字）
  function limit(parent, x, y, z) {
    const wz = z - KD / 2 - 0.07 - 0.275;
    put(parent, K.box(TW, HLIM, 0.55, K.shade(color, 1.2), 0.03), x, y, wz);
    put(parent, K.silk('上限 4MB（默认）', TW - 0.1, 0.5, { ink: WHITE }), x, y + HLIM + 0.012, wz);
  }
  const memG = put(gate, new T.Group(), 0, 0, 0);
  frame('tabA', memG, TW + 0.6, KD + 0.6, XA, ZK);
  frame('tabB', gate, TW + 0.6, KD + 0.6, XB, ZK);
  limit(memG, XA, FT, ZK);
  const tabX = put(memG, K.box(TW, 1, KD, PAPER, 0.06), XA, FT, ZK);
  const tabXShow = swap(memG, {
    a: text(['内存表 · 6 条', '已用约 4KB'], TW, KD, INK),
    c: text(['内存表', '已攒到 4MB 多'], TW, KD, INK),
    d: text(['冻结了 · 只读', '等后台刷成文件'], TW, KD, INK),
  }, XA, 0, ZK);
  const memT = put(memG, tag('mem_', GOLD, -0.6, TW), XA, FT, ZF);
  // imm_ 指着的空位：nullptr
  const nullG = put(gate, new T.Group(), XB, FT, ZK);
  nullG.add(K.box(TW, 0.25, KD, GREY, 0.06, { opacity: 0.8 }));
  nullG.add(K.at(text(['nullptr', '没有冻结表'], TW, KD, INK), 0, 0.262, 0));
  nullG.traverse((o) => { if (o.material && o.material.map) o.renderOrder = 2; });   // 字画在半透明块之后，不被它盖淡
  const immT = put(gate, tag('imm_', GOLD, 0.6, TW, { outer: 1 }), XB, FT, ZF);
  // 新的内存表：出现在空块让出来的位置上，紧挨着旧表
  const tabY = put(gate, new T.Group(), XB, FT, ZK);
  limit(tabY, 0, 0, 0);
  tabY.add(K.box(TW, HLOW, KD, PAPER, 0.06));
  tabY.add(K.at(text(['新内存表 · 0 条', '已用约 4KB'], TW, KD, INK), 0, HLOW + 0.012, 0));

  // ── 日志文件和指着它的几个变量
  const logs = put(gate, new T.Group(), 0, 0, 0);
  frame('logA', logs, LW + 0.6, KD + 0.6, XL1, ZK);
  frame('logB', logs, LW + 0.6, KD + 0.6, XL2, ZK);
  frame('lognum', logs, NUMW, VD, XNUM, ZV);
  const log1 = put(logs, K.box(LW, LH, KD, PAPER, 0.05), XL1, FT, ZK);
  const log1Show = swap(logs, { a: text(['000041.log', '当前日志，正在写'], LW, KD, INK), b: text(['000041.log', '已关闭'], LW, KD, INK) }, XL1, FT + LH + 0.012, ZK);
  const log2 = put(logs, new T.Group(), XL2, FT, ZK);
  log2.add(K.box(LW, LH, KD, PAPER, 0.05));
  const log2Show = swap(log2, { a: text(['000047.log', '新建 · 空的'], LW, KD, INK), b: text(['000047.log', '当前日志'], LW, KD, INK) }, 0, LH + 0.012, 0);
  const logfT = put(logs, tag('logfile_', GOLD, -0.72, LW, { len: 1.5, w: 0.62 }), XL1, FT, ZF);
  const logT = put(logs, tag('log_', GOLD, 0.72, LW, { len: 1.5, w: 0.62, outer: 1 }), XL1, FT, ZF);
  const lfileT = put(logs, tag('lfile', GOLD, 0, LW, { len: 1.5, w: 0.62, bare: 1 }), XL2, FT, ZF);   // 局部变量 lfile
  const logNum = swap(logs, { a: noShadow(plate('logfile_number_ = 41', NUMW, VD, GOLD)), b: noShadow(plate('logfile_number_ = 47', NUMW, VD, GOLD)) }, XNUM, FT, ZV);

  // ══ 大锁 mutex_（造型和板上的那把一样，左右镜像：打开时锁梁甩向外侧）。三段都在，第三段挪到后排正中
  const LBW = 1.7, LBH = 0.54, LBD = 0.8, S = 0.94, RC = S / 2, E = 0.03, LIFT = 0.14, SWING = (150 * Math.PI) / 180;
  const lock = put(group, new T.Group(), LKX, FT, LKZ);
  lock.rotation.y = Math.PI / 4;
  const lockBody = K.box(LBW, LBH, LBD, GREY, 0.16, { glow: 0.3 });
  lock.add(lockBody);
  for (const f of [1, -1]) {
    const hole = K.cyl(0.12, 0.03, INK, { edges: false, seg: 20 });
    hole.rotation.x = f * Math.PI / 2;
    lock.add(K.at(hole, 0, 0.35, f * LBD / 2));
    lock.add(K.at(K.box(0.1, 0.22, 0.03, INK, 0.02, { edges: false }), 0, 0.1, f * (LBD / 2 + 0.015)));
  }
  const kk = 0.5523 * RC, yTop = E + RC, V2 = (x, y) => new T.Vector3(x, y, 0), path = new T.CurvePath();
  path.add(new T.LineCurve3(V2(0, -0.4), V2(0, E)));
  path.add(new T.CubicBezierCurve3(V2(0, E), V2(0, E + kk), V2(RC - kk, yTop), V2(RC, yTop)));
  path.add(new T.CubicBezierCurve3(V2(S - RC, yTop), V2(S - RC + kk, yTop), V2(S, E + kk), V2(S, E)));
  path.add(new T.LineCurve3(V2(S, E), V2(S, -0.1)));
  const shackle = put(lock, new T.Group(), -S / 2, LBH, 0);
  shackle.add(K.solid(new T.TubeGeometry(path, 56, 0.11, 12, false), GREY));
  const lockShow = swap(group, {
    A: noShadow(plate('mutex_：A 拿着', 2.6, 0.7, CALL)),
    W: noShadow(plate('mutex_：写线程拿着', 2.6, 0.7, CALL)),
    free: noShadow(plate('mutex_：没人拿', 2.6, 0.7, GREY)),
  }, LBX, FT, LBZ);

  // ══ 第三段的道具，都挂在 tl 底下
  const tl = put(group, new T.Group(), 0, 0, 0);
  put(tl, noShadow(plate('深色格：锁合着时做的事', 3.6, 0.65, color)), -3.9, FT, -4.6);
  put(tl, noShadow(plate('浅色格：锁放开时做的事', 3.6, 0.65, GREY)), -3.9, FT, -3.85);
  // 时间线。e = 拿锁 / 放锁的那一下（灰色窄块），c = 一件事（深 = 锁里，浅 = 锁外）
  const ITEMS = [['e', '拿锁', '1212 行'], ['c', '排到队尾', 1], ['e', '睡下放锁', '1215 行'], ['c', '等前一个', 0], ['e', '醒来拿锁', '1215 行'],
    ['c', '过关卡', 1], ['c', '合并批次', 1], ['c', '填上序号', 1],
    ['e', '放锁', '1235 行'], ['c', '写日志', 0], ['c', '写内存表', 0],
    ['e', '拿锁', '1247 行'], ['c', '记新序号', 1], ['c', '弹出叫醒', 1], ['e', '放锁', '返回时']];
  const EVW = 1.15, CW = 1.35, GAP = 0.07;
  const items = [];
  ITEMS.reduce((x, [kind, a, b]) => {
    const w = kind === 'e' ? EVW : CW, h = kind === 'e' ? 0.42 : b ? 0.3 : 0.12;
    const g = put(tl, kind === 'e' ? plate([a, b], w, CELLD, DGREY, { rot: true, h }) : plate(a, w, CELLD, b ? color : GREY, { rot: true, h }), x + w / 2, FT, ZT);
    items.push({ g, x0: x, x1: x + w, cx: x + w / 2, h });
    return x + w + GAP;
  }, -10.0);
  // 游标：垫在“这一步走过的那几项”底下的橙色台子（那几项跟着抬高一截），前面再加一个箭头
  const CURH = 0.24;
  const cursor = put(tl, noShadow(K.solid(new T.BoxGeometry(1, CURH, CELLD + 0.36), CALL)), 0, FT + CURH / 2, ZT);
  const coneG = new T.ConeGeometry(0.3, 0.55, 4);
  coneG.rotateX(-Math.PI / 2);
  const cone = put(tl, K.solid(coneG, CALL), 0, FT + 0.2, ZT + CELLD / 2 + 0.6);
  // 写队列 writers_：四格，左边是队首。四个圆片：更早的那个写线程（前）、A、B、C；压扁 = 睡着
  put(tl, K.box(4.9, 0.06, 1.5, DGREY, 0.06), 0, FT, ZQ);
  for (let i = 0; i < 4; i++) put(tl, noShadow(K.box(1.02, 0.03, 1.3, GREY, 0.05, { edges: false })), slotQ(i), FT + 0.06, ZQ);
  put(tl, noShadow(plate('writers_ 写队列 · 左边是队首', 4.9, 0.6, PAPER)), 0, FT, ZQ - 1.2);
  const outPlate = put(tl, new T.Group(), 0.5, FT, ZOUT);
  outPlate.add(noShadow(K.box(5.0, 0.06, 1.2, PAPER, 0.06)));
  outPlate.add(K.at(K.silk('已出队', 1.2, 0.7), -1.8, 0.072, 0));
  const doneRings = [1, 2].map((j) => put(tl, noShadow(K.cyl(0.6, 0.05, GOLD)), outX(j), FT + 0.06, ZOUT));
  const PUCKS = ['P', 'A', 'B', 'C'];
  const pucks = ['前', 'A', 'B', 'C'].map((name) => {
    const g = put(tl, new T.Group(), 0, FT + 0.09, ZQ), body = K.cyl(0.42, 1, CALL), top = K.silk(name, 0.66, 0.66, { ink: WHITE });
    g.add(body, top);
    return { g, body, top };
  });
  // 每一步队列里是谁：slot 第几格 / out 出队后排第几个；up 醒着
  const QCFG = [
    { P: { slot: 0, up: 1 } },
    { P: { slot: 0, up: 1 }, A: { slot: 1, up: 1 } },
    { P: { slot: 0, up: 1 }, A: { slot: 1 }, B: { slot: 2 }, C: { slot: 3 } },
    { A: { slot: 0, up: 1 }, B: { slot: 1 }, C: { slot: 2 } },
    { A: { out: 0, up: 1 }, B: { out: 1, up: 1 }, C: { out: 2, up: 1 } },
  ];
  // 这次写入碰到的几样东西
  frame('batch', tl, 3.4, 1.1, XBATCH, ZQ);
  const batchP = put(tl, noShadow(plate(['合并后的批次：3 条', '序号 101 – 103'], 3.4, 1.1, GOLD)), XBATCH, FT, ZQ);
  frame('seq', tl, 2.8, 0.9, XSEQ, ZQ);
  const seqShow = swap(tl, { 100: noShadow(plate('最后序号 = 100', 2.8, 0.9, GOLD)), 103: noShadow(plate('最后序号 = 103', 2.8, 0.9, GOLD)) }, XSEQ, FT, ZQ);
  const wrote = put(tl, new T.Group(), 0, 0, 0);
  frame('log3', wrote, 2.5, KD + 0.2, XLOG3, ZQ);
  wrote.add(K.at(K.box(2.3, LH, KD, PAPER, 0.05), XLOG3, FT, ZQ));
  wrote.add(K.at(text(['000041.log', '多了一条记录'], 2.3, KD, INK), XLOG3, FT + LH + 0.012, ZQ));
  frame('mem3', wrote, 2.5, KD + 0.2, XMEM3, ZQ);
  wrote.add(K.at(K.box(2.3, HLOW, KD, PAPER, 0.06), XMEM3, FT, ZQ));
  wrote.add(K.at(text(['内存表', '6 条 → 9 条'], 2.3, KD, INK), XMEM3, FT + HLOW + 0.012, ZQ));

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   act 1 | 2 | 3   讲的是哪一段（默认 1）：决定地板颜色、横幅、摆哪一套道具、大锁站哪
  //   lock            大锁在谁手里：'A' | 'W'（第二段的那个写线程）| 省略 = 没人拿
  //   hot [名字]       这一步正在读 / 正在改的东西，垫一圈橙边（名字见各处的 frame(...)）
  //  第一、二段：
  //   at 'in' | 0..4 | 5   线程站在入口 / 第几关前 / else 里          out 1   站到 break 出口上
  //   v 1 | 'yes' | 'no'   这一关的墨色结果牌（只在比较的那一步给）
  //   p [名字]         摆出来的道具：'bg' 'tray' 'mem' 'imm' 'hasimm' 'logs' 'sched' 'exit'
  //   full 1          当前内存表攒满了
  //   sw 0..8         换表做到第几步：2 拿到新文件号并建了新日志  3 关了旧日志  4 日志成员改指新日志
  //                   6 imm_ = mem_、has_imm_ 置真  7 mem_ 指向新表  8 后台任务排上了
  //   loop 1          长墙亮起（回到循环开头）
  //  第三段：
  //   cur [起, 止]     时间线游标盖住第几项到第几项（省略 = 不显示游标）
  //   q 0..4          写队列里是谁，见 QCFG          batch 1   合并后的批次那块牌
  //   seq 100 | 103   “最后序号”那块牌               wrote 1   日志和内存表（已经写进去了）
  function pose(s) {
    const act = s.act || 1, sw = s.sw || 0, at = s.at, on = at != null && act !== 3, n = {};
    const gi = !on || at === 'in' ? -1 : at;
    n.ws = on ? 1 : 0;
    [n.wx, n.wz] = gi < 0 ? [XIN, ZL] : s.out ? [XOUT, ZV] : at === 5 ? [XELSE, ZL] : [WALKX(at), ZL];
    for (let k = 0; k < 5; k++) n['b' + k] = k < gi ? 1 : 0;
    n.xh = s.full ? HFULL : HLOW;
    n.mx = sw >= 7 ? XB : XA; n.ix = sw >= 5 ? XA : XB; n.lx = sw >= 4 ? XL2 : XL1;
    n.lk = s.lock ? 1 : 0;
    [n.kx, n.kz, n.bx, n.bz] = act === 3 ? [LK3X, LK3Z, LB3X, LB3Z] : [LKX, LKZ, LBX, LBZ];
    const cur = act === 3 && s.cur, [i0, i1] = cur || [0, 0];
    n.cs = cur ? 1 : 0;
    n.c0 = items[i0].x0; n.c1 = items[i1].x1; n.cc = items[i1].cx;
    items.forEach((it, i) => { n['t' + i] = cur && i >= i0 && i <= i1 ? 1 : 0; });
    const Q = QCFG[s.q || 0];
    PUCKS.forEach((name, j) => {
      const c = act === 3 && Q[name];
      n['ps' + j] = c ? 1 : 0; n['ph' + j] = c && c.up ? 1 : 0;
      [n['px' + j], n['pz' + j]] = !c ? [0, ZQ] : c.out != null ? [outX(c.out), ZOUT] : [slotQ(c.slot), ZQ];
    });
    return { n, d: { act, at, gi, sw, v: s.v, full: !!s.full, p: new Set(s.p || []), hot: new Set(s.hot || []), loop: !!s.loop,
      lock: s.lock || 'free', q: s.q || 0, batch: !!s.batch, seq: s.seq, wrote: !!s.wrote } };
  }
  function apply({ n, d }) {
    const a12 = d.act !== 3, has = (k) => a12 && d.p.has(k);
    K.paint(floor, d.act === 2 ? floor2C : floorC); banner(d.act);
    gate.visible = a12; tl.visible = !a12;
    // 关卡
    walker.position.x = n.wx; walker.position.z = n.wz; vis(walker, n.ws); walkerShow(d.act === 2 ? 'W' : 'A');
    booms.forEach((p, k) => { p.rotation.x = 1.35 * n['b' + k]; });
    counters.forEach((c, k) => {
      const now = d.v && k === d.gi;
      K.paint(c.body, now ? INK : GREY);
      c.show(!now ? 'idle' : k === 2 ? (d.v === 'no' ? 'no' : 'yes') : 'res');
    });
    K.paint(elseBody, d.at === 5 ? CALL2 : GREY); elseShow(d.at === 5 ? 'now' : 'idle');
    K.paint(wallTop, d.loop ? CALL2 : wallC); wallTxt(d.loop ? 'on' : 'off');
    // 道具
    bgP.visible = has('bg'); tray.visible = has('tray'); exitG.visible = has('exit');
    memG.visible = has('mem'); tabX.scale.y = n.xh; tabXShow.g.position.y = FT + n.xh + 0.012;
    tabXShow(d.sw >= 7 ? 'd' : d.full ? 'c' : 'a'); K.paint(tabX, d.sw >= 7 ? GREY : PAPER);
    memT.position.x = n.mx; immT.position.x = n.ix; immT.visible = has('imm');
    nullG.visible = has('imm') && d.sw < 7; tabY.visible = has('mem') && d.sw >= 7;
    hasImm.g.visible = has('hasimm'); hasImm(d.sw >= 6 ? 't' : 'f');
    sched.g.visible = has('sched'); sched(d.sw >= 8 ? 't' : 'f'); bgPuck.visible = has('sched') && d.sw >= 8;
    logs.visible = has('logs'); log2.visible = d.sw >= 2; lfileT.visible = d.sw >= 2 && d.sw <= 4; chip.visible = has('logs') && d.sw >= 1 && d.sw <= 4;
    logfT.position.x = logT.position.x = n.lx;
    log1Show(d.sw >= 3 ? 'b' : 'a'); K.paint(log1, d.sw >= 3 ? GREY : PAPER); log2Show(d.sw >= 4 ? 'b' : 'a'); logNum(d.sw >= 4 ? 'b' : 'a');
    for (const k of Object.keys(frames)) frames[k].visible = d.hot.has(k);
    // 大锁
    lock.position.x = n.kx; lock.position.z = n.kz; lockShow.g.position.x = n.bx; lockShow.g.position.z = n.bz;
    shackle.rotation.y = -SWING * (1 - Math.min(1, n.lk / 0.7));         // 上锁：先甩回再落下；开锁：先抬再甩
    shackle.position.y = LBH + LIFT * (1 - Math.max(0, (n.lk - 0.7) / 0.3));
    K.paint(lockBody, d.lock === 'free' ? GREY : CALL); lockShow(d.lock);
    // 时间线、写队列
    vis(cursor, n.cs); vis(cone, n.cs);
    cursor.position.x = (n.c0 + n.c1) / 2; cursor.scale.x = Math.max(n.cs, 0.001) * (n.c1 - n.c0 + 0.36); cone.position.x = n.cc;
    items.forEach((it, i) => { it.g.position.y = FT + CURH * n['t' + i]; });
    pucks.forEach((p, j) => {
      const h = 0.1 + 0.26 * n['ph' + j];
      p.g.position.x = n['px' + j]; p.g.position.z = n['pz' + j]; vis(p.g, n['ps' + j]);
      p.body.scale.y = h; p.top.position.y = h + 0.012; K.paint(p.body, n['ph' + j] > 0.5 ? CALL : CALL2);
    });
    outPlate.visible = d.q === 4; doneRings.forEach((r) => { r.visible = d.q === 4; });
    batchP.visible = d.batch; seqShow.g.visible = d.seq != null; seqShow(d.seq); wrote.visible = d.wrote;
  }
  // 刚出现的东西直接出现在目的地，消失的东西原地消失，不满场飞
  const MOVERS = { ws: ['wx', 'wz'], cs: ['c0', 'c1', 'cc'] };
  PUCKS.forEach((_, j) => { MOVERS['ps' + j] = ['px' + j, 'pz' + j, 'ph' + j]; });
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, me = ++gen;
    if (!animate || to.d.act !== cur.d.act) { cur = to; return apply(to); }   // 换段不做过渡：整套道具直接换
    for (const s of Object.keys(MOVERS)) for (const a of MOVERS[s]) {
      if (from[s] < 0.02) from[a] = to.n[a];
      else if (to.n[s] < 0.02) to.n[a] = from[a];
    }
    K.tween(480, (t) => {
      if (me !== gen) return;
      const n = {};
      for (const k of Object.keys(to.n)) n[k] = from[k] + (to.n[k] - from[k]) * t;
      cur = { n, d: to.d };
      apply(cur);
    });
  }

  // ── 小步骤。标注的锚点正好落在所说的东西上（页面把编号圆点画在锚点右上方，不会压住它）
  const onWalker = (x, z = ZL) => [x, FT + 0.4, z], onCounter = (k) => [GX[k], FT + CH + 0.02, ZCT];
  const onVal = (x) => [x, FT + 0.09, ZV], onTab = (x, h) => [x, FT + h + 0.02, ZK], onLimit = (x) => [x, FT + HLIM + 0.02, ZK - KD / 2 - 0.345];
  const tipOf = (x, cx, len = 1.4) => [x + cx, FT + 0.08, ZF + len * 0.7];
  const onLog = (x) => [x, FT + LH + 0.02, ZK], onBoom = (k) => [GX[k] + 1.7, FT + 0.9, ZL + LD / 2 + 0.05];
  const onItem = (i) => [items[i].cx, FT + CURH + items[i].h + 0.02, ZT];   // 只用在游标盖住的那几项上
  const onLock = [LKX, FT + LBH + 0.02, LKZ], onLock3 = [LK3X, FT + LBH + 0.02, LK3Z];
  const onPuck = (x, z = ZQ) => [x, FT + 0.3, z];
  // 取景：[x0, z0, x1, z1]。不写就是全貌
  const VIEW = {
    g1: [-10.75, -5.45, -6.5, 4.3], g2: [-8.45, -4.7, -2.0, 3.95], g3: [-3.3, -4.7, 0.7, 4.45], g4: [-2.4, -4.7, 3.7, 4.45],
    g5: [-8.45, -4.7, 7.0, 3.95], logs: [4.9, -4.7, 10.75, 4.55], tabs: [-2.5, -0.5, 3.8, 4.5], sched: [-2.5, -0.5, 6.9, 4.5],
    loop: [-10.75, -5.45, 3.8, 4.5],
    tlL: [-10.3, -5.3, 4.7, 2.7], tlM: [-7.0, -5.3, 6.0, 2.7], tlR: [-2.8, -5.3, 10.75, 2.7], tlEnd: [-2.8, -5.3, 10.75, 4.1],
  };
  const A1 = { act: 1, lock: 'A' }, A2 = { act: 2, lock: 'W', full: 1 }, SW = { ...A2, at: 5 }, A3 = { act: 3 };
  const steps = [
    // ① 这一次：线程 A 写 kiwi
    { title: '写之前，先过一排关卡',
      text: '线程 A 要写 Put("kiwi", "7")。它已经拿到大锁 mutex_、排到了写队列的队首；动手写之前，Write 先调 MakeRoomForWrite 看看“现在能不能写”。这个函数是一个循环，里面一串“如果…否则如果…”，画成后面这一排关卡：每个亭子顶上印着一个条件和它成立时的后果。线程从左往右挨个判断，条件不成立就抬杆走到下一关。',
      code: ['db/db_impl.cc', 1329, 1336],
      state: { ...A1, at: 'in' },
      notes: [
        { at: onWalker(XIN), title: '线程 A', text: '橙色圆片是正在执行这段代码的线程。源码注释写着进这个函数的前提：手里拿着大锁，并且排在写队列队首。' },
        { at: onLock, title: '大锁 mutex_', text: 'DBImpl 里各线程共用的状态靠这一把锁保护。锁梁扣下、锁身涂成橙色，表示此刻在线程 A 手里。' },
        { at: [WX - 7.2, FT + WALLH + 0.06, ZWALL], title: 'while (true)', text: '亭子背后的长墙就是那个循环：哪一关都没有跳出去，就回到第 1 关重新判断。' },
      ] },
    { title: '第 1 关：后台出过错吗',
      view: VIEW.g1,
      text: '第一个判断看 bg_error_。库里有一个后台线程，专门把内存里的数据刷到磁盘、整理磁盘上的文件；它干活时要是失败过，错误就记在这个成员里，之后每次写入都在这一关带着这个错误返回，不再往下写。现在它是 OK，条件不成立，走向下一关。',
      code: ['db/db_impl.cc', 1337, 1340],
      state: { ...A1, at: 0, v: 1, p: ['bg'], hot: ['bg'] },
      notes: [
        { at: onVal(GX[0]), title: 'bg_error_', text: 'DBImpl 的成员，平时是 OK。金色表示“已经记下的值”；底下那圈橙边表示线程 A 这一步正在读它。' },
        { at: onCounter(0), title: '比较的结果', text: '墨色牌子只在比较的这一步出现：左边是看到的值，右边是结论。下一步它就收走，换回“第 1 关”。' },
      ] },
    { title: '第 2 关：第 0 层到 8 个了吗',
      view: VIEW.g2,
      text: '磁盘上的表文件（内存里的数据攒满后刷下去的、不再修改的有序文件）分成 7 层。第 0 层是直接刷下来的，文件之间键范围会重叠；后台线程再把它们往下整理。后台来不及时第 0 层会越积越多，所以这里数一数：到了 8 个，这次写入就先放开锁睡 1 毫秒，把 CPU 让给后台线程，醒来重新拿锁，从第 1 关再判断；同一次写入只这样睡一回。现在是 2 个，条件不成立，下一关。',
      code: ['db/db_impl.cc', 1341, 1352],
      state: { ...A1, at: 1, v: 1, p: ['bg', 'tray'], hot: ['tray'] },
      notes: [
        { at: [slotX(0.5), FT + 0.58, ZK], title: '现有 2 个文件', text: '第 0 层此刻的两个表文件，卡顶印着文件名：000039.ldb 和 000036.ldb。后面半透明的是空位，一共画了 12 格。' },
        { at: [slotX(7), FT + 0.58, ZK], title: '到 8 个：放慢', text: '深色的这一格被占上就算到 8 个。源码注释给的理由：与其撑到上限把一次写入卡住好几秒，不如提前让每次写入各慢 1 毫秒。' },
        { at: onCounter(1), title: '2 对 8', text: '现有 2 个，没到 8 个，不用睡。' },
      ] },
    { title: '第 3 关：有地方，出关',
      view: VIEW.g3,
      text: '第三个判断看内存表：最新写入的数据先放在内存里的一张有序表里，mem_ 指着它。它已用的内存没超过上限（write_buffer_size，默认 4MB）就是还有地方，break 跳出循环，回到 Write 接着写。这张表只有 6 条，已用约 4KB——它的内存是一整块一整块（每块 4KB）要来的，再少也算一块。平常的写入大多在这里出关，后面两关走不到。',
      code: ['db/db_impl.cc', 1353, 1356],
      state: { ...A1, at: 2, out: 1, v: 'yes', p: ['bg', 'tray', 'mem', 'exit'], hot: ['tabA'] },
      notes: [
        { at: onTab(XA, HLOW), title: '已用的内存', text: '这片薄块的高度是已用的内存。高度只是示意：4KB 只有 4MB 的千分之一，按比例就看不见了。金色舌片 mem_ 从谁身上伸出来，mem_ 就指着谁。' },
        { at: onLimit(XA), title: '上限 4MB', text: '薄块后面这堵矮墙的顶是上限。薄块远远低于墙顶：有地方。' },
        { at: onWalker(XOUT, ZV), title: 'break', text: 'A 走上出口：循环结束，函数返回“一切正常”，Write 往下写日志、写内存表。' },
      ] },
    // ② 很久以后：内存表攒满的那一次
    { title: '很久以后：内存表攒满了',
      text: '换一个时间点。写 kiwi 那次早就结束了；又过了很久、写进了很多数据，现在是另一次写入走到这排关卡前（另一个线程，圆片上写着“写”）。不同的是内存表：已用的内存攒到了 4MB 多。像 kiwi 这样的小记录，要十几万条才攒得到。地板换了颜色，左下角的横幅换了字，表示时间变了。',
      code: ['db/db_impl.cc', 1331, 1336],
      state: { ...A2, at: 'in', p: ['mem'] },
      notes: [
        { at: [BANX, FT + 0.1, ZBAN], title: '换了时间', text: '横幅上写着现在讲的是哪一次。这个场景一共三段：① 写 kiwi 这次过关，② 很久以后换表，③ 回到写 kiwi 那次看锁。' },
        { at: onTab(XA, HFULL), title: '攒满的内存表', text: '薄块长高了，顶过了后面那堵墙（上限 4MB）。' },
        { at: onWalker(XIN), title: '另一次写入', text: '同样是拿着大锁、排在队首，才走到这里。' },
      ] },
    { title: '第 3 关：这次没地方',
      view: VIEW.g3,
      text: '前两关和上一次一样：没出过错；第 0 层还是 2 个。到第 3 关，“已用的内存不超过 4MB”不成立，这次不能 break，只能接着往下判断。',
      code: ['db/db_impl.cc', 1353, 1354],
      state: { ...A2, at: 2, v: 'no', p: ['mem'], hot: ['tabA'] },
      notes: [
        { at: onTab(XA, HFULL), title: '高过了墙顶', text: '已用的内存超过了上限。攒满的表不再往里写，要换一张新的。' },
        { at: onCounter(2), title: '条件不成立', text: '这一条是“有地方就 break”。没地方，落到下一个“否则如果”。' },
        { at: onBoom(1), title: '走过的关', text: '抬起的栏杆表示这一圈里那一关的条件不成立，已经走过去了。' },
      ] },
    { title: '第 4 关：冻结表还在吗',
      view: VIEW.g4,
      text: '内存表攒满后先被“冻结”：不再改，等后台线程把它写成表文件，这期间由另一个指针 imm_ 指着。DBImpl 手里最多同时拿着两张表：一张在写，一张在刷。如果 imm_ 不是空指针，说明上一张还没刷完，不能再冻结一张，线程就在 background_work_finished_signal_ 这个条件变量上睡下（睡的时候大锁是放开的）；后台线程刷完会叫醒所有等着的线程，醒来从第 1 关重新判断。现在 imm_ 是空指针，条件不成立，往下。',
      code: ['db/db_impl.cc', 1357, 1361],
      state: { ...A2, at: 3, v: 1, p: ['mem', 'imm', 'hasimm'], hot: ['tabB'] },
      notes: [
        { at: onTab(XB, 0.25), title: 'imm_ 是空的', text: '半透明的空块表示空指针：此刻没有冻结的表，上一张早就刷完了。' },
        { at: tipOf(XB, 0.6), title: 'imm_', text: '另一个指针成员。它指着谁，谁就是那张“冻结了、等着刷盘”的表。' },
        { at: onVal(GX[3]), title: 'has_imm_', text: '“imm_ 有没有东西”的一份副本，现在是 false。后面换表时会看到它变。' },
      ] },
    { title: '第 5 关：第 0 层到 12 个了吗',
      view: VIEW.g5,
      text: '再数一次第 0 层的文件，这回的线是 12 个：到了就不让写，线程同样睡下，等后台线程把文件整理掉再来。源码这里只写了“文件太多，等”。理由可以从第 0 层的性质推出来：那里的文件键范围互相重叠，读一个键时可能要挨个翻，不能让它一直涨。现在还是 2 个，条件不成立。五个条件都没成立，落到最后的 else。',
      code: ['db/db_impl.cc', 1362, 1365],
      state: { ...A2, at: 4, v: 1, p: ['mem', 'imm', 'hasimm', 'tray'], hot: ['tray'] },
      notes: [
        { at: [slotX(11), FT + 0.58, ZK], title: '到 12 个：停写', text: '8 个是放慢，12 个是停下。两道关数的是同一排文件，线不一样。' },
        { at: onCounter(4), title: '2 对 12', text: '没到，不用等。' },
      ] },
    { title: '换表：新文件号，新日志',
      view: VIEW.logs,
      text: '最后一个分支就是换表：开一个新日志，冻结旧表，换上一张空表；这几步都拿着大锁做，中间不放。先向 VersionSet（管着“每一层有哪些文件”那张清单的模块）要一个新的文件号。日志、表文件、账本（MANIFEST，把清单每次变化记下来的文件）共用同一串只增不减的编号：当前日志是 41，42 到 46 之前已经发出去过，这次轮到 47。然后用这个号在磁盘上新建日志文件 000047.log，局部变量 lfile 指着它。要是文件建不出来，就把 47 还回去，带着错误 break——到这一步为止 DBImpl 的成员一个都没改。',
      code: ['db/db_impl.cc', 1366, 1376],
      state: { ...SW, sw: 2, p: ['mem', 'imm', 'hasimm', 'logs'], hot: ['chip', 'logB'] },
      notes: [
        { at: [XCHIP, FT + 0.14, ZL], title: 'new_log_number', text: '局部变量，摆在线程脚边的车道上：它只属于这一次调用，换完日志就收走。' },
        { at: onLog(XL2), title: '新日志文件', text: '刚建好，空的。文件名就是刚要来的那个号。lfile 是指着它的局部指针。' },
        { at: tipOf(XL1, -0.72, 1.5), title: '成员还指着旧的', text: 'logfile_（文件对象）和 log_（往文件里写记录的对象）仍指着 000041.log。先建好新的，确认成功，才去动旧的。' },
      ] },
    { title: '关掉旧日志',
      view: VIEW.logs,
      text: '新日志有了，再收拾旧的：删掉写日志的对象 log_，把文件关上，删掉文件对象 logfile_。关文件要是出错，最后写进去的数据可能没落稳，就记成后台错误，以后的写入都会被第 1 关拦下。磁盘上的 000041.log 并没有删：那张攒满的表里的数据还要靠它保底，等表刷成文件之后才删。',
      code: ['db/db_impl.cc', 1378, 1391],
      state: { ...SW, sw: 3, p: ['mem', 'imm', 'hasimm', 'logs'], hot: ['logA'] },
      notes: [
        { at: onLog(XL1), title: '关上了，没删', text: '变灰表示不会再往里写。文件还在磁盘上，掉电重启时靠它把那张表的数据找回来。' },
        { at: tipOf(XL1, 0.72, 1.5), title: '两根指针悬着', text: '它们指的对象刚被删掉，下一步马上改。这一瞬间没有别人用它们：写日志的只有队首这个线程自己。' },
      ] },
    { title: '日志换成新的',
      view: VIEW.logs,
      text: '三个赋值：logfile_ 指向新文件；logfile_number_ 记下 47；再给新文件配一个新的写日志对象，交给 log_。从这一刻起，后面的写入都追加到 000047.log。局部变量用完了，下一步就从画面上收走。',
      code: ['db/db_impl.cc', 1393, 1395],
      state: { ...SW, sw: 4, p: ['mem', 'imm', 'hasimm', 'logs'], hot: ['logB', 'lognum'] },
      notes: [
        { at: tipOf(XL2, -0.72, 1.5), title: '两根指针换了', text: 'logfile_ 和 log_ 的套环从 000041.log 移到了 000047.log，和 lfile 指着同一个文件。' },
        { at: onVal(XNUM), title: '41 变成 47', text: '当前日志的文件号。冻结表刷完时会把这个号记进账本：比它小的日志都可以删了。' },
      ] },
    { title: '冻结：imm_ = mem_',
      view: VIEW.tabs,
      text: '把攒满的那张表交给 imm_：表本身一个字节都没动，只是多了一个指针指着它，此刻 mem_ 和 imm_ 指着同一张表。紧接着把 has_imm_ 置为真。它是原子变量，不拿锁也能读：后台线程整理文件时不拿大锁，没法直接看 imm_，就在干活的间隙瞄一眼 has_imm_，为真就先放下手里的活，去刷这张冻结的表。',
      code: ['db/db_impl.cc', 1396, 1397],
      state: { ...SW, sw: 6, p: ['mem', 'imm', 'hasimm', 'logs'], hot: ['tabA', 'hasimm'] },
      notes: [
        { at: tipOf(XA, 0.6), title: 'imm_ 换了指向', text: '套环从空块移到了这张表上，和 mem_ 里外两圈。' },
        { at: onTab(XB, 0.25), title: '原来指着这里', text: '空指针。现在没有指针指着它了，下一步这块空位就收走。' },
        { at: onVal(GX[3]), title: '变成 true', text: 'has_imm_ 跟着 imm_ 一起改，专门给不拿锁的后台线程看。' },
      ] },
    { title: 'mem_ 换成一张新表',
      view: VIEW.tabs,
      text: '新建一张空的内存表，mem_ 改成指着它（下一行的 Ref 是给新表记一个引用）。旧表从此只剩 imm_ 指着：没有线程再往里写，只能读，等着刷盘。顺手把 force 置成假：这个参数只有在“不管满没满都要换表”的调用里才为真（平常的写入传进来就是假），不改回来的话下一圈第 3 关不会放行。',
      code: ['db/db_impl.cc', 1398, 1400],
      state: { ...SW, sw: 7, p: ['mem', 'imm', 'hasimm', 'logs'], hot: ['tabB'] },
      notes: [
        { at: tipOf(XB, -0.6), title: 'mem_ 换了指向', text: '套环从旧表移到新表。往后的写入都进这张新表。' },
        { at: onTab(XB, HLOW), title: '新的内存表', text: '就建在旧表旁边。空表也占约 4KB：建表时先要来一整块内存。' },
        { at: onTab(XA, HFULL), title: '冻结了', text: '变灰：只读。它没有被拷贝，也没有被搬动，只是换了个指针指着。' },
      ] },
    { title: '给后台派活',
      view: VIEW.sched,
      text: 'MaybeScheduleCompaction 也是一串判断：已经排过了？正在关库？出过错？没活可干？都不是（imm_ 不为空就是有活），于是把“已排上”记为真，把任务交给 Env（库用到线程、文件这些系统功能时经过的那层接口）的后台队列。写线程不等刷盘，马上回头。后台线程接到活要先拿大锁，而锁还在写线程手里，它得等。之后的事——把冻结的表写成表文件、把 imm_ 改回空指针、删掉旧日志、叫醒等在第 4 关的线程——在“内存表写满了”那条流程里演。',
      code: ['db/db_impl.cc', 670, 682],
      state: { ...SW, sw: 8, p: ['mem', 'imm', 'hasimm', 'logs', 'sched'], hot: ['sched'] },
      notes: [
        { at: onVal(GX[4]), title: '已排上', text: '对应成员 background_compaction_scheduled_。有它在，同一时间只排一个后台任务。' },
        { at: [XBG, FT + 0.4, ZK], title: '后台线程', text: '蓝色圆片。它开工的第一件事是拿大锁，现在只能等着。' },
        { at: tipOf(XA, 0.6), title: '要刷的就是它', text: 'imm_ 指着的这张表，会被写成表文件 000048.ldb。' },
      ] },
    { title: '再转一圈：这次有地方',
      view: VIEW.loop,
      text: 'else 分支正常走完没有 break（只有新日志建不出来才 break），循环回到开头，把每一关重新判断一遍：没出过错；第 0 层 2 个；到第 3 关，mem_ 现在指着刚建的空表，已用约 4KB，有地方，break。所以“换表”不是直接返回，而是改完状态以后重新过一遍关卡。这次写入会写进新日志 000047.log 和新的内存表。',
      code: ['db/db_impl.cc', 1353, 1356],
      state: { ...A2, at: 2, out: 1, v: 'yes', sw: 8, loop: 1, p: ['mem', 'imm', 'hasimm', 'logs', 'sched', 'exit'], hot: ['tabB'] },
      notes: [
        { at: [WX - 7.2, FT + WALLH + 0.06, ZWALL], title: '回到循环开头', text: '长墙亮起：睡完、等完、换完表，都是从第 1 关重新来。' },
        { at: onTab(XB, HLOW), title: '这次看的是新表', text: '同一个判断，mem_ 指的表换了，结果就不一样了。' },
        { at: onWalker(XOUT, ZV), title: '出关', text: '返回 Write，接着写。' },
      ] },
    // ③ 回到 A 写 kiwi 那一次：看大锁
    { title: '回到写 kiwi 那一次：看锁',
      text: '时间拨回去：还是线程 A 写 kiwi 的那一次，从它刚进 DBImpl::Write 讲起，这一段只看大锁。关卡收起来了，换成中间这条时间线：从左到右是 A 这次写入依次做的事。深色的格子是锁合着的时候做的，浅色的格子是锁放开的时候做的，灰色的窄块是拿锁、放锁的那一下。此刻 A 还没进来：写队列里有一个更早的写线程排在队首，它正放开了锁在写日志，所以大锁没人拿。',
      code: ['db/db_impl.cc', 1206, 1210],
      state: { ...A3, q: 0 },
      notes: [
        { at: [items[7].cx, FT + 0.32, ZT], title: '时间线', text: 'A 的一次写入，从左到右。数一下：深色三段、浅色两段，被六个灰色窄块隔开。' },
        { at: onPuck(slotQ(0)), title: '更早的写线程', text: '排在队首，正在写日志。写日志时大锁是放开的，后来的线程才排得进队列。' },
        { at: onLock3, title: '此刻没人拿', text: '锁梁抬起、锁身是灰的。大锁挪到了后排正中，后面每一步都看它。' },
      ] },
    { title: '拿锁，排到队尾',
      view: VIEW.tlL,
      text: 'A 进了 Write，先拿大锁。MutexLock 是一个局部对象：造出来的时候拿锁，销毁的时候放锁。拿到了锁，才把代表自己的那个 Writer 排到写队列 writers_ 的队尾——队列是各线程共用的，改它要拿着锁。',
      code: ['db/db_impl.cc', 1212, 1213],
      state: { ...A3, cur: [0, 1], q: 1, lock: 'A' },
      notes: [
        { at: onItem(0), title: '拿锁', text: '时间线上第一个灰色窄块。橙色台子垫起来的，是这一步走过的那几项。' },
        { at: onPuck(slotQ(1)), title: 'A 排在第二个', text: '前面还有那个更早的写线程。' },
        { at: onLock3, title: '锁在 A 手里', text: '锁梁扣下，锁身变橙色。' },
      ] },
    { title: '不是队首：睡下，锁放开',
      view: VIEW.tlL,
      text: 'A 不是队首，于是在自己的条件变量上睡下。Wait 在睡着的同时放开大锁，所以“等前一个”这一格是浅色的。锁放开了，别的线程才进得来：B、C 随后也是拿锁、排队、睡下、放锁；前一个线程写完日志，也才能把锁拿回去做收尾。',
      code: ['db/db_impl.cc', 1214, 1216],
      state: { ...A3, cur: [2, 3], q: 2 },
      notes: [
        { at: onLock3, title: '临时放开', text: '代码里这里没有单独的放锁语句：是 cv.Wait() 在睡下时替它放开，醒来时替它拿回。' },
        { at: onPuck(slotQ(1), ZQ), title: '压扁 = 睡着', text: 'A、B、C 都睡在各自的条件变量上，只有队首那个醒着干活。' },
      ] },
    { title: '被叫醒：拿回锁，成了队首',
      view: VIEW.tlL,
      text: '前一个线程写完了：它拿锁，把自己弹出队列，叫醒新的队首 A，然后返回、放锁。A 从 Wait 里出来时先把大锁拿回来，再回到 while 重查一遍：没有别人替它写完（done 还是假），而它已经是队首，于是往下走。',
      code: ['db/db_impl.cc', 1214, 1219],
      state: { ...A3, cur: [4, 4], q: 3, lock: 'A' },
      notes: [
        { at: onItem(4), title: '醒来拿锁', text: '还是 1215 行那个 Wait：它返回之前先把锁拿回来。' },
        { at: onPuck(slotQ(0)), title: 'A 到了队首', text: '前一个已经出队，A 站起来了；B、C 还睡着。' },
        { at: onLock3, title: '又在 A 手里', text: '这是 A 第二次拿到锁。' },
      ] },
    { title: '锁里做三件事',
      view: VIEW.tlM,
      text: '锁合着，A 接连做三件事。过关卡：就是前两段演的那一排（过关时要是得睡 1 毫秒或者等后台，锁会在里面临时放开，出来时又是合着的）。合并批次：把排在后面的 B、C 要写的也并进来，三条一起写。填序号：序号是每条写入领到的先后编号，此刻全库最后一个是 100，所以这一批从 101 起，kiwi / fig / lime 是 101 / 102 / 103。后两件在“写队列”零件里细演。这三件事读写的都是各线程共用的状态，所以拿着锁做。',
      code: ['db/db_impl.cc', 1221, 1228],
      state: { ...A3, cur: [5, 7], q: 3, lock: 'A', batch: 1, seq: 100, hot: ['batch'] },
      notes: [
        { at: onItem(5), title: '过关卡', text: '第 ①、② 段讲的全部内容，都发生在时间线的这一格里。' },
        { at: [XBATCH, FT + 0.1, ZQ], title: '合并后的批次', text: '三条记录，起始序号 101。它还只在内存里，没写进日志。' },
        { at: [XSEQ, FT + 0.1, ZQ], title: '最后序号 100', text: '全库已经用到的最后一个序号。A 只是读了它，这时还没改。' },
      ] },
    { title: '放开锁：写日志，写内存表',
      view: VIEW.tlR,
      text: 'A 放开大锁，把合并后的批次作为一条记录追加到日志 000041.log（队首 A 没要求 sync，所以不等落盘），再把三条记录插进内存表。这两件事分别在“日志”和“内存表”零件里细演。敢放开锁，是因为这两样东西此刻只有队首 A 在写：别的写线程都排在队列里睡着，等 A 叫醒；换日志、换内存表也只在队首线程过关卡时发生。锁一放开，别的线程就能拿到它，去读数据，或者进来排队。',
      code: ['db/db_impl.cc', 1230, 1246],
      state: { ...A3, cur: [8, 10], q: 3, seq: 100, wrote: 1, hot: ['log3', 'mem3'] },
      notes: [
        { at: onLock3, title: '锁放开了', text: '灰色，锁梁抬起甩开。写日志、写内存表比锁里那几件事慢得多（要求 sync 时还要等磁盘）；要是拿着锁写，这段时间别的线程连读都开不了头。' },
        { at: [XLOG3, FT + LH + 0.02, ZQ], title: '只有 A 在写', text: '垫着橙边的两样是 A 正在写的。别的线程想写日志或内存表，都得先排到队首。' },
        { at: [XMEM3, FT + HLOW + 0.02, ZQ], title: '读的线程不受影响', text: '内存表允许一个线程写、别的线程同时读，读的一方不用锁。表里从 6 条变成 9 条。' },
      ] },
    { title: '再拿锁：记下新序号',
      view: VIEW.tlR,
      text: '写完重新拿锁，接下来改的又是共用的状态：把全库的“最后序号”从 100 改成 103。读的线程靠这个数决定能看到哪些记录，所以要等三条都写进内存表以后才改——改完这一下，kiwi、fig、lime 才对别的线程可见。',
      code: ['db/db_impl.cc', 1247, 1257],
      state: { ...A3, cur: [11, 12], q: 3, lock: 'A', seq: 103, wrote: 1, hot: ['seq'] },
      notes: [
        { at: onItem(11), title: '第三次拿锁', text: '要是这时别的线程正拿着锁（比如读之前要记下此刻的序号），A 就在这里等一下。' },
        { at: [XSEQ, FT + 0.1, ZQ], title: '100 变成 103', text: '这个数记在 VersionSet 里。改之前，别的线程读到的还是 100，看不见序号 101–103 的三条。' },
      ] },
    { title: '弹出队列，叫醒 B、C',
      view: VIEW.tlEnd,
      text: '还在锁里：把 A、B、C 依次从写队列弹出来。A 是自己，不用管；B 和 C 的活已经被 A 一起干完了，替它们记上结果、把 done 置为真，再叫醒它们。队列里要是还有别人，再叫醒新的队首（这里已经空了）。被叫醒的线程要重新拿到大锁才能往下走，所以 B、C 还得等 A 放锁。',
      code: ['db/db_impl.cc', 1260, 1274],
      state: { ...A3, cur: [13, 13], q: 4, lock: 'A', seq: 103, wrote: 1 },
      notes: [
        { at: onPuck(outX(1), ZOUT), title: 'B、C 被叫醒', text: '脚下的金圈表示 done 已经置真。它们醒来一看活干完了，直接返回，一个字节也没写。' },
        { at: [0, FT + 0.1, ZQ], title: '队列空了', text: '写队列也归大锁管：弹出、改 done、叫醒，都是拿着锁做的。' },
      ] },
    { title: '返回时自动放锁',
      view: VIEW.tlEnd,
      text: 'Write 返回。开头那个 MutexLock 是局部对象，函数一结束就被销毁，销毁时自动放锁，所以代码里看不到最后这次放锁。整次写入里，锁合着的时候平常只做内存里的快活：改几个指针和数、把排队的批次抄到一起（换表那一次例外：建新日志文件是在锁里做的）；写日志、写内存表这两件慢事，都在中间放开的那一段。',
      code: ['db/db_impl.cc', 1276, 1277],
      state: { ...A3, cur: [14, 14], q: 4, seq: 103, wrote: 1 },
      notes: [
        { at: onItem(14), title: '放锁', text: '等着这把锁的线程（刚被叫醒的 B、C，后台线程，要读的线程）现在可以拿到它了。' },
        { at: onLock3, title: '锁空出来了', text: '代码里明写的拿锁、放锁各两回；加上排队睡下时临时放开的那一次，这个例子里它一共合上三回、放开三回。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.6,
    title: '写之前的关卡和那把大锁',
    intro: '这是一次写入（Put）中间的一段：你的代码调 Put，DBImpl::Write 先让线程在写队列里排队；排到队首以后、动手写日志和内存表之前，要先过这里的一排关卡，过完才把数据交给日志和内存表。分三段看：① 线程 A 写 kiwi 这一次怎么过关；② 很久以后内存表攒满的那一次怎么换表；③ 回到写 kiwi 那一次，看大锁什么时候合上、什么时候放开。颜色：橙色圆片是调用方线程，橙色边框是这一步正在读或正在改的东西；金色是已经记下的值；墨色牌子是一次比较的结果；半透明是空位或空指针；蓝色圆片是后台线程。',
    steps, set,
  };
}
