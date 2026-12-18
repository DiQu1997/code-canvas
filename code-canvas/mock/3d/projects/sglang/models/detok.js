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
