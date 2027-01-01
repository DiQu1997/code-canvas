// 场景脚本里每种实体在 3D 里怎么画。这里只有画法，没有规矩：状态是构建时算好的，视图只把它摆出来。
//
// 一种实体 = VIEWS.<type> = { make, show, read, spot, find, seat }，后四个有默认的（见 BASE）：
//   make(V)                  造不会变的部分，加进 V.group；V.h 是它有多高（指针从多高的地方跨过去）
//   show(V, x, o)            把会变的部分摆成状态 x 的样子。o.play 有值就用它从现在的样子过渡过去，没有就瞬间到位
//   read(V)                  现在画着什么——从 3D 物体上读，不从状态里抄
//   spot(V, at, toward)      指针落在哪 [x, y, z]；at 是格子 / 行 / 节点，省略 = 整个实体
//   find(V, x, z)            反过来：这个点上是哪个格子 / 行 / 节点
//   seat(V, slot, i, sizes)  Item 坐在哪 [x, y, z]
//   box(V, at)               一处占多大一块 { x, z 中心, w, d, y 描边画多高 }，没有这一处就是空的。只有能并排比的五种有：array / map / tree / record / tensor
// V = { K, e, W, D, group, dyn, … }：e 是实体的定义，W × D 是占地；坐标都以占地中心为原点，1 个单位 = 2D 画布上的 40。
// 会变的东西一律挂在 V.dyn 上、用 sync 增删：瞬间到位 = 清空重摆，所以动画放到一半被打断也不会留下残影。

export const U = 40;
// template/zoom.html 浅色主题的那一组
export const C = { c1: '#d07f12', c2: '#2f78d6', c3: '#7b62d6', c4: '#0d8d82', c5: '#d13f3f', c6: '#1f9a5c', ink: '#1f2328', muted: '#5b6470', faint: '#9aa2ad', line: '#d6d3c8' };
export const col = (c) => C[c] || C.c6;
export const lerp = (a, b, k) => a + (b - a) * k;
export const mix = (a, b, k) => '#' + [1, 3, 5].map((i) => Math.round(lerp(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), k)).toString(16).padStart(2, '0')).join('');
// 一行字有多宽（字高的几倍），和 kit.js 的 silk 用同样的字体量
const pen = document.createElement('canvas').getContext('2d');
export const em = (s, bold = true) => { pen.font = `${bold ? 700 : 500} 100px -apple-system, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif`; return pen.measureText(String(s)).width / 100; };

// ───────────── 共用的小东西 ─────────────
// 平躺的一行字，size 是字高。align：这一点是字的左边 'l' / 中间 'c' / 右边 'r'；max：最宽多少，超过就缩小
export function text(K, s, size, { ink = C.ink, align = 'c', max = 99, bold = true } = {}) {
  const g = new K.THREE.Group(), full = em(s, bold) * size / 0.88, w = Math.min(max, full);
  const m = K.silk(String(s), w, size / 0.56, { ink, bold, px: Math.min(170, 96 / size) });
  const half = w * 0.45; // silk 在两边各留 5%，对齐按字的边
  m.position.x = align === 'l' ? half : align === 'r' ? -half : 0;
  g.userData = { text: String(s), w };
  g.add(m);
  return g;
}
export const texts = (obj) => { const out = []; obj.traverse((o) => { if (o.userData.text !== undefined) out.push(o.userData.text); }); return out; };

// 拿掉一样东西，连同它的几何体和贴图
export function drop(K, obj) {
  obj.removeFromParent();
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
    const i = K.silks.indexOf(o);
    if (i >= 0) K.silks.splice(i, 1);
  });
}
export const clear = (K, group) => { for (const ch of [...group.children]) drop(K, ch); };
export const leave = (K, obj, play) => (play ? play(320, (k) => { obj.userData.fade = 1 - k; if (k === 1) drop(K, obj); }) : drop(K, obj));

export const arrive = {
  fall: (o, play, delay) => { const y = o.position.y; play(360, (k) => { o.position.y = y + 1.5 * (1 - k); o.userData.fade = Math.min(1, 3 * k); }, delay); },
  fade: (o, play, delay) => play(360, (k) => { o.userData.fade = k; }, delay),
};
// want: { 名字: [签名, 造出来的函数, 换上它的这一下在演哪条事件?] }。签名没变的留着，变了的换掉，不在了的拿掉
export function sync(V, want, o, how = 'fade', delay = 0) {
  const have = {};
  for (const ch of [...V.dyn.children]) {
    const key = ch.userData.key;
    if (key === undefined || ch.userData.set !== how || ch.userData.leaving) continue; // 正在走的不算还在：一拍里换过去又换回来，得重新造一个
    if (want[key] && want[key][0] === ch.userData.sig) have[key] = ch;
    else {
      ch.userData.leaving = true;
      const ev = want[key] && want[key][2]; // 换掉一个：从旧的开始淡出就算
      if (delay && o.play) o.play(320, (k) => { ch.userData.fade = 1 - k; if (k === 1) drop(V.K, ch); }, delay, ev); else leave(V.K, ch, as(o, ev).play);
    }
  }
  let n = 0;
  for (const key of Object.keys(want)) {
    if (have[key]) continue;
    const obj = want[key][1]();
    Object.assign(obj.userData, { key, sig: want[key][0], set: how });
    V.dyn.add(obj);
    if (o.play) { obj.userData.fade = 0; arrive[how](obj, (ms, fn, d) => o.play(ms, fn, d, want[key][2]), delay + 45 * n++); }
  }
}
export const keyed = (V, prefix) => V.dyn.children.filter((c) => String(c.userData.key).startsWith(prefix));
// 一样会滑动的东西（游标、区间、预算的一段、树的节点）：to 是一串数，draw(obj, 数) 摆它
export function slide(V, key, to, o, make, draw, from) {
  let obj = V.dyn.children.find((c) => c.userData.key === key && !c.userData.leaving);
  if (!obj) {
    obj = make(); obj.userData.key = key;
    V.dyn.add(obj);
    if (o.play) obj.userData.q = from || to; else obj.userData.q = null;
    if (o.play && !from) arrive.fade(obj, o.play, 0);
  }
  const was = obj.userData.q, put = (q) => { obj.userData.q = q; draw(obj, q); };
  if (!o.play || !was || String(was) === String(to)) put(to);
  else { put(was); o.play(650, (k) => put(k === 1 ? to : was.map((v, i) => lerp(v, to[i], k)))); }
  return obj;
}
// evs：{ 名字: 它的退场在演哪条事件 }
export const retire = (V, prefix, keep, o, evs = {}) => { for (const ch of keyed(V, prefix)) if (!keep.has(ch.userData.key) && !ch.userData.leaving) { ch.userData.leaving = true; leave(V.K, ch, as(o, evs[ch.userData.key]).play); } };

// ───────────── 演这一拍发生的事 ─────────────
// 这个实体这一拍里叫这几个名字的事件，按先后（scene-core.md；直接跳到时一条也没有）
export const happened = (V, o, ...names) => o.events.filter((q) => q.ent === V.e.id && names.includes(q.ev));
// 同一个 o，但用它放的动画都声明在演 ev（交给 sync / slide / leave 这些自己调 o.play 的用）
export const as = (o, ev) => (o.play && ev ? { ...o, play: (ms, fn, delay, e = ev) => o.play(ms, fn, delay, e) } : o);
// 过一会儿再做；没有动画就马上做。照样走 o.play，所以跳走时一起作废。ev：到时候换上去的那一下就是这条事件的动画（后面还有动画的，写在后面那段上）
export const later = (o, ms, fn, ev) => (o.play && ms ? o.play(1, (k) => { if (k === 1) fn(); }, ms, ev) : fn());
// 一条条演完一共要 all 毫秒，太长就整个放快，压到两秒多
export const pace = (o, all) => { const k = Math.min(1, 2300 / all); return o.play && k < 1 ? { ...o, play: (ms, fn, delay = 0, ev) => o.play(ms * k, fn, delay * k, ev) } : o; };
// 只在动画里出现、放完就没了的一样东西
export function passing(V, o, obj, ms, fn, delay = 0, ev) {
  obj.visible = false;
  V.dyn.add(obj);
  o.play(ms, (k) => { obj.visible = true; obj.userData.fade = 1; fn(obj, k); if (k === 1) drop(V.K, obj); }, delay, ev);
}
// 一拍里几次借、还、拷、广播（一个 Item 的几份和几个借的人）：第 op 个操作从第几毫秒开始演
export function turns(o) {
  const at = [];
  let t = 0;
  o.beat.forEach((q, op) => { at[op] = t; t += q.op === 'copy' || q.op === 'fanout' ? 600 : q.op === 'borrow' || o.events.some((v) => v.ev === 'unborrowed' && v.op === op) ? 500 : 0; });
  const k = Math.min(1, 1500 / Math.max(1, ...at));
  return (op) => at[op] * k;
}
// 一拍里几次跨机器的请求、应答、超时：一次走完再下一次。第 op 个操作 → { at 出发, hits 到达的时刻（丢了就没有）, trip 走一趟多久 }；放得太长就整个放快
export function trips(o) {
  const L = [], TRIP = 1050, SECOND = 420; // SECOND：重复的第二个晚多久出发
  let t = 0;
  o.beat.forEach((q, op) => {
    if (q.op !== 'rpc' && q.op !== 'reply' && q.op !== 'timeout') return;
    const hits = q.op === 'timeout' ? [t] : { ok: [t + TRIP], dup: [t + TRIP, t + TRIP + SECOND], lost: [] }[q.fate];
    L[op] = { at: t, hits };
    t = q.op === 'timeout' ? t + 450 : hits.length ? hits[hits.length - 1] + 350 : t + 900;
  });
  const k = Math.min(1, 2500 / Math.max(1, t));
  return L.map((q) => ({ at: q.at * k, hits: q.hits.map((v) => v * k), trip: TRIP * k }));
}
// 没有自己的动画的事件：{ '实体类型.事件名': 为什么 }。没有 ent 的按它说的是什么分：item（fanned / unborrowed）、future、thread、call（跨机器的调用）、pair（并排比）。
// 一种事件要么在这里，要么每次出现都有动画声明在演它（o.play 的第四个参数），走查逐条核对。该演而没演的不许写进来
export const QUIET = {
  'thread.blocked': '状态牌和小人只照这一拍之后的状态换，换的那一下是通用的替换；为什么停下来，由锁 / 铃 / 通道 / Future / 跨机器调用那边同一拍的事件演',
  'thread.woken': '同 blocked：状态牌和小人照状态换；被谁叫醒，由锁 / 铃 / 通道 / Future / 跨机器调用那边同一拍的事件演',
  'graph.forgot': '没有新东西出现：节点上的序号牌、旧的结论照状态撤掉；让它们作废的那次改图（边、节点）是操作写明的，在同一拍里看得见',
};
// 一拍里几个 Item 先后动身：隔多久走一个
export const gap = (n) => Math.min(700, 1400 / Math.max(1, n - 1));
// V.dyn 里单独的一层：sync 会拿掉同一层里不在名单上的，几样东西各自增删就各用一层
export function layer(V, name) {
  let g = V.dyn.children.find((c) => c.userData.key === '@' + name);
  if (!g) { g = new V.K.THREE.Group(); g.userData.key = '@' + name; V.dyn.add(g); }
  return { ...V, dyn: g };
}

export const slab = (V, h, color, r = 0.3) => V.group.add(V.K.box(V.W, h, V.D, color, r));
export const put = (V, obj, x, y, z) => { V.group.add(V.K.at(obj, x, y, z)); return obj; };
export const lx = (V, px) => px / U - V.W / 2, lz = (V, py) => py / U - V.D / 2;
export const pick = (list, v, of) => list.reduce((a, b) => (Math.abs(of(b) - v) < Math.abs(of(a) - v) ? b : a));

// 标题写在里面的（thread / external / map / tree / log）：第一行小字是类别，第二行是标题
export function headIn(V, y, kind) {
  const { K, e } = V;
  put(V, text(K, kind, 0.29, { ink: C.muted, align: 'l', max: V.W - 0.5 }), -V.W / 2 + 0.28, y, lz(V, 14));
  put(V, text(K, e.title, 0.42, { align: 'l', max: V.W - 0.5 }), -V.W / 2 + 0.28, y, lz(V, 33));
  if (e.sub) put(V, text(K, e.sub, 0.3, { ink: C.muted, align: 'l', max: V.W - 0.5, bold: false }), -V.W / 2 + 0.28, y, lz(V, 52));
}
// 标题写在外面的（queue / stack / array / capacity）：下面垫一块桌垫，标题在后沿，小字在前沿
export function headOut(V, room) {
  const { K, e } = V, front = e.sub ? 0.75 : 0.25, kind = e.kind ? text(K, e.kind, 0.3, { ink: C.muted, align: 'l' }) : null, title = em(e.title) * 0.46 + room + 0.4;
  const two = kind && kind.userData.w + 0.07 + title > V.W + 0.7, x = -V.W / 2 - 0.05 + (kind && !two ? kind.userData.w + 0.12 : 0); // two：一行放不下类别和标题，类别写到标题上面去，不伸到隔壁
  const back = two ? 1.35 : 1.15, w = Math.max(V.W + 0.7, x + V.W / 2 + title);
  V.pad = { l: 0.35, r: w - V.W - 0.35, back, front };
  put(V, K.box(w, 0.06, V.D + back + front, '#fffdf8', 0.3), -V.W / 2 - 0.35 + w / 2, 0, (front - back) / 2);
  if (kind) put(V, kind, -V.W / 2 - 0.05, 0.08, -V.D / 2 - (two ? 1.07 : 0.65));
  put(V, text(K, e.title, 0.4, { align: 'l' }), x, 0.08, -V.D / 2 - 0.65);
  if (e.sub) put(V, text(K, e.sub, 0.3, { ink: C.muted, align: 'l', bold: false }), -V.W / 2 - 0.05, 0.08, V.D / 2 + 0.4);
}
// 标题那一行右边的数（几个、剩多少）
export const tally = (V, s) => (s ? { tally: [s, () => V.K.at(text(V.K, s, 0.34, { ink: C.muted, align: 'r' }), V.W / 2 + V.pad.r - 0.15, 0.08, -V.D / 2 - 0.65)] } : {});

export const BASE = {
  show() {}, read: () => ({}),
  spot: (V) => [0, V.h, 0],
  find: () => null,
  seat(V, slot, i, sizes) { // 默认：并排坐在托盘上
    const gap = 0.15, tot = sizes.reduce((a, s) => a + s.w + gap, -gap);
    return [sizes.slice(0, i).reduce((a, s) => a + s.w + gap, -tot / 2) + sizes[i].w / 2, V.h, V.tray ?? 0];
  },
};
export const VIEWS = {};
// 别的文件（views/*.js）往这几样里登记：
//   VIEWS.<type>            一种实体的视图（上面的接口）
//   ITEMS.<kind>            Item 的一个种类：{ size(d), make(K, d), state?(st, id) → 并进 d 的额外字段 }
//   ORDER.<type>            snapshot() 里这种实体里的 Item 按什么排：(g, V) => 数
//   OVERLAYS.push({ show(X, st, o), read?(X) })   跨实体的东西（一根从等的人连到 Item 的线）：
//                           X = { K, V, S, ENT, group 画在这里（跳走时会被清空）, play, toWorld, itemAt(id) → Item 现在的位置或 null }；read 的返回值并进 snapshot().over
//   CAPS.<name> = true      构建脚本靠这一行知道某样东西有画法了（future、logRecords）
export const ITEMS = {}, ORDER = {}, OVERLAYS = [], CAPS = {};

// ───────────── thread / external ─────────────
// 放 Item 的托盘，离前沿 px 像素；整个场景里从没放过东西的不画
function tray(V, px, color) {
  V.tray = lz(V, V.e.h - px);
  if (V.holds) put(V, V.K.box(Math.min(V.W - 0.6, 2.6), 0.03, 0.95, color, 0.2, { edges: false }), 0, V.h, V.tray);
}
VIEWS.thread = {
  make(V) {
    const { K, e } = V;
    V.h = 0.34;
    slab(V, V.h, '#fff6e0', 0.35);
    headIn(V, V.h + 0.012, e.kind || 'thread');
    tray(V, 43, '#f3e3ba');
  },
  show(V, x, o) {
    const { K } = V, c = { run: C.c6, blocked: C.c5, idle: C.faint }[x.state];
    const done = o.events.find((q) => q.ev === 'completed' && o.events.some((v) => v.ev === 'woken' && v.who === V.e.id && v.by === q.id && v.op === q.op)); // 等的是应答：应答走到了才醒
    const s = x.state === 'run' ? '● running' : x.state === 'blocked' ? '‖ blocked' + (x.on ? ' on ' + x.on : '') : '○ ' + (x.on || 'idle');
    later(o, done ? trips(o)[done.op].hits[0] : 0, () => sync(V, {
      state: [x.state + s, () => { // 前沿的一块状态牌
        const g = new K.THREE.Group(), t = text(K, s, 0.34, { ink: '#ffffff', max: V.W + 1 });
        const w = t.userData.w + 0.35;
        g.add(K.box(w, 0.42, 0.56, x.state === 'idle' ? '#7b8490' : c, 0.2), K.at(t, 0, 0.432, 0));
        return K.at(g, 0, 0.06, V.D / 2 + 0.06);
      }],
      peg: [x.state, () => { // 执行者自己：一个小人
        const g = new K.THREE.Group();
        g.add(K.cyl(0.24, 0.5, c, { rTop: 0.13, edges: false }), K.at(K.solid(new K.THREE.SphereGeometry(0.19, 20, 14), c, { edges: false }), 0, 0.62, 0));
        return K.at(g, V.W / 2 - 0.42, V.h, -V.D / 2 + 0.5);
      }],
    }, o));
  },
  read: (V) => ({ state: keyed(V, 'state').flatMap(texts).join('|') }),
};
VIEWS.external = {
  make(V) {
    const { K, e } = V;
    V.h = 0.16;
    slab(V, V.h, '#e8e6df', 0.35);
    headIn(V, V.h + 0.012, e.kind || 'external');
    tray(V, 29, '#d3d0c5');
  },
};

// ───────────── group：地上的虚线框 ─────────────
VIEWS.group = {
  make(V) {
    const { K, e, W, D } = V, dash = (len, x, z, turn) => {
      for (let t = 0.2; t < len - 0.1; t += 0.5) put(V, K.box(turn ? 0.06 : 0.3, 0.03, turn ? 0.3 : 0.06, C.faint, 0.01, { edges: false }), turn ? x : x + t, 0, turn ? z + t : z);
    };
    V.h = 0.03;
    for (const s of [-1, 1]) { dash(W, -W / 2, s * D / 2); dash(D, s * W / 2, -D / 2, true); }
    put(V, text(K, e.title, 0.32, { ink: C.muted, align: 'l' }), -W / 2 + 0.2, 0.02, -D / 2 - 0.3);
  },
};

// ───────────── queue：传送带 ─────────────
// 横着时队首在右边，竖着时队首在里面（画面的上边），和 2D 一样；队首那头有一块挡板
VIEWS.queue = {
  make(V) {
    const { K, e, W, D } = V, T = K.THREE, v = V.v = e.dir === 'v', L = v ? D : W, B = v ? W : D;
    headOut(V, e.count === false ? 0 : 1.7);
    V.h = 0.42;
    const belt = new T.Group();
    if (v) belt.rotation.y = Math.PI / 2; // 传送带自己的 +x 朝画面上边
    for (const z of [-B / 2, B / 2]) belt.add(K.at(K.box(L, 0.3, 0.1, '#868e96', 0.03), 0, 0.18, z));
    const roll = new T.CylinderGeometry(0.12, 0.12, B - 0.12, 12); roll.rotateX(Math.PI / 2);
    for (let x = -L / 2 + 0.18; x < L / 2 - 0.1; x += 0.34) belt.add(K.at(K.solid(roll.clone(), '#ced4da', { edges: false }), x, 0.29, 0));
    belt.add(K.at(K.box(0.12, 0.5, B + 0.1, '#e8590c', 0.03), L / 2, 0.06, 0));
    V.group.add(belt);
  },
  show(V, x, o) {
    const n = o.ids.length + (x.vars._base || 0);
    sync(V, tally(V, V.e.cap ? `${n} / ${V.e.cap}` : V.e.count === false ? '' : `${n} 个`), o);
  },
  seat(V, slot, i, sizes) {
    const L = (V.v ? V.D : V.W) - 0.3, len = sizes.map((s) => (V.v ? s.d : s.w)), all = len.reduce((a, b) => a + b, 0);
    const gap = Math.min(0.16, sizes.length > 1 ? (L - all) / (sizes.length - 1) : 0); // 排不下就挤着排
    const at = L / 2 - len.slice(0, i).reduce((a, b) => a + b + gap, 0) - len[i] / 2;
    return V.v ? [0, V.h, -at] : [at, V.h + (gap < 0 ? 0.02 * i : 0), 0];
  },
};

// ───────────── stack：两边有墙、只有顶上开口 ─────────────
VIEWS.stack = {
  make(V) {
    const { K, e, W, D } = V, dp = Math.min(D, 1.6), z = V.tray = D / 2 - dp / 2; // 靠前放：摞高了也不挡后面的标题
    headOut(V, e.count === false ? 0 : 1.2);
    V.h = 0.22;
    put(V, K.box(W, 0.2, dp, '#868e96', 0.12), 0, 0.02, z);
    for (const s of [-1, 1]) put(V, K.box(0.1, 1.5, dp - 0.3, '#ced4da', 0.03, { opacity: 0.55 }), s * (W / 2 - 0.12), V.h, z);
  },
  show(V, x, o) {
    const n = o.ids.length;
    sync(V, tally(V, V.e.cap ? `${n} / ${V.e.cap}` : V.e.count === false ? '' : `${n} 个`), o);
    // “顶”跟着最上面那个走
    if (n) slide(V, 'top', [0.45 * (n - 1)], o, () => {
      const g = new V.K.THREE.Group();
      g.add(V.K.box(0.5, 0.3, 0.44, '#e8590c', 0.08), V.K.at(text(V.K, '顶', 0.32, { ink: '#ffffff' }), 0, 0.312, 0));
      return g;
    }, (g, [y]) => g.position.set(V.W / 2 - 0.55, V.h + y + 0.08, V.tray));
    else retire(V, 'top', new Set(), o);
  },
  seat: (V, slot, i) => [-0.2, V.h + 0.45 * i, V.tray],
};

// ───────────── array ─────────────
// 行和列怎么分（给游标、区间、列名留多少地方）照 2D 的 arrayGeom
const LANE = 28, SPAN = 18, LAB = 22;
export const cellAt = (e, at) => (Array.isArray(at) ? at[0] * e.cols + at[1] : at);
VIEWS.array = {
  make(V) {
    const { K, e } = V, rowOf = (at) => Math.floor(cellAt(e, at) / e.cols), up = new Set(), down = new Set(), spans = new Set(), side = {}, rowBy = {};
    for (const c of e.cursors || []) { side[c.id] = c.side === 'b' ? down : up; side[c.id].add(rowOf(c.at)); }
    for (const op of V.ops) {
      if (op.op === 'cursor') side[op.id].add(rowOf(op.at));
      if (op.op === 'span' && !op.off) spans.add(rowBy[op.id] = op.row ?? rowBy[op.id] ?? 0);
    }
    const names = e.colLabels || (e.index ? Array.from({ length: e.cols }, (_, i) => i) : null);
    const left = e.rowLabels ? Math.max(...e.rowLabels.map(em)) * 13 + 10 : 0, top = names ? LAB : 0;
    const cw = (e.w - left) / e.cols, ch = (e.h - top - LANE * (up.size + down.size) - SPAN * spans.size) / e.rowsN;
    let y = top;
    const rows = Array.from({ length: e.rowsN }, (_, i) => {
      y += up.has(i) ? LANE : 0;
      const r = { y, span: y + ch + (down.has(i) ? LANE : 0) + SPAN / 2 + 2 };
      y += ch + (down.has(i) ? LANE : 0) + (spans.has(i) ? SPAN : 0);
      return r;
    });
    V.names = names; V.cw = cw / U; V.ch = ch / U;
    V.cell = (i) => { const r = rows[Math.floor(i / e.cols)]; return { x: lx(V, left + (i % e.cols + 0.5) * cw), z: lz(V, r.y + ch / 2), span: lz(V, r.span) }; };
    headOut(V, e.count === false ? 0 : 2.4);
    V.h = 0.14; V.top = 0.38;
    put(V, K.box(V.W + 0.3, V.h, V.D + 0.2, '#dfe3e8', 0.12), 0, 0.02, 0);
    V.h += 0.02;
    for (let i = 0; i < e.cols * e.rowsN; i++) { // 每一格一个浅坑
      const c = V.cell(i);
      put(V, K.box(V.cw - 0.06, 0.03, V.ch - 0.06, '#f8f9fa', 0.05, { edges: false }), c.x, V.h, c.z);
    }
    (names || []).forEach((l, i) => put(V, text(K, l, 0.27, { ink: C.muted, max: V.cw }), V.cell(i).x, V.h + 0.012, lz(V, 6)));
    (e.rowLabels || []).forEach((l, i) => put(V, text(K, l, 0.32, { ink: '#495057', align: 'l' }), -V.W / 2 + 0.02, V.h + 0.012, V.cell(i * e.cols).z));
  },
  show(V, x, o) { // 一拍里又分、又打标记、又放：从现在画着的往后推，一段一段摆，同一种连着的几次算一段
    const R = [];
    for (const q of happened(V, o, 'allocated', 'hashed', 'freed')) (R.length && R[R.length - 1][0].ev === q.ev ? R[R.length - 1] : R[R.push([]) - 1]).push(q);
    const span = (r) => ({ allocated: 450, hashed: 800, freed: 500 }[r[0].ev] + (r.some((q) => q.evicted && q.evicted.length) ? 500 : 0) + 45 * r.flatMap((q) => q.cells).length), p = R.length > 1 ? pace(o, R.reduce((a, r) => a + span(r), 0)) : o;
    const s = { cells: x.cells.map(() => null), vals: x.vals.map(() => null), hash: x.hash.map(() => false) };
    for (const g of keyed(V, 'cell')) { const i = +g.userData.key.slice(4); [s.vals[i], s.cells[i], s.hash[i]] = g.userData.raw; }
    let t = 0;
    if (!R.length) this.pose(V, x, o);
    R.forEach((r, k) => {
      for (const q of r) for (const i of q.cells) {
        const op = o.beat[q.op];
        if (q.ev !== 'hashed') s.cells[i] = q.ev === 'allocated' ? q.who : null;
        if (q.ev !== 'freed') s.hash[i] = q.ev === 'hashed' || !!(op.hash || op.hashed); else if (op.dropHash) s.hash[i] = false;
      }
      const now = k === R.length - 1 ? x : { cells: [...s.cells], vals: s.vals, hash: [...s.hash] };
      later(p, t, () => this.pose(V, now, { ...p, events: r }));
      t += span(r);
    });
    cursors(V, x, o, (at, up) => { const c = V.cell(cellAt(V.e, at)); return [c.x, c.z + (up ? -1 : 1) * (V.ch / 2 - 0.02)]; }, V.h + 0.3);
    bands(V, x, o, (s) => {
      const a = V.cell((s.row || 0) * V.e.cols + s.from), b = V.cell((s.row || 0) * V.e.cols + s.to);
      return [a.x - V.cw / 2, b.x + V.cw / 2, a.z - V.ch / 2, a.z + V.ch / 2, a.span];
    }, V.h, 0.3);
  },
  pose(V, x, o) { // 格子摆成 x；o.events 里只有同一种事件
    const { K, e } = V, want = {}, SZ = [V.cw - 0.07, V.ch - 0.07];
    let used = 0;
    x.cells.forEach((owner, i) => {
      const val = x.vals[i], who = (val && val.who) || owner;
      if (owner) used++;
      if (!val && !who && !x.hash[i]) return;
      want['cell' + i] = [JSON.stringify([val && val.v, who, x.hash[i]]), () => {
        const g = new K.THREE.Group(), c = V.cell(i), paint = who ? mix(V.who(who), '#ffffff', val ? 0.55 : 0.25) : '#ffffff';
        g.add(K.box(SZ[0], val || who ? 0.24 : 0.05, SZ[1], paint, 0.06));
        if (val) g.add(K.at(text(K, val.v, Math.min(0.46, SZ[1] * 0.72, (SZ[0] - 0.02) / (em(val.v) / 0.88)), {}), 0, 0.252, 0));
        if (x.hash[i]) { // 打了标记：一道斜线
          const line = K.box(Math.min(...SZ) * 0.8, 0.05, 0.07, C.ink, 0.02, { edges: false });
          line.rotation.y = Math.PI / 4;
          g.add(K.at(line, 0, val || who ? 0.24 : 0.05, 0));
        }
        Object.assign(g.userData, { who: who || null, v: val ? String(val.v) : null, raw: [val, owner, x.hash[i]] });
        return K.at(g, c.x, V.h + 0.02, c.z);
      }];
    });
    // 分到的按先后落下；留着缓存的那几格先被收走（一块红的升起来），新的再落
    const got = happened(V, o, 'allocated');
    for (const q of got) for (const i of q.cells) if (want['cell' + i]) want['cell' + i][2] = q;
    const out = got.flatMap((q) => q.evicted), first = got.flatMap((q) => q.cells).map((i) => 'cell' + i);
    const wants = (skip) => Object.fromEntries([...first, ...Object.keys(want)].filter((k) => want[k] && !skip.includes(k)).map((k) => [k, want[k]]));
    const glint = (cells, color, high, delay = 0, ev) => cells.forEach((i, k) => {
      const c = V.cell(i), m = K.box(SZ[0], 0.12, SZ[1], color, 0.05, { edges: false, opacity: 0.75 });
      m.visible = false; V.dyn.add(m);
      o.play(700, (t) => { m.visible = true; m.userData.fade = 1 - t * t; m.position.set(c.x, V.h + 0.3 + high * t, c.z); if (t === 1) drop(K, m); }, delay + 45 * k, ev(i));
    });
    if (out.length) sync(V, wants(out.map((i) => 'cell' + i)), o, 'fall');
    glint(out, C.c5, 1, 0, (i) => got.find((q) => q.evicted.includes(i)));
    later(o, out.length ? 500 : 0, () => sync(V, wants([]), o, 'fall'));
    for (const q of happened(V, o, 'freed')) glint(q.cells, C.faint, 0.7, 0, () => q);
    for (const q of happened(V, o, 'hashed')) glint(q.cells, C.c1, 0, 300, () => q);
    sync(V, e.count === false ? {} : tally(V, `空闲 ${x.cells.length - used} 格`), o);
  },
  read(V) {
    const vals = {}, who = {}, add = (m, i, v) => { if (v !== null) m[i] = i in m ? `${m[i]}|${v}` : v; };
    for (const g of keyed(V, 'cell')) { const i = VIEWS.array.find(V, g.position.x, g.position.z); add(vals, i, g.userData.v === null ? null : texts(g).join('')); add(who, i, g.userData.who); }
    const cell = (q, up) => VIEWS.array.find(V, q[0], q[1] + (up ? 0.1 : -0.1));
    return { vals, who, cur: Object.fromEntries(keyed(V, 'cur:').map((g) => [g.userData.key.slice(4), cell(g.userData.q, g.userData.up)])), spans: readBands(V, (q) => { const i = cell([q[0] + 0.1, q[2]], true), j = cell([q[1] - 0.1, q[2]], true); return [Math.floor(i / V.e.cols), i % V.e.cols, j % V.e.cols]; }) };
  },
  spot(V, at, toward) { // 从格子靠着对方的那条边出入，不压着格里的字；要跨过列号那一行时往右让一点，不压着列号
    if (at === undefined) return [0, V.h, 0];
    const i = cellAt(V.e, at), c = V.cell(i);
    if (V.names && i < V.e.cols && toward < c.z) return [c.x + V.cw * 0.2, V.top, c.z - V.ch * 0.1];
    return [c.x, V.top, c.z + Math.sign(toward - c.z) * (V.ch / 2 - 0.04)];
  },
  box(V, at) { const c = V.cell(cellAt(V.e, at)); return { x: c.x, z: c.z, w: V.cw, d: V.ch, y: V.top }; },
  find(V, x, z) {
    for (let i = 0; i < V.e.cols * V.e.rowsN; i++) { const c = V.cell(i); if (Math.abs(x - c.x) <= V.cw / 2 && Math.abs(z - c.z) <= V.ch / 2) return i; }
    return null;
  },
};

// 游标：一块带名字的小牌，尖头顶着它指的位置。to(at, 在上面吗) → [x, z]
export function cursors(V, x, o, to, y, label = (m) => m.label) {
  const { K, e } = V, edge = V.W / 2 + (V.pad ? Math.min(V.pad.l, V.pad.r) : 0) - 0.05;
  const inside = (g) => { const p = g.children[1], r = edge - p.userData.half; p.position.x = Math.max(-r, Math.min(r, g.position.x)) - g.position.x; }; // 指到头上时牌子不伸出框外，尖头还在原处
  for (const m of e.cursors || []) {
    const up = m.side !== 'b', c = col(m.color), s = up ? -1 : 1, key = 'cur:' + m.id;
    const sign = (g, at) => { // 牌子上的字（日志的游标带着数）
      const t = text(K, label(m, at), 0.34, { ink: '#ffffff' });
      const b = K.box(t.userData.w + 0.2, 0.2, 0.44, c, 0.1);
      const old = g.children[1];
      if (old) drop(K, old);
      const plate = new K.THREE.Group();
      plate.add(b, K.at(t, 0, 0.212, 0));
      g.add(K.at(plate, 0, 0, s * 0.41));
      plate.userData.half = Math.min(edge, (t.userData.w + 0.2) / 2);
      inside(g);
      g.userData.shown = label(m, at);
    };
    const g = slide(V, key, to(x.cur[m.id], up), o, () => {
      const obj = new K.THREE.Group(), shape = new K.THREE.Shape([[-0.2, 0.22], [0.2, 0.22], [0, 0]].map(([a, b]) => new K.THREE.Vector2(a, -s * b)));
      const tip = new K.THREE.ExtrudeGeometry(shape, { depth: 0.2, bevelEnabled: false });
      tip.rotateX(-Math.PI / 2);
      obj.add(K.solid(tip, c, { edges: false }));
      obj.userData.up = up;
      return obj;
    }, (obj, q) => { obj.position.set(q[0], y, q[1]); if (obj.children[1]) inside(obj); });
    if (g.userData.shown !== label(m, x.cur[m.id])) sign(g, x.cur[m.id]);
  }
}
// 区间：框住一段的一圈矮栏，名字在下面。to(s) → [左, 右, 后, 前, 名字那一行的 z]
export function bands(V, x, o, to, y, tall) {
  const { K } = V, T = K.THREE;
  retire(V, 'span:', new Set(Object.keys(x.spans).map((id) => 'span:' + id)), o);
  for (const [id, s] of Object.entries(x.spans)) {
    const c = col(s.color), q = to(s), key = 'span:' + id;
    const g = slide(V, key, q, o, () => {
      const obj = new T.Group();
      for (let i = 0; i < 4; i++) { const b = K.solid(new T.BoxGeometry(1, tall, 1), c, { edges: false }); b.position.y = tall / 2; obj.add(b); }
      return obj;
    }, (obj, [a, b, z0, z1, zl]) => {
      const t = 0.075, bar = (i, px, pz, w, d) => { obj.children[i].position.x = px; obj.children[i].position.z = pz; obj.children[i].scale.set(w, 1, d); };
      bar(0, (a + b) / 2, z0, b - a + t, t); bar(1, (a + b) / 2, z1, b - a + t, t); bar(2, a, (z0 + z1) / 2, t, z1 - z0); bar(3, b, (z0 + z1) / 2, t, z1 - z0);
      obj.position.y = y;
      if (obj.children[4]) obj.children[4].position.set(a + 0.05, 0.03, zl);
    }, [q[0], q[0] + 0.01, ...q.slice(2)]); // 新的区间从第一格拉开
    if (g.userData.shown !== (s.label || '')) {
      if (g.children[4]) drop(K, g.children[4]);
      g.userData.shown = s.label || '';
      const p = g.userData.q, t = text(K, s.label || ' ', 0.33, { ink: mix(c, '#000000', 0.2), align: 'l' }); // 靠左写：指针多半从中间的格子出去，不压着它
      g.add(K.at(t, p[0] + 0.05, 0.03, p[4]));
    }
  }
}
export const readBands = (V, ends) => Object.fromEntries(keyed(V, 'span:').map((g) => [g.userData.key.slice(5), [...ends(g.userData.q), texts(g).join('').trim()]]));

// ───────────── map：一行一个 key，后面放 Item ─────────────
VIEWS.map = {
  make(V) {
    const { K, e } = V;
    V.h = 0.2;
    slab(V, V.h, '#fffdf8');
    headIn(V, V.h + 0.012, e.kind || 'map');
    const top = e.sub ? 72 : 54, rh = (e.h - top - 6) / e.rows.length; // 第一行离标题远一点：Item 有厚度，斜着看会盖住标题的下沿
    V.rh = rh / U;
    V.rows = e.rows.map((r, i) => {
      const z = lz(V, top + (i + 0.5) * rh), t = text(K, r.label.trim(), 0.34, { max: V.W * 0.55 });
      const w = t.userData.w + 0.25;
      put(V, K.box(V.W - 0.3, 0.04, rh / U - 0.1, '#eceae2', 0.08, { edges: false }), 0, V.h, z);
      put(V, K.box(w, 0.16, Math.min(0.66, rh / U - 0.2), '#d9d5c8', 0.08), -V.W / 2 + 0.3 + w / 2, V.h + 0.04, z);
      put(V, t, -V.W / 2 + 0.3 + w / 2, V.h + 0.212, z);
      return { id: r.id, z, x: -V.W / 2 + 0.55 + w };
    });
  },
  spot(V, at) { if (at === undefined) return [0, V.h, 0]; const r = V.rows.find((q) => q.id === at); return [Math.min(r.x + 0.3, V.W / 2 - 0.2), V.h + 0.3, r.z]; },
  box(V, at) { return { x: 0, z: V.rows.find((q) => q.id === at).z, w: V.W - 0.3, d: V.rh - 0.1, y: V.h + 0.04 }; },
  find: (V, x, z) => pick(V.rows, z, (r) => r.z).id,
  seat(V, slot, i, sizes) {
    const r = V.rows.find((q) => q.id === slot), all = sizes.reduce((a, s) => a + s.w, 0), room = V.W / 2 - 0.15 - r.x;
    const gap = Math.min(0.14, sizes.length > 1 ? (room - all) / (sizes.length - 1) : 0);
    return [r.x + sizes.slice(0, i).reduce((a, s) => a + s.w + gap, 0) + sizes[i].w / 2, V.h + 0.05, r.z];
  },
};

// ───────────── counter：斜对着人的一块显示屏 ─────────────
VIEWS.counter = {
  make(V) {
    const { K, e, W, D } = V, T = K.THREE, tilt = 0.45, h = D * 0.98;
    V.h = h * Math.sin(tilt) + 0.3;
    slab(V, 0.12, '#dfe3e8');
    const stand = K.at(new T.Group(), 0, 0.14, D / 2 - 0.1); // 屏幕绕着前沿立起来
    stand.rotation.x = tilt;
    stand.add(K.at(K.box(W - 0.1, 0.2, h, '#343a40', 0.2), 0, 0, -h / 2));
    stand.add(K.at(K.box(W - 0.34, 0.02, h - 0.24, '#14181d', 0.12, { edges: false }), 0, 0.2, -h / 2));
    stand.add(K.at(text(K, e.title, 0.4, { ink: '#e9ecef', max: W - 0.5 }), 0, 0.232, -h + 0.45));
    if (e.sub) stand.add(K.at(text(K, e.sub, 0.29, { ink: '#adb5bd', max: W - 0.5, bold: false }), 0, 0.232, -0.36));
    V.face = K.at(new T.Group(), 0, 0.232, -h / 2 + (e.sub ? 0.08 : 0.28));
    stand.add(V.face);
    V.group.add(stand);
    V.face.add(V.dyn); // 数写在屏幕上
  },
  show(V, x, o) { // 挪账时：给出去的先跳，收到的等小块飞到了再跳
    const late = o.beat.some((q) => q.op === 'transfer' && q.to === V.e.id) ? 750 : 0;
    const say = (n, wait = 0) => sync(V, { n: [String(n), () => text(V.K, n + (V.e.unit ? ' ' + V.e.unit : ''), 0.86, { ink: '#ffd43b', max: V.W - 0.5 })] }, o, 'fade', wait);
    const next = happened(V, o, 'cas').slice(1); // 一拍里几次 cas：后一次看到的值就是前一次留下的
    next.forEach((q, i) => later(o, gap(next.length + 1) * i, () => say(q.was)));
    later(o, gap(next.length + 1) * next.length, () => say(x.n, late));
  },
  read: (V) => ({ n: keyed(V, 'n').flatMap(texts).join('|') }),
};

// ───────────── capacity：玻璃管里的几段 ─────────────
const SLIVER = 0.04; // 每段都多画这么一点：2048 里占 1 的那一段也看得见
VIEWS.capacity = {
  make(V) {
    const { K, W, D } = V, T = K.THREE, r = V.r = Math.min(0.4, D / 2);
    headOut(V, 3);
    V.h = 0.1 + 2 * r;
    const glass = new T.CapsuleGeometry(r, W, 8, 28); glass.rotateZ(Math.PI / 2);
    put(V, K.solid(glass, '#ffffff', { edges: false, opacity: 0.28 }), 0, 0.1 + r, 0);
    for (const x of [-W / 2, W / 2]) { const hoop = new T.TorusGeometry(r + 0.01, 0.04, 8, 32); hoop.rotateY(Math.PI / 2); put(V, K.solid(hoop, '#868e96', { edges: false }), x, 0.1 + r, 0); }
  },
  show(V, x, o) {
    const { K, W, e } = V, T = K.THREE, seen = {}, keep = new Set();
    let acc = 0;
    for (const [who, n] of x.segs) {
      const key = `seg:${who}:${seen[who] = (seen[who] || 0) + 1}`, x0 = -W / 2 + W * acc / e.total, len = W * n / e.total + SLIVER;
      keep.add(key);
      acc += n;
      const g = slide(V, key, [x0, len], o, () => {
        const bar = new T.CylinderGeometry(V.r - 0.08, V.r - 0.08, 1, 24); bar.rotateZ(Math.PI / 2);
        const obj = new T.Group();
        obj.add(K.solid(bar, V.who(who), { edges: false }));
        return obj;
      }, (obj, [a, l]) => { obj.position.set(a + l / 2, 0.1 + V.r, 0); obj.children[0].scale.x = l; if (obj.children[1]) obj.children[1].position.set(0, V.r + 0.02, 0.12); }, [x0, 0.001]);
      const s = `${V.name(who)} ${n}`;
      Object.assign(g.userData, { who, n });
      if (g.userData.shown !== s) {
        if (g.children[1]) drop(K, g.children[1]);
        g.userData.shown = s;
        const size = Math.min(0.32, (len - 0.1) / (em(s) / 0.88));
        g.add(K.at(size > 0.16 ? text(K, s, size, { ink: '#ffffff' }) : new T.Group(), 0, V.r + 0.02, 0.12)); // 太窄的一段不写字，数在标题那行看得到剩多少
      }
    }
    retire(V, 'seg:', keep, o);
    sync(V, tally(V, `剩 ${e.total - acc} / ${e.total}`), o);
  },
  read: (V) => ({ segs: keyed(V, 'seg:').sort((a, b) => a.position.x - b.position.x).map((g) => [g.userData.who, Math.round((g.children[0].scale.x - SLIVER) / V.W * V.e.total)]), tally: keyed(V, 'tally').flatMap(texts).join('|') }),
};

// ───────────── tree：从上往下排，父子连线 ─────────────
export function treeLayout(e, nodes) { // 和 2D 的 treeLayout 同一个排法（上面多留一点给立着的牌子）：叶子从左到右，父节点在孩子们中间
  const ids = new Set(nodes.map((n) => n.id)), kids = {}, roots = [], pos = {}, out = {};
  for (const n of nodes) (n.parent != null && ids.has(n.parent) ? (kids[n.parent] = kids[n.parent] || []) : roots).push(n);
  let leaf = 0, deep = 0;
  const walk = (n, d) => { deep = Math.max(deep, d); const ks = kids[n.id] || []; ks.forEach((k) => walk(k, d + 1)); pos[n.id] = [ks.length ? (pos[ks[0].id][0] + pos[ks[ks.length - 1].id][0]) / 2 : leaf++, d]; };
  roots.forEach((r) => walk(r, 0));
  const top = e.sub ? 82 : 62, cw = (e.w - 20) / Math.max(1, leaf), rh = Math.min(78, (e.h - top - 8) / (deep + 1));
  for (const id in pos) out[id] = { x: 10 + cw * (pos[id][0] + 0.5), y: top + rh * pos[id][1] + 20, w: Math.max(44, Math.min(150, cw - 12)) };
  return out;
}
VIEWS.tree = {
  make(V) {
    V.h = 0.18; V.nodes = {};
    slab(V, V.h, '#fffdf8');
    headIn(V, V.h + 0.012, V.e.kind || 'tree');
  },
  show(V, x, o) {
    const { K, e } = V, T = K.THREE, L = treeLayout(e, x.nodes), keep = new Set(), was = V.nodes, live = {};
    V.nodes = Object.fromEntries(x.nodes.map((n) => [n.id, { x: lx(V, L[n.id].x), z: lz(V, L[n.id].y), w: L[n.id].w / U, parent: n.parent ?? null }]));
    const bars = () => { for (const n of x.nodes) { // 连线跟着两头的节点走
      const me = live[n.id], up = live[n.parent], bar = me.userData.bar;
      if (!bar) continue;
      bar.visible = !!up;
      if (!up) continue;
      const a = [up.position.x, up.position.z + 0.45], b = [me.position.x, me.position.z - 0.45], dx = b[0] - a[0], dz = b[1] - a[1];
      bar.position.set((a[0] + b[0]) / 2 - me.position.x, 0.08, (a[1] + b[1]) / 2 - me.position.z);
      bar.rotation.y = -Math.atan2(dz, dx); bar.scale.x = Math.max(0.01, Math.hypot(dx, dz));
    } };
    for (const n of x.nodes) {
      const p = V.nodes[n.id], key = 'node:' + n.id, from = o.play && n.parent != null && was[n.parent];
      keep.add(key);
      live[n.id] = slide(V, key, [p.x, p.z], o, () => {
        const g = new T.Group(), bar = K.solid(new T.BoxGeometry(1, 0.07, 0.09), '#868e96', { edges: false });
        g.add(bar); g.userData.bar = bar;
        return g;
      }, (g, q) => g.position.set(q[0], V.h, q[1]), from ? [from.x, from.z] : null); // 新节点从父节点那里长出来
      const g = live[n.id], sig = JSON.stringify([n.label, n.note, n.tag, n.color, p.w]);
      g.userData.parent = n.parent ?? null;
      if (g.userData.shown === sig) continue;
      if (g.userData.card) drop(K, g.userData.card);
      const card = new T.Group(), c = n.color ? mix(col(n.color), '#ffffff', 0.6) : '#f1f3f5';
      card.add(K.box(p.w, 0.3, 0.94, c, 0.14), K.at(text(K, n.label, 0.36, { max: p.w - 0.1 }), 0, 0.312, n.note ? -0.13 : 0));
      if (n.note) card.add(K.at(text(K, n.note, 0.27, { ink: C.muted, max: p.w - 0.1 }), 0, 0.312, 0.25));
      if (n.tag) {
        const t = text(K, n.tag, 0.27, { ink: '#ffffff' });
        card.add(K.at(K.box(t.userData.w + 0.12, 0.14, 0.34, '#495057', 0.08), -p.w / 2 + t.userData.w / 2 - 0.1, 0.3, -0.42), K.at(t, -p.w / 2 + t.userData.w / 2 - 0.1, 0.452, -0.42));
      }
      if (g.userData.shown && o.beat.some((q) => q.op === 'node' && q.ent === e.id && q.id === n.id)) o.play(500, (k) => { card.position.y = 0.4 * Math.sin(Math.PI * k); }); // 改了字：抬一下
      g.add(card);
      Object.assign(g.userData, { shown: sig, card });
    }
    retire(V, 'node:', keep, o);
    bars();
    if (o.play) o.play(650, bars);
  },
  read: (V) => ({ nodes: Object.fromEntries(keyed(V, 'node:').map((g) => [g.userData.key.slice(5), [g.userData.parent, ...texts(g.userData.card)]])) }),
  spot(V, at) { if (at === undefined) return [0, V.h, 0]; const n = V.nodes[at]; return [n.x, V.h + 0.45, n.z]; },
  box(V, at) { const n = V.nodes[at]; return n && { x: n.x, z: n.z, w: n.w, d: 0.94, y: V.h + 0.3 }; },
  find(V, x, z) { // 贴在节点右上角的 Item 也算在这个节点上
    const d = (n) => Math.hypot(Math.max(0, Math.abs(x - n.x) - n.w / 2), z - n.z);
    return Object.keys(V.nodes).reduce((a, b) => (a === null || d(V.nodes[b]) < d(V.nodes[a]) ? b : a), null);
  },
  seat(V, slot, i, sizes) { const n = V.nodes[slot]; return [n.x + n.w / 2 - sizes[i].w / 2 + 0.2 - sizes.slice(0, i).reduce((a, s) => a + s.w + 0.1, 0), V.h + 0.34, n.z - 0.3]; },
};

// ───────────── log：一条轴和几个游标（记录还不画） ─────────────
VIEWS.log = {
  make(V) {
    const { K, e } = V, [a, b] = e.range;
    V.h = 0.18;
    slab(V, V.h, '#fffdf8');
    headIn(V, V.h + 0.012, e.kind || 'log');
    V.axis = lz(V, Math.max(e.h * 0.62, (e.sub ? 62 : 46) + 40));
    V.at = (v) => lx(V, 22 + (e.w - 44) * (v - a) / (b - a));
    V.val = (x) => a + (((x + V.W / 2) * U - 22) / (e.w - 44)) * (b - a);
    put(V, K.box(V.W - 1, 0.1, 0.16, '#868e96', 0.05, { edges: false }), 0, V.h, V.axis);
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((s) => (b - a) / s <= 10) || (b - a) / 10;
    for (let v = Math.ceil(a / step) * step; v <= b; v += step) put(V, K.box(0.05, 0.14, 0.34, '#495057', 0.01, { edges: false }), V.at(v), V.h, V.axis);
    for (const v of [a, b]) put(V, text(K, v, 0.27, { ink: C.muted }), V.at(v), V.h + 0.012, V.D / 2 - 0.2);
  },
  show(V, x, o) {
    cursors(V, x, o, (at, up) => [V.at(at), V.axis + (up ? -0.1 : 0.1)], V.h + 0.04, (m, at) => `${m.label} ${at}`);
    bands(V, x, o, (s) => [V.at(s.from), V.at(s.to), V.axis - 0.2, V.axis + 0.2, V.axis + 0.5], V.h, 0.24);
  },
  read: (V) => ({ cur: Object.fromEntries(keyed(V, 'cur:').map((g) => [g.userData.key.slice(4), +V.val(g.userData.q[0]).toFixed(3)])), spans: readBands(V, (q) => [0, +V.val(q[0]).toFixed(3), +V.val(q[1]).toFixed(3)]) }),
};

// ───────────── 还没有视图的：灰色占位块 ─────────────
const PLACEHOLDER = {
  make(V) {
    const { K, e } = V;
    V.h = 0.4; V.tray = V.D / 2 - 0.55;
    slab(V, V.h, '#c9ccd1', 0.2);
    put(V, text(K, e.type, 0.44, { ink: '#495057', max: V.W - 0.4 }), 0, V.h + 0.012, -0.35);
    put(V, text(K, e.title, 0.36, { ink: '#495057', max: V.W - 0.4 }), 0, V.h + 0.012, 0.25);
  },
};

// ───────────── 对外 ─────────────
// 造一个实体。world：{ x, z 原点在世界里的位置, who(id) → 颜色, name(id) → 名字, ops 整个场景的操作 }
export function make(K, e, world) {
  const T = K.THREE, V = { K, e, W: e.w / U, D: e.h / U, group: new T.Group(), dyn: new T.Group(), h: 0.2, pad: { l: 0, r: 0, back: 0, front: 0 }, who: world.who, name: world.name, isItem: world.isItem, walk: world.states.map((st) => st.ent[e.id]), ops: world.ops.filter((o) => o.ent === e.id), holds: world.states.some((st) => Object.keys(st.loc).some((k) => k.split('/')[0] === e.id && st.loc[k].length)) };
  V.kit = { ...BASE, ...(VIEWS[e.type] || PLACEHOLDER) };
  V.group.position.set((e.x + e.w / 2) / U - world.x, 0, (e.y + e.h / 2) / U - world.z);
  V.group.add(V.dyn);
  V.vars = new T.Group(); // 实体前面的“名: 值”
  V.group.add(V.vars);
  V.kit.make(V);
  return V;
}
// o: { play 有值就是动画, beat 这一拍的操作, events 这一拍的事件, ids 在它里面的 Item（从队首 / 栈底数起）, slots 同一批按 slot 分好、带着大小 { slot: [{ id, w, h, d }] } }
export function show(V, x, o) {
  if (!o.play) { clear(V.K, V.dyn); clear(V.K, V.vars); }
  V.kit.show(V, x, o);
  const names = Object.keys(x.vars).filter((k) => !k.startsWith('_')), y0 = V.D / 2 + Math.max(V.pad.front, V.e.type === 'thread' ? 0.4 : 0) + 0.35;
  sync({ ...V, dyn: V.vars }, Object.fromEntries(names.map((k, i) => [k, [i + String(x.vars[k]), () => {
    const g = new V.K.THREE.Group(), a = text(V.K, k, 0.31, { ink: C.muted, align: 'l' }), b = text(V.K, x.vars[k], 0.34, { align: 'l' });
    g.add(a, V.K.at(b, a.userData.w + 0.15, 0, 0));
    return V.K.at(g, -V.W / 2, 0.2, y0 + i * 0.46); // 比连线高，压不住
  }]])), o);
}
export const read = (V) => ({ ...V.kit.read(V), vars: Object.fromEntries(V.vars.children.map((g) => texts(g))) });

// Item：能被搬来搬去的小块。名字印在顶上；userData.front 是印在正面的那一份，只在被压在一摞里时露出来
export function itemSize(d) {
  if (ITEMS[d.kind]) return ITEMS[d.kind].size(d);
  if (d.kind === 'req') return { w: 3.6, h: 0.46, d: 1.0 };
  if (d.kind === 'gray') return { w: 0.75, h: 0.4, d: 0.5 };
  return { w: Math.max(1.1, em(d.label) * 0.4 + 0.4), h: 0.42, d: 0.74 };
}
export function item(K, d) {
  const g = body(K, d);
  if (d.copyOf) { // 副本：前沿左下角一块“副本”。字不算在 Item 的名字里
    const { w, d: depth } = g.userData.size, t = text(K, '副本', 0.32, { ink: '#495057' }), b = K.at(new K.THREE.Group(), -w / 2 + t.userData.w / 2, 0, depth / 2 + 0.17);
    t.userData.text = undefined; b.userData.mark = '副本';
    g.add(b.add(K.box(t.userData.w + 0.14, 0.16, 0.4, '#868e96', 0.12, { edges: false }), K.at(K.box(t.userData.w + 0.08, 0.02, 0.34, '#ffffff', 0.1, { edges: false }), 0, 0.16, 0), K.at(t, 0, 0.192, 0)));
  }
  return g;
}
function body(K, d) {
  if (ITEMS[d.kind]) { const made = ITEMS[d.kind].make(K, d); made.userData.size = made.userData.size || ITEMS[d.kind].size(d); return made; }
  const g = new K.THREE.Group(), s = itemSize(d), c = d.kind === 'gray' ? C.faint : col(d.color), ink = '#ffffff';
  g.userData = { size: s };
  g.add(d.kind === 'closure' ? K.box(s.w, s.h, s.d, mix(c, '#ffffff', 0.72), 0.2) : K.box(s.w, s.h, s.d, c, 0.14));
  if (d.kind === 'gray') return g;
  const dark = d.kind === 'closure' ? mix(c, '#000000', 0.25) : ink;
  if (d.kind === 'req') {
    const total = d.total || 1, done = d.done || 0, part = Math.max(0, Math.min(1, done / total));
    g.add(K.at(text(K, d.label, 0.42, { ink, align: 'l' }), -s.w / 2 + 0.15, s.h + 0.012, -0.16));
    g.add(K.at(text(K, `${done} / ${total}`, 0.32, { ink, align: 'r' }), s.w / 2 - 0.12, s.h + 0.012, -0.16));
    g.add(K.at(K.box(s.w - 0.3, 0.04, 0.16, mix(c, '#000000', 0.4), 0.05, { edges: false }), 0, s.h, 0.3));
    if (part) g.add(K.at(K.box((s.w - 0.3) * part, 0.07, 0.16, '#ffffff', 0.05, { edges: false }), -(s.w - 0.3) * (1 - part) / 2, s.h, 0.3));
  } else {
    g.add(K.at(text(K, d.label, 0.4, { ink: dark }), 0, s.h + 0.012, 0));
    const front = K.at(text(K, d.label, 0.34, { ink: dark }), 0, s.h / 2, s.d / 2 + 0.012);
    front.rotation.x = Math.PI / 2;
    front.userData.text = undefined; // 同一个名字，读的时候只算一次
    front.visible = false;
    g.userData.front = front;
    g.add(front);
  }
  if (d.tag) { // 头顶的牌子
    const t = text(K, d.tag, 0.3, { ink: '#ffffff' });
    g.add(K.at(K.box(t.userData.w + 0.16, 0.16, 0.4, C.c5, 0.08), s.w / 2 - t.userData.w / 2, s.h, -s.d / 2), K.at(t, s.w / 2 - t.userData.w / 2, s.h + 0.172, -s.d / 2));
  }
  return g;
}
