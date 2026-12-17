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
