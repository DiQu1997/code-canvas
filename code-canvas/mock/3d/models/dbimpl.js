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
//
// 部件 → 源码
//   后面一排亭子      MakeRoomForWrite 里那串 if / else if，一个亭子一个条件；亭顶两行 = 条件 + 成立了会怎样   db/db_impl.cc:1337-1366
//   最右边的宽亭子    最后的 else：换表                                                             db/db_impl.cc:1366-1402
//   亭子前的窄台      这一圈里这一关的判断结果（橙 = 正在判断，纸白 = 这一圈已判断过，灰 = 还没轮到）
//   亭子背后的长墙    while (true)：没有 break 就回到第一关重新判断                                   db/db_impl.cc:1336
//   橙色圆片 A        正在执行的线程（进函数的前提：拿着大锁、排在队首）                              db/db_impl.cc:1329-1330
//   栏杆              抬起 = 这一圈里这个条件不成立，已经走过去
//   金色牌子 / 舌片   DBImpl 的成员：bg_error_、has_imm_、logfile_number_、mem_、imm_、logfile_、log_   db/db_impl.h:177-182, 203
//   蓝色牌子          background_compaction_scheduled_（后台线程的活排上了没有）                     db/db_impl.h:196
//   橙色牌子 / 舌片   else 分支里的局部变量 new_log_number、lfile                                    db/db_impl.cc:1369-1370
//   一排竖卡          第 0 层的文件数 versions_->NumLevelFiles(0)，12 格；两块黑牌子 = 第 8、第 12 个  db/dbformat.h:31, 34
//   薄块 + 背板       内存表：块的高度 = ApproximateMemoryUsage()，背板顶 = write_buffer_size（4MB）  include/leveldb/options.h:83
//                    （高度只是示意，没有按比例：4KB 对 4MB 是千分之一）
//   半透明的空块      nullptr：imm_ 没有指着任何表
//   扁块              日志文件 000041.log / 000047.log
//   大挂锁            mutex_；合上 + 橙色 = 线程 A 拿着                                             db/db_impl.h:174
//   最前面一条带子    DBImpl::Write 的时间线：浅橙 = 锁合着的段，灰 = 锁放开的段，黑块 = 拿锁 / 放锁    db/db_impl.cc:1212, 1235, 1247, 1277
//   橙色台子 + 箭头   游标：这一步走到时间线的哪几项（那几项被台子垫高一截）
//
// 数据：规程里的全局示例数据。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const T = K.THREE, group = new T.Group();
  const color = opts.color, CALL = opts.threads.caller, BGC = opts.threads.bg, INK = K.INK;
  const PAPER = '#fffaf0', GOLD = '#e0b34a', GREY = '#ced4da', DGREY = '#868e96';
  const CALL2 = K.shade(CALL, 1.6), laneC = K.shade(color, 1.55), wallC = K.shade(color, 0.7);

  // 尺寸。从后往前（z 从小到大）：长墙、亭子、窄台、车道、一排牌子、一排实物（带舌片）、时间线
  const W = 21.4, D = 10.9, FT = 0.12;
  const GX = [-8.45, -5.45, -2.45, 0.55, 3.55], GW = 2.7;   // 五道关卡的 x、亭子宽
  const EX = 7.6, EW = 4.9;                                 // else 亭子
  const ZWALL = -4.975, WALLD = 0.65, WALLH = 1.0;
  const ZB = -3.9, BD = 1.5, BH = 0.85;                     // 亭子
  const ZCT = -2.825, CD = 0.65, CH = 0.4;                  // 窄台
  const ZL = -1.9, LD = 1.0;                                // 车道
  const ZV = -0.92, VD = 0.75;                              // 牌子那一排
  const ZK = 0.6, KD = 1.1, ZF = ZK + KD / 2;               // 实物那一排，和它们的正面
  const TW = 2.4, HLOW = 0.12, HFULL = 0.56, HLIM = 0.44;     // 内存表：宽，几乎空 / 写满时的高，上限（背板顶）
  const XL1 = 6.25, XL2 = 8.55, LW = 2.0, LH = 0.3;         // 两个日志文件
  const TX = -6.95, TRW = 5.6, SP = 0.46;                   // 第 0 层的文件格：中心、总宽、一格的宽
  const ZC = 3.85, CELLD = 1.8;                             // 时间线
  const WALKX = (k) => GX[k] - 0.5, XELSE = 5.75, XOUT = GX[2] - 0.95;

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
    const m = {};
    for (const k of Object.keys(variants)) m[k] = put(parent, variants[k], x, y, z);
    return (key) => { for (const k of Object.keys(m)) m[k].visible = k === key; };
  }
  // 指针变量：垫在实物脚下的一圈套环 + 从正面伸出来的舌片，印着变量名。原点 = 实物正面底边的中点。
  // 实物都很矮，所以套环做成垫在底下的一圈边；outer 的那个大一圈、矮一点，两个变量指着同一个实物时是里外两圈
  function tag(name, col, cx, bw, o = {}) {
    const g = new T.Group(), w = 0.7, len = o.len ?? 1.4, grow = o.outer ? 0.52 : 0.26, h = o.outer ? 0.045 : 0.06;
    g.add(K.at(K.box(bw + grow, h, KD + grow, col, 0.1), 0, 0, -KD / 2));
    g.add(K.at(K.box(w, 0.07, len, col, 0.05), cx, 0, len / 2));
    g.add(K.at(K.silk(name, w - 0.04, len - 0.1, { rot: true, ink: K.inkOn(col) }), cx, 0.082, len / 2));
    return noShadow(g);
  }
  // “线程 A 正在看 / 正在写这个”：垫在东西底下的一圈橙边
  const frame = (w, d, x, z) => put(group, noShadow(K.box(w + 0.3, 0.03, d + 0.3, CALL, 0.1, { edges: false })), x, FT, z);

  // ── 地板、车道
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  put(group, noShadow(K.box(20.1, 0.04, LD, laneC, 0.05)), 0.05, FT, ZL);

  // ── 长墙：while (true)
  const WX = (GX[0] - GW / 2 + EX + EW / 2) / 2, WLEN = EX + EW / 2 - (GX[0] - GW / 2);
  put(group, K.box(WLEN, WALLH, WALLD, wallC, 0.05), WX, FT, ZWALL);
  const wallTop = put(group, noShadow(K.box(WLEN - 0.1, 0.04, WALLD - 0.1, wallC, 0.04, { edges: false })), WX, FT + WALLH, ZWALL);
  const WALLTXT = '←  哪一关都没 break，就回到第 1 关重新判断  ·  while (true)';
  const wallTxt = swap(group, {
    off: K.silk(WALLTXT, 12.5, WALLD - 0.1, { ink: '#ffffff' }),
    on: K.silk(WALLTXT, 12.5, WALLD - 0.1, { ink: INK }),
  }, WX, FT + WALLH + 0.052, ZWALL);

  // ── 五道关卡：亭子（条件 + 成立了会怎样）、窄台（判断结果）、栏杆
  const GATES = [
    ['后台出过错吗', '出过 → 报错返回', '没出错 → 下一关'],
    ['第 0 层到 8 个吗', '到了 → 睡 1 毫秒', '2 < 8 → 下一关'],
    ['内存表有地方吗', '≤ 4MB → break', '没地方 → 下一关'],
    ['冻结表还在吗', '在 → 等它刷完', '是空的 → 下一关'],
    ['第 0 层到 12 个吗', '到了 → 停下等', '2 < 12 → 下一关'],
  ];
  const counters = GATES.map(([q, rule, res], k) => {
    put(group, K.box(GW, BH, BD, color, 0.06), GX[k], FT, ZB);
    put(group, text([q, rule], GW, BD, '#ffffff'), GX[k], FT + BH + 0.012, ZB);
    const body = put(group, K.box(GW, CH, CD, GREY, 0.05), GX[k], FT, ZCT);
    const v = { idle: text('第 ' + (k + 1) + ' 关', GW, CD, INK), res: text(res, GW, CD, INK) };
    if (k === 2) v.yes = text('有地方 → break', GW, CD, INK);
    return { body, show: swap(group, v, GX[k], FT + CH + 0.012, ZCT) };
  });
  // else：换表
  put(group, K.box(EW, BH, BD, K.shade(color, 1.25), 0.06), EX, FT, ZB);
  put(group, text(['前面都不成立：换表', '开新日志 · 冻结旧表 · 换新表'], EW, BD, '#ffffff'), EX, FT + BH + 0.012, ZB);
  const elseBody = put(group, K.box(EW, CH, CD, GREY, 0.05), EX, FT, ZCT);
  const elseShow = swap(group, { idle: text('最后的 else', EW, CD, INK), now: text('正在换表', EW, CD, INK) }, EX, FT + CH + 0.012, ZCT);
  // 栏杆：立柱在车道前沿（抬起来不挡后面窄台上的字），横杆横在车道上；抬起 = 已经走过去
  const booms = GX.map((x) => {
    put(group, K.box(0.14, 0.56, 0.14, INK, 0.03), x + 1.5, FT, ZL + LD / 2 + 0.05);
    const pivot = put(group, new T.Group(), x + 1.5, FT + 0.48, ZL + LD / 2 + 0.05);
    put(pivot, K.box(0.1, 0.1, LD + 0.05, PAPER, 0.03), 0, -0.05, -(LD + 0.05) / 2);
    return pivot;
  });

  // ── 线程 A（在关卡前走的那个圆片）、break 出口、else 里的局部变量
  const walker = put(group, new T.Group(), 0, FT + 0.04, ZL);
  walker.add(K.cyl(0.36, 0.3, CALL));
  walker.add(K.at(K.silk('A', 0.56, 0.56, { ink: '#ffffff' }), 0, 0.312, 0));
  put(group, noShadow(K.box(GW, 0.08, VD, INK, 0.05)), GX[2], FT, ZV);
  put(group, K.silk('break 出口', 1.75, VD - 0.1, { ink: '#ffffff' }), GX[2] + 0.4, FT + 0.092, ZV);
  const chip = put(group, noShadow(plate('new_log_number = 47', 3.7, 0.84, CALL2)), 8.2, FT + 0.04, ZL);

  // ── 牌子那一排：每道关卡要看的值，和换表时会改的几个成员
  const fBg = frame(GW, VD, GX[0], ZV), fL0a = frame(GW, VD, GX[1], ZV), fL0b = frame(TRW, KD + 0.1, TX, ZK);
  put(group, noShadow(plate('bg_error_ = OK', GW, VD, GOLD)), GX[0], FT, ZV);
  put(group, noShadow(plate('第 0 层 · 现有 2 个', GW, VD, PAPER)), GX[1], FT, ZV);
  const hasImm = swap(group, { f: noShadow(plate('has_imm_ = false', GW, VD, GREY)), t: noShadow(plate('has_imm_ = true', GW, VD, GOLD)) }, GX[3], FT, ZV);
  const sched = swap(group, { f: noShadow(plate('后台刷盘：没排', GW, VD, GREY)), t: noShadow(plate('后台刷盘：已排上', GW, VD, BGC)) }, GX[4], FT, ZV);
  const XNUM = (XL1 + XL2) / 2, NUMW = 4.3;
  const logNum = swap(group, { a: noShadow(plate('logfile_number_ = 41', NUMW, VD, GOLD)), b: noShadow(plate('logfile_number_ = 47', NUMW, VD, GOLD)) }, XNUM, FT, ZV);

  // ── 第 0 层的文件：12 格，前两格有文件；第 8、第 12 格前面各插一块牌子
  const slotX = (i) => TX + (i - 5.5) * SP, ZFLAG = ZF + 0.42;
  put(group, K.box(TRW, 0.06, KD + 0.1, DGREY, 0.05), TX, FT, ZK);
  for (let i = 0; i < 12; i++) {
    const mark = i === 7 || i === 11;
    put(group, K.box(SP - 0.12, 0.45, 1.0, i < 2 ? PAPER : mark ? INK : GREY, 0.03, i < 2 ? {} : { opacity: mark ? 0.6 : 0.45 }), slotX(i), FT + 0.06, ZK);
  }
  const flagX = (i) => slotX(i) + SP / 2 - 0.8;
  put(group, noShadow(plate('8 · 放慢', 1.6, 0.62, INK)), flagX(7), FT, ZFLAG);
  put(group, noShadow(plate('12 · 停写', 1.6, 0.62, INK)), flagX(11), FT, ZFLAG);

  // ── 内存表：块高 = 用掉的内存，背板顶 = 上限 4MB
  // 上限画成块后面的一块背板，板顶一根深色横条 = 4MB 那条线。放在后面才不挡块上的字
  function limit(parent, x, y, z) {
    put(parent, K.box(TW, HLIM, 0.1, K.shade(color, 1.7), 0.02), x, y, z - KD / 2 - 0.08);
    put(parent, K.box(TW + 0.12, 0.08, 0.16, DGREY, 0.02), x, y + HLIM - 0.04, z - KD / 2 - 0.08);
  }
  const fTab = frame(TW + 0.5, KD + 0.5, GX[2], ZK);
  const tabX = put(group, K.box(TW, 1, KD, PAPER, 0.06), GX[2], FT, ZK);
  const tabXTop = put(group, new T.Group(), GX[2], 0, ZK);
  const tabXShow = swap(tabXTop, {
    a: text(['内存表 · 6 条', '约 4KB，没满'], TW, KD, INK),
    b: text(['内存表 · 9 条', '约 4KB，没满'], TW, KD, INK),
    c: text(['内存表 · 9 条', '超过 4MB，满了'], TW, KD, INK),
    d: text(['冻结了 · 只读', '9 条，等着刷盘'], TW, KD, INK),
  }, 0, 0, 0);
  limit(group, GX[2], FT, ZK);
  // imm_ 的空位：nullptr
  put(group, K.box(TW, 0.25, KD, GREY, 0.06, { opacity: 0.8 }), GX[3], FT, ZK);
  put(group, text(['nullptr', '没有冻结表'], TW, KD, INK), GX[3], FT + 0.262, ZK).traverse((o) => { o.renderOrder = 2; });   // 字画在半透明块之后，不被它盖淡
  // 新的内存表
  const tabY = put(group, new T.Group(), GX[4], FT, ZK);
  tabY.add(K.box(TW, HLOW, KD, PAPER, 0.06));
  limit(tabY, 0, 0, 0);
  tabY.add(K.at(text(['新内存表 · 0 条', '约 4KB，没满'], TW, KD, INK), 0, HLOW + 0.012, 0));

  // ── 日志文件
  const fLog = frame(LW + 0.5, KD + 0.5, XL1, ZK);
  const log1 = put(group, K.box(LW, LH, KD, PAPER, 0.05), XL1, FT, ZK);
  const log1Show = swap(group, { a: text(['000041.log', '正在写'], LW, KD, INK), b: text(['000041.log', '已关闭'], LW, KD, INK) }, XL1, FT + LH + 0.012, ZK);
  const log2 = put(group, new T.Group(), XL2, FT, ZK);
  log2.add(K.box(LW, LH, KD, PAPER, 0.05));
  const log2Show = swap(log2, { a: text(['000047.log', '新建 · 空的'], LW, KD, INK), b: text(['000047.log', '正在写'], LW, KD, INK) }, 0, LH + 0.012, 0);

  // ── 指针变量
  const memT = put(group, tag('mem_', GOLD, -0.6, TW), GX[2], FT, ZF);
  const immT = put(group, tag('imm_', GOLD, 0.6, TW, { outer: 1 }), GX[3], FT, ZF);
  const logfT = put(group, tag('logfile_', GOLD, -0.5, LW, { len: 1.5 }), XL1, FT, ZF);
  const logT = put(group, tag('log_', GOLD, 0.5, LW, { len: 1.5, outer: 1 }), XL1, FT, ZF);
  const lfileT = put(group, new T.Group(), XL2 + LW / 2, FT, ZK);   // 局部变量 lfile：从新日志的右侧伸出来
  lfileT.add(K.at(K.box(1.12, 0.07, 0.8, CALL, 0.05), 0.5, 0, 0));
  lfileT.add(K.at(K.silk('lfile', 0.95, 0.74, { ink: '#ffffff' }), 0.58, 0.082, 0));
  noShadow(lfileT);

  // ── 大锁 mutex_：立在时间线左端（造型和板上的那把一样，左右镜像：打开时锁梁甩向场景外侧，不挡东西）
  const LKX = -9.3, LKZ = 3.25, LBW = 1.7, LBH = 0.54, LBD = 0.8, S = 0.94, RC = S / 2, E = 0.03, LIFT = 0.14, SWING = (150 * Math.PI) / 180;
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
  const kk = 0.5523 * RC, yTop = E + RC, V = (x, y) => new T.Vector3(x, y, 0), path = new T.CurvePath();
  path.add(new T.LineCurve3(V(0, -0.4), V(0, E)));
  path.add(new T.CubicBezierCurve3(V(0, E), V(0, E + kk), V(RC - kk, yTop), V(RC, yTop)));
  path.add(new T.CubicBezierCurve3(V(S - RC, yTop), V(S - RC + kk, yTop), V(S, E + kk), V(S, E)));
  path.add(new T.LineCurve3(V(S, E), V(S, -0.1)));
  const shackle = put(lock, new T.Group(), -S / 2, LBH, 0);
  shackle.add(K.solid(new T.TubeGeometry(path, 56, 0.11, 12, false), GREY));
  const LABX = -8.95, LABZ = 4.85;
  const lockShow = swap(group, { held: noShadow(plate('mutex_：A 拿着', 2.9, 0.7, CALL)), free: noShadow(plate('mutex_：没人拿', 2.9, 0.7, GREY)) }, LABX, FT, LABZ);

  // ── 时间线：DBImpl::Write 里大锁的起落。e = 拿锁 / 放锁（黑块），c = 一件事（浅橙 = 锁里，灰 = 锁外）
  const ITEMS = [['e', '拿锁', '1212 行'], ['c', '排到队首', 1], ['c', '过关卡', 1], ['c', '合并批次', 1], ['c', '填上序号', 1],
    ['e', '放锁', '1235 行'], ['c', '写日志', 0], ['c', '写内存表', 0],
    ['e', '拿锁', '1247 行'], ['c', '记新序号', 1], ['c', '弹出叫醒', 1], ['e', '放锁', '返回时']];
  const EVW = 1.2, CW = 1.5, GAP = 0.07;
  const items = [];
  ITEMS.reduce((x, [kind, a, b]) => {
    const w = kind === 'e' ? EVW : CW, h = kind === 'e' ? 0.42 : b ? 0.3 : 0.12;
    const g = put(group, kind === 'e' ? plate([a, b], w, CELLD, INK, { rot: true, h }) : plate(a, w, CELLD, b ? CALL2 : GREY, { rot: true, h }), x + w / 2, FT, ZC);
    items.push({ g, x0: x, x1: x + w, cx: x + w / 2, h });
    return x + w + GAP;
  }, -7.25);
  // 游标：垫在“这一步走过的那几项”底下的橙色台子（那几项跟着抬高一截），前面再加一个箭头
  const CURH = 0.24;
  const cursor = put(group, noShadow(K.solid(new T.BoxGeometry(1, CURH, CELLD + 0.36), CALL)), 0, FT + CURH / 2, ZC);
  const coneG = new T.ConeGeometry(0.27, 0.5, 4);
  coneG.rotateX(-Math.PI / 2);
  const ZCONE = ZC + CELLD / 2 + 0.56;
  const cone = put(group, K.solid(coneG, CALL), 0, FT + 0.2, ZCONE);

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   at 0..4 | 5     线程 A 站在第几关前（5 = else 里）；省略 = 不在关卡这边       out 1   站到 break 出口上
  //   read            A 正在看哪个值：'bg' | 'l0' | 'mem' | 'imm'（垫一圈橙边）
  //   full 1          当前内存表写满了        recs 6 | 9   那张表里几条
  //   sw 0..8         换表做到第几步：1 拿到新文件号  2 建了新日志  3 关了旧日志  4 日志成员改指新日志
  //                   5 imm_ = mem_  6 has_imm_ 置真  7 mem_ 指向新表  8 后台任务排上了
  //   loop 1          长墙亮起（回到循环开头）
  //   lock 1          大锁在 A 手里            cur [起, 止]   时间线游标盖住第几项到第几项（默认停在“过关卡”）
  //   writing 1       A 正在写日志和内存表（两样东西各垫一圈橙边）
  function pose(s) {
    const sw = s.sw || 0, at = s.at, on = at != null, n = {};
    n.ws = on ? 1 : 0;
    [n.wx, n.wz] = !on ? [WALKX(0), ZL] : s.out ? [XOUT, ZV] : at === 5 ? [XELSE, ZL] : [WALKX(at), ZL];
    for (let k = 0; k < 5; k++) n['b' + k] = on && k < at ? 1 : 0;
    n.xh = s.full ? HFULL : HLOW;
    n.yv = sw >= 7 ? 1 : 0;
    n.nl = sw >= 2 ? 1 : 0;
    n.mx = sw >= 7 ? GX[4] : GX[2];
    n.ix = sw >= 5 ? GX[2] : GX[3];
    n.lx = sw >= 4 ? XL2 : XL1;
    n.lf = sw >= 2 && at === 5 ? 1 : 0;
    n.ch = sw >= 1 && at === 5 ? 1 : 0;
    const [i0, i1] = s.cur || [2, 2];
    n.c0 = items[i0].x0; n.c1 = items[i1].x1; n.cc = items[i1].cx;
    items.forEach((it, i) => { n['t' + i] = i >= i0 && i <= i1 ? 1 : 0; });
    n.lk = s.lock ? 1 : 0;
    const room = !s.full || sw >= 7;
    return { n, d: { at, on, sw, room, read: s.read, loop: !!s.loop, lock: !!s.lock, writing: !!s.writing,
      xlab: sw >= 7 ? 'd' : s.full ? 'c' : s.recs === 9 ? 'b' : 'a' } };
  }
  function apply({ n, d }) {
    walker.position.x = n.wx; walker.position.z = n.wz; vis(walker, n.ws);
    booms.forEach((p, k) => { p.rotation.x = 1.35 * n['b' + k]; });
    tabX.scale.y = n.xh; tabXTop.position.y = FT + n.xh + 0.012;
    vis(tabY, n.yv); vis(log2, n.nl); vis(lfileT, n.lf); vis(chip, n.ch);
    memT.position.x = n.mx; immT.position.x = n.ix; logfT.position.x = logT.position.x = n.lx;
    cursor.position.x = (n.c0 + n.c1) / 2; cursor.scale.x = n.c1 - n.c0 + 0.36; cone.position.x = n.cc;
    items.forEach((it, i) => { it.g.position.y = FT + CURH * n['t' + i]; });
    shackle.rotation.y = -SWING * (1 - Math.min(1, n.lk / 0.7));          // 上锁：先甩回再落下；开锁：先抬再甩
    shackle.position.y = LBH + LIFT * (1 - Math.max(0, (n.lk - 0.7) / 0.3));
    K.paint(lockBody, d.lock ? CALL : GREY);
    lockShow(d.lock ? 'held' : 'free');
    counters.forEach((c, k) => {
      const st = !d.on || k > d.at ? 'idle' : k < d.at ? 'past' : 'now';
      K.paint(c.body, st === 'idle' ? GREY : st === 'past' ? PAPER : CALL2);
      c.show(st === 'idle' ? 'idle' : k === 2 && st === 'now' && d.room ? 'yes' : 'res');
    });
    K.paint(elseBody, d.at === 5 ? CALL2 : GREY); elseShow(d.at === 5 ? 'now' : 'idle');
    tabXShow(d.xlab); K.paint(tabX, d.sw >= 7 ? GREY : PAPER);
    log1Show(d.sw >= 3 ? 'b' : 'a'); K.paint(log1, d.sw >= 3 ? GREY : PAPER);
    log2Show(d.sw >= 4 ? 'b' : 'a');
    logNum(d.sw >= 4 ? 'b' : 'a'); hasImm(d.sw >= 6 ? 't' : 'f'); sched(d.sw >= 8 ? 't' : 'f');
    fBg.visible = d.read === 'bg'; fL0a.visible = fL0b.visible = d.read === 'l0';
    fTab.visible = d.read === 'mem' || d.read === 'imm' || d.writing;
    fTab.position.x = d.read === 'imm' ? (d.sw >= 5 ? GX[2] : GX[3]) : d.read === 'mem' && d.sw >= 7 ? GX[4] : GX[2];
    fLog.visible = d.writing;
    K.paint(wallTop, d.loop ? CALL2 : wallC); wallTxt(d.loop ? 'on' : 'off');
  }
  const MOVERS = { ws: ['wx', 'wz'] };   // 刚出现的东西直接出现在目的地，消失的东西原地消失
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, me = ++gen;
    if (!animate) { cur = to; return apply(to); }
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

  // ── 小步骤
  // 标注的锚点都落在东西的角上或边上，圆点不盖字
  const onWalker = (k) => [WALKX(k) - 0.3, FT + 0.34, ZL + 0.2], onCounter = (k) => [GX[k] + GW / 2 - 0.1, FT + CH, ZCT + CD / 2 - 0.05];
  const onVal = (x, w = GW) => [x - w / 2 + 0.06, FT + 0.08, ZV + VD / 2 - 0.05], onTab = (x, h) => [x + TW / 2 - 0.08, FT + h, ZK - KD / 2 + 0.1];
  const tipOf = (x, cx, len = 1.4) => [x + cx, FT + 0.07, ZF + len - 0.02];
  const onItem = (i) => [items[i].x1 - 0.1, FT + CURH + items[i].h, ZC - CELLD / 2 + 0.1];   // 只用在游标盖住的那几项上
  const onLog = (x) => [x - LW / 2 + 0.08, FT + LH, ZK - KD / 2 + 0.1], onPad = [GX[2] + GW / 2 - 0.1, FT + 0.08, ZV + VD / 2 - 0.06];
  const onLock = [LKX, FT + LBH + 0.02, LKZ];
  const FULL = { full: 1, recs: 9, lock: 1 }, SW = { ...FULL, at: 5 };
  const steps = [
    { title: '第 1 关：后台出过错吗',
      text: '线程 A 已经拿到大锁、排到了队首。Write 动手写之前先调 MakeRoomForWrite：它是一个循环，里面一串“如果…否则如果…”，从头往下挨个判断。第一个判断看 bg_error_：后台线程刷盘、整理文件时要是失败过，错误就记在这里，之后每次写入都在这一关带着这个错误返回。现在它是 OK，条件不成立，看下一条。',
      code: ['db/db_impl.cc', 1336, 1340],
      state: { at: 0, read: 'bg', lock: 1 },
      notes: [
        { at: onWalker(0), title: '线程 A', text: '橙色圆片是正在执行这段代码的线程。能进这个函数的前提：手里拿着大锁，并且排在写队列的队首。' },
        { at: onVal(GX[0]), title: 'bg_error_', text: 'DBImpl 的成员，平时是 OK。金色的牌子和舌片都是 DBImpl 的成员变量，归大锁管；底下垫着橙边的，是 A 此刻正在看的那个。' },
        { at: onLock, title: '大锁合着', text: '这一排判断读的全是大锁管着的东西，所以从第一关到出关，锁一直在 A 手里（只有要睡、要等的时候才临时放开）。' },
      ] },
    { title: '第 2 关：第 0 层到 8 个了吗',
      text: '第二个判断数第 0 层有几个表文件。内存表刷盘出来的文件一般落在第 0 层，后台来不及往下整理时会越积越多。到了 8 个，这次写入就先放开锁睡 1 毫秒，把 CPU 让给后台线程，醒来重新拿锁，从第 1 关再判断一遍；同一次写入最多这样睡一回。现在只有 2 个，条件不成立，看下一条。',
      code: ['db/db_impl.cc', 1341, 1352],
      state: { at: 1, read: 'l0', lock: 1 },
      notes: [
        { at: [slotX(0.5), FT + 0.51, ZK + 0.3], title: '现有 2 个文件', text: '两张纸白的竖卡是 000039.ldb 和 000036.ldb，后面半透明的是空位。' },
        { at: [slotX(7), FT + 0.51, ZK + 0.3], title: '到 8 个：放慢', text: '深色的这一格被占上就算“到 8 个”。不等撑到上限再一次卡住好几秒，而是提前让每次写入各慢 1 毫秒，快慢更平稳。' },
        { at: onCounter(1), title: '这一圈的结果', text: '窄台上亮着橙色的是正在判断的这一关；变成纸白的是这一圈已经判断过的，栏杆也抬起来了。' },
      ] },
    { title: '第 3 关：有地方，出关',
      text: '第三个判断看当前内存表（mem_ 指着的那张）用了多少内存：没超过上限（write_buffer_size，默认 4MB）就是还有地方，break 跳出循环，回到 Write 接着写。这张表只有 6 条，用量约 4KB——它的内存是一整块一整块（每块 4KB）要来的，再少也算一块。绝大多数写入都在这里出关，后面两关根本走不到。',
      code: ['db/db_impl.cc', 1353, 1356],
      state: { at: 2, out: 1, read: 'mem', lock: 1 },
      notes: [
        { at: onTab(GX[2], HLOW), title: '用量和上限', text: '前面这片薄块是已经用掉的内存，后面半透明背板的顶边是 4MB 的上限。高度只是示意：4KB 只有 4MB 的千分之一，按比例就看不见了。' },
        { at: tipOf(GX[2], -0.6), title: 'mem_', text: '指针成员：金色套环套着谁、舌片从谁身上伸出来，mem_ 此刻就指着谁。' },
        { at: onPad, title: 'break', text: 'A 走上出口：循环结束，函数返回“一切正常”，Write 往下写日志、写内存表。' },
      ] },
    { title: '很久以后：内存表满了',
      text: '换一次写入来看（还把写的线程画成 A）。又写了很多之后，这张内存表的用量超过了 4MB。真实要攒到几万条这样的小记录才会满；示例里它只有 9 条，这里就当它已经满了。前两关和刚才一样走过；到第 3 关，“用量没超过 4MB”不成立，这次不能 break，只能接着往下判断。',
      code: ['db/db_impl.cc', 1353, 1354],
      state: { ...FULL, at: 2, read: 'mem' },
      notes: [
        { at: onTab(GX[2], HFULL), title: '高过了背板', text: '用掉的内存超过了上限那条线。写满的表不再往里写，要换一张新的；这张等着被刷到磁盘。' },
        { at: onCounter(2), title: '条件不成立', text: '这一条是“有地方就 break”。没地方，就落到下一个“否则如果”。' },
      ] },
    { title: '第 4 关：冻结表还在吗',
      text: 'imm_ 指着“上一张写满了、正等后台刷到磁盘”的表。内存里最多同时放两张表：一张在写，一张在刷。要是 imm_ 不是空指针，说明上一张还没刷完，这时不能再冻结一张，只能睡着等后台线程的通知（background_work_finished_signal_；等的时候大锁是放开的），被叫醒后从第 1 关重新判断。现在 imm_ 是空指针，条件不成立，往下。',
      code: ['db/db_impl.cc', 1357, 1361],
      state: { ...FULL, at: 3, read: 'imm' },
      notes: [
        { at: onTab(GX[3], 0.25), title: 'imm_ 是空的', text: '半透明的空块表示空指针：此刻没有冻结表，上一张早就刷完了。' },
        { at: tipOf(GX[3], 0.6), title: 'imm_', text: '另一个指针成员。它指着谁，谁就是那张“冻结了、等着刷盘”的表。' },
      ] },
    { title: '第 5 关：第 0 层到 12 个了吗',
      text: '再数一次第 0 层的文件。12 个是硬上限：第 0 层的文件范围互相重叠，读一个键时可能每个都要翻，不能让它一直涨。到了 12 个，写入必须停下，同样睡着等后台把文件整理掉。现在还是 2 个，条件不成立。五个判断都没拦住，落到最后的 else。',
      code: ['db/db_impl.cc', 1362, 1365],
      state: { ...FULL, at: 4, read: 'l0' },
      notes: [
        { at: [slotX(11), FT + 0.51, ZK + 0.3], title: '到 12 个：停写', text: '8 个是“放慢”，12 个是“停下”。两道关看的是同一个数，线不一样。' },
        { at: onCounter(4), title: '2 小于 12', text: '不用等。到这里，五个条件全不成立。' },
      ] },
    { title: '换表：先要一个新文件号',
      text: '最后一个分支就是换表：开一个新日志，把写满的表冻结，换上一张空表。这几步全程不放大锁。第一步，向 VersionSet 要一个新的文件号：日志、表文件、MANIFEST 共用同一串编号，这次拿到 47，下一个可用的变成 48。',
      code: ['db/db_impl.cc', 1366, 1369],
      state: { ...SW, sw: 1 },
      notes: [
        { at: [8.2 - 1.8, FT + 0.12, ZL + 0.38], title: 'new_log_number', text: '局部变量。橙色的牌子和舌片只属于线程 A 的这一次调用，函数返回就没了。' },
        { at: [EX - EW / 2 + 0.3, FT + CH, ZCT], title: '走进 else', text: '五道栏杆都抬着：这一圈里前面五个条件全都不成立。' },
      ] },
    { title: '建新日志 000047.log',
      text: '用这个号在磁盘上新建一个日志文件，局部变量 lfile 指着它。此刻还没人用它：成员 logfile_ 和 log_ 仍然指着旧日志 000041.log。如果文件建不出来，就把 47 这个号还回去，带着错误 break——到这里为止，DBImpl 的成员一个都没改。',
      code: ['db/db_impl.cc', 1370, 1376],
      state: { ...SW, sw: 2 },
      notes: [
        { at: onLog(XL2), title: '新文件', text: '刚建好，空的。文件名就是刚才那个号：000047.log。' },
        { at: [XL2 + LW / 2 + 1.0, FT + 0.07, ZK], title: 'lfile', text: '局部的指针，先由它拿着新文件。' },
        { at: tipOf(XL1, -0.5, 1.5), title: '还指着旧日志', text: '先建好新的，确认成功，才去动旧的。' },
      ] },
    { title: '关掉旧日志',
      text: '新日志有了，再收拾旧的：删掉写日志的对象 log_，把文件关上，删掉文件对象 logfile_。关文件要是出错，最后写进去的数据可能没落稳，就记成后台错误，以后的写入都会被第 1 关拦下。磁盘上的 000041.log 并没有删：那张写满的表里的数据全靠它保底，要等表刷成文件之后才删。',
      code: ['db/db_impl.cc', 1378, 1391],
      state: { ...SW, sw: 3 },
      notes: [
        { at: onLog(XL1), title: '关上了，没删', text: '变灰表示不会再往里写。文件还在磁盘上，掉电重启时靠它把那张表的数据找回来。' },
        { at: tipOf(XL1, 0.5, 1.5), title: '两根指针悬着', text: '它们指的对象刚被删掉，下一步马上改。这一瞬间没人会用到它们：会写日志的只有队首的 A 自己。' },
      ] },
    { title: '日志换成新的',
      text: '三个赋值：logfile_ 指向新文件；logfile_number_ 记下 47；再给新文件配一个新的写日志对象，交给 log_。从这一刻起，后面的写入都追加到 000047.log。',
      code: ['db/db_impl.cc', 1393, 1395],
      state: { ...SW, sw: 4 },
      notes: [
        { at: tipOf(XL2, -0.5, 1.5), title: '两根指针换了', text: 'logfile_ 和 log_ 的套环从 000041.log 移到了 000047.log。' },
        { at: onVal(XNUM, NUMW), title: '41 变成 47', text: '当前日志的文件号。冻结表刷完时，会把这个号记进 MANIFEST：比它小的日志都可以删了。' },
      ] },
    { title: 'imm_ = mem_',
      text: '把写满的那张表交给 imm_。表本身一个字节都没动，只是多了一个指针指着它：此刻 mem_ 和 imm_ 指着同一张表。',
      code: ['db/db_impl.cc', 1396, 1396],
      state: { ...SW, sw: 5 },
      notes: [
        { at: tipOf(GX[2], 0.6), title: 'imm_ 换了指向', text: '套环从空块移到了这张表上，和 mem_ 并排。' },
        { at: onTab(GX[3], 0.25), title: '原来指着这里', text: '空指针。现在没有指针指着它了。' },
      ] },
    { title: 'has_imm_ 置为真',
      text: 'has_imm_ 是“imm_ 有没有东西”的一份副本，原子变量。后台线程整理文件的时候不拿大锁，没法直接看 imm_，就在干活的间隙瞄一眼它：一旦为真，就先放下手里的活，去刷那张冻结表，免得写入的线程在第 4 关干等。',
      code: ['db/db_impl.cc', 1397, 1397],
      state: { ...SW, sw: 6 },
      notes: [
        { at: onVal(GX[3]), title: '变成 true', text: '不用拿锁就能读的一个标志，专门给后台线程看。' },
      ] },
    { title: 'mem_ 换成一张新表',
      text: '新建一张空的内存表，mem_ 改成指着它（下一行的 Ref 是给新表记一个引用）。旧表从此只剩 imm_ 指着：没人再往里写，只能读，等着刷盘。顺手把 force 置成假：它只在“强制换表”时为真，不改回来的话下一圈第 3 关永远不放行。',
      code: ['db/db_impl.cc', 1398, 1400],
      state: { ...SW, sw: 7 },
      notes: [
        { at: tipOf(GX[4], -0.6), title: 'mem_ 换了指向', text: '套环从旧表移到新表。往后的写入都进这张新表。' },
        { at: onTab(GX[4], HLOW), title: '新的内存表', text: '空表也占约 4KB：建表时先要来一整块内存，放跳表的表头。' },
        { at: onTab(GX[2], HFULL), title: '冻结了', text: '变灰：只读。它没有被拷贝，也没有被搬动，只是换了个指针指着。' },
      ] },
    { title: '给后台派活',
      text: 'MaybeScheduleCompaction 也是一串判断：已经排过了？正在关库？出过错？没活可干？都不是（imm_ 不为空就是有活），于是把“已排上”记为真，把任务丢进 Env 的后台队列。调用方线程不等刷盘，马上回头。后台线程一开工就要先拿大锁，而锁还在 A 手里，所以它得等 A 放锁。',
      code: ['db/db_impl.cc', 670, 682],
      state: { ...SW, sw: 8 },
      notes: [
        { at: onVal(GX[4]), title: '已排上', text: '蓝色是后台线程的颜色。这个标志保证同一时间最多排一个后台任务。' },
        { at: tipOf(GX[2], 0.6), title: '要刷的就是它', text: '后台线程会把 imm_ 指着的这张表写成一个表文件（000048.ldb），然后把 imm_ 改回空指针。' },
      ] },
    { title: '再转一圈：这次有地方',
      text: 'else 分支里没有 break，循环回到开头，把每一关重新判断一遍：没出过错；第 0 层 2 个；到第 3 关，mem_ 现在指着刚建的空表，用量约 4KB，有地方，break。所以“换表”不是直接返回，而是改完状态以后重新过一遍关卡。',
      code: ['db/db_impl.cc', 1353, 1356],
      state: { ...FULL, at: 2, out: 1, sw: 8, loop: 1, read: 'mem' },
      notes: [
        { at: [WX - 6.6, FT + WALLH + 0.08, ZWALL], title: '回到循环开头', text: '长墙就是那个 while (true)。睡完、等完、换完表，都是从第 1 关重新来。' },
        { at: onTab(GX[4], HLOW), title: '这次看的是新表', text: '同一个判断，mem_ 指的表换了，结果就不一样了。' },
        { at: onPad, title: '出关', text: '返回 Write。这次写入会写进新日志 000047.log 和新的内存表。' },
      ] },
    { title: '时间线：拿锁，先做四件事',
      text: '回到 Write，看整次写入里大锁的起落（用的还是 A 写 kiwi 的那一次）。最前面这条带子从左到右是时间：浅橙色的段锁合着，灰色的段锁放开，黑块是拿锁、放锁的那一行。A 一进来就拿锁，然后在锁里做四件事：排进写队列等到队首；过后面那排关卡；把 B、C 的批次并进来；给合并后的批次填上起始序号 101。这些读写的都是大家共用的状态，一次只能一个线程动。',
      code: ['db/db_impl.cc', 1212, 1228],
      state: { cur: [0, 4], lock: 1 },
      notes: [
        { at: onItem(0), title: '拿锁', text: 'MutexLock 是个局部对象：造出来的时候拿锁，销毁的时候放锁。' },
        { at: onItem(2), title: '就是后面那一排', text: '前 15 步都发生在这一格里。过关卡时如果要睡 1 毫秒或者要等后台，锁会在里面临时放开，出来时又是合着的。' },
        { at: onLock, title: '锁在 A 手里', text: '橙色 + 锁梁扣下。别的线程想拿这把锁，只能等。' },
      ] },
    { title: '放开锁：写日志，写内存表',
      text: '最慢的两件事——把批次追加到日志 000041.log、把 kiwi / fig / lime 三条插进内存表——是放开锁做的。敢放开，是因为这两样东西此刻只有队首的 A 会写：别的写线程都排在队列里睡着，等 A 叫醒；换日志、换内存表也只有队首线程过关卡时才做。锁一放开，别的线程就能拿到它，去读数据，或者进来排队。',
      code: ['db/db_impl.cc', 1230, 1246],
      state: { cur: [5, 7], lock: 0, writing: 1, recs: 9 },
      notes: [
        { at: onLock, title: '锁放开了', text: '灰色 + 锁梁抬起甩开。写磁盘可能要几毫秒，要是拿着锁写，这段时间谁也读不了。' },
        { at: onLog(XL1), title: '只有 A 在写', text: '垫着橙边的两样是 A 正在写的。同一时刻不会有第二个线程写日志或写内存表：它们都得先排到队首。' },
        { at: onTab(GX[2], HLOW), title: '读的线程不受影响', text: '内存表允许一个线程写、别的线程同时读，读的一方不用锁。表里从 6 条变成 9 条。' },
      ] },
    { title: '再拿锁：记下新序号',
      text: '写完重新拿锁，接下来要改的又是共用的状态：把“最后序号”从 100 改成 103。读的线程靠这个数决定能看到哪些记录，所以要等三条都写进内存表以后才改——改完这一下，kiwi、fig、lime 才对别人可见。',
      code: ['db/db_impl.cc', 1247, 1257],
      state: { cur: [8, 9], lock: 1, recs: 9 },
      notes: [
        { at: onItem(8), title: '第二次拿锁', text: '要是这时别的线程正拿着锁（比如在读之前记快照），A 就在这里等一下。' },
        { at: onItem(9), title: '最后序号 103', text: '记在 VersionSet 里。在这之前，别的线程读到的还是 100，看不见序号 101–103 的三条。' },
      ] },
    { title: '弹出队列，叫醒别人',
      text: '还在锁里：把 A、B、C 依次从写队列弹出来。B 和 C 的活已经被 A 一起干完了，给它们记上结果、标成“已完成”并叫醒；队列里要是还有别人，再叫醒新的队首。被叫醒的线程要重新拿到大锁才能往下走，所以它们还得等 A 放锁。',
      code: ['db/db_impl.cc', 1260, 1274],
      state: { cur: [10, 10], lock: 1, recs: 9 },
      notes: [
        { at: onItem(10), title: '写队列也归大锁管', text: '弹队列、改“已完成”、叫醒，都要在锁里做。' },
      ] },
    { title: '返回时自动放锁',
      text: 'Write 返回。开头那个 MutexLock 是局部对象，函数一结束就被销毁，销毁时自动放锁，所以代码里看不到最后这次放锁。整次写入里，锁合着的两段平常只是改几个指针和数（换表那一次例外：建新日志文件是在锁里做的）；写磁盘、写内存表这两件慢事，都在中间放开的那一段。',
      code: ['db/db_impl.cc', 1276, 1277],
      state: { cur: [11, 11], lock: 0, recs: 9 },
      notes: [
        { at: onItem(11), title: '放锁', text: '等着这把锁的线程（刚被叫醒的 B、C，后台线程，要读的线程）现在可以拿到它了。' },
        { at: onLock, title: '锁空出来了', text: '一次写入里它一共合上两回、放开两回。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.6,
    title: '写之前的关卡和那把大锁',
    intro: '线程 A 要写 Put("kiwi", "7")（顺带 B、C 的两条）。动手之前，它得拿着大锁走过后面那排关卡：先看这一次怎么过，再看内存表写满的那一次怎么换表。最后回到最前面那条时间线，看整次写入里大锁什么时候拿、什么时候放。金色是 DBImpl 的成员变量，橙色是线程 A 和它的局部变量。',
    steps, set,
  };
}
