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
// 分三段，每段只摆这一段用到的道具；换段的那一步地板换色、横幅换字：
//   ① 线程 A 写 kiwi 这一次怎么过关     ② 之后内存表攒满的那一次怎么换表     ③ 回到写 kiwi 那一次，看大锁的时间线
//
// 部件 → 源码
//   后面一排亭子      MakeRoomForWrite 里那串 if / else if，一个亭子一个条件；亭顶两行 = 条件 + 成立了会怎样   db/db_impl.cc:1337-1366
//   最右边的亭子      最后的 else：换表                                                             db/db_impl.cc:1366-1402
//   亭子前的窄台      平时写“第 N 关”；正在判断的那一步换成墨色结果牌“看到的值 → 结论”，下一步就收走
//   亭子背后的长墙    while (true)：没有 break 就回到第一关重新判断                                   db/db_impl.cc:1336
//   小人              线程。橙 = 调用方（A、B、C、前一个、另一个写线程），蓝 = 后台；站着 = 在跑，躺下 = 睡在条件变量上
//                    进 MakeRoomForWrite 的前提：拿着大锁、排在队首                                  db/db_impl.cc:1329-1330
//   栏杆              放下 = 还没判断到；抬起 = 这一圈里这个条件不成立，已经走过去
//   纸白牌子          成员的值：bg_error_、has_imm_、logfile_number_、background_compaction_scheduled_  db/db_impl.h:174-196
//   深灰舌片 + 套环   指针：mem_、imm_、logfile_、log_，局部变量 lfile。套环垫在所指的东西底下；这一步挪过的套环是橙色
//   金色小牌          局部变量 new_log_number = 47：算定以后不再变                                    db/db_impl.cc:1369
//   橙色边框          这一步正在读或正在改的那样东西
//   一排竖卡          第 0 层的文件数 versions_->NumLevelFiles(0)，12 格，前两格是现有的两个文件；    db/dbformat.h:31, 34
//                    第 8、第 12 格各用一根细杆连到前面的牌子
//   薄块 + 矮墙       内存表：块的高度 = ApproximateMemoryUsage()，墙顶 = write_buffer_size（默认 4MB） include/leveldb/options.h:83
//                    （高度只是示意，没有按比例：4KB 对 4MB 是千分之一）
//   半透明 + 虚线边   不存在的东西：imm_ 是空指针时的空位；被 delete 掉的写日志对象
//   扁块 + 前面的小盒  日志文件 000041.log / 000047.log；小盒是往文件里写记录的 log::Writer（log_ 指着它，  db/db_impl.h:180-182
//                    logfile_ 指着文件本身）
//   挂锁              mutex_。合上 + 涂成拿着它的线程的颜色，摆在那个线程身边；没人拿 = 灰色、锁梁打开    db/db_impl.h:174
//   时间线（第三段）  DBImpl::Write 里 A 依次做的事，从左到右（后面一根带箭头的时间轴）。            db/db_impl.cc:1212, 1215, 1235, 1247, 1277
//                    墨色窄块 = 拿锁 / 放锁的那一下；纸白格 = 一件事；格子前面的色带 = 那段时间锁的状态：
//                    橙 = A 拿着，浅灰 = 放开；“过关卡”那格带一段虚线 = 过关时可能临时放开（这次没发生）
//   橙色空心框        游标：这一步走到时间线的哪几项（那几项被垫高一截）
//   一托四格          写队列 writers_：左边是队首                                                    db/db_impl.cc:1213-1216, 1260-1274
//
// 数据：规程里的全局示例数据。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const T = K.THREE, group = new T.Group();
  const color = opts.color, CALL = opts.threads.caller, BGC = opts.threads.bg, INK = K.INK;
  const PAPER = '#fffaf0', GOLD = '#e0b34a', GREY = '#ced4da', NAME = '#495057', WHITE = '#ffffff', RING = '#adb5bd';
  const floorC = K.shade(color, 1.85), floor2C = '#e8dcc0', laneC = K.shade(color, 1.3), wallC = K.shade(color, 0.7);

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
  const WRX = 0.5, WRW = 1.3, WRD = 1.0, WRZ = ZF + 0.08 + WRD / 2;   // 日志文件前面的 log::Writer 小盒（相对文件的 x）
  const TX = -5.2, SP = 0.5, TRW = 12 * SP, TRD = 1.3;      // 第 0 层的文件格：中心、一格的宽、总宽、深
  const XNUM = 8.45, NUMW = 3.7, XCHIP = 9.85, CHW = 1.7, XBG = 4.35;
  const XIN = -10.0, XELSE = 7.25, XOUT = GX[2] - 0.95, WALKX = (k) => GX[k] - (k ? 1.45 : 1.0);   // 离结果牌远一点，头顶名牌才不压住它；第 1 关前地方不够
  // 第三段：后排是没人拿时的大锁，往前依次是时间轴、时间线、锁的色带、写队列、已出队
  const LK3X = 0, LK3Z = -4.55;
  const ZT = -2.1, CELLD = 1.8, ZAX = ZT - CELLD / 2 - 0.55, ZBAND = ZT + CELLD / 2 + 0.4, BANDD = 0.55;
  const ZQ = 1.45, ZQL = ZQ + 1.05, ZOUT = 4.6;
  const XBATCH = -4.7, XSEQ = 4.3, XLOG3 = 7.0, XMEM3 = 9.45;
  const slotQ = (i) => -1.725 + i * 1.15, outX = (j) => 0.55 + j * 1.15;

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
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    const t = K.at(text(lines, w, d, o.ink || K.inkOn(col), o.rot), 0, h + 0.012, 0);
    if (o.opacity) t.traverse((m) => { m.renderOrder = 2; });   // 字画在半透明块之后，不被它盖淡
    g.add(t);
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
  // 虚线边：一圈短条，平躺在 w × d 的矩形边上（“不存在 / 可能”的东西）
  function dashRect(w, d, col = INK) {
    const g = new T.Group(), DA = 0.2, GA = 0.13, TH = 0.04;
    const side = (len, along, off) => {
      for (let s = -len / 2; s < len / 2 - 0.02; s += DA + GA) {
        const l = Math.min(DA, len / 2 - s), c = s + l / 2;
        if (l < 0.04) continue;
        const m = K.box(along === 'x' ? l : TH, 0.02, along === 'x' ? TH : l, col, 0.01, { edges: false });
        g.add(along === 'x' ? K.at(m, c, 0, off) : K.at(m, off, 0, c));
      }
    };
    side(w, 'x', -d / 2); side(w, 'x', d / 2); side(d, 'z', -w / 2); side(d, 'z', w / 2);
    return noShadow(g);
  }
  // 指针变量：垫在所指东西脚下的一圈套环 + 从它正面伸出来的深灰舌片（名牌），印着变量名。原点 = 所指东西正面底边的中点。
  // outer 的套环大一圈、矮一点：两个变量指着同一个东西时是里外两圈。这一步挪过的，套环涂成橙色（见 apply）
  function tag(name, cx, bw, o = {}) {
    const g = new T.Group(), w = o.w ?? 0.7, len = o.len ?? 1.4, grow = o.outer ? 0.52 : 0.26, h = o.outer ? 0.045 : 0.06, bd = o.bd ?? KD;
    g.userData.ring = put(g, K.box(bw + grow, h, bd + grow, RING, 0.1), 0, 0, -bd / 2);
    g.add(K.at(K.box(w, 0.07, len, NAME, 0.05), cx, 0, len / 2));
    g.add(K.at(K.silk(name, w - 0.04, len - 0.1, { rot: true, ink: WHITE }), cx, 0.082, len / 2));
    return noShadow(g);
  }
  // “这一步正在读 / 正在改这个”：垫在东西底下的一圈橙边。名字登记在 frames 里，状态的 hot 里点到名的才显示
  const frames = {};
  const frame = (name, parent, w, d, x, z, y = FT) => { frames[name] = put(parent, noShadow(K.box(w + 0.3, 0.03, d + 0.3, CALL, 0.1, { edges: false })), x, y, z); };
  // 线程小人（和写队列场景同一种画法）：原点在脚底；头顶一块名牌。躺下时头朝前（+z）
  const PS = 1.25, TAGY = 1.3;
  function person(col, names) {
    const g = new T.Group(), body = put(g, new T.Group(), 0, 0, 0);
    body.add(K.cyl(0.21, 0.58, col, { rTop: 0.13, edges: false }));
    body.add(K.at(K.solid(new T.SphereGeometry(0.18, 20, 14), col, { edges: false }), 0, 0.72, 0));
    body.scale.setScalar(PS);
    const v = {};
    for (const k of Object.keys(names)) v[k] = noShadow(plate(names[k], Math.max(0.7, 0.36 * names[k].length + 0.24), 0.58, col));
    const say = swap(g, v, 0, TAGY, 0);
    say(Object.keys(names)[0]);
    return { g, body, say };
  }
  function lie(p, k) {   // k：0 站着，1 躺下
    p.body.rotation.x = k * Math.PI / 2;
    p.body.position.set(0, k * 0.21 * PS, -k * 0.45 * PS);
    p.say.g.position.y = TAGY - k * 0.62;
  }

  // ── 地板、横幅（三段各一句，表示现在讲的是哪个时间）
  const floor = K.box(W, FT, D, floorC, 0.2);
  group.add(floor);
  const BANX = -6.2, BANW = 8.6, BAND = 0.9, ZBAN = 4.9;
  const banner = swap(group, {
    1: noShadow(plate('① 这一次：线程 A 写 kiwi，过关卡', BANW, BAND, color)),
    2: noShadow(plate('② 之后的另一次写入：内存表攒满了（演示里 9 条就算满）', BANW, BAND, color)),
    3: noShadow(plate('③ 回到 A 写 kiwi 那一次：看大锁的起落', BANW, BAND, color)),
  }, BANX, FT, ZBAN);

  // ══ 第一、二段的道具，都挂在 gate 底下
  const gate = put(group, new T.Group(), 0, 0, 0);
  put(gate, noShadow(K.box(21.0, 0.04, LD, laneC, 0.05)), -0.15, FT, ZL);

  // ── 长墙：while (true)
  const WX = (GX[0] - GW / 2 + EX + EW / 2) / 2, WLEN = EX + EW / 2 - (GX[0] - GW / 2);
  put(gate, K.box(WLEN, WALLH, WALLD, wallC, 0.05), WX, FT, ZWALL);
  const wallTop = put(gate, noShadow(K.box(WLEN - 0.1, 0.04, WALLD - 0.1, wallC, 0.04, { edges: false })), WX, FT + WALLH, ZWALL);
  const WALLTXT = '←  没有 break，就回到第 1 关重新判断 · while (true)';
  const wallTxt = swap(gate, { off: K.silk(WALLTXT, 13, WALLD - 0.12, { ink: WHITE }) }, WX, FT + WALLH + 0.052, ZWALL);
  wallTxt('off');

  // ── 五道关卡：亭子（条件 + 成立了会怎样）、窄台（平时“第 N 关”，判断的那一步换成墨色结果牌）、栏杆
  const GATES = [
    ['后台出过错？', '出过 → 返回', { res: 'OK → 没出过错' }],
    ['第 0 层 ≥ 8？', '是 → 睡 1 毫秒', { res: '2 对 8 → 没到' }],
    ['内存表有地方？', '有 → break', { yes: '4KB 对 4MB → 有地方', no: '超过 4MB → 没地方' }],
    ['冻结表还在？', '在 → 睡下等', { res: '空指针 → 不在' }],
    ['第 0 层 ≥ 12？', '是 → 睡下等', { res: '2 对 12 → 没到' }],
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
  put(gate, text(['都不成立：换表', '开新日志、换新表'], EW, BD, WHITE), EX, FT + BH + 0.012, ZB);
  const elseBody = put(gate, K.box(EW, CH, CD, GREY, 0.05), EX, FT, ZCT);
  const elseShow = swap(gate, { idle: text('最后的 else', EW, CD, INK), now: text('正在换表', EW, CD, WHITE) }, EX, FT + CH + 0.012, ZCT);
  // 栏杆：立柱在车道前沿（抬起来不挡后面窄台上的字），横杆横在车道上；抬起 = 已经走过去
  const booms = GX.map((x) => {
    put(gate, K.box(0.16, 0.6, 0.16, INK, 0.03), x + 1.7, FT, ZL + LD / 2 + 0.05);
    const pivot = put(gate, new T.Group(), x + 1.7, FT + 0.52, ZL + LD / 2 + 0.05);
    put(pivot, K.box(0.12, 0.12, LD + 0.05, PAPER, 0.03), 0, -0.06, -(LD + 0.05) / 2);
    return pivot;
  });

  // ── 线程（在关卡前走的那个小人）、break 出口、else 里的局部变量
  const walker = person(CALL, { A: 'A', W: '另一个' });
  put(gate, walker.g, 0, FT + 0.04, ZL);
  const exitG = put(gate, new T.Group(), GX[2], FT, ZV);
  exitG.add(noShadow(K.box(VW, 0.08, VD, color, 0.05)));
  exitG.add(K.at(K.silk('break 出口', 1.9, VD - 0.1, { ink: WHITE }), 0.5, 0.092, 0));
  frame('chip', gate, CHW, 1.0, XCHIP, ZL, FT + 0.04);
  const chip = put(gate, noShadow(plate(['new_log_number', '= 47'], CHW, 1.0, GOLD, { r: 0.05 })), XCHIP, FT + 0.04, ZL);
  chip.add(noShadow(K.at(K.box(CHW + 0.08, 0.05, 1.08, INK, 0.06, { edges: false }), 0, -0.02, 0)));   // 墨色描边：和零件主色、橙边区分开

  // ── 牌子那一排（成员的值：纸白；这一步读 / 改的垫橙边）
  frame('bg', gate, VW, VD, GX[0], ZV);
  const bgP = put(gate, noShadow(plate('bg_error_ = OK', VW, VD, PAPER)), GX[0], FT, ZV);
  frame('hasimm', gate, VW, VD, GX[3], ZV);
  const hasImm = swap(gate, { f: noShadow(plate('has_imm_ = false', VW, VD, PAPER)), t: noShadow(plate('has_imm_ = true', VW, VD, PAPER)) }, GX[3], FT, ZV);
  frame('sched', gate, 2.6, VD, GX[4], ZV);
  const sched = swap(gate, { f: noShadow(plate('后台任务：没排', 2.6, VD, PAPER)), t: noShadow(plate('后台任务：已排上', 2.6, VD, PAPER)) }, GX[4], FT, ZV);
  // 后台线程：蓝色小人，站着（被叫醒了，在等大锁），前面一块牌
  const bgMan = person(BGC, { b: '后台' });
  put(gate, bgMan.g, XBG, FT, ZK - 0.2);
  bgMan.g.add(K.at(noShadow(plate('等大锁', 1.3, 0.55, PAPER)), 0, 0, 1.0));

  // ── 第 0 层的文件：12 格，前两格是现有的两个文件（卡顶印着文件名），其余是空位（印着第几个）；第 8、第 12 格连到前面的牌子
  const tray = put(gate, new T.Group(), 0, 0, 0);
  const slotX = (i) => TX + (i - 5.5) * SP, ZFLAG = ZK + TRD / 2 + 0.62, L0FILES = ['000039.ldb', '000036.ldb'];
  frame('tray', tray, TRW, TRD + 0.1, TX, ZK);
  put(tray, K.box(TRW, 0.06, TRD + 0.1, K.shade(color, 1.2), 0.05), TX, FT, ZK);
  for (let i = 0; i < 12; i++) {
    put(tray, K.box(SP - 0.08, 0.5, TRD, i < 2 ? PAPER : GREY, 0.03, i < 2 ? {} : { opacity: 0.45 }), slotX(i), FT + 0.06, ZK);
    if (i < 2) put(tray, K.silk(L0FILES[i], SP - 0.1, TRD - 0.08, { rot: true }), slotX(i), FT + 0.572, ZK);
    else {
      const num = put(tray, K.silk(String(i + 1), SP - 0.1, 0.42, { ink: INK }), slotX(i), FT + 0.572, ZK + 0.35);
      num.renderOrder = 2;
    }
  }
  const flagX = (i) => slotX(i) + SP / 2 - 0.95;
  for (const [i, t] of [[7, '第 8 个：放慢'], [11, '第 12 个：停写']]) {
    put(tray, noShadow(plate(t, 1.9, 0.62, color)), flagX(i), FT, ZFLAG);
    const len = ZFLAG - 0.31 - (ZK + TRD / 2);
    put(tray, noShadow(K.box(0.07, 0.03, len, INK, 0.02, { edges: false })), slotX(i), FT, ZK + TRD / 2 + len / 2);
  }
  put(tray, noShadow(plate('第 0 层：现有 2 个表文件', 2.7, VD, PAPER)), -5.45, FT, ZV);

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
    c: text(['内存表', '攒满了（演示：9 条）'], TW, KD, INK),
    d: text(['冻结了 · 只读', '等后台刷成文件'], TW, KD, INK),
  }, XA, 0, ZK);
  const memT = put(memG, tag('mem_', -0.6, TW), XA, FT, ZF);
  // imm_ 指着的空位：nullptr（半透明 + 虚线边 = 不存在）
  const nullG = put(gate, new T.Group(), XB, FT, ZK);
  nullG.add(K.box(TW, 0.25, KD, GREY, 0.06, { opacity: 0.5, edges: false }));
  nullG.add(K.at(dashRect(TW, KD), 0, 0.262, 0));
  nullG.add(K.at(text(['nullptr', '没有冻结表'], TW, KD, INK), 0, 0.262, 0));
  nullG.traverse((o) => { if (o.material && o.material.map) o.renderOrder = 2; });
  const immT = put(gate, tag('imm_', 0.6, TW, { outer: 1 }), XB, FT, ZF);
  // 新的内存表：出现在空块让出来的位置上，紧挨着旧表
  const tabY = put(gate, new T.Group(), XB, FT, ZK);
  limit(tabY, 0, 0, 0);
  tabY.add(K.box(TW, HLOW, KD, PAPER, 0.06));
  tabY.add(K.at(text(['新内存表 · 0 条', '已用约 4KB'], TW, KD, INK), 0, HLOW + 0.012, 0));

  // ── 日志文件、每个文件前面的 log::Writer 小盒，和指着它们的几个变量
  const logs = put(gate, new T.Group(), 0, 0, 0);
  frame('logA', logs, LW + 0.6, KD + 0.6, XL1, ZK);
  frame('logB', logs, LW + 0.6, KD + 0.6, XL2, ZK);
  frame('lognum', logs, NUMW, VD, XNUM, ZV);
  const log1 = put(logs, K.box(LW, LH, KD, PAPER, 0.05), XL1, FT, ZK);
  const log1Show = swap(logs, { a: text(['000041.log', '当前日志'], LW, KD, INK), b: text(['000041.log', '已关闭，没删'], LW, KD, INK) }, XL1, FT + LH + 0.012, ZK);
  const log2 = put(logs, new T.Group(), XL2, FT, ZK);
  log2.add(K.box(LW, LH, KD, PAPER, 0.05));
  const log2Show = swap(log2, { a: text(['000047.log', '新建 · 空的'], LW, KD, INK), b: text(['000047.log', '当前日志'], LW, KD, INK) }, 0, LH + 0.012, 0);
  function writerBox() {
    const g = new T.Group();
    g.add(K.box(WRW, 0.22, WRD, PAPER, 0.05));
    g.add(K.at(text(['写记录的', '对象'], WRW, WRD, INK), 0, 0.232, 0));
    return noShadow(g);
  }
  const wr1 = put(logs, writerBox(), XL1 + WRX, FT, WRZ);
  const wr1Ghost = put(logs, new T.Group(), XL1 + WRX, FT, WRZ);     // delete log_ 之后：半透明 + 虚线边
  wr1Ghost.add(K.box(WRW, 0.22, WRD, GREY, 0.05, { opacity: 0.35, edges: false }));
  wr1Ghost.add(K.at(dashRect(WRW, WRD), 0, 0.232, 0));
  wr1Ghost.add(K.at(text(['已删掉'], WRW, WRD, INK), 0, 0.232, 0));
  wr1Ghost.traverse((o) => { if (o.material && o.material.map) o.renderOrder = 2; });
  const wr2 = put(log2, writerBox(), WRX, 0, WRZ - ZK);
  const logfT = put(logs, tag('logfile_', -0.62, LW, { len: 1.5, w: 0.62 }), XL1, FT, ZF);
  const logT = put(logs, tag('log_', 0, WRW, { len: 1.0, w: 0.62, bd: WRD }), XL1 + WRX, FT, WRZ + WRD / 2);
  const lfileT = put(logs, tag('lfile', -0.62, LW, { len: 1.5, w: 0.62 }), XL2, FT, ZF);   // 局部变量 lfile
  const logNum = swap(logs, { a: noShadow(plate('logfile_number_ = 41', NUMW, VD, PAPER)), b: noShadow(plate('logfile_number_ = 47', NUMW, VD, PAPER)) }, XNUM, FT, ZV);
  const TAGS = { mem: memT, imm: immT, logf: logfT, log: logT, lfile: lfileT };

  // ══ 大锁 mutex_：三段都在。被谁拿着就摆在谁身边、涂成谁的颜色；没人拿是灰色、锁梁甩开
  const LBW = 1.7, LBH = 0.54, LBD = 1.0, S = 0.94, RC = S / 2, E = 0.03, LIFT = 0.14, SWING = (150 * Math.PI) / 180;
  const lock = put(group, new T.Group(), 0, FT, 0);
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
  const shackle = put(lock, new T.Group(), -S / 2, LBH, -0.3);
  shackle.add(K.solid(new T.TubeGeometry(path, 56, 0.11, 12, false), GREY));
  const lockName = swap(lock, { held: K.silk('mutex_', 1.5, 0.5, { ink: WHITE }), free: K.silk('mutex_', 1.5, 0.5, { ink: INK }) }, 0, LBH + 0.012, 0.2);

  // ══ 第三段的道具，都挂在 tl 底下
  const tl = put(group, new T.Group(), 0, 0, 0);
  // 时间线：e = 拿锁 / 放锁的那一下（墨色窄块）；c = 一件事（纸白格），带一段锁的色带：'A' = A 拿着，0 = 放开；maybe = 过关时可能临时放开
  const ITEMS = [['e', '拿锁', '1212 行'], ['c', '排到队尾', 'A'], ['e', '睡下放锁', '1215 行'], ['c', '等前一个', 0], ['e', '醒来拿锁', '1215 行'],
    ['c', '过关卡', 'A', 'maybe'], ['c', '合并批次', 'A'], ['c', '填上序号', 'A'],
    ['e', '放锁', '1235 行'], ['c', '写日志', 0], ['c', '写内存表', 0],
    ['e', '拿锁', '1247 行'], ['c', '记新序号', 'A'], ['c', '弹出叫醒', 'A'], ['e', '放锁', '返回时']];
  const EVW = 1.1, CW = 1.35, GW3 = 2.2, GAP = 0.07, MAYW = 0.75;
  const SPAND = (ZBAND + BANDD / 2) - (ZT - CELLD / 2), SPANZ = ((ZBAND + BANDD / 2) + (ZT - CELLD / 2)) / 2;   // 格子 + 色带一起的深度、中心
  const items = [];
  const X0 = -(ITEMS.reduce((s, [k, , , m]) => s + (k === 'e' ? EVW : m ? GW3 : CW) + GAP, -GAP)) / 2;
  ITEMS.reduce((x, [kind, a, b, maybe]) => {
    const w = kind === 'e' ? EVW : maybe ? GW3 : CW, g = put(tl, new T.Group(), x + w / 2, 0, 0);
    if (kind === 'e') {
      put(g, plate([a, b], w, SPAND, INK, { rot: true, h: 0.22 }), 0, FT, SPANZ);
    } else {
      const tw = maybe ? w - MAYW : w;
      put(g, plate(a, tw, CELLD, PAPER, { rot: true, h: 0.22 }), -(w - tw) / 2, FT, ZT);
      put(g, noShadow(plate(b ? 'A 拿着' : '放开', tw, BANDD, b ? CALL : GREY, { h: 0.1 })), -(w - tw) / 2, FT, ZBAND);
      if (maybe) {   // 过关卡里可能临时放开的一段：虚线边，没发生
        put(g, plate('可能临时放开', MAYW - 0.06, CELLD, GREY, { rot: true, h: 0.22, opacity: 0.4 }), tw / 2 + 0.03, FT, ZT);
        put(g, dashRect(MAYW - 0.06, CELLD), tw / 2 + 0.03, FT + 0.235, ZT);
        put(g, plate('放开', MAYW - 0.06, BANDD, GREY, { h: 0.1, opacity: 0.4 }), tw / 2 + 0.03, FT, ZBAND);
        put(g, dashRect(MAYW - 0.06, BANDD), tw / 2 + 0.03, FT + 0.115, ZBAND);
      }
    }
    items.push({ g, x0: x, x1: x + w, cx: x + w / 2, h: 0.22 });
    return x + w + GAP;
  }, X0);
  // 时间轴：时间线后面一根带箭头的长条
  const AX0 = X0 - 0.1, AX1 = -X0 + 0.1;
  put(tl, noShadow(K.box(AX1 - AX0 - 0.5, 0.06, 0.72, NAME, 0.04)), (AX0 + AX1 - 0.5) / 2, FT, ZAX);
  const axCone = new T.ConeGeometry(0.5, 0.8, 3);
  axCone.rotateZ(-Math.PI / 2);
  put(tl, noShadow(K.solid(axCone, NAME, { edges: false })), AX1 - 0.3, FT + 0.2, ZAX);
  for (const [x, t] of [[AX0 + 2.3, 'A 进 Write'], [0, '时间：从左往右 →'], [AX1 - 2.9, 'A 从 Write 返回']]) put(tl, K.silk(t, 4.2, 0.62, { ink: WHITE }), x, FT + 0.072, ZAX);
  // 游标：围住“这一步走过的那几项”的一圈橙色空心框（那几项跟着抬高一截）。做成空心，和实心的“A 拿着”色带分开
  const CURH = 0.22, CURT = 0.16, CURD = SPAND + 0.36;
  const cursor = put(tl, new T.Group(), 0, FT, SPANZ);
  const curL = put(cursor, K.box(CURT, CURH, CURD, CALL, 0.03), 0, 0, 0), curR = put(cursor, K.box(CURT, CURH, CURD, CALL, 0.03), 0, 0, 0);
  const curF = put(cursor, K.solid(new T.BoxGeometry(1, CURH, CURT).translate(0, CURH / 2, 0), CALL), 0, 0, CURD / 2 - CURT / 2);
  const curB = put(cursor, K.solid(new T.BoxGeometry(1, CURH, CURT).translate(0, CURH / 2, 0), CALL), 0, 0, -CURD / 2 + CURT / 2);
  noShadow(cursor);
  // 写队列 writers_：四格，左边是队首。四个小人：更早的那个写线程（前一个）、A、B、C
  put(tl, K.box(4.9, 0.06, 1.5, K.shade(color, 1.25), 0.06), 0, FT, ZQ);
  for (let i = 0; i < 4; i++) put(tl, noShadow(K.box(1.02, 0.03, 1.3, GREY, 0.05, { edges: false })), slotQ(i), FT + 0.06, ZQ);
  put(tl, noShadow(plate('writers_ 写队列 · 左边是队首', 4.9, 0.55, PAPER)), 0, FT, ZQL);
  const outPlate = put(tl, new T.Group(), 1.5, FT, ZOUT);
  outPlate.add(noShadow(K.box(6.2, 0.06, 1.3, PAPER, 0.06)));
  outPlate.add(K.at(K.silk('已出队', 1.1, 0.6), 2.5, 0.072, 0));
  const doneRings = [1, 2].map((j) => put(tl, noShadow(K.cyl(0.55, 0.05, GOLD)), outX(j), FT + 0.06, ZOUT));
  const PEOPLE = ['P', 'A', 'B', 'C'];
  const men = ['前一个', 'A', 'B', 'C'].map((name) => {
    const p = person(CALL, { n: name });
    put(tl, p.g, 0, FT + 0.09, ZQ);
    return p;
  });
  // 每一步队列里是谁：slot 第几格 / out 出队后排第几个；up 站着（醒着）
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
  const seqShow = swap(tl, { 100: noShadow(plate('最后序号 = 100', 2.8, 0.9, PAPER)), 103: noShadow(plate('最后序号 = 103', 2.8, 0.9, PAPER)) }, XSEQ, FT, ZQ);
  const wrote = put(tl, new T.Group(), 0, 0, 0);
  frame('log3', wrote, 2.3, KD, XLOG3, ZQ);
  wrote.add(K.at(K.box(2.3, LH, KD, PAPER, 0.05), XLOG3, FT, ZQ));
  wrote.add(K.at(text(['000041.log', '多了一条记录'], 2.3, KD, INK), XLOG3, FT + LH + 0.012, ZQ));
  frame('mem3', wrote, 2.3, KD, XMEM3, ZQ);
  wrote.add(K.at(K.box(2.3, HLOW, KD, PAPER, 0.06), XMEM3, FT, ZQ));
  wrote.add(K.at(text(['内存表', '6 条 → 9 条'], 2.3, KD, INK), XMEM3, FT + HLOW + 0.012, ZQ));

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   act 1 | 2 | 3   讲的是哪一段（默认 1）：决定地板颜色、横幅、摆哪一套道具
  //   lock            大锁在谁手里：'A' | 'W'（第二段的那个写线程）| 省略 = 没人拿
  //   hot [名字]       这一步正在读 / 正在改的东西，垫一圈橙边（名字见各处的 frame(...)）
  //   mv [名字]        这一步挪过的指针，套环涂橙：'mem' 'imm' 'logf' 'log' 'lfile'
  //  第一、二段：
  //   at 'in' | 0..4 | 5   线程站在入口 / 第几关前 / else 里          out 1   站到 break 出口上
  //   v 1 | 'yes' | 'no'   这一关的墨色结果牌（只在比较的那一步给）
  //   p [名字]         摆出来的道具：'bg' 'tray' 'mem' 'imm' 'hasimm' 'logs' 'sched' 'exit'
  //   full 1          当前内存表攒满了
  //   sw 0..8         换表做到第几步：1 拿到新文件号  2 建了新日志  3 删了写日志对象、关了旧日志
  //                   4 日志成员改指新日志  6 imm_ = mem_、has_imm_ 置真  7 mem_ 指向新表  8 后台任务排上了
  //   loop 1          长墙亮起（回到循环开头）
  //  第三段：
  //   cur [起, 止]     时间线游标盖住第几项到第几项（省略 = 不显示游标）
  //   q 0..4          写队列里是谁，见 QCFG          batch 1   合并后的批次那块牌
  //   seq 100 | 103   “最后序号”那块牌               wrote 1   日志和内存表（已经写进去了）
  function pose(s) {
    const act = s.act || 1, sw = s.sw || 0, at = s.at, on = at != null && act !== 3, n = {};
    const gi = !on || at === 'in' ? -1 : at;
    [n.wx, n.wz] = !on || gi < 0 ? [XIN, ZL] : s.out ? [XOUT, ZV] : at === 5 ? [XELSE, ZL] : [WALKX(at), ZL];
    for (let k = 0; k < 5; k++) n['b' + k] = k < gi ? 1 : 0;
    n.xh = s.full ? HFULL : HLOW;
    n.mx = sw >= 7 ? XB : XA; n.ix = sw >= 6 ? XA : XB; n.lx = sw >= 4 ? XL2 : XL1;
    n.lk = s.lock ? 1 : 0;
    const cur = act === 3 && s.cur, [i0, i1] = cur || [0, 0];
    n.cs = cur ? 1 : 0;
    n.c0 = items[i0].x0; n.c1 = items[i1].x1;
    items.forEach((it, i) => { n['t' + i] = cur && i >= i0 && i <= i1 ? 1 : 0; });
    const Q = QCFG[s.q || 0];
    PEOPLE.forEach((name, j) => {
      const c = act === 3 && Q[name];
      n['ps' + j] = c ? 1 : 0; n['ph' + j] = c && c.up ? 1 : 0;
      [n['px' + j], n['pz' + j]] = !c ? [0, ZQ] : c.out != null ? [outX(c.out), ZOUT] : [slotQ(c.slot), ZQ];
    });
    // 大锁站哪：第一、二段跟着关卡前的线程（在它身后；站在入口时在它前面）；第三段被 A 拿着时在 A 身后，没人拿时回后排
    if (act !== 3) {   // 一般在线程身后；站在入口、else 里时在它前面（身后是栏杆）
      n.ks = 0.65; n.kx = n.wx + (gi < 0 || at === 5 ? 0.95 : -0.85); n.kz = n.wz;
    }
    else if (s.lock && Q.A) {
      const a = Q.A; n.ks = 0.62;
      [n.kx, n.kz] = a.out != null ? [outX(a.out) - 1.2, ZOUT] : [slotQ(a.slot), ZQ - 1.12];
    } else { n.ks = 0.85; n.kx = LK3X; n.kz = LK3Z; }
    return { n, d: { act, at, gi, sw, v: s.v, full: !!s.full, p: new Set(s.p || []), hot: new Set(s.hot || []), mv: new Set(s.mv || []), loop: !!s.loop,
      lock: s.lock || 'free', q: s.q || 0, batch: !!s.batch, seq: s.seq, wrote: !!s.wrote } };
  }
  function apply({ n, d }) {
    const a12 = d.act !== 3, has = (k) => a12 && d.p.has(k);
    K.paint(floor, d.act === 2 ? floor2C : floorC); banner(d.act);
    gate.visible = a12; tl.visible = !a12;
    // 关卡
    walker.g.position.x = n.wx; walker.g.position.z = n.wz; walker.say(d.act === 2 ? 'W' : 'A');
    booms.forEach((p, k) => { p.rotation.x = 1.35 * n['b' + k]; });
    counters.forEach((c, k) => {
      const now = d.v && k === d.gi;
      K.paint(c.body, now ? INK : GREY);
      c.show(!now ? 'idle' : k === 2 ? (d.v === 'no' ? 'no' : 'yes') : 'res');
    });
    K.paint(elseBody, d.at === 5 ? CALL : GREY); elseShow(d.at === 5 ? 'now' : 'idle');
    K.paint(wallTop, d.loop ? CALL : wallC);
    // 道具
    bgP.visible = has('bg'); tray.visible = has('tray'); exitG.visible = has('exit');
    memG.visible = has('mem'); tabX.scale.y = n.xh; tabXShow.g.position.y = FT + n.xh + 0.012;
    tabXShow(d.sw >= 7 ? 'd' : d.full ? 'c' : 'a'); K.paint(tabX, d.sw >= 7 ? GREY : PAPER);
    memT.position.x = n.mx; immT.position.x = n.ix; immT.visible = has('imm');
    nullG.visible = has('imm') && d.sw < 6; tabY.visible = has('mem') && d.sw >= 7;
    hasImm.g.visible = has('hasimm'); hasImm(d.sw >= 6 ? 't' : 'f');
    sched.g.visible = has('sched'); sched(d.sw >= 8 ? 't' : 'f'); bgMan.g.visible = has('sched') && d.sw >= 8;
    logs.visible = has('logs'); log2.visible = d.sw >= 2; lfileT.visible = d.sw >= 2 && d.sw <= 3; chip.visible = has('logs') && d.sw >= 1 && d.sw <= 4;
    wr1.visible = d.sw < 3; wr1Ghost.visible = d.sw === 3; wr2.visible = d.sw >= 4;
    logfT.position.x = n.lx; logT.position.x = n.lx + WRX;
    log1Show(d.sw >= 3 ? 'b' : 'a'); K.paint(log1, d.sw >= 3 ? GREY : PAPER); log2Show(d.sw >= 4 ? 'b' : 'a'); logNum(d.sw >= 4 ? 'b' : 'a');
    for (const k of Object.keys(TAGS)) K.paint(TAGS[k].userData.ring, d.mv.has(k) ? CALL : RING);
    for (const k of Object.keys(frames)) frames[k].visible = d.hot.has(k);
    // 大锁
    lock.position.x = n.kx; lock.position.z = n.kz; lock.scale.setScalar(n.ks);
    shackle.rotation.y = -SWING * (1 - Math.min(1, n.lk / 0.7));         // 上锁：先甩回再落下；开锁：先抬再甩
    shackle.position.y = LBH + LIFT * (1 - Math.max(0, (n.lk - 0.7) / 0.3));
    K.paint(lockBody, d.lock === 'free' ? GREY : CALL); lockName(d.lock === 'free' ? 'free' : 'held');
    // 时间线、写队列
    cursor.visible = n.cs > 0.02;
    const cw = n.c1 - n.c0 + 0.3 + CURT;
    cursor.position.x = (n.c0 + n.c1) / 2;
    curL.position.x = -cw / 2 + CURT / 2; curR.position.x = cw / 2 - CURT / 2; curF.scale.x = curB.scale.x = cw;
    items.forEach((it, i) => { it.g.position.y = CURH * n['t' + i]; });
    men.forEach((p, j) => {
      p.g.position.x = n['px' + j]; p.g.position.z = n['pz' + j]; vis(p.g, n['ps' + j]);
      lie(p, 1 - n['ph' + j]);
    });
    outPlate.visible = d.q === 4; doneRings.forEach((r) => { r.visible = d.q === 4; });
    batchP.visible = d.batch; seqShow.g.visible = d.seq != null; seqShow(d.seq); wrote.visible = d.wrote;
  }
  // 刚出现的东西直接出现在目的地，消失的东西原地消失，不满场飞
  const MOVERS = { cs: ['c0', 'c1'] };
  PEOPLE.forEach((_, j) => { MOVERS['ps' + j] = ['px' + j, 'pz' + j, 'ph' + j]; });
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

  // ── 小步骤。标注的锚点落在所说的东西的中心（页面把编号放到附近的空地上）
  const onWalker = (x, z = ZL) => [x, FT + 0.7, z], onCounter = (k) => [GX[k], FT + CH + 0.02, ZCT];
  const onVal = (x) => [x, FT + 0.09, ZV], onTab = (x, h) => [x, FT + h + 0.02, ZK], onLimit = (x) => [x, FT + HLIM + 0.02, ZK - KD / 2 - 0.345];
  const tipOf = (x, cx, len = 1.4, z0 = ZF) => [x + cx, FT + 0.08, z0 + len * 0.55];
  const onLog = (x) => [x, FT + LH + 0.02, ZK], onBoom = (k) => [GX[k] + 1.7, FT + 0.9, ZL + LD / 2 + 0.05];
  const onWr = (x) => [x + WRX, FT + 0.24, WRZ];
  const onItem = (i, dz = 0) => [items[i].cx, FT + CURH + items[i].h + 0.02, ZT + dz];   // 只用在游标盖住的那几项上
  const onBand = (i) => [items[i].cx, FT + CURH + 0.12, ZBAND];
  const lockAt = (x, z, s) => [x, FT + LBH * s, z];
  const onMan = (x, z = ZQ, up = 1) => [x, FT + (up ? 0.7 : 0.35), z];
  // 取景：[x0, z0, x1, z1]。不写就是全貌
  const VIEW = {
    g1: [-10.75, -5.45, -6.3, 4.3], g2: [-8.45, -4.7, -2.0, 4.2], g3: [-3.3, -4.7, 0.7, 4.45], g4: [-2.4, -4.7, 3.7, 4.45],
    g5: [-8.45, -4.7, 7.0, 4.2], logs: [4.4, -2.3, 10.75, 5.4], tabs: [-2.5, -0.6, 3.8, 4.6], sched: [-2.5, -0.6, 6.9, 4.6],
    loop: [-10.75, -5.45, 3.8, 4.6], act2: [-10.75, -1.9, 1.6, 5.45],
    tl0: [-10.75, -4.0, 1.2, 0.4], tlL: [-10.4, -3.9, 2.9, 2.4], tlM: [-6.2, -3.9, 6.0, 2.4], tlR: [-1.2, -3.9, 10.75, 2.4], tlEnd: [-2.2, -3.9, 10.75, 5.3],
  };
  const A1 = { act: 1, lock: 'A' }, A2 = { act: 2, lock: 'W', full: 1 }, SW = { ...A2, at: 5 }, A3 = { act: 3 };
  const LOGP = ['mem', 'imm', 'hasimm', 'logs'];
  const steps = [
    // ① 这一次：线程 A 写 kiwi
    { title: '写之前，先过一排关卡',
      text: '线程 A 要写 Put("kiwi", "7")。它已经拿到大锁 mutex_、排到了写队列的队首；动手写之前，Write 先调 MakeRoomForWrite(force) 看看“现在能不能写”。参数 force 的意思是“不管内存表满没满，都要换一张新表”：平常的写入传的是假，A 这次也是假；库里传真的只有 TEST_CompactMemTable：它调 Write 时不带批次（传空指针，db_impl.cc:645）；名字带 TEST，公开的 CompactRange 也会调它（593 行）。函数体是一个循环，里面一串“如果…否则如果…”，画成后面这一排关卡：亭顶印着条件和它成立时的后果。A 从左往右挨个判断，条件不成立就抬起这一关的栏杆，走到下一关。',
      code: ['db/db_impl.cc', 1329, 1336],
      state: { ...A1, at: 'in' },
      notes: [
        { at: onWalker(XIN), title: '线程 A', text: '橙色小人是调用方线程，站着表示在跑。源码注释写着进这个函数的前提：手里拿着大锁，并且排在写队列队首。' },
        { at: lockAt(XIN + 0.95, ZL, 0.65), title: '大锁 mutex_', text: 'DBImpl 里各线程共用的状态靠这一把锁保护。锁梁扣下、锁身涂成 A 的橙色、摆在 A 身边：此刻在 A 手里。' },
        { at: onBoom(0), title: '栏杆', text: '放下 = 还没判断到这一关；抬起 = 这一关判断过了、条件不成立，线程已经走过去。' },
      ] },
    { title: '第 1 关：后台出过错吗',
      view: VIEW.g1,
      text: '第一个判断看 bg_error_。库里有一个后台线程，专门把内存里的数据刷到磁盘、整理磁盘上的文件；它干活时要是失败过，错误就记在这个成员里，之后每次写入都在这一关带着这个错误返回，不再往下写。现在它是 OK，条件不成立，走向下一关。',
      code: ['db/db_impl.cc', 1337, 1340],
      state: { ...A1, at: 0, v: 1, p: ['bg'], hot: ['bg'] },
      notes: [
        { at: onVal(GX[0]), title: 'bg_error_', text: 'DBImpl 的成员，平时是 OK。纸白牌子是成员此刻的值；底下那圈橙边表示 A 这一步正在读它。' },
        { at: onCounter(0), title: '比较的结果', text: '墨色牌子只在比较的这一步出现：左边是看到的值，右边是结论。下一步它就收走，换回“第 1 关”。' },
      ] },
    { title: '第 2 关：第 0 层到 8 个了吗',
      view: VIEW.g2,
      text: '磁盘上的表文件（内存里的数据攒满后刷下去的、不再修改的有序文件）分成 7 层。第 0 层是直接刷下来的，文件之间键范围会重叠；后台线程再把它们往下整理。后台来不及时第 0 层会越积越多，所以这里数一数：到了 8 个，这次写入就先放开锁睡 1 毫秒，把 CPU 让给后台线程，醒来重新拿锁，从第 1 关再判断；同一次写入只这样睡一回。现在是 2 个，条件不成立，下一关。',
      code: ['db/db_impl.cc', 1341, 1352],
      state: { ...A1, at: 1, v: 1, p: ['bg', 'tray'], hot: ['tray'] },
      notes: [
        { at: [slotX(0.5), FT + 0.58, ZK], title: '现有 2 个文件', text: '第 0 层此刻的两个表文件，卡顶印着文件名：000039.ldb 和 000036.ldb。后面半透明的是空位，印着第几个，一共画了 12 格。' },
        { at: [slotX(7), FT + 0.58, ZK], title: '到 8 个：放慢', text: '第 8 格用细杆连着前面的牌子。源码注释给的理由：与其撑到上限把一次写入卡住好几秒，不如提前让每次写入各慢 1 毫秒。' },
        { at: onCounter(1), title: '2 对 8', text: '现有 2 个，没到 8 个，不用睡。' },
      ] },
    { title: '第 3 关：有地方，出关',
      view: VIEW.g3,
      text: '第三个判断看内存表：最新写入的数据先放在内存里的一张有序表里，mem_ 指着它。它已用的内存没超过上限（write_buffer_size，默认 4MB）就是还有地方，break 跳出循环，回到 Write 接着写。这张表只有 6 条，已用约 4KB——它的内存是一整块一整块（每块 4KB）要来的，再少也算一块。平常的写入大多在这里出关，后面两关走不到。',
      code: ['db/db_impl.cc', 1353, 1356],
      state: { ...A1, at: 2, out: 1, v: 'yes', p: ['bg', 'tray', 'mem', 'exit'], hot: ['tabA'] },
      notes: [
        { at: onTab(XA, HLOW), title: '已用的内存', text: '这片薄块的高度是已用的内存。高度只是示意：4KB 只有 4MB 的千分之一，按比例就看不见了。深灰舌片是变量的名牌：mem_ 的套环垫在谁底下，mem_ 就指着谁。' },
        { at: onLimit(XA), title: '上限 4MB', text: '薄块后面这堵矮墙的顶是上限。薄块远远低于墙顶：有地方。' },
        { at: onWalker(XOUT, ZV), title: 'break', text: 'A 走上出口：循环结束，函数返回“一切正常”，Write 往下写日志、写内存表。' },
      ] },
    // ② 之后：内存表攒满的那一次
    { title: '之后：内存表攒满了',
      view: VIEW.act2,
      text: '换一个时间点。写 kiwi 那次已经结束，现在是之后的另一次写入走到这排关卡前（另一个写线程，同样拿着大锁、排在队首）。不同的是内存表：它攒满了。真实要攒到默认 4MB，像 kiwi 这样的小记录约十几万条；演示里当它 9 条就满了，也就是 kiwi、fig、lime 写完后的那 9 条。地板换成了沙色，横幅换了字，表示时间变了。',
      code: ['db/db_impl.cc', 1331, 1336],
      state: { ...A2, at: 'in', p: ['mem'] },
      notes: [
        { at: [BANX, FT + 0.1, ZBAN], title: '换了时间', text: '横幅上写着现在讲的是哪一次。这个场景一共三段：① 写 kiwi 这次过关，② 内存表攒满时换表，③ 回到写 kiwi 那次看锁。' },
        { at: onTab(XA, HFULL), title: '攒满的内存表', text: '薄块长高了，顶过了后面那堵墙（上限 4MB）。' },
        { at: onWalker(XIN), title: '另一个写线程', text: '大锁照样涂成调用方的橙色，摆在它身边。' },
      ] },
    { title: '第 3 关：这次没地方',
      view: VIEW.g3,
      text: '前两关和上一次一样：没出过错；第 0 层还是 2 个。到第 3 关，“已用的内存不超过 4MB”不成立，这次不能 break，只能接着往下判断。',
      code: ['db/db_impl.cc', 1353, 1354],
      state: { ...A2, at: 2, v: 'no', p: ['mem'], hot: ['tabA'] },
      notes: [
        { at: onTab(XA, HFULL), title: '高过了墙顶', text: '已用的内存超过了上限。攒满的表不再往里写，要换一张新的。' },
        { at: onCounter(2), title: '条件不成立', text: '这一条是“有地方就 break”。没地方，落到下一个“否则如果”。' },
      ] },
    { title: '第 4 关：冻结表还在吗',
      view: VIEW.g4,
      text: '内存表攒满后先被“冻结”：不再改，等后台线程把它写成表文件，这期间由另一个指针 imm_ 指着。DBImpl 手里最多同时拿着两张表：一张在写，一张在刷。如果 imm_ 不是空指针，说明上一张还没刷完，不能再冻结一张，线程就在条件变量 background_work_finished_signal_ 上睡下（睡的时候大锁是放开的），后台干完一次活会叫醒所有等着的线程，醒来从第 1 关重新判断。现在 imm_ 是空指针，条件不成立，往下。',
      code: ['db/db_impl.cc', 1357, 1361],
      state: { ...A2, at: 3, v: 1, p: ['mem', 'imm', 'hasimm'], hot: ['tabB'] },
      notes: [
        { at: onTab(XB, 0.25), title: 'imm_ 是空的', text: '半透明、虚线边的空块表示空指针：此刻没有冻结的表，上一张早就刷完了。' },
        { at: tipOf(XB, 0.6), title: 'imm_', text: '另一个指针成员。它指着谁，谁就是那张“冻结了、等着刷盘”的表。' },
        { at: onVal(GX[3]), title: 'has_imm_', text: '“imm_ 有没有东西”的一份副本，是给不拿锁的后台线程看的（db_impl.h:179 的注释）。现在是 false，换表时会看到它变。' },
      ] },
    { title: '第 5 关：第 0 层到 12 个了吗',
      view: VIEW.g5,
      text: '再数一次第 0 层的文件，这回的线是 12 个：到了就不让写，线程同样睡在那个条件变量上。等多久？源码没有设上限：这个 Wait 不带超时；后台每干完一次活（db_impl.cc:705）或者出错（664）都会叫醒所有等着的线程，醒来从第 1 关重判——还是 12 个就再睡，后台出了错就在第 1 关带着错返回。源码这里只写了“文件太多，等”；理由可以从第 0 层的性质推出来：那里的文件键范围互相重叠，读一个键可能要挨个翻。现在还是 2 个，五个条件都没成立。',
      code: ['db/db_impl.cc', 1362, 1365],
      state: { ...A2, at: 4, v: 1, p: ['mem', 'imm', 'hasimm', 'tray'], hot: ['tray'] },
      notes: [
        { at: [slotX(11), FT + 0.58, ZK], title: '到 12 个：停写', text: '8 个是放慢，12 个是停下。两道关数的是同一排文件，线不一样。' },
        { at: onCounter(4), title: '2 对 12', text: '没到，不用等。' },
      ] },
    { title: '换表：先要一个新文件号',
      view: VIEW.logs,
      text: '五个条件都不成立，落到最后的 else：换表——开一个新日志，冻结旧表，换上一张空表；这一串都拿着大锁做，中间不放。第一件：向 VersionSet 要一个新文件号。VersionSet 管着“每一层有哪些文件”那张清单，也管着一个文件号计数器：日志、表文件、账本（MANIFEST，把清单每次变化记下来的文件）都从这里领号（领了没用上的号会还回去）。当前日志是 41 号，这次领到 47。',
      code: ['db/db_impl.cc', 1366, 1369],
      state: { ...SW, sw: 1, p: LOGP, hot: ['chip'] },
      notes: [
        { at: [XCHIP, FT + 0.14, ZL], title: 'new_log_number = 47', text: '局部变量，摆在线程脚边的车道上：它只属于这一次调用。金色是算定的值，这次换表一直用它。' },
        { at: onVal(XNUM), title: '当前是 41', text: '成员 logfile_number_：当前日志的文件号。' },
        { at: onLog(XL1), title: '42–46 去哪了', text: '示例数据里没有 42–46 号的文件。照源码，刷盘写出的表文件（db_impl.cc:510）、后台整理写出的表文件（812）也从这个计数器领号，所以 41 和 47 之间的号是这段时间被别的文件领走的；是哪些、现在还在不在，示例没给，这里不编。' },
      ] },
    { title: '换表：建新日志文件',
      view: VIEW.logs,
      text: '用 47 在磁盘上建日志文件 000047.log，局部变量 lfile 指着它。建不出来就把 47 还回去、带着错误 break；到这一步为止 DBImpl 的成员一个都没改。建文件是一次磁盘操作，大锁却一直在这个线程手里：这一下，新来的写线程排不进队（1212 行），读线程也开不了头（Get 第一行就拿这把锁，1124 行）。为什么允许这样，源码没有解释；代价就是这一下的停顿。它只建一个空文件（env_posix.cc:575 的 open），不写数据、不等落盘，而且每攒满一张内存表（默认约 4MB）才换一次。',
      code: ['db/db_impl.cc', 1370, 1376],
      state: { ...SW, sw: 2, p: LOGP, hot: ['logB'], mv: ['lfile'] },
      notes: [
        { at: onLog(XL2), title: '新日志文件', text: '刚建好，空的。文件名就是刚要来的那个号。' },
        { at: tipOf(XL2, -0.62, 1.5), title: 'lfile', text: '局部指针，指着新文件。套环橙色：这一步刚指上。' },
        { at: lockAt(XELSE + 0.95, ZL, 0.65), title: '锁一直拿着', text: '大锁还在写线程手里。别的线程想拿锁，都得等这一下做完。' },
      ] },
    { title: '关掉旧日志',
      view: VIEW.logs,
      text: '新日志有了，再收拾旧的：删掉写日志的对象 log_，把文件关上，删掉文件对象 logfile_。关文件时会先把缓冲里剩下的字节写出去，这也是在锁里做的；要是出错，最后写进去的数据可能没落稳，就记成后台错误，以后的写入都会被第 1 关拦下。磁盘上的 000041.log 并没有删：那张攒满的表里的数据还要靠它保底，等表刷成文件之后才删。',
      code: ['db/db_impl.cc', 1378, 1391],
      state: { ...SW, sw: 3, p: LOGP, hot: ['logA'] },
      notes: [
        { at: onWr(XL1), title: '写日志的对象删掉了', text: '半透明、虚线边表示已经不存在。log_ 这时指着一个没了的对象，logfile_ 也一样，下一步马上改；这一瞬间没有别人用它们：写日志的只有队首这个线程。' },
        { at: onLog(XL1), title: '关上了，没删', text: '变灰表示不会再往里写。文件还在磁盘上：那张表刷成文件之前要是崩溃重启，就靠它把表里的数据找回来。' },
      ] },
    { title: '日志换成新的',
      view: VIEW.logs,
      text: '三个赋值：logfile_ 改成 lfile 指着的新文件；logfile_number_ 记下 47；再给新文件配一个新的写日志对象（log::Writer），交给 log_。从这一刻起，后面的写入都追加到 000047.log。lfile、new_log_number 这两个局部变量用完了，从画面上收走。',
      code: ['db/db_impl.cc', 1393, 1395],
      state: { ...SW, sw: 4, p: LOGP, hot: ['lognum'], mv: ['logf', 'log'] },
      notes: [
        { at: tipOf(XL2, -0.62, 1.5), title: 'logfile_', text: '指着文件本身，套环从 000041.log 挪到了 000047.log。' },
        { at: tipOf(XL2 + WRX, 0, 1.0, WRZ + WRD / 2), title: 'log_', text: '指着新文件前面那个“写记录的对象”：往日志里追加一条记录，就是交给它，它再写进文件。' },
        { at: onVal(XNUM), title: '41 变成 47', text: '当前日志的文件号。冻结表刷完时会把这个号记进账本：比它小的日志都可以删了。' },
      ] },
    { title: '冻结：imm_ = mem_',
      view: VIEW.tabs,
      text: '把攒满的那张表交给 imm_：表本身一个字节都没动，只是多了一个指针指着它，此刻 mem_ 和 imm_ 指着同一张表。紧接着把 has_imm_ 置为真。它是原子变量，不拿锁也能读：后台线程整理文件时不拿大锁，没法直接看 imm_，就在干活的间隙瞄一眼 has_imm_（db_impl.cc:929），为真就先放下手里的活，去刷这张冻结的表。',
      code: ['db/db_impl.cc', 1396, 1397],
      state: { ...SW, sw: 6, p: LOGP, hot: ['hasimm'], mv: ['imm'] },
      notes: [
        { at: tipOf(XA, 0.6), title: 'imm_ 换了指向', text: '套环从空块挪到了这张表上（橙色），和 mem_ 里外两圈。原来那块空位没有指针指着了，收走。' },
        { at: onVal(GX[3]), title: '变成 true', text: 'has_imm_ 跟着 imm_ 一起改，专门给不拿锁的后台线程看。' },
      ] },
    { title: 'mem_ 换成一张新表',
      view: VIEW.tabs,
      text: '新建一张空的内存表，mem_ 改成指着它（下一行的 Ref 是给新表记一个引用）。旧表从此只剩 imm_ 指着：没有线程再往里写，只能读，等着刷盘。再把 force 置成假：平常的写入 force 本来就是假，这一行对它不起作用；它是给“force 为真”的那种调用准备的——不改回来，下一圈第 3 关不会放行：会在第 4 关等刚冻结的表刷完，然后再换一张表。注释说的就是“有地方就别再强制换”。',
      code: ['db/db_impl.cc', 1398, 1400],
      state: { ...SW, sw: 7, p: LOGP, hot: ['tabB'], mv: ['mem'] },
      notes: [
        { at: tipOf(XB, -0.6), title: 'mem_ 换了指向', text: '套环从旧表挪到新表。往后的写入都进这张新表。' },
        { at: onTab(XB, HLOW), title: '新的内存表', text: '就建在旧表旁边。空表也占约 4KB：建表时先要来一整块内存。' },
        { at: onTab(XA, HFULL), title: '冻结了', text: '变灰：只读。它没有被拷贝，也没有被搬动，只是换了个指针指着。' },
      ] },
    { title: '给后台派活',
      view: VIEW.sched,
      text: 'MaybeScheduleCompaction 也是一串判断：已经排过了？正在关库？出过错？没活可干？都不是（imm_ 不为空就是有活），于是把“已排上”记为真，把任务交给 Env（库用到线程、文件这些系统功能时经过的那层接口）的后台队列。写线程不等刷盘，马上回头。后台线程接到活，第一件事是拿大锁，而锁还在写线程手里，它得等。之后的事——把冻结的表写成表文件、把 imm_ 改回空指针、删掉旧日志、叫醒等在第 4 关的线程——在“内存表写满了”那条流程里演。',
      code: ['db/db_impl.cc', 670, 682],
      state: { ...SW, sw: 8, p: [...LOGP, 'sched'], hot: ['sched'] },
      notes: [
        { at: onVal(GX[4]), title: '已排上', text: '对应成员 background_compaction_scheduled_。有它在，同一时间只排一个后台任务。' },
        { at: [XBG, FT + 0.7, ZK - 0.2], title: '后台线程', text: '蓝色小人。站着：它被叫起来了，开工先要拿大锁（db_impl.cc:690），现在只能等。' },
        { at: tipOf(XA, 0.6), title: '要刷的就是它', text: 'imm_ 指着的这张表，会被写成表文件 000048.ldb。' },
      ] },
    { title: '再转一圈：这次有地方',
      view: VIEW.loop,
      text: 'else 分支正常走完没有 break（只有新日志建不出来才 break），循环回到开头，把每一关重新判断一遍：没出过错；第 0 层 2 个；到第 3 关，mem_ 现在指着刚建的空表，已用约 4KB，有地方，break。所以“换表”不是直接返回，而是改完状态以后重新过一遍关卡。这次写入会写进新日志 000047.log 和新的内存表。',
      code: ['db/db_impl.cc', 1353, 1356],
      state: { ...A2, at: 2, out: 1, v: 'yes', sw: 8, loop: 1, p: [...LOGP, 'sched', 'exit'], hot: ['tabB'] },
      notes: [
        { at: [WX - 7.2, FT + WALLH + 0.06, ZWALL], title: '回到循环开头', text: '长墙亮起：睡完、等完、换完表，都是从第 1 关重新来。' },
        { at: onTab(XB, HLOW), title: '这次看的是新表', text: '同一个判断，mem_ 指的表换了，结果就不一样了。' },
        { at: onWalker(XOUT, ZV), title: '出关', text: '返回 Write，接着写。' },
      ] },
    // ③ 回到 A 写 kiwi 那一次：看大锁
    { title: '回到写 kiwi 那一次：看锁',
      text: '时间拨回去：还是线程 A 写 kiwi 的那一次，从它刚进 DBImpl::Write 讲起，这一段只看大锁。关卡收起来了：前两段演的全部内容，在这一段里只是时间线上“过关卡”那一格。画面从后往前：没人拿时的大锁；一根时间轴；时间线，从左到右是 A 这次写入依次做的事；格子前面一条色带，标着那段时间锁在不在 A 手里；再往前是写队列。下一步推近了读时间线。',
      code: ['db/db_impl.cc', 1206, 1210],
      state: { ...A3, q: 0 },
      notes: [
        { at: [0, FT + 0.3, ZT], title: '时间线', text: 'A 的一次写入，从左到右。后面那根带箭头的长条是时间轴。' },
        { at: onMan(slotQ(0)), title: '更早的写线程', text: '排在队首，正在写日志。写日志时大锁是放开的，后来的线程才排得进队列。' },
        { at: lockAt(LK3X, LK3Z, 0.85), title: '此刻没人拿', text: '锁梁甩开、锁身是灰的，放在后排。谁拿到它，它就挪到谁身边、涂成谁的颜色。' },
      ] },
    { title: '推近：怎么读这条时间线',
      view: VIEW.tl0,
      text: '时间线上有三种东西。墨色窄块是拿锁、放锁的那一下，印着它在哪一行。纸白格是一件事。格子前面的色带说的是那段时间锁的状态：橙色 = A 拿着锁，浅灰 = 锁放开。“过关卡”那一格就是前两段演的 MakeRoomForWrite：它大部分时间拿着锁，右边那段虚线是“可能临时放开”——要是得睡 1 毫秒或者等后台，锁会在里面放开再拿回；写 kiwi 这一次直接在第 3 关出关，没发生。',
      code: ['db/db_impl.cc', 1221, 1222],
      state: { ...A3, q: 0 },
      notes: [
        { at: [items[0].cx, FT + 0.38, ZT], title: '墨色窄块', text: '拿锁或放锁的那一下。“1215 行”那两块是 cv.Wait() 在里面替它放、替它拿回。' },
        { at: [items[1].cx, FT + 0.12, ZBAND], title: '色带', text: '橙色 = 这段时间锁在 A 手里；浅灰 = 锁放开。' },
        { at: [items[5].x1 - MAYW / 2, FT + 0.24, ZT], title: '可能临时放开', text: '虚线边表示“可能有、这次没有”。1221 行的源码注释就写着：这里可能临时放锁、等一等。' },
      ] },
    { title: '拿锁，排到队尾',
      view: VIEW.tlL,
      text: 'A 进了 Write，先拿大锁：MutexLock 是一个局部对象 l，造出来的时候拿锁，函数结束它被销毁时放锁。拿到了锁，才把代表自己的那个 Writer 排到写队列 writers_ 的队尾——队列是各线程共用的，改它要拿着锁。',
      code: ['db/db_impl.cc', 1212, 1213],
      state: { ...A3, cur: [0, 1], q: 1, lock: 'A' },
      notes: [
        { at: onItem(0), title: '拿锁', text: '时间线上第一个墨色窄块。橙色空心框围住、垫高一截的，是这一步走过的那几项。' },
        { at: onMan(slotQ(1)), title: 'A 排在第二个', text: '前面还有那个更早的写线程。' },
        { at: lockAt(slotQ(1), ZQ - 1.12, 0.62), title: '锁在 A 手里', text: '锁梁扣下、涂成橙色，挪到了 A 身后。' },
      ] },
    { title: '不是队首：睡下，锁放开',
      view: VIEW.tlL,
      text: 'A 不是队首，于是在自己的条件变量上睡下。Wait 在睡着的同时放开大锁，所以“等前一个”底下的色带是浅灰的。锁放开了，别的线程才进得来：B、C 随后也是拿锁、排队、睡下、放锁；前一个线程写完日志，也才能把锁拿回去做收尾。',
      code: ['db/db_impl.cc', 1214, 1216],
      state: { ...A3, cur: [2, 3], q: 2 },
      notes: [
        { at: lockAt(LK3X, LK3Z, 0.85), title: '临时放开', text: '代码里这里没有单独的放锁语句：是 cv.Wait() 在睡下时替它放开，醒来时替它拿回。锁回到后排，灰色。' },
        { at: onMan(slotQ(1), ZQ, 0), title: '躺下 = 睡着', text: 'A、B、C 都睡在各自的条件变量上，只有队首那个站着干活。' },
      ] },
    { title: '被叫醒：拿回锁，成了队首',
      view: VIEW.tlL,
      text: '前一个线程写完了：它拿锁，把自己弹出队列，叫醒新的队首 A，然后返回、放锁。A 从 Wait 里出来时先把大锁拿回来，再回到 while 重查一遍：没有别人替它写完（done 还是假），而它已经是队首，于是往下走。',
      code: ['db/db_impl.cc', 1214, 1219],
      state: { ...A3, cur: [4, 4], q: 3, lock: 'A' },
      notes: [
        { at: onItem(4), title: '醒来拿锁', text: '还是 1215 行那个 Wait：它返回之前先把锁拿回来。' },
        { at: onMan(slotQ(0)), title: 'A 到了队首', text: '前一个已经出队，A 站起来了；B、C 还躺着。' },
        { at: lockAt(slotQ(0), ZQ - 1.12, 0.62), title: '又在 A 手里', text: '这是 A 第二次拿到锁。' },
      ] },
    { title: '锁里做三件事',
      view: VIEW.tlM,
      text: '锁合着，A 接连做三件事。过关卡：就是前两段演的那一排（这次在第 3 关直接出关，虚线那段没发生）。合并批次：把排在后面的 B、C 要写的也并进来，三条一起写。填序号：序号是每条写入领到的先后编号，此刻全库最后一个是 100，所以这一批从 101 起，kiwi / fig / lime 是 101 / 102 / 103。后两件在“写队列”零件里细演。这三件事读写的都是各线程共用的状态，所以拿着锁做。',
      code: ['db/db_impl.cc', 1221, 1228],
      state: { ...A3, cur: [5, 7], q: 3, lock: 'A', batch: 1, seq: 100, hot: ['batch'] },
      notes: [
        { at: onItem(5, 0), title: '过关卡', text: '第 ①、② 段讲的全部内容，都发生在时间线的这一格里。' },
        { at: [XBATCH, FT + 0.1, ZQ], title: '合并后的批次', text: '三条记录，起始序号 101。金色：这一批的内容和序号定下来了。它还只在内存里，没写进日志。' },
        { at: [XSEQ, FT + 0.1, ZQ], title: '最后序号 100', text: '全库已经用到的最后一个序号。A 只是读了它，这时还没改。' },
      ] },
    { title: '放开锁：写日志，写内存表',
      view: VIEW.tlR,
      text: 'A 放开大锁（1235 行），把合并后的批次作为一条记录追加到日志 000041.log（队首 A 没要求 sync，所以不等落盘），再把三条记录插进内存表。这两件事分别在“日志”和“内存表”零件里细演。敢放开锁，是因为这两样东西此刻只有队首 A 在写：别的写线程都排在队列里睡着，等 A 叫醒；换日志、换内存表也只在队首线程过关卡时发生。锁一放开，别的线程就能拿到它，去读数据，或者进来排队。',
      code: ['db/db_impl.cc', 1230, 1246],
      state: { ...A3, cur: [8, 10], q: 3, seq: 100, wrote: 1, hot: ['log3', 'mem3'] },
      notes: [
        { at: lockAt(LK3X, LK3Z, 0.85), title: '锁放开了', text: '灰色，锁梁甩开，回到后排。写日志、写内存表比锁里那几件事慢得多（要求 sync 时还要等磁盘）；要是拿着锁写，这段时间别的线程连读都开不了头。' },
        { at: [XLOG3, FT + LH + 0.02, ZQ], title: '只有 A 在写', text: '垫着橙边的两样是 A 正在写的。别的线程想写日志或内存表，都得先排到队首。' },
        { at: [XMEM3, FT + HLOW + 0.02, ZQ], title: '读的线程不受影响', text: '内存表允许一个线程写、别的线程同时读，读的一方不用锁。表里从 6 条变成 9 条。' },
      ] },
    { title: '再拿锁：记下新序号',
      view: VIEW.tlR,
      text: '写完，A 用 mutex_.Lock() 重新拿锁，接下来改的又是共用的状态：把全库的“最后序号”从 100 改成 103。读的线程靠这个数决定能看到哪些记录，所以要等三条都写进内存表以后才改——改完这一下，kiwi、fig、lime 才对别的线程可见。',
      code: ['db/db_impl.cc', 1247, 1257],
      state: { ...A3, cur: [11, 12], q: 3, lock: 'A', seq: 103, wrote: 1, hot: ['seq'] },
      notes: [
        { at: onItem(11), title: '第三次拿锁', text: '要是这时别的线程正拿着锁（比如读之前要记下此刻的序号），A 就在这里等一下。' },
        { at: [XSEQ, FT + 0.1, ZQ], title: '100 变成 103', text: '这个数记在 VersionSet 里。改之前，别的线程读到的还是 100，看不见序号 101–103 的三条。' },
      ] },
    { title: '弹出队列，叫醒 B、C',
      view: VIEW.tlEnd,
      text: '还在锁里：把 A、B、C 依次从写队列弹出来。A 是自己，不用管；B 和 C 的活已经被 A 一起干完了，替它们记上结果、把 done 置为真，再叫醒它们。队列里要是还有别人，再叫醒新的队首（这里已经空了）。被叫醒的线程要重新拿到大锁才能往下走，所以 B、C 站起来了，还得等 A 放锁。',
      code: ['db/db_impl.cc', 1260, 1274],
      state: { ...A3, cur: [13, 13], q: 4, lock: 'A', seq: 103, wrote: 1 },
      notes: [
        { at: onMan(outX(1), ZOUT), title: 'B、C 被叫醒', text: '脚下的金圈表示 done 已经置真。它们拿到锁后一看活干完了，直接返回，一个字节也没写。' },
        { at: [0, FT + 0.1, ZQ], title: '队列空了', text: '写队列也归大锁管：弹出、改 done、叫醒，都是拿着锁做的。' },
      ] },
    { title: '返回时自动放锁',
      view: VIEW.tlEnd,
      text: 'Write 返回（1276 行）。开头 1212 行造的那个 MutexLock 对象 l 在函数结束时被销毁，它的析构函数替 A 放锁——这一次放锁在 Write 的代码里看不到。数一遍这次写入：拿锁三回——1212 行造 l 时、1215 行 Wait 醒来时、1247 行 mutex_.Lock()；放锁三回——1215 行 Wait 睡下时、1235 行 mutex_.Unlock()、返回时 l 的析构。Write 里明写成 Lock / Unlock 调用的，只有 1247 和 1235 这两行。',
      code: ['db/db_impl.cc', 1276, 1277],
      state: { ...A3, cur: [14, 14], q: 4, seq: 103, wrote: 1 },
      notes: [
        { at: onItem(14), title: '放锁', text: '等着这把锁的线程（刚被叫醒的 B、C，后台线程，要读的线程）现在可以拿到它了。' },
        { at: lockAt(LK3X, LK3Z, 0.85), title: '锁空出来了', text: '整次写入里，锁合着的时候平常只做内存里的快活：改几个指针和数、把排队的批次抄到一起；写日志、写内存表这两件慢事，都在中间放开的那一段（换表那一次例外：建新日志文件、关旧日志文件都是在锁里做的）。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.6,
    title: '写之前的关卡和那把大锁',
    intro: '这是一次写入（Put）中间的一段：你的代码调 Put，DBImpl::Write 先让线程在写队列里排队；排到队首以后、动手写日志和内存表之前，要先过这里的一排关卡，过完才把数据交给日志和内存表。分三段看：① 线程 A 写 kiwi 这一次怎么过关；② 内存表攒满的那一次怎么换表（演示里当它 9 条就满）；③ 回到写 kiwi 那一次，看大锁什么时候合上、什么时候放开。本场景的画法：小人是线程（橙 = 调用方，蓝 = 后台；站着在跑，躺下睡着）；挂锁涂成谁的颜色、摆在谁身边，就在谁手里。',
    steps, set,
  };
}
