// detok · DetokenizerManager + 增量反分词（板 D 上唯一的零件）
//
// 比喻：一台"token → 文字"的小印字机。右边是收包的进料口（出 token 管 ② 的 PULL 端，场景里 ② 从板的右边进来），
// 中间两条 token 带（一条请求一条，一包里有几条就用几条）往左走，带上两道游标拱门；左边是解码机头，
// 文字从机头前面吐到一条往右铺的纸带上，纸带右端是信封和出口槽 ③（前沿偏右，场景里 ③ 从板的前沿出去）；
// 后面一排是按 rid 查的状态表，右后角空着给绿色小人（睡在进料口旁边）。
//
// 部件 → 源码
//   进料口                 recv_from_scheduler：PULL、bind 在 detokenizer_ipc_name（managers/detokenizer_manager.py:101-104）；
//                          主线程 event_loop 阻塞在 sock_recv 上（:164-168）
//   token 带（每条 13 格）  DetokenizeState.decode_ids（managers/incremental_detokenize.py:122-139）：
//                          前 5 格淡色 = 首包 DetokenizeHeader 带来的提示尾 prompt_tail_ids（PROMPT_TAIL_LEN = 5，:22, :87-92）；
//                          后 8 格实色 = 这条请求的 8 个输出 id（默认非流式，一包 8 个，story.md 7.7）。
//                          格子涂请求身份色，第一个输出格上印 rid 字母
//   两道游标拱门           surr_offset（参照段起点）、read_offset（待读段起点）（:128-135）。默认非流式下
//                          from_header 置 surr=0、read=5，结束分支不再挪游标（:142-155, :238-246），所以两道拱门固定在格 0 前、格 5 前
//   解码机头               _grouped_batch_decode → tokenizer.batch_decode，两段一起解、再相减得 new_text
//                          （managers/detokenizer_manager.py:212-273, 331-334；incremental_detokenize.py:216）
//   纸带 + 文字            output_strs：这一包解出的新文字（incremental_detokenize.py:238-246）
//   信封                   BatchStrOutput，经回文本管 ③ PUSH 回主进程（detokenizer_manager.py:108-111, 168-171, 426-437）
//   后排状态表（3 格示意）  DetokenizeStateTable：按 rid 存 DetokenizeState，容量 65536（1 << 16，environ.py:795），
//                          满了踢最老的（incremental_detokenize.py:260-270），结束行删掉（:293-294；detokenizer_manager.py:358-359）
//
// 状态 { on = true, phase: 'sleep'|'decode'|'send', rows: rid[], text: '' }
//   sleep ：带空、表空、机头不亮、纸带空——整台机器静止，只有进料口的口子张着等包
//   decode：进料口亮（线程色），rows 里每条占一条带（5 淡 + 8 实）、表里占一格；机头亮；纸带印出 text
//   send  ：结束行已从表里删掉（表格变回空位），带调淡；纸带和信封亮起：这一包正被推回主进程
//   on:false：整台半透明 + 虚线外框（开机前）
// 线程色（绿）只涂在机构上（进料口、机头、纸带边）；请求身份色 A 玫红 / B 紫 / C 棕只涂在 token 格和表格上，
// 并且都印着字母。
export const demo = [
  { phase: 'sleep', rows: [], text: '' },
  { phase: 'decode', rows: ['A'], text: ' Paris ✨ is the right answer.' },
  { phase: 'send', rows: ['A'], text: ' Paris ✨ is the right answer.' },
  { phase: 'decode', rows: ['B', 'C'], text: ' Tokyo. Tokyo is the capital of Japan' },
  { on: false },
];

const PAPER = '#fffaf0', STEEL = '#ced4da', IRON = '#868e96', NAME = '#495057';
const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
const TAIL = 5, OUT = 8, CELLS = TAIL + OUT;   // 提示尾 5 个 + 8 个输出
const LANES = 2, TROWS = 3;                    // 一包最多两条（本演示）；状态表画 3 格示意
const MAXCH = 32;                              // 纸带上最多印几个字符，多了截断加 …

export default function detok(K, opts) {
  const T = K.THREE, group = new T.Group();
  const { w, d, color, label, sub } = opts;
  const HOT = opts.threads.detok;
  const dark = K.shade(color, 0.7), lite = K.shade(color, 1.75);
  const Y0 = 0.12;
  const put = (o, x, y, z, parent = group) => { parent.add(K.at(o, x, y, z)); return o; };

  // ── 受状态控制的部件：f(st) → [颜色, 不透明度]，切换时插值
  const ctl = [];
  const reg = (obj, f, paint = true) => { ctl.push({ obj, f, paint, c: new T.Color(STEEL), o: 1 }); return obj; };
  const dashBox = (bw, bh, bd, col = IRON) => {
    const l = new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(bw, bh, bd)),
      new T.LineDashedMaterial({ color: col, dashSize: 0.14, gapSize: 0.1, transparent: true }));
    l.computeLineDistances();
    l.position.y = bh / 2;
    return l;
  };

  group.add(K.box(w, Y0, d, color, 0.16));

  // ── 后排：状态表 DetokenizeStateTable
  const SZ0 = -d / 2 + 0.12, SZ1 = -1.2, SH = 0.5, SX0 = -w / 2 + 0.12, SX1 = 2.05;
  put(K.box(SX1 - SX0, SH, SZ1 - SZ0, dark, 0.08), (SX0 + SX1) / 2, Y0, (SZ0 + SZ1) / 2);
  const STY = Y0 + SH;
  const TLX1 = -0.95;                                   // 左边一块印表名
  put(K.box(TLX1 - SX0 - 0.1, 0.03, SZ1 - SZ0 - 0.16, lite, 0.05), (SX0 + 0.05 + TLX1 - 0.05) / 2, STY, (SZ0 + SZ1) / 2);
  put(K.silk('状态表', TLX1 - SX0 - 0.24, 1.0, { sub: '按 rid · 容量 65536', ink: K.inkOn(lite) }),
    (SX0 + 0.05 + TLX1 - 0.05) / 2, STY + 0.042, (SZ0 + SZ1) / 2);
  const RP = (SZ1 - SZ0 - 0.16) / (TROWS + 0.6), RD = RP * 0.78;   // 3 格 + 末尾一截"……"
  const RX0 = TLX1 + 0.1, RX1 = SX1 - 0.1, CHW = 0.56, OW = 0.36;
  const IX0 = RX0 + CHW + 0.08, IX1 = RX1 - 3 * (OW + 0.05);
  const rowZ = (i) => SZ0 + 0.08 + RP * (i + 0.5);
  const tableRows = [];
  for (let i = 0; i < TROWS; i++) {
    const z = rowZ(i), has = (st) => !!st.tableRows[i];
    reg(put(K.box(CHW, 0.07, RD, PAPER, 0.03), RX0 + CHW / 2, STY, z),
      (st) => (has(st) ? [RID[st.tableRows[i]] || IRON, 1] : [PAPER, 0.4]));
    // 一格 DetokenizeState：长条 = decode_ids，后面三小格 = surr_offset / read_offset / sent_offset
    reg(put(K.box(IX1 - IX0, 0.05, RD, PAPER, 0.03), (IX0 + IX1) / 2, STY, z), (st) => [PAPER, has(st) ? 1 : 0.4]);
    for (let q = 0; q < 3; q++) {
      reg(put(K.box(OW, 0.05, RD, STEEL, 0.03), IX1 + 0.05 + OW / 2 + q * (OW + 0.05), STY, z),
        (st) => [has(st) ? IRON : STEEL, has(st) ? 1 : 0.4]);
    }
    const letters = {};
    for (const r of Object.keys(RID)) letters[r] = put(K.silk(r, CHW - 0.1, RD - 0.06, { ink: '#ffffff' }), RX0 + CHW / 2, STY + 0.082, z);
    tableRows.push({ letters });
  }
  put(K.silk('……', 0.9, RP * 0.5, { ink: '#ffffff' }), (RX0 + RX1) / 2, STY + 0.012, SZ0 + 0.08 + RP * (TROWS + 0.3));

  // ── 中排：一块浅灰台面托住进料口、带、机头和纸带（线程色亮起时要和底板的绿分得开）
  const LZ = [-0.52, 0.22], LD = 0.64;                 // 两条带的中心 z、宽
  const BZ0 = LZ[0] - LD / 2 - 0.1, BZ1 = LZ[1] + LD / 2 + 0.1;
  const TZ0 = BZ1 + 0.18, TZ1 = TZ0 + 0.66;            // 纸带
  const DZ0 = BZ0 - 0.1, DZ1 = TZ1 + 0.12;
  put(K.box(w - 0.24, 0.03, DZ1 - DZ0, K.shade(STEEL, 1.1), 0.08), 0, Y0, (DZ0 + DZ1) / 2);
  const G = Y0 + 0.03;                                 // 台面顶
  const MX0 = 2.55, MX1 = w / 2 - 0.2;                 // 进料口（右）
  const PX0 = -w / 2 + 0.2, PX1 = -2.2;                // 机头（左）
  const BX0 = PX1 + 0.1, BX1 = MX0 - 0.1;              // 带：格 0 在左（机头边），新 token 从右（进料口边）接上
  const pitch = (BX1 - BX0 - 0.1) / CELLS, cw = pitch * 0.84;
  const cellX = (j) => BX0 + 0.05 + pitch * (j + 0.5);
  const edgeX = (j) => BX0 + 0.05 + pitch * j;         // 格 j 左边的缝
  const BH = 0.1;

  // 进料口：一个斗，上面开着黑口（出 token 管 ② 的 PULL 端）
  const MH = 0.55;
  reg(put(K.box(MX1 - MX0, MH, BZ1 - BZ0, STEEL, 0.08), (MX0 + MX1) / 2, G, (BZ0 + BZ1) / 2),
    (st) => [st.phase === 'decode' ? HOT : STEEL, 1]);
  put(K.box(MX1 - MX0 - 0.26, 0.02, BZ1 - BZ0 - 0.36, K.INK, 0.05, { edges: false }), (MX0 + MX1) / 2, G + MH, (BZ0 + BZ1) / 2);
  put(K.silk('②', MX1 - MX0 - 0.3, 0.5, { ink: '#ffffff' }), (MX0 + MX1) / 2, G + MH + 0.025, (BZ0 + BZ1) / 2);

  // 带的托盘
  put(K.box(BX1 - BX0, BH, BZ1 - BZ0, STEEL, 0.06), (BX0 + BX1) / 2, G, (BZ0 + BZ1) / 2);
  const CY = G + BH;
  const lanes = LZ.map((z, li) => {
    put(K.box(BX1 - BX0 - 0.06, 0.02, LD, K.shade(STEEL, 0.85), 0.04, { edges: false }), (BX0 + BX1) / 2, CY, z);
    for (let j = 0; j < CELLS; j++) {
      const tail = j < TAIL;
      reg(put(K.box(cw, 0.12, LD - 0.1, PAPER, 0.03), cellX(j), CY + 0.02, z), (st) => {
        const r = st.rows[li];
        if (!r || st.phase === 'sleep') return [PAPER, 0.35];
        const c = RID[r] || IRON;
        return [tail ? K.shade(c, 1.62) : c, st.phase === 'send' ? 0.4 : 1];
      });
    }
    const letters = {};
    for (const r of Object.keys(RID)) letters[r] = put(K.silk(r, cw - 0.02, LD - 0.2, { ink: '#ffffff' }), cellX(TAIL), CY + 0.152, z);
    return { letters };
  });

  // 两道游标拱门：surr_offset 在格 0 前，read_offset 在格 5 前；名牌挂在后柱顶上
  const AH = 0.62, PW = 0.07;
  const cursors = [['surr', 0], ['read', TAIL]].map(([name, j]) => {
    const x = edgeX(j), g = put(new T.Group(), x, CY, 0);
    for (const z of [BZ0 + 0.04, BZ1 - 0.04]) g.add(K.at(K.box(PW, AH, PW, IRON, 0.02), 0, 0, z));
    g.add(K.at(K.box(PW, PW, BZ1 - BZ0 - 0.02, IRON, 0.02), 0, AH, (BZ0 + BZ1) / 2));
    const tw = 0.74, td = 0.36, tz = BZ0 - td / 2 + 0.06;
    g.add(K.at(K.box(tw, 0.05, td, NAME, 0.04), tw / 2 - 0.04, AH - 0.02, tz));
    g.add(K.at(K.silk(name, tw - 0.08, td - 0.06, { ink: '#ffffff' }), tw / 2 - 0.04, AH + 0.042, tz));
    return { x, g };
  });

  // 解码机头
  const PH = 0.68;
  reg(put(K.box(PX1 - PX0, PH, BZ1 - BZ0, STEEL, 0.1), (PX0 + PX1) / 2, G, (BZ0 + BZ1) / 2),
    (st) => [st.phase === 'decode' ? HOT : STEEL, 1]);
  put(K.box(PX1 - PX0 - 0.2, 0.03, 0.62, PAPER, 0.05), (PX0 + PX1) / 2, G + PH, (BZ0 + BZ1) / 2);
  put(K.silk('解码', PX1 - PX0 - 0.3, 0.52, { ink: K.INK }), (PX0 + PX1) / 2, G + PH + 0.042, (BZ0 + BZ1) / 2);
  // 出纸口：机头前面一道黑缝
  put(K.box(PX1 - PX0 - 0.3, 0.08, 0.05, K.INK, 0.02, { edges: false }), (PX0 + PX1) / 2, G + 0.05, BZ1 + 0.02);

  // ── 纸带（文字）+ 信封（发出去）
  const TX0 = -w / 2 + 0.3, TX1 = 1.8;
  reg(put(K.box(TX1 - TX0 + 0.28, 0.03, TZ1 - TZ0 + 0.24, STEEL, 0.06), (TX0 + TX1) / 2, G, (TZ0 + TZ1) / 2),
    (st) => [st.phase === 'send' ? HOT : IRON, 1]);
  reg(put(K.box(TX1 - TX0 - 0.04, 0.04, TZ1 - TZ0 - 0.04, PAPER, 0.03), (TX0 + TX1) / 2, G + 0.03, (TZ0 + TZ1) / 2),
    (st) => [PAPER, st.text ? 1 : 0.5]);
  const TY = G + 0.082;
  const texts = new Map();
  const textMesh = (s) => {
    if (!texts.has(s)) texts.set(s, put(K.silk(s, TX1 - TX0 - 0.2, TZ1 - TZ0 - 0.14, { ink: K.INK, bold: false }), (TX0 + TX1) / 2, TY, (TZ0 + TZ1) / 2));
    return texts.get(s);
  };
  // 信封：BatchStrOutput，压在纸带右端的出口槽上，经回文本管 ③ 从前沿推回主进程
  const EW = 1.0, ED = 0.66, EX = 2.7, EZ = (TZ0 + TZ1) / 2;
  const CZ0 = TZ0 - 0.06, CZ1 = d / 2 - 0.06;          // 出口槽：从纸带那一排一直通到前沿
  put(K.box(EW + 0.2, 0.06, CZ1 - CZ0, IRON, 0.06), EX, Y0, (CZ0 + CZ1) / 2);
  put(K.box(EW - 0.1, 0.02, 0.06, K.INK, 0.02, { edges: false }), EX, G + 0.03, CZ1 - 0.12);
  put(K.silk('③', 0.5, 0.5, { ink: '#ffffff' }), EX, G + 0.042, CZ1 - 0.5);
  const env = put(new T.Group(), EX, G, EZ);
  env.add(K.box(EW, 0.12, ED, IRON, 0.03));
  const flap = new T.Shape([new T.Vector2(-EW / 2 + 0.04, 0), new T.Vector2(EW / 2 - 0.04, 0), new T.Vector2(0, -ED * 0.5)]);
  const fg = new T.ExtrudeGeometry(flap, { depth: 0.02, bevelEnabled: false });
  fg.rotateX(Math.PI / 2);
  env.add(K.at(K.solid(fg, PAPER), 0, 0.14, -ED / 2 + 0.02));
  env.add(K.at(K.silk('③', 0.3, 0.3, { ink: '#ffffff' }), 0.3, 0.13, ED / 2 - 0.18));

  // ── 名字牌（前沿，出口槽左边）
  const NZ0 = DZ1 + 0.2, NZ1 = d / 2 - 0.15, NX0 = -w / 2 + 0.15, NX1 = EX - EW / 2 - 0.25;
  put(K.box(NX1 - NX0, 0.05, NZ1 - NZ0, dark, 0.08), (NX0 + NX1) / 2, Y0, (NZ0 + NZ1) / 2);
  if (label) put(K.silk(label, NX1 - NX0 - 0.3, Math.min(1.2, NZ1 - NZ0 - 0.2), { sub, ink: '#ffffff' }), (NX0 + NX1) / 2, Y0 + 0.062, (NZ0 + NZ1) / 2);

  // 开机前的虚线外框
  const ghost = put(dashBox(w - 0.04, 0.9, d - 0.04, K.INK), 0, 0.45, 0);

  // ── 状态
  const norm = (s) => {
    s = s || {};
    const phase = s.phase === 'decode' || s.phase === 'send' ? s.phase : 'sleep';
    const rows = phase === 'sleep' ? [] : (Array.isArray(s.rows) ? s.rows : []).slice(0, LANES);
    let text = phase === 'sleep' ? '' : String(s.text || '');
    if ([...text].length > MAXCH) text = [...text].slice(0, MAXCH - 1).join('') + '…';
    // 表里有这一格 = 正在解码；send 时结束行已经删掉（本演示每包都是结束包）
    const tableRows = phase === 'decode' ? rows : [];
    return { on: s.on !== false, phase, rows, text, tableRows };
  };
  const meshes = [];
  group.traverse((n) => { if (n.material && n !== ghost) meshes.push(n); });
  const nameSilks = new Set();
  group.traverse((n) => { if (n.material && n.material.map && n.position.z > NZ0 - 0.01 && n.position.z < NZ1 && n.position.x < NX1) nameSilks.add(n); });

  const apply = (st, k, from) => {
    ctl.forEach((it, i) => {
      const [c, o] = it.f(st), tc = new T.Color(c);
      it.c.copy(k >= 1 ? tc : from[i].c.clone().lerp(tc, k));
      it.o = from[i].o + (o - from[i].o) * k;
      if (it.paint) K.paint(it.obj, it.c);
      it.obj.userData.o = it.o;
    });
    for (const [i, r] of tableRows.entries()) for (const [id, m] of Object.entries(r.letters)) m.userData.show = st.tableRows[i] === id;
    for (const [li, ln] of lanes.entries()) for (const [id, m] of Object.entries(ln.letters)) {
      m.userData.show = st.rows[li] === id;
      m.userData.o = st.phase === 'send' ? 0.5 : 1;
    }
    for (const [s, m] of texts) m.userData.show = s === st.text;
    if (st.text) textMesh(st.text).userData.show = true;
    env.userData.show = st.phase === 'send';
    for (const c of cursors) c.g.userData.o = st.phase === 'sleep' ? 0.35 : 1;
    // 统一上不透明度；开机前整台 0.4，名字照常看得清
    const onF = st.on ? 1 : 0.4;
    ghost.visible = !st.on;
    const all = meshes.concat([...texts.values()].filter((m) => !meshes.includes(m)));
    for (const n of all) {
      let vis = true, o = n.userData.o ?? 1;
      for (let p = n; p && p !== group; p = p.parent) {
        if (p.userData.show === false) vis = false;
        if (p !== n && p.userData.o != null) o = Math.min(o, p.userData.o);
      }
      const f = nameSilks.has(n) ? 1 : onF;
      const silkish = !!n.material.map;
      n.visible = vis && o * f > 0.02;
      n.material.opacity = o * f;
      n.material.transparent = silkish || o * f < 0.999;
      if (!silkish) n.material.depthWrite = o * f >= 0.999;
      if (n.isMesh && !silkish) n.castShadow = o * f >= 0.999;
    }
  };
  let gen = 0;
  apply(norm({}), 1, ctl.map((it) => ({ c: it.c.clone(), o: it.o })));

  const legendY = CY + 0.14;
  return {
    group,
    top: Y0,
    stand: [(SX1 + w / 2) / 2 + 0.05, (SZ0 + SZ1) / 2],   // 右后角：进料口正后方，不挡带子和纸带
    set(state, animate) {
      const st = norm(state);
      const mine = ++gen, from = ctl.map((it) => ({ c: it.c.clone(), o: it.o }));
      if (!animate) { apply(st, 1, from); return; }
      K.tween(450, (k) => { if (mine === gen) apply(st, k, from); });
    },
    legend: [
      { at: [(MX0 + MX1) / 2, G + MH, (BZ0 + BZ1) / 2],
        title: '睡在管口等包',
        text: '主线程一直阻塞在出 token 管上，收到一包解一包，再推回主进程。',
        ref: ['python/sglang/srt/managers/detokenizer_manager.py', 164, 171] },
      { at: [cellX(2), legendY, LZ[0]],
        title: '提示尾 5 个',
        text: '首包带上提示的最后 5 个 token，让第一个输出也有左邻居可参照。',
        ref: ['python/sglang/srt/managers/incremental_detokenize.py', 87, 92] },
      { at: [cursors[1].x, CY + AH, (BZ0 + BZ1) / 2],
        title: '两根游标',
        text: '参照段和"参照段+新 token"各解一次，相减就是新文字。',
        ref: ['python/sglang/srt/managers/incremental_detokenize.py', 195, 216] },
      { at: [RX0 + CHW / 2, STY + 0.07, rowZ(1)],
        title: '按 rid 存状态',
        text: '每条请求一份游标状态，默认最多 65536 份，满了踢最老的；结束就删。',
        ref: ['python/sglang/srt/managers/incremental_detokenize.py', 260, 270] },
    ],
  };
}

// ───────────────────────── 进入内部：token 编号一个一个来，怎么增量地变回文字 ─────────────────────────
//
// 画面从后到前：
//   ① 最后排：左边是状态表 DetokenizeStateTable（按 rid 存一份 DetokenizeState），右边一排"收到的包"（Scheduler 经出 token 管发来的
//      BatchTokenIDOutput；流式时 8 包各 1 个编号，默认非流式时 1 包 8 个）
//   ② token 带 decode_ids：一格一个 token，上行是编号、下行是这个 token 单独解码的样子（␣ = 空格）；前 5 格浅灰 = header 带来的提示尾。
//      带的上方是两根游标 surr_offset（牌在缝左）、read_offset（牌在缝右），短杆指到它们所在的那条缝
//   ③ 带的下方两根横条：surr_ids = decode_ids[surr:read]（参照段）、read_ids = decode_ids[surr:]（参照段 + 待读段）
//   ④ 中排：左边"batch_decode"机器把两段各解成一串字（surr_text / read_text），右边"相减 · 查末尾"机器算 new_text、判断末尾是不是 �，
//      结果写在墨色牌上；new_text 和临时变量（printable、pending）在下一行
//   ⑤ 文字带：主进程已经收到的字符，一格一个字符；下面挂 decoded_text_len（已提交的字符数）和 sent_offset（已发出的字符数）
//   ⑥ 最前排：函数牌 + Detokenizer 主线程（绿色小人）；这一包发出的 output_strs[0]；BatchStrOutput 信封
//
// 部件 → 源码（路径从仓库根写起；下面 mgr/ = python/sglang/srt/managers/）
//   状态表                     DetokenizeStateTable / LimitedCapacityDict          mgr/incremental_detokenize.py:260-294
//   收到的包                   BatchTokenIDOutput；流式每步一包                     mgr/scheduler_components/output_streamer.py:595-610
//   token 带 decode_ids        DetokenizeState.decode_ids                          mgr/incremental_detokenize.py:133, 151, 178
//   surr_offset / read_offset  两根游标                                            mgr/incremental_detokenize.py:125-135, 226-227
//   两根横条                   decode_inputs 的 surr_ids / read_ids                 mgr/incremental_detokenize.py:199-205
//   batch_decode 机器          _grouped_batch_decode → tokenizer.batch_decode      mgr/detokenizer_manager.py:331-334
//   相减 · 查末尾 机器         DetokenizeState.step                                mgr/incremental_detokenize.py:216-246
//   文字带 + 两个下标          decoded_text_len、sent_offset                       mgr/incremental_detokenize.py:141-143, 228, 235, 245
//   信封                       BatchStrOutput                                       mgr/detokenizer_manager.py:428-432, 170-171
//
// 颜色按 model-spec 第十一节：橙 = 这一步读 / 写的；金 = 已经发出去、不会再改的字符；墨色牌 = 计算 / 判断结果；深灰白字 = 变量名牌；
// 半透明 + 虚线边 = 还没到 / 已删掉 / 假设。请求 A 的身份色（玫红）只用在 A 的字母牌上。
// 数据：story.md 7.2、7.3、7.7（stream=True 那张表）；每一包的游标、两段文字、new_text 照 .review/check/r1_detok_timeline.py 的输出
// （用 SGLang 自己的反分词代码 + 本机分词器跑出来的）；第 19 步（假设）的两串字是用同一个分词器算的。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, HOT = opts.threads.caller, MAN = opts.threads.detok, INK = K.INK;
  const LGREY = '#e9ecef', DGREY = '#868e96', GREY = '#ced4da', NAMEC = '#495057', PAPER_ = '#fffaf0', GOLD = '#e0b34a';
  const FNC = K.shade(color, 1.65), MACH = '#dee2e6';

  // ── 尺寸
  const SW = 24, SD = 14.6, FT = 0.12, PT = FT + 0.06;
  const U = 1.3, XP0 = -7.0;                                     // token 带：一格宽、位置 0 的 x
  const X = (p) => XP0 + p * U, SEAM = (b) => XP0 + (b - 0.5) * U;
  const C = 0.62, XC0 = -7.0;                                    // 文字带：一格宽、字符 0 的 x
  const XT = (i) => XC0 + i * C, TSEAM = (b) => XC0 + (b - 0.5) * C;
  const ZP = -6.0, ZCT = -4.55, ZB = -3.3, ZS = -2.15, ZR = -1.5;
  const ZM = -0.15, ZST = -0.6, ZRT = 0.3, ZNT = 1.3, ZT = 2.45, ZTT = 3.4, ZTT2 = 4.45, ZF = 5.95;
  const BD = 1.4, TD = 0.7;                                      // token 格的深；名牌的深

  // ── 数据（story.md 7.2 / 7.3 / 7.7）
  const IDS = [576, 6722, 315, 9625, 374, 12095, 25521, 101, 374, 279, 1290, 4226, 13];
  const PIECE = [' The', ' capital', ' of', ' France', ' is', ' Paris', ' �', '�', ' is', ' the', ' right', ' answer', '.'];
  const TEXT = [...' Paris ✨ is the right answer.'];          // 29 个字符
  const PKT = [[12095, '+ header'], [25521], [101], [374], [279], [1290], [4226], [13, 'length']];
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 字有多宽：按深 d 的牌子估（ASCII 半宽、中文全宽）
  const tw = (t, d = TD) => { let a = 0, c = 0; for (const ch of String(t)) (ch.charCodeAt(0) > 255 ? c++ : a++); return (0.2 * a + 0.34 * c) * d / 0.58 + 0.3; };
  const sp = (t) => t.replace(/ /g, '␣');
  const q = (t) => `'${t}'`;

  function dashRect(w, d, col, t = 0.05) {
    const g = new THREE.Group(), DL = 0.2, GAP = 0.12;
    const side = (len, horiz, off) => {
      const n = Math.max(1, Math.round((len + GAP) / (DL + GAP))), step = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + (i + 0.5) * step, l = step - GAP;
        const m = K.box(horiz ? l : t, 0.03, horiz ? t : l, col, 0.01, { edges: false });
        g.add(horiz ? K.at(m, c, 0, off) : K.at(m, off, 0, c));
      }
    };
    side(w, true, -d / 2); side(w, true, d / 2); side(d, false, -w / 2); side(d, false, w / 2);
    return noShadow(g);
  }
  // 一块印着字的平板，原点在底面中心。o.opacity 半透明，o.dash 虚线边颜色
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.opacity) g.children[0].material.depthWrite = false;
    if (o.dash) g.add(K.at(dashRect(w - 0.06, d - 0.06, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.1, (d - 0.04) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.04) / n)));
    g.userData.tint = g.children[0];
    return noShadow(g);
  }
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.05, opacity: 0.45, dash: DGREY, ink: DGREY });
  function frame(w, d, col, t = 0.09) {
    const g = new THREE.Group();
    for (const [bw, bd, x, z] of [[w + t, t, 0, -d / 2], [w + t, t, 0, d / 2], [t, d, -w / 2, 0], [t, d, w / 2, 0]]) g.add(K.at(K.box(bw, 0.05, bd, col, 0.02, { edges: false }), x, 0, z));
    return noShadow(g);
  }
  // 变量名牌：一圈"套环"（平时浅灰，这一步动了就是橙）+ 上面一块深灰白字的牌
  function tag(text, w = tw(text), d = TD) {
    const g = new THREE.Group(), ring = K.box(w + 0.14, 0.05, d + 0.14, GREY, 0.06);
    g.add(ring, K.at(plate(text, w, d, NAMEC, { h: 0.06 }), 0, 0.05, 0));
    g.userData.tint = ring;
    return noShadow(g);
  }
  // 贴在一条缝上的名牌：牌子在缝的左边（side -1）/ 右边（+1），缝上一根短杆伸到 dz 处（所指那条带的边）
  function edgeTag(text, side, dz) {
    const g = new THREE.Group(), w = tw(text), t = tag(text, w);
    g.add(K.at(t, side * (w / 2 + 0.07), 0, 0));
    const post = K.box(0.1, 0.04, Math.abs(dz), GREY, 0.02, { edges: false });
    g.add(K.at(post, 0, 0.01, dz / 2));
    g.userData.tint = t.userData.tint;
    g.userData.post = post;
    return noShadow(g);
  }
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }
  // 机器：一个矮台子，顶上一块纸白牌写它干什么
  function machine(lines, w, d) {
    const g = new THREE.Group();
    g.add(K.box(w, 0.3, d, MACH, 0.1));
    g.add(K.at(plate(lines, w - 0.24, d - 0.24, PAPER_, { h: 0.04 }), 0, 0.3, 0));
    return noShadow(g);
  }

  // ── 常驻：地板
  group.add(K.box(SW, FT, SD, K.shade(color, 1.85), 0.2));

  // ── 状态 → 画面（字段都可省）
  //   pk     { mode: 'one'|'stream', cur: [包号], done: 已处理完几包 }   cur 橙、已处理的灰、没到的虚线
  //   table  'A' | 'Ahot' | 'gone'                     状态表里 A 那一行          hdr  显示 header 的 prompt_tail_ids
  //   band   { n, hot: [位置], nHot }                  token 带有几格、这一步写的格、格数是不是这一步变的
  //   surr / read  [b, 动了]                            两根游标（缝号）
  //   seg    { s: [a, b], r: [a, b], hot }              两根横条
  //   mid    显示两台机器     mach 'dec' | 'sub'  这一步在转的机器
  //   st / rt / nt  [字, 这一步写的]                    surr_text / read_text / new_text
  //   tv     [名字, 值]                                 临时变量（printable、pending）
  //   vd     { t: [行], w, x, z }                       墨色结果牌（缺省在中排右边）
  //   tape   { n, hot: [a, b] }                         文字带：前 n 个字符已发出，[a, b) 是这一步发的
  //   dtl / sent  [b, 动了]                             decoded_text_len / sent_offset
  //   out    [字, 这一步写的]   env  信封               fn  [函数, 小字]   hyp  假设横幅
  function build(s, W) {
    // 收到的包
    if (s.pk && s.pk.mode === 'one') {
      W('pk1|one', () => plate(['包 1（默认非流式）：8 个 id', '+ header · finish_reason = length'], 7.6, 1.3, (s.pk.cur || []).includes(1) ? HOT : LGREY, { h: 0.1 }), [4.2, PT - 0.04, ZP]);
    } else if (s.pk) {
      const cur = s.pk.cur || [], done = s.pk.done ?? (cur.length ? Math.min(...cur) - 1 : 0);
      PKT.forEach(([id, extra], i) => {
        const k = i + 1, lines = extra ? [`包 ${k} · ${id}`, extra] : [`包 ${k}`, String(id)];
        const x = -3.0 + i * 2.0;
        if (cur.includes(k)) W(`pk${k}|hot`, () => plate(lines, 1.9, 1.3, HOT, { h: 0.1 }), [x, PT - 0.04, ZP]);
        else if (k <= done) W(`pk${k}|done`, () => plate(lines, 1.9, 1.3, LGREY, { h: 0.06, ink: NAMEC }), [x, PT - 0.04, ZP]);
        else W(`pk${k}|ghost`, () => ghost(lines, 1.9, 1.3), [x, PT - 0.04, ZP]);
      });
    }
    // 状态表
    if (s.pk) {
      W('tbl.head', () => plate('DetokenizeStateTable · 按 rid 存', 7.4, 0.52, GREY, { h: 0.06 }), [-8.1, PT - 0.04, -6.45]);
      W('tbl.cap', () => plate('最多 65536 份【默认】，满了丢最旧的', 7.4, 0.46, LGREY, { h: 0.04, ink: NAMEC }), [-8.1, PT - 0.04, -5.28]);
      if (s.table === 'A' || s.table === 'Ahot') {
        const c = s.table === 'Ahot' ? HOT : PAPER_;
        W(`tbl.A|${c}`, () => plate('A → DetokenizeState', 6.3, 0.62, c, { h: 0.08 }), [-7.55, PT - 0.04, -5.86]);
        W('tbl.Aletter', () => plate('A', 0.9, 0.62, RID.A, { h: 0.08 }), [-11.3, PT - 0.04, -5.86]);
      } else W(`tbl.empty|${s.table || ''}`, () => ghost(s.table === 'gone' ? 'A 的状态已删掉' : '（空）', 7.4, 0.62), [-8.1, PT - 0.04, -5.86]);
    }
    if (s.hdr) W('hdr', () => plate('header.prompt_tail_ids = [576, 6722, 315, 9625, 374]', 10.6, 0.7, HOT, { h: 0.08 }), [2.4, PT - 0.04, ZCT]);

    // token 带
    if (s.band) {
      const b = s.band, hot = new Set(b.hot || []);
      W(`band.tag|${b.n}`, () => tag(['decode_ids', `${b.n} 个`], 2.3, 1.2), [SEAM(0) - 0.3 - 1.22, PT - 0.05, ZB], b.nHot ? HOT : GREY);
      W('band.A', () => plate('A', 0.7, 0.7, RID.A, { h: 0.1 }), [SEAM(0) - 0.3 - 2.44 - 0.55, PT - 0.04, ZB]);
      W(`band.tray|${b.n}`, () => noShadow(K.box(b.n * U + 0.16, 0.04, BD + 0.16, GREY, 0.06)), [(SEAM(0) + SEAM(b.n)) / 2, FT, ZB]);
      for (let p = 0; p < b.n; p++) {
        const c = hot.has(p) ? HOT : p < 5 ? LGREY : PAPER_;
        W(`band.c${p}|${c}`, () => plate([String(IDS[p]), sp(PIECE[p])], U - 0.1, BD, c, { h: 0.1, ink: p < 5 && !hot.has(p) ? NAMEC : undefined }), [X(p), PT, ZB]);
      }
    }
    // 两根游标：surr 牌在缝左、read 牌在缝右
    const curTag = (key, name, v, mv, side) => W(`${key}|${v}|${side}`, () => edgeTag(`${name} = ${v}`, side, ZB - BD / 2 - ZCT), [SEAM(v), PT - 0.04, ZCT], mv ? HOT : GREY);
    if (s.surr) curTag('surr', 'surr_offset', s.surr[0], s.surr[1], -1);
    if (s.read) curTag('read', 'read_offset', s.read[0], s.read[1], 1);
    // 两根横条（名字在左、切片写在右端）
    if (s.seg) {
      const bar = (key, name, [a, b0], z, hot) => {
        const lw = tw(name, 0.5), x0 = SEAM(a), x1 = SEAM(b0), c = hot ? HOT : '#adb5bd';
        W(`${key}.name`, () => tag(name, lw, 0.5), [SEAM(0) - 0.25 - lw / 2 - 0.07, PT - 0.05, z], hot ? HOT : GREY);
        W(`${key}.bar|${a}-${b0}|${c}`, () => noShadow(K.box(Math.max(x1 - x0 - 0.06, 0.1), 0.1, 0.46, c, 0.05)), [(x0 + x1) / 2, PT - 0.04, z]);
        const sl = `[${a}:${b0}]`, w = tw(sl, 0.5);
        W(`${key}.sl|${a}-${b0}`, () => plate(sl, w, 0.5, PAPER_, { h: 0.04 }), [x1 + 0.12 + w / 2, PT - 0.04, z]);
      };
      bar('segS', 'surr_ids 参照段', s.seg.s, ZS, s.seg.hot);
      bar('segR', 'read_ids 参照+待读', s.seg.r, ZR, s.seg.hot);
    }
    // 中排：两台机器 + 两串字 + new_text + 结果牌
    if (s.mid) {
      W('mDec', () => machine(['batch_decode', '分词器：编号 → 字'], 2.9, 1.6), [-10.3, PT - 0.04, ZM + 0.25]);
      W('mSub', () => machine(['相减 · 查末尾', 'step()'], 2.9, 1.7), [4.75, PT - 0.04, ZM]);
      if (s.mach === 'dec') W('mDecHot', () => frame(3.05, 1.75, HOT), [-10.3, PT + 0.3, ZM + 0.25]);
      if (s.mach === 'sub') W('mSubHot', () => frame(3.05, 1.85, HOT), [4.75, PT + 0.3, ZM]);
      const nameTag = (key, name, z) => W(`${key}.n`, () => tag(name, 2.4, 0.62), [-7.6, PT - 0.05, z], GREY);
      const txt = (key, name, [t, hot], z) => {
        nameTag(key, name, z);
        W(`${key}.v|${t}|${hot ? 1 : 0}`, () => plate(q(t), 9.2, 0.8, hot ? HOT : PAPER_, { h: 0.08 }), [-1.6, PT - 0.04, z]);
      };
      if (s.st) txt('st', 'surr_text', s.st, ZST);
      if (s.rt) txt('rt', 'read_text', s.rt, ZRT);
      if (s.nt) {
        nameTag('nt', 'new_text', ZNT);
        W(`nt.v|${s.nt[0]}|${s.nt[1] ? 1 : 0}`, () => plate(q(s.nt[0]), 5.6, 0.8, s.nt[1] ? HOT : PAPER_, { h: 0.08 }), [-3.4, PT - 0.04, ZNT]);
      }
      if (s.tv) {
        W(`tv.n|${s.tv[0]}`, () => tag(s.tv[0], 2.4, 0.62), [1.0, PT - 0.05, ZNT], GREY);
        W(`tv.v|${s.tv[1]}`, () => plate(s.tv[1], 3.4, 0.8, HOT, { h: 0.08 }), [4.2, PT - 0.04, ZNT]);
      }
    }
    if (s.vd) W(`vd|${s.vd.t.join('|')}`, () => plate(s.vd.t, s.vd.w || 5.6, 0.66 * s.vd.t.length + 0.14, INK, { h: 0.08 }), [s.vd.x ?? 9.15, PT - 0.04, s.vd.z ?? ZM]);
    // 文字带
    if (s.tape) {
      const t = s.tape, [h0, h1] = t.hot || [t.n, t.n];
      W('tape.lbl', () => plate(['主进程', '收到的文字'], 2.6, 0.9, GREY, { h: 0.06 }), [TSEAM(0) - 0.25 - 1.3, PT - 0.04, ZT]);
      if (t.n) W(`tape.tray|${t.n}`, () => noShadow(K.box(t.n * C + 0.14, 0.04, 1.06, GREY, 0.06)), [(TSEAM(0) + TSEAM(t.n)) / 2, FT, ZT]);
      for (let i = 0; i < t.n; i++) {
        const c = i >= h0 && i < h1 ? HOT : GOLD;
        W(`tape.c${i}|${c}`, () => plate(sp(TEXT[i]), C - 0.06, 0.9, c, { h: 0.08 }), [XT(i), PT, ZT]);
      }
      const tTag = (key, name, [v, mv], z) => {
        const text = `${name} = ${v}`, side = TSEAM(v) + tw(text) + 0.2 > 11.8 ? -1 : 1;
        W(`${key}|${v}|${side}`, () => edgeTag(text, side, ZT + 0.45 - z), [TSEAM(v), PT - 0.04, z], mv ? HOT : GREY);
      };
      if (s.dtl) tTag('dtl', 'decoded_text_len', s.dtl, ZTT);
      if (s.sent) tTag('sent', 'sent_offset', s.sent, ZTT2);
    }
    // 最前排
    if (s.fn) {
      W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 4.6, 1.2, FNC, { h: 0.1 }), [-9.4, PT - 0.04, ZF]);
      W('man', () => person(MAN), [-6.4, PT - 0.04, ZF - 0.1]);
      W('manTag', () => plate('Detokenizer 主线程', 3.2, 0.55, NAMEC, { h: 0.05 }), [-6.4, PT - 0.04, ZF + 0.95]);
    }
    if (s.out) {
      W('out.n', () => tag('output_strs[0]', 3.1, 0.62), [-3.1, PT - 0.05, ZF], GREY);
      W(`out.v|${s.out[0]}|${s.out[1] ? 1 : 0}`, () => plate(s.out[0], 5.6, 0.8, s.out[1] ? HOT : PAPER_, { h: 0.08 }), [1.45, PT - 0.04, ZF]);
    }
    if (s.env) W('env', () => plate(['BatchStrOutput', '→ 回文本管 ③ → 主进程'], 4.4, 1.2, HOT, { h: 0.14 }), [6.9, PT - 0.04, ZF]);
    if (s.hyp) {
      W('hypFrame', () => dashRect(SW - 0.4, SD - 0.4, INK, 0.08), [0, FT + 0.01, 0]);
      W(`hyp|${s.hyp}`, () => plate(s.hyp, 10.4, 0.8, PAPER_, { h: 0.08, dash: INK }), [1.5, PT - 0.04, ZT]);
    }
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    build(state || {}, (key, make, p, col) => wanted.set(key, { make, p, col }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice(), col: null };
      group.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.col && it.col !== w.col && it.obj.userData.tint) {
        it.col = w.col;
        K.paint(it.obj.userData.tint, w.col);
        if (it.obj.userData.post) K.paint(it.obj.userData.post, w.col);
      }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const pl of plan) { pl.it.s = pl.s0 + (pl.s1 - pl.s0) * k; pl.it.p = pl.p0.map((v, j) => v + (pl.p1[j] - v) * k); place(pl.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 镜头和标注锚点
  const V = (x0, z0, x1, z1) => [x0, z0, x1, z1, 0.6];
  const cellAt = (p) => [X(p), PT + 0.12, ZB];
  const curAt = (b, side, name) => [SEAM(b) + side * (tw(`${name} = ${b}`) / 2 + 0.07), PT + 0.12, ZCT];
  const segAt = (a, b, z) => [(SEAM(a) + SEAM(b)) / 2, PT + 0.08, z];
  const txtAt = (z, x = -1.6) => [x, PT + 0.1, z];
  const vdAt = (x = 9.15, z = ZM) => [x, PT + 0.1, z];
  const charAt = (i) => [XT(i), PT + 0.1, ZT];
  const tTagAt = (v, z, name) => {
    const t = `${name} = ${v}`, side = TSEAM(v) + tw(t) + 0.2 > 11.8 ? -1 : 1;
    return [TSEAM(v) + side * (tw(t) / 2 + 0.07), PT + 0.12, z];
  };
  const pkAt = (k) => [-3.0 + (k - 1) * 2.0, PT + 0.12, ZP];
  const tblAt = () => [-7.55, PT + 0.1, -5.86];

  // ── 每一步的底子
  const fnPk = (k, f) => [f, `流式 · 第 ${k} 包（共 8 包）`];
  const S = (k, o) => ({ mid: 1, pk: { mode: 'stream', cur: [k] }, table: 'A', ...o });

  const steps = [
    { title: '默认：一包带来 8 个编号',
      text: 'Detokenizer 是单独的一个进程，它的主线程从出 token 管收 Scheduler 发来的 token 编号，解成文字，再推回主进程。外层课程用的是默认的非流式：Scheduler 等 A 生成满 8 个 token【假设：示例输出，不是真实模型跑出来的】才发，所以 Detokenizer 只收到一包，8 个编号一起来。后排左边是按 rid 存状态的表，右边是收到的包；中间那条是 token 带 decode_ids，上方两根游标。',
      code: ['python/sglang/srt/managers/scheduler_components/output_streamer.py', 615, 618],
      view: V(-11.8, -6.7, 11.8, -2.5),
      state: { pk: { mode: 'one', cur: [1] }, table: 'A', band: { n: 13 }, surr: [0], read: [5], fn: ['handle_batch_token_id_out', '默认非流式 · 只有这一包'] },
      notes: [
        { at: [4.2, PT + 0.12, ZP], title: '非流式：一包', text: '非流式请求每 50 个 token【默认】发一次，再加上结束时发一次（第 587、617 行）。A 只有 8 个，所以只在结束时发这一包。' },
        { at: cellAt(2), title: '浅灰 5 格：提示尾', text: '这一包附带 header，里面是提示的最后 5 个 token；后 8 格是 A 的输出。格子下行是这个 token 单独解码的样子，␣ 表示空格。' },
        { at: curAt(5, 1, 'read_offset'), title: '两根游标', text: 'surr_offset = 0、read_offset = 5，后面几步讲它们是干什么的。' },
      ] },
    { title: '一次解完，游标不动',
      text: '这一包带 finish_reason（length：按长度结束），走"结束分支"：参照段 decode_ids[0:5]（提示尾）和整条 decode_ids[0:13] 各解一次，相减就是 8 个 token 的全部文字，一次发出 29 个字符。游标一次都没动：结束分支不改 surr_offset / read_offset，A 的状态随即从表里删掉。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 238, 246],
      view: V(-11.8, -2.6, 11.8, 6.2),
      state: { mid: 1, band: { n: 13 }, seg: { s: [0, 5], r: [0, 13], hot: 1 }, mach: 'sub',
        st: [' The capital of France is'], rt: [' The capital of France is Paris ✨ is the right answer.'], nt: [' Paris ✨ is the right answer.', 1],
        vd: { t: ['有 finish_reason → 结束分支', '发 output_str[0:]，29 个字符'] },
        tape: { n: 29, hot: [0, 29] }, dtl: [0], sent: [29, 1], out: [q(' Paris ✨ is the right answer.'), 1], fn: ['handle_batch_token_id_out', '默认非流式 · 只有这一包'] },
      notes: [
        { at: segAt(0, 5, ZS), title: '参照段仍然要用', text: '非流式时游标不动，但仍要先解提示尾 5 个、再从整段里减掉它：A 的文字从提示尾之后开始。' },
        { at: tTagAt(0, ZTT, 'decoded_text_len'), title: '两个计数', text: 'decoded_text_len = 已提交的字符数，结束分支不提交，所以是 0；sent_offset = 已发出的字符数，直接记成 29。' },
      ] },
    { title: '换成流式：8 包各 1 个',
      text: '换一种调法：engine.generate(..., stream=True)【演示参数】。流式时 stream_interval 默认是 1，Scheduler 每处理完一次前向的结果就发一包——A 一共 8 包，每包 1 个编号，第 1 包附带 header，第 8 包带 finish_reason。下面一包一包看：游标怎么一格格往前走、半个字符怎么处理。画面先清空：表是空的，带上还没有格子。',
      code: ['python/sglang/srt/managers/scheduler_components/output_streamer.py', 595, 610],
      view: V(-4.2, -6.8, 12, -5.2),
      state: { pk: { mode: 'stream', cur: [] }, fn: ['event_loop：等下一包', '流式 · 还没收到包'] },
      notes: [
        { at: pkAt(1), title: '虚线 = 还没到', text: '8 包各带 1 个编号：12095、25521、101、374、279、1290、4226、13。' },
        { at: pkAt(8), title: '最后一包带 length', text: '第 8 个 token 生成后 A 按长度结束。' },
      ] },
    { title: '第 1 包：按 rid 建状态',
      text: '第 1 包到了：rid 是 A，附带 header（第一次发 A 的输出时才带，之后的包不带）。Detokenizer 看到 header，就在状态表里为 A 新建一份 DetokenizeState，之后每一包都按 rid 从表里取出这一份接着用。',
      code: ['python/sglang/srt/managers/detokenizer_manager.py', 284, 288],
      view: V(-11.8, -6.8, 8, -4.1),
      state: { pk: { mode: 'stream', cur: [1] }, table: 'Ahot', hdr: 1, fn: fnPk(1, '_update_detokenize_states') },
      notes: [
        { at: tblAt(), title: '按 rid 存一份', text: '一条请求一份状态：token 带、两根游标、已提交 / 已发出多少个字符。' },
        { at: [-8.1, PT + 0.06, -5.28], title: '满了丢最旧的', text: '容量 65536 = 1 << 16【默认】（environ.py:795）；放满后再放，先删最早放进去的那份（incremental_detokenize.py:265-268）。请求结束时删掉自己那份。' },
        { at: [2.4, PT + 0.1, ZCT], title: 'header：提示尾', text: '提示的最后 5 个 token：The capital of France is。' },
      ] },
    { title: 'decode_ids 先放提示尾',
      text: '新状态的 token 带 decode_ids 先放 header 里的 5 个提示尾 token；surr_offset = 0，read_offset = 5（= 提示尾的长度）。两根游标把带分成三段：surr_offset 左边的不再参与；surr_offset 到 read_offset 是"参照段"；read_offset 右边是"待读段"——还没变成文字的新 token，现在是空的。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 150, 155],
      view: V(-11.8, -5.0, 1.5, -2.6),
      state: { pk: { mode: 'stream', cur: [1] }, table: 'A', band: { n: 5, hot: [0, 1, 2, 3, 4], nHot: 1 }, surr: [0, 1], read: [5, 1], fn: fnPk(1, 'DetokenizeState.from_header') },
      notes: [
        { at: cellAt(2), title: '为什么带提示尾', text: '让第一个输出 token 也有左邻居可以一起解码。为什么是 5 个：PROMPT_TAIL_LEN = 5（第 22 行），源码没说理由。' },
        { at: curAt(0, -1, 'surr_offset'), title: 'surr_offset = 0', text: '游标指的是"缝"：0 号缝在第 0 格左边。' },
        { at: curAt(5, 1, 'read_offset'), title: 'read_offset = 5', text: '它右边的都是还没解成文字的 token。' },
      ] },
    { title: '接上 12095',
      text: 'append_row 先对账：之前收到 0 个，这包新来 1 个，Scheduler 报的累计输出数 completion_tokens = 1，0 + 1 = 1，对得上（对不上只打一条警告，照常解码）。然后把 12095 接到带尾，decode_ids 变成 6 个。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 166, 178],
      view: V(-11.8, -5.0, 3.5, -1.0),
      state: { pk: { mode: 'stream', cur: [1] }, table: 'A', band: { n: 6, hot: [5], nHot: 1 }, surr: [0], read: [5], fn: fnPk(1, 'append_row'),
        vd: { t: ['收到 0 + 新来 1 = 累计 1', '对得上 → 接到带尾'], x: -1.8, z: -1.75, w: 5.6 } },
      notes: [
        { at: cellAt(5), title: '12095', text: '单独解码是 " Paris"。' },
        { at: [-1.8, PT + 0.1, -1.75], title: '对账', text: '防丢包、乱序的检查：在 CI 里对不上会直接报错（第 191-192 行）。' },
      ] },
    { title: '切两段：参照段、读到尾',
      text: 'decode_inputs 从带上切两段：surr_ids = decode_ids[surr_offset:read_offset] = [0:5]，就是参照段；read_ids = decode_ids[surr_offset:] = [0:6]，参照段再加上待读的 12095。两段左端对齐，长段只比短段多出待读的那部分。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 199, 205],
      view: V(-11.8, -5.0, 3.5, -1.1),
      state: { pk: { mode: 'stream', cur: [1] }, table: 'A', band: { n: 6 }, surr: [0], read: [5], seg: { s: [0, 5], r: [0, 6], hot: 1 }, fn: fnPk(1, 'decode_inputs') },
      notes: [
        { at: segAt(0, 5, ZS), title: '为什么不只解新 token', text: '同一个 token 单独解和接在别人后面解，结果可能不一样：有的分词器单独解会丢掉前导空格【外部】；被拆开的字单独解只得到 �（第 3 包就是）。所以带着左邻居一起解，再减掉左邻居的字。' },
        { at: segAt(0, 6, ZR), title: '多出来的那格', text: '就是这一包新来的 12095。' },
      ] },
    { title: '两段各解成一串字',
      text: '两段一起交给分词器的 batch_decode（一次解一批），各得一串字：surr_text = " The capital of France is"，read_text = " The capital of France is Paris"。',
      code: ['python/sglang/srt/managers/detokenizer_manager.py', 331, 334],
      view: V(-11.8, -2.6, 3.2, 0.8),
      state: S(1, { band: { n: 6 }, surr: [0], read: [5], seg: { s: [0, 5], r: [0, 6] }, mach: 'dec',
        st: [' The capital of France is', 1], rt: [' The capital of France is Paris', 1], fn: fnPk(1, '_grouped_batch_decode') }),
      notes: [
        { at: [-10.3, PT + 0.4, ZM + 0.25], title: '分词器解码', text: '编号 → 字节 → 字符是分词器库做的【外部】；SGLang 负责把两段一起递过去。两串字来自本机用 SGLang 自己的反分词代码真跑（r1_detok_timeline.py）。' },
        { at: txtAt(ZRT, 2.0), title: '多了 " Paris"', text: '两串字左边完全相同。' },
      ] },
    { title: '相减得 "␣Paris"：干净',
      text: 'step 把长串减掉短串：new_text = read_text[len(surr_text):]，去掉前 25 个字符，剩下 " Paris"。再查一件事：new_text 的末尾是不是 �（Unicode 替换字符，分词器遇到半个字符时吐出来的）。不是，说明这段文字完整，可以提交。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 216, 223],
      view: V(-8.8, -1.1, 11.8, 1.8),
      state: S(1, { band: { n: 6 }, surr: [0], read: [5], mach: 'sub',
        st: [' The capital of France is'], rt: [' The capital of France is Paris'], nt: [' Paris', 1],
        vd: { t: ['read_text[25:] = " Paris"', '末尾不是 � → 干净'] }, fn: fnPk(1, 'DetokenizeState.step') }),
      notes: [
        { at: vdAt(), title: '墨色牌', text: '一次计算 / 判断的结果，用完就收。' },
        { at: txtAt(ZNT, -3.4), title: 'new_text', text: '这一包新增的文字。' },
      ] },
    { title: '提交：游标前移，发出',
      text: '干净的文字就提交：记进已解出的文字，decoded_text_len = 6；surr_offset ← read_offset = 5，read_offset ← 带长 6——刚解完的 12095 成了下一包的参照段。sent_offset = 6（已发出 6 个字符），这一包发出 " Paris"。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 224, 229],
      view: V(-8.6, -5.0, 3.8, 6.0),
      state: S(1, { mid: 0, band: { n: 6 }, surr: [5, 1], read: [6, 1], tape: { n: 6, hot: [0, 6] }, dtl: [6, 1], sent: [6, 1], out: [q(' Paris'), 1], fn: fnPk(1, 'DetokenizeState.step') }),
      notes: [
        { at: curAt(5, -1, 'surr_offset'), title: '两根游标都前移', text: 'surr 跳到原来 read 的位置，read 跳到带尾。' },
        { at: charAt(3), title: '文字带', text: '主进程累计收到的字符，一格一个；橙 = 这一包发的，金 = 之前发的。' },
        { at: tTagAt(6, ZTT2, 'sent_offset'), title: '两个计数', text: 'decoded_text_len = 已提交的字符数；sent_offset = 已发出的字符数。此刻都是 6。' },
      ] },
    { title: '第 2 包：接上 25521',
      text: '第 2 包到了，不带 header：按 rid 从表里取出 A 的那份状态（第 289 行），对账 1 + 1 = 2，把 25521 接到带尾，decode_ids 变成 7 个。游标还在 5 / 6：待读段就是这个 25521。',
      code: ['python/sglang/srt/managers/detokenizer_manager.py', 297, 304],
      view: V(-11.8, -6.8, 3.2, -2.6),
      state: S(2, { mid: 0, band: { n: 7, hot: [6], nHot: 1 }, surr: [5], read: [6], fn: fnPk(2, '_update_detokenize_states') }),
      notes: [
        { at: cellAt(6), title: '25521 单独解是 " �"', text: '✨ 在 UTF-8 里占 3 个字节，分词器把它拆成两个 token：25521 是空格加前两个字节，101 是最后一个字节（怎么拆是分词器的事【外部】）。' },
        { at: pkAt(2), title: '这包没有 header', text: 'header 只随第一次发出（req.py:1270-1274）。' },
      ] },
    { title: '解两段：末尾出了 �',
      text: '照第 1 包的做法切两段、解两串：参照段 [12095] → " Paris"，读到尾 [12095, 25521] → " Paris �"。参照段只剩一个 token：提示尾已经在 surr_offset 左边，不再参与。',
      code: ['python/sglang/srt/managers/detokenizer_manager.py', 322, 334],
      view: V(-11.8, -5.0, 3.5, 0.8),
      state: S(2, { band: { n: 7 }, surr: [5], read: [6], seg: { s: [5, 6], r: [5, 7], hot: 1 }, mach: 'dec',
        st: [' Paris', 1], rt: [' Paris �', 1], fn: fnPk(2, '_grouped_batch_decode') }),
      notes: [
        { at: segAt(5, 6, ZS), title: '参照段 [5:6]', text: '就是上一包刚解完的 12095。' },
        { at: txtAt(ZRT, 1.5), title: '半个字符', text: '只有 ✨ 的前两个字节，拼不出这个字，分词器先吐一个 �。' },
      ] },
    { title: '以 � 结尾：不提交',
      text: '相减得 new_text = " �"，末尾是 �，说明最后一个字还没收全。走另一支：不提交，两根游标都不动——下一包来了，从同一个参照段起再解一次，把 25521 和下一个 token 放在一起解。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 223, 233],
      view: V(-8.8, -5.0, 11.8, 1.8),
      state: S(2, { band: { n: 7 }, surr: [5], read: [6], mach: 'sub',
        st: [' Paris'], rt: [' Paris �'], nt: [' �', 1], vd: { t: ['read_text[6:] = " �"', '末尾是 � → 不提交，游标不动'], w: 6.0, x: 8.9 }, fn: fnPk(2, 'DetokenizeState.step') }),
      notes: [
        { at: vdAt(8.9), title: '末尾是 �', text: '源码注释：不完整的 UTF-8，只发可打印的前缀，不提交（第 231-233 行）。' },
        { at: curAt(6, 1, 'read_offset'), title: '游标不动', text: '还停在 5 / 6。为什么不能照常前移，第 19 步单独演。' },
      ] },
    { title: '先发可打印的前缀：空格',
      text: '不提交，但也不是什么都不发：find_printable_text(" �") 截到最后一个空格（含这个空格），得到 " "——这个空格已经确定，可以先发。sent_offset = decoded_text_len 6 + 1 = 7。主进程此刻收到 " Paris "；decoded_text_len 还是 6，多发的这 1 个字符成了"欠账"。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 234, 236],
      view: V(-8.8, 0.6, 11.8, 6.0),
      state: S(2, { band: { n: 7 }, surr: [5], read: [6], nt: [' �'], tv: ['printable', "' '"],
        vd: { t: ['find_printable_text(" �")', '截到最后一个空格 → " "'], x: 8.95, z: 1.25, w: 5.6 }, tape: { n: 7, hot: [6, 7] }, dtl: [6], sent: [7, 1], out: [q(' '), 1], fn: fnPk(2, 'find_printable_text') }),
      notes: [
        { at: charAt(6), title: '只发一个空格', text: '截法见第 65-68 行：以换行结尾就全发；最后一个字符是中日韩汉字也全发；否则发到最后一个空格为止。' },
        { at: tTagAt(7, ZTT2, 'sent_offset'), title: 'sent 比 decoded 多 1', text: '多出来的就是这个已发、未提交的空格。' },
      ] },
    { title: '第 3 包：101 接上，再解',
      text: '第 3 包 101 到了，接到带尾，decode_ids 8 个。游标还在 5 / 6，所以这回读到尾是 [12095, 25521, 101] 三个，解出 " Paris ✨"：三个字节凑齐，✨ 完整了。参照段仍是 [12095] → " Paris"。',
      code: ['python/sglang/srt/managers/detokenizer_manager.py', 322, 334],
      view: V(-11.8, -5.0, 3.5, 0.8),
      state: S(3, { band: { n: 8, hot: [7], nHot: 1 }, surr: [5], read: [6], seg: { s: [5, 6], r: [5, 8], hot: 1 }, mach: 'dec',
        st: [' Paris', 1], rt: [' Paris ✨', 1], fn: fnPk(3, '_grouped_batch_decode') }),
      notes: [
        { at: cellAt(7), title: '101 单独解是 "�"', text: '只有一个字节；和左边的 25521 一起解才是 " ✨"（本机用同一个分词器核过）。' },
        { at: segAt(5, 8, ZR), title: '待读段有 2 个', text: '上一包没提交的 25521 还在待读段里，这回和 101 一起解。' },
      ] },
    { title: '相减得 "␣✨"：干净',
      text: '相减：new_text = " Paris ✨" 去掉前 6 个字符 = " ✨"。末尾不是 �，干净，可以提交。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 216, 223],
      view: V(-8.8, -1.1, 11.8, 1.8),
      state: S(3, { band: { n: 8 }, surr: [5], read: [6], mach: 'sub',
        st: [' Paris'], rt: [' Paris ✨'], nt: [' ✨', 1], vd: { t: ['read_text[6:] = " ✨"', '末尾不是 � → 干净'] }, fn: fnPk(3, 'DetokenizeState.step') }),
      notes: [{ at: txtAt(ZNT, -3.4), title: '前面带着空格', text: '这个空格上一包已经发过了，下两步看怎么不重复发。' }] },
    { title: '提交：游标一下跨两格',
      text: '提交 " ✨"：decoded_text_len 6 + 2 = 8；surr_offset ← 6，read_offset ← 带长 8。read_offset 一下跨过 25521、101 两格：被拆开的那个字拼好了，两个 token 一起进了参照段。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 225, 227],
      view: V(-8.6, -5.0, 6.0, 4.9),
      state: S(3, { mid: 0, band: { n: 8 }, surr: [6, 1], read: [8, 1], tape: { n: 7 }, dtl: [8, 1], sent: [7], fn: fnPk(3, 'DetokenizeState.step') }),
      notes: [
        { at: curAt(8, 1, 'read_offset'), title: '6 → 8', text: '其余各包每次只前移一格。' },
        { at: tTagAt(8, ZTT, 'decoded_text_len'), title: 'decoded 超过了 sent', text: '只在这一瞬间：这一包的 sent_offset 下一步才更新。' },
      ] },
    { title: '扣掉欠账：只发 ✨',
      text: '欠账 pending = sent_offset 7 − decoded_text_len 6 = 1（第 222 行在提交之前就算好了）：上一包已经发过 new_text 的第 1 个字符，也就是那个空格。所以这一包只发 new_text[1:] = "✨"，空格不重复发。sent_offset ← decoded_text_len = 8。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 222, 229],
      view: V(-8.8, 0.6, 11.8, 6.0),
      state: S(3, { band: { n: 8 }, surr: [6], read: [8], nt: [' ✨'], tv: ['pending', '7 − 6 = 1'],
        vd: { t: ['pending = 1', '发 new_text[1:] = "✨"'], x: 8.95, z: 1.25, w: 5.2 }, tape: { n: 8, hot: [7, 8] }, dtl: [8], sent: [8, 1], out: [q('✨'), 1], fn: fnPk(3, 'DetokenizeState.step') }),
      notes: [
        { at: charAt(7), title: '主进程：" Paris ✨"', text: '空格（上一包发的）+ ✨（这一包发的），拼起来和一次解完的结果一样。' },
        { at: [4.2, PT + 0.1, ZNT], title: 'pending', text: '源码注释叫它"可打印、未提交"的那段文字（第 218-221 行）。' },
      ] },
    { title: '假设：第 2 包就前移游标',
      text: '假设：第 2 包遇到 � 时也照常提交、前移游标（源码不这么做）。那游标会是 6 / 7，第 3 包的参照段是 [25521] → " �"（2 个字符），读到尾 [25521, 101] → " ✨"（也是 2 个字符）。相减：" ✨" 去掉前 2 个字符，什么都不剩——✨ 跟着参照段一起被减掉了；下一包相减得 " is"，✨ 被跳了过去。所以遇到 � 要停住游标，等字凑齐。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 230, 233],
      view: V(-11.8, -5.0, 11.8, 3.0),
      state: S(3, { band: { n: 8 }, surr: [6], read: [7], seg: { s: [6, 7], r: [6, 8], hot: 1 }, mach: 'sub',
        st: [' �'], rt: [' ✨'], nt: ['', 1], vd: { t: ['" ✨"[2:] = ""', '✨ 被减掉了'] }, hyp: '假设：第 2 包时游标照常前移（源码不这么做）', fn: fnPk(3, '（假设）') }),
      notes: [
        { at: txtAt(ZST, 1.5), title: '参照段是半个字', text: '" �" 和 " ✨" 一样长，减完什么都不剩。两串字是本机用同一个分词器算的【推断：这条路径源码里不存在】。' },
        { at: vdAt(), title: '空串', text: '空的 new_text 也走"不提交"那一支（第 223 行要求 new_text 非空），什么都不发。' },
      ] },
    { title: '第 4 包：参照段是 ✨',
      text: '回到真实的流程。第 4 包 374 接上，decode_ids 9 个，游标 6 / 8。参照段 [25521, 101] 正是刚拼好的那个字 → " ✨"；读到尾 [25521, 101, 374] → " ✨ is"。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 199, 205],
      view: V(-11.8, -5.0, 6.0, 0.8),
      state: S(4, { band: { n: 9, hot: [8], nHot: 1 }, surr: [6], read: [8], seg: { s: [6, 8], r: [6, 9], hot: 1 }, mach: 'dec',
        st: [' ✨', 1], rt: [' ✨ is', 1], fn: fnPk(4, 'decode_inputs → batch_decode') }),
      notes: [
        { at: segAt(6, 8, ZS), title: '参照段 2 个 token', text: '一个完整的字当左邻居。' },
        { at: cellAt(8), title: '374', text: '单独解是 " is"。' },
      ] },
    { title: '"␣is"：提交，游标 8 / 9',
      text: 'new_text = " ✨ is" 去掉前 2 个字符 = " is"，干净 → 提交：decoded_text_len 8 + 3 = 11，surr_offset ← 8，read_offset ← 9；没有欠账（pending = 8 − 8 = 0），整段发出 " is"，sent_offset = 11。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 223, 229],
      view: V(-8.6, -5.0, 6.0, 6.0),
      state: S(4, { mid: 0, band: { n: 9 }, surr: [8, 1], read: [9, 1], tape: { n: 11, hot: [8, 11] }, dtl: [11, 1], sent: [11, 1], out: [q(' is'), 1], fn: fnPk(4, 'DetokenizeState.step') }),
      notes: [
        { at: curAt(9, 1, 'read_offset'), title: '照常一格', text: '从这一包起，每包都是这个模式。' },
        { at: charAt(9), title: '" Paris ✨ is"', text: '主进程累计 11 个字符。' },
      ] },
    { title: '第 5–7 包：照此类推',
      text: '后面三包是同一个模式：接上一个 token → 参照段是上一个 token → 相减得一个词 → 干净、提交、游标各进一格。279 → " the"（游标 9 / 10，sent_offset 15）；1290 → " right"（10 / 11，21）；4226 → " answer"（11 / 12，28）。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 225, 229],
      view: V(-8.6, -6.8, 11.8, 4.9),
      state: S(7, { mid: 0, pk: { mode: 'stream', cur: [5, 6, 7] }, band: { n: 12, hot: [9, 10, 11] }, surr: [11, 1], read: [12, 1],
        vd: { t: ['包 5：279 → " the"，9 / 10', '包 6：1290 → " right"，10 / 11', '包 7：4226 → " answer"，11 / 12'], x: 0.2, z: 0.2, w: 7.4 },
        tape: { n: 28, hot: [11, 28] }, dtl: [28, 1], sent: [28, 1], fn: fnPk(7, '同上，三包') }),
      notes: [
        { at: [0.2, PT + 0.1, 0.2], title: '每包一行', text: '游标是每包处理完之后的值；本机脚本逐包跑过（r1_detok_timeline.py）。' },
        { at: charAt(20), title: '28 个字符', text: '" Paris ✨ is the right answer"，还差最后的句点。' },
      ] },
    { title: '第 8 包：13，带 length',
      text: '第 8 包 13 到了，带 finish_reason = length：A 按长度结束。照常接到带尾（13 个）、切两段、解两串：参照段 [4226] → " answer"，读到尾 [4226, 13] → " answer."。读到尾那段先过一道"剪掉停止 token"，length 结束没有命中停止词，原样不剪（第 177-182 行）。',
      code: ['python/sglang/srt/managers/detokenizer_manager.py', 322, 334],
      view: V(-11.8, -6.8, 11.8, 0.8),
      state: S(8, { band: { n: 13, hot: [12], nHot: 1 }, surr: [11], read: [12], seg: { s: [11, 12], r: [11, 13], hot: 1 }, mach: 'dec',
        st: [' answer', 1], rt: [' answer.', 1], fn: fnPk(8, '_grouped_batch_decode') }),
      notes: [
        { at: pkAt(8), title: 'finish_reason', text: '{type: length, length: 8}：没有 matched 字段，所以不剪。' },
        { at: segAt(11, 13, ZR), title: '同样两段', text: '解码这一步和前几包一模一样。' },
      ] },
    { title: '先把 A 的状态删掉',
      text: '逐条处理时，先看这一条有没有 finish_reason：有，就把 A 的状态从表里删掉（手里那份对象这一包还在用）。之后再有 A 的包，表里就查不到了。',
      code: ['python/sglang/srt/managers/detokenizer_manager.py', 357, 359],
      view: V(-11.8, -6.8, 1.0, -4.6),
      state: S(8, { mid: 0, table: 'gone', band: { n: 13 }, surr: [11], read: [12], fn: fnPk(8, 'state_table.release') }),
      notes: [
        { at: [-8.1, PT + 0.1, -5.86], title: '删掉', text: '另一种删法是主进程发来 DetokenizeReleaseReq（第 475-476 行）。' },
        { at: [-8.1, PT + 0.06, -5.28], title: '表不会越攒越多', text: '结束就删；万一没删掉，满 65536 份后丢最旧的。' },
      ] },
    { title: '结束分支：发出 "."',
      text: 'new_text = " answer." 去掉前 7 个字符 = "."。有 finish_reason，就不看末尾、不动游标，走结束分支：output_str = 已提交的 28 个字符 + "."，按停止词修剪（length 没有，原样），发出 output_str[sent_offset 28:] = "."，sent_offset = 29。游标停在 11 / 12。',
      code: ['python/sglang/srt/managers/incremental_detokenize.py', 238, 246],
      view: V(-3.0, -1.1, 11.8, 6.0),
      state: S(8, { table: 'gone', band: { n: 13 }, surr: [11], read: [12], mach: 'sub', st: [' answer'], rt: [' answer.'], nt: ['.', 1],
        vd: { t: ['output_str = 已提交 28 字 + "."', '发 output_str[28:] = "."'], w: 6.0, x: 8.9 }, tape: { n: 29, hot: [28, 29] }, dtl: [28], sent: [29, 1], out: [q('.'), 1], fn: fnPk(8, 'DetokenizeState.step') }),
      notes: [
        { at: vdAt(8.9), title: '和非流式同一支', text: '默认非流式只走这一支：游标停在 0 / 5，sent_offset 从 0 到 29，一次发完。' },
        { at: tTagAt(28, ZTT, 'decoded_text_len'), title: 'decoded 停在 28', text: '结束分支不提交，只发差额。' },
      ] },
    { title: '打包推回主进程',
      text: '这一包的结果装进 BatchStrOutput：rids = ["A"]、output_strs = ["."]，finish_reason 等原样带上，主线程用回文本管 ③ 推回主进程。流式时每一包都这样推回一次；主进程把每段文字接到 A 的累计文字后面，最终是 " Paris ✨ is the right answer."，和非流式一次解完的一样。',
      code: ['python/sglang/srt/managers/detokenizer_manager.py', 428, 432],
      view: V(-11.8, 1.8, 11.8, 6.6),
      state: { pk: { mode: 'stream', cur: [], done: 8 }, table: 'gone', tape: { n: 29 }, dtl: [28], sent: [29], out: [q('.')], env: 1, fn: ['sock_send → 主进程', '流式 · 8 包全部处理完'] },
      notes: [
        { at: [6.9, PT + 0.2, ZF], title: '一包进、一包出', text: '主循环收一包、处理、把结果推回去，再回去等下一包（第 164-171 行）。主进程那边接文字见 tokenizer_manager.py:4129-4132。' },
        { at: [-6.4, PT + 1.0, ZF - 0.1], title: '为什么单独一个进程', text: '源码没说。【推断】把解码这类 CPU 活从 Scheduler 的循环里挪开，不耽误它给 GPU 排活。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.2,
    title: 'Detokenizer：增量反分词',
    intro: 'Scheduler 只给 token 编号，Detokenizer 负责把它们变回文字，再推回主进程。外层课程是默认非流式，Detokenizer 只收到一包、一次解完；这里改用 engine.generate(..., stream=True)【演示参数】，Scheduler 每出一个 token 发一包，才看得见两根游标怎么一步步走、半个字符怎么处理。数据：A 的提示尾 5 个 token + A 的 8 个输出 12095 … 13（" Paris ✨ is the right answer."【假设：示例输出，不是真实模型跑出来的】），其中 ✨ 被拆成 25521、101 两个 token。',
    steps, set,
  };
}
