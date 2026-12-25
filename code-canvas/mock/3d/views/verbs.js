// 五个动词留在画面上的东西：借用线和借用计数（borrow）、没人订阅（fanout）、跨机器调用的小牌和小块（rpc / reply / timeout）、并排比的描边和结论（compare）。
// 都不属于哪一个实体，画在跨实体的叠加层上。副本怎么分出来、怎么走在 ../scene3d.js 的 showItems，“副本”角标在 ../scene_views.js 的 item。
// 接口和共用的小工具见 ../scene_views.js 开头和 ../references/scene-player.md。
import { OVERLAYS, C, mix, text, texts, itemSize, drop, leave, arrive, as, later, pace, turns, trips } from '../scene_views.js';
import { awaitCurve, homeOf, rect } from './wait.js';

const find = (X, key) => X.group.children.find((g) => g.userData.key === key && !g.userData.leaving);
const some = (X, prefix) => X.group.children.filter((g) => String(g.userData.key).startsWith(prefix) && !g.userData.leaving);
const add = (X, g, key, ends) => { Object.assign(g.userData, { key, ends }); X.group.add(g); return g; };
const go = (X, g, play) => { g.userData.leaving = true; leave(X.K, g, play); };
// 只在动画里出现、放完就拿掉的
function passing(X, g, ends, ms, fn, delay = 0, ev) {
  g.visible = false; add(X, g, 'fx:verbs', ends);
  X.play(ms, (k) => { g.visible = true; g.userData.fade = 1; fn(k); if (k === 1) drop(X.K, g); }, delay, ev);
}
// 一块带边的小牌：几段字从左到右。原点在正中
const PLATE = 0.56;
function plate(K, words, { edge, fill = '#ffffff', ink = C.ink }, size = 0.36) {
  const g = new K.THREE.Group(), parts = words.map((s) => text(K, s, size, { ink, align: 'l' })), w = parts.reduce((a, t) => a + t.userData.w + 0.14, 0.1), d = size + 0.2;
  const face = K.at(K.box(w - 0.1, 0.03, d - 0.1, fill, 0.08, { edges: false }), 0, 0.12, 0);
  let x = -w / 2 + 0.12;
  g.add(K.box(w, 0.12, d, edge, 0.11, { edges: false }), face);
  for (const t of parts) { g.add(K.at(t, x, 0.162, 0.02)); x += t.userData.w + 0.14; }
  Object.assign(g.userData, { w, d, face });
  return g;
}
const hexOf = (m) => '#' + (m.material.userData.was ? m.material.userData.was.color : m.material.color).getHexString(); // 没调暗之前的颜色

// ───────────── 借用：从借的人到原件的一根实线，线头一个圆球；原件右下角写着几个人借着 ─────────────
const LENT = { false: C.c4, true: C.c3 }, GONE = '#8a929c'; // 大家都能借 / 独占；借的人没了、工具替它还的
function lentCurve(X, st, who, item) { // 上下隔着的：竖直着进 Item 靠对方那条边的左角（右角是计数），不横穿它的邻居；别的和等待线一样
  const T = X.K.THREE, A = rect(X, st, who), B = rect(X, st, item);
  if (!A || !B) return null;
  const gz = Math.abs(B.z - A.z) - A.d - B.d;
  if (!X.ENT[who] || gz < 0.8) return awaitCurve(X, st, who, item);
  const s = Math.sign(B.z - A.z), y = B.y + B.h / 2, m = gz / 2, b = new T.Vector3(B.x - B.w + 0.04, y, B.z - s * (B.d + 0.05)), in2 = (x) => Math.max(A.x - A.w + 0.4, Math.min(A.x + A.w - 0.4, x));
  const a = new T.Vector3(A.thread && s > 0 ? A.x + (b.x < A.x ? -1 : 1) * (A.w - 0.35) : in2(b.x), y, A.z + s * (A.d + 0.05)); // 线程的前沿中间是状态牌
  return new T.CubicBezierCurve3(a, new T.Vector3(a.x, y, a.z + s * m), new T.Vector3(b.x, y, b.z - s * m), b);
}
function drawLine(X, st, g) { // 照两头现在的位置重画；part = 露出哪一段（归还时往回收）
  const { K } = X, T = K.THREE, u = g.userData, c = lentCurve({ ...X, itemAt: (id) => X.itemAt(id) || (u.curve ? null : X.was(id)) }, st, u.who, u.item) || u.curve, [a, b] = u.part;
  const sig = [c.v0, c.v3].flatMap((p) => p.toArray()).concat(a, b).map((n) => n.toFixed(3)).join() + u.color;
  if (u.sig === sig) return;
  Object.assign(u, { sig, curve: c });
  for (const ch of [...g.children]) drop(K, ch);
  if (b - a < 0.01) return;
  const p = new T.Curve();
  p.getPoint = (t, v = new T.Vector3()) => c.getPointAt(a + (b - a) * t, v);
  g.add(K.solid(new T.TubeGeometry(p, 40, u.mut ? 0.085 : 0.055, 8), u.color, { edges: false }), K.at(K.solid(new T.SphereGeometry(u.mut ? 0.19 : 0.15, 20, 14), u.color, { edges: false }), ...p.getPoint(1).toArray()));
}
function borrows(X, st, o) {
  const want = {}, at = turns(o), key = (item, who) => `lent:${item}<${who}`, acts = [];
  for (const id in st.item) for (const q of st.item[id].borrows || []) want[key(id, q.who)] = { item: id, who: q.who, mut: q.mut };
  // 计数靠右；太宽就往右伸，左边让给“副本”或从前面进来的线
  const spot = (item, n) => { const d = itemSize({ label: item, ...st.item[item] }), p = X.itemAt(item); return p && [p.x + d.w / 2 - n.w / 2 + 0.12 + Math.max(0, n.w + (st.item[item].copyOf ? 0.84 : 0.4) - d.w - 0.24), p.y, p.z + d.d / 2 + 0.17]; };
  const tie = ({ item, who, mut }) => {
    const g = add(X, new X.K.THREE.Group(), key(item, who), [...new Set([homeOf(X, st, who), homeOf(X, st, item)])].filter(Boolean));
    Object.assign(g.userData, { item, who, mut, color: LENT[mut], part: [0, 1] });
    return g;
  };
  const badge = (item, L, ev) => { // 计数：L 是此刻连着的线
    const s = L.length ? `×${L.length}${L.some((g) => g.userData.mut) ? ' 独占' : ''}` : '', had = find(X, 'count:' + item);
    if (had && had.userData.said === s) return;
    if (had) go(X, had, as(o, ev).play);
    if (!s) return;
    const c = LENT[L.some((g) => g.userData.mut)], g = add(X, plate(X.K, [s], { edge: '#ffffff', fill: c, ink: '#ffffff' }, 0.32), 'count:' + item, [homeOf(X, st, item)]), p = spot(item, g.userData) || X.was(item).toArray();
    Object.assign(g.userData, { said: s, item });
    g.position.set(...p);
    if (o.play) o.play(450, (k) => { g.userData.fade = Math.min(1, 2 * k); g.scale.setScalar(1 + 0.5 * Math.sin(Math.PI * k)); }, 0, ev);
  };
  if (!o.play) {
    for (const k in want) drawLine(X, st, tie(want[k]));
    for (const id in st.item) if ((st.item[id].borrows || []).length) badge(id, some(X, `lent:${id}<`));
    return;
  }
  o.beat.forEach((q, op) => { if (q.op === 'borrow') acts.push({ op, item: q.item, who: q.who, mut: !!q.mut }); for (const ev of o.events) if (ev.ev === 'unborrowed' && ev.op === op) acts.push({ op, ev, item: ev.item, who: ev.who }); });
  const lines = some(X, 'lent:'); // 这一拍里在的线，包括借了又还的
  if (!lines.length && !acts.length) return;
  const now = (item) => lines.filter((g) => g.userData.item === item && !g.userData.leaving);
  for (const q of acts) {
    const t = at(q.op);
    if (!q.ev) { // 借：线从借的人那里伸到原件上
      const g = tie(q); lines.push(g); g.userData.part = [0, 0];
      o.play(420, (k) => { g.userData.part = [0, k]; }, t);
    } else { // 还：线收回借的人手里。借的人没了：线变灰，从断头那边缩回原件
      const g = now(q.item).find((v) => v.userData.who === q.who);
      g.userData.leaving = true;
      o.play(q.ev.auto ? 650 : 420, (k) => { if (q.ev.auto) g.userData.color = GONE; g.userData.part = q.ev.auto ? [k, 1] : [0, 1 - k]; if (k === 1) drop(X.K, g); }, t + 1, q.ev); // +1：同一刻刚伸出来的先画
      if (q.ev.auto) { const n = plate(X.K, ['自动还'], { edge: GONE }, 0.28), p = X.itemAt(q.item) || X.was(q.item); passing(X, n, [homeOf(X, st, q.item)].filter(Boolean), 1700, (k) => { n.position.set(p.x, p.y + 0.9 + 0.3 * k, p.z - 0.4); n.userData.fade = Math.min(1, 6 * k, 4 - 4 * k); }, t); }
    }
    const L = now(q.item);
    later(o, t, () => badge(q.item, L));
  }
  o.play(1300 + Math.max(0, ...acts.map((q) => at(q.op))), () => { // 两头在挪，线和计数跟着
    for (const g of lines) if (g.parent) drawLine(X, st, g);
    for (const g of some(X, 'count:')) { const p = spot(g.userData.item, g.userData); if (p) g.position.set(...p); }
  });
}
OVERLAYS.push({
  show(X, st, o) {
    borrows(X, st, o);
    for (const q of o.events) if (q.ev === 'fanned' && !q.copies.length) {
      const p = X.was(q.item), n = plate(X.K, ['没人订阅'], { edge: C.muted }, 0.42);
      passing(X, n, [], 2300, (k) => { n.position.set(p.x, p.y + 0.1, p.z + 0.95); n.userData.fade = Math.min(1, 8 * k, 5 - 5 * k); }, turns(o)(q.op) + 250, q);
    }
  },
  read(X) { // 线的两头落在谁身上：从曲线的端点反推；计数落在哪个 Item 旁边：看位置
    const I = X.items.children.filter((g) => !g.userData.leaving), out = { copies: [], lent: [], counts: {}, verbsLeft: some(X, 'fx:verbs').length };
    const near = (p, all) => { const off = (q, w, d) => Math.hypot(Math.max(0, Math.abs(p.x - q.x) - w / 2), Math.max(0, Math.abs(p.z - q.z) - d / 2)); return [...I.map((g) => [g.userData.id, off(g.position, g.userData.size.w, g.userData.size.d) - 0.01]), ...(all ? X.S.entities.filter((e) => e.type !== 'group').map((e) => [e.id, off(X.V[e.id].group.position, X.V[e.id].W, X.V[e.id].D)]) : [])].reduce((a, b) => (b[1] < a[1] ? b : a))[0]; };
    for (const g of I) if (g.children.some((c) => c.userData.mark === '副本')) out.copies.push(g.userData.id);
    for (const g of some(X, 'lent:')) { const c = g.userData.curve, [line, ball] = g.children; out.lent.push([near(c.getPoint(0), true), near(ball.position), hexOf(line)]); }
    for (const g of some(X, 'count:')) out.counts[near(g.position)] = [texts(g).join(' '), hexOf(g.userData.face)];
    out.copies.sort(); out.lent.sort();
    return out;
  },
});

// ───────────── 跨机器的调用：连线两头各一块小牌，写着这次调用的处境 ─────────────
const LOOK = {
  wait: { edge: C.c1, fill: '#fff0d6' }, done: { edge: C.c6, fill: '#dff3e6' }, quit: { edge: C.muted, fill: '#e3e6ea' },
  none: { edge: '#b9bfc7', fill: '#f7f7f5', ink: C.muted }, once: { edge: C.muted, fill: '#ffffff' }, twice: { edge: '#8f1f1f', fill: C.c5, ink: '#ffffff' }, known: { edge: C.c4, fill: '#d3efec' },
};
// 调用 c 在一头（a 调用方 / b 被调方）写什么、什么样子；字和 2D 的 signText 一样
function words(c, end, dedup) {
  if (!c.attempt) return null;
  const late = c.late ? ` · 迟到 ×${c.late}` : '';
  if (end === 'a') return { wait: [`等应答 · 第 ${c.attempt} 次`, 'wait'], done: ['✓ 拿到了' + late, 'done'], timeout: ['超时' + late, 'quit'] }[c.caller];
  return dedup && c.arrived > c.ran ? ['重复 · 没再执行', 'known'] : c.ran ? [`执行 ×${c.ran}`, c.ran > 1 ? 'twice' : 'once'] : ['没收到', 'none'];
}
// 贴着连线的这一头，在连线不拐过去的那一侧；第 i 个往外摞
function place(w, end, i, width) {
  const p = w.curve.getPoint(end === 'a' ? 0 : 1), q = w.curve.getPoint(end === 'a' ? 1 : 0), side = w[end][1], row = 0.58 + i * (PLATE + 0.1);
  if (side === 'l' || side === 'r') return [p.x + (side === 'r' ? 1 : -1) * (0.3 + width / 2), 0.1, p.z + (q.z > p.z + 0.75 ? -row : row)];
  return [p.x + (q.x > p.x + 0.75 ? -1 : 1) * (0.35 + width / 2), 0.1, p.z + (side === 'b' ? row : -row)];
}
function calls(X, st, o) {
  const { K } = X, T = K.THREE, all = st.calls || {}, ops = trips(o), row = {}, keep = new Set(), acted = new Set();
  for (const id in all) {
    const now = all[id], w = X.wires[now.wire], on = st.wires[now.wire], acts = [];
    o.beat.forEach((q, op) => { // 这次调用在这一拍里经过了哪几下：{ t 什么时候, end 哪一头的牌子要换, ev 哪条事件, before(c) 倒退回这一下之前 }
      if (!ops[op] || q.id !== id) return;
      const { at, hits } = ops[op], evs = o.events.filter((v) => v.op === op && v.id === id);
      if (q.op === 'timeout') acts.push({ t: at, end: 'a', before: (c) => ({ ...c, caller: 'wait' }) });
      if (q.op === 'rpc') acts.push({ t: at, end: 'a', before: (c) => ({ ...c, attempt: c.attempt - 1, caller: 'timeout' }) });
      evs.forEach((ev, i) => acts.push({ t: hits[i], ev, ...(q.op === 'rpc' ? { end: 'b', before: (c) => ({ ...c, arrived: c.arrived - 1, ran: c.ran - (ev.ev === 'ran') }) } : { end: 'a', before: (c) => (ev.ev === 'late' ? { ...c, late: c.late - 1 } : { ...c, caller: 'wait' }) }) }));
    });
    if (!on && !acts.length) continue;
    if (acts.length) acted.add(id);
    const i = row[now.wire] = (row[now.wire] ?? -1) + 1;
    const set = (c, end, act) => { // 换上牌子；act：因为这一下换的，亮一圈
      const key = `call:${id}@${end}`, say = words(c, end, w.dedup), had = find(X, key);
      if (!say) return;
      if (!had || had.userData.said !== String(say)) {
        const g = add(X, plate(K, [id, say[0]], LOOK[say[1]]), key, [w[end][0]]); // 只看自己这一头亮不亮：讲调用方的时候，被调方常常不在这一步里
        g.userData.said = String(say);
        g.position.set(...place(w, end, i, g.userData.w));
        if (had) drop(K, had);
      }
      if (!act) return;
      const g = find(X, key), halo = K.box(g.userData.w + 0.3, 0.1, g.userData.d + 0.3, LOOK[say[1]].edge, 0.16, { edges: false, glow: 0.3 });
      halo.position.copy(g.position); halo.position.y = 0.04; // 前一下还没落回来，也垫在牌子下面
      passing(X, halo, g.userData.ends, 800, (k) => { halo.userData.fade = 1 - k * k; g.position.y = 0.1 + 0.35 * Math.sin(Math.PI * k); }, 0, act.ev && act.ev.ev !== 'late' ? act.ev : undefined); // 迟到由弹开的小块演
    };
    let c = now;
    const before = [...acts].reverse().map((a) => (c = a.before(c))).reverse(); // 从最后的状态倒推出每一下之前
    if (!acts.length) for (const end of 'ab') set(now, end);
    acts.forEach((a, n) => later(o, a.t, () => { const next = n < acts.length - 1 ? before[n + 1] : now; set(next, a.end, a); if (a.end === 'a' && !a.ev) set(next, 'b'); }));
    if (on) for (const end of 'ab') keep.add(`call:${id}@${end}`);
    else later(o, acts[acts.length - 1].t + 1200, () => { for (const end of 'ab') { const g = find(X, `call:${id}@${end}`); if (g) go(X, g, o.play); } }); // 连线这一拍就藏起来了：演完再撤
  }
  for (const g of some(X, 'call:')) { const [, id] = g.userData.key.match(/^call:(.*)@[ab]$/); if (!keep.has(g.userData.key) && !acted.has(id)) go(X, g, o.play); }

  o.beat.forEach((q, op) => { // 沿连线走的小块：请求是实心的，应答是空心的、反着走
    if (!ops[op] || q.op === 'timeout') return;
    const w = X.wires[all[q.id].wire], back = q.op === 'reply', { at, hits, trip } = ops[op], late = o.events.find((v) => v.ev === 'late' && v.op === op), y = 0.34;
    const packet = () => plate(K, [back ? '↩ ' + q.id : q.id], back ? { edge: w.color, ink: mix(w.color, '#000000', 0.25) } : { edge: mix(w.color, '#000000', 0.3), fill: w.color, ink: '#ffffff' }, 0.42);
    const on = (u) => w.curve.getPointAt(back ? 1 - u : u).setY(y);
    if (!hits.length) { // 丢了：走到半路停住，前面一个 ✕，沉下去
      const g = packet(), far = on(HALF), dir = on(HALF + 0.01).sub(far).normalize(), x = new T.Group(), half = 0.6 * trip;
      for (const s of [-1, 1]) { const bar = K.box(0.8, 0.14, 0.17, C.c5, 0.04, { edges: false }); bar.rotation.y = s * Math.PI / 4; x.add(bar); }
      x.position.copy(dir).multiplyScalar(Math.abs(dir.x) * (g.userData.w / 2 + 0.5) + Math.abs(dir.z) * 0.75);
      x.visible = false; g.add(x);
      passing(X, g, w.ends, half + 1300, (k) => { const ms = lin(k) * (half + 1300), m = Math.min(1, ms / half), z = Math.max(0, (ms - half) / 1300); g.position.copy(on(HALF * ease(m))); g.position.y -= 0.3 * z; x.visible = m === 1; g.userData.fade = z < 0.55 ? 1 : (1 - z) / 0.45; }, at);
      return;
    }
    hits.forEach((hit, n) => {
      const g = packet();
      if (!late) return passing(X, g, w.ends, trip, (k) => g.position.copy(on(k)), hit - trip);
      const [dx, dz] = { l: [-1, 0], r: [1, 0], t: [0, -1], b: [0, 1] }[w.a[1]], p = on(1), note = plate(K, ['迟到，没人在等'], { edge: C.c1 }, 0.4);
      g.visible = false; add(X, g, 'fx:verbs', w.ends);
      X.play(trip, (k) => { g.visible = true; g.position.copy(on(k)); }, hit - trip);
      X.play(1000, (k) => { g.position.set(p.x + 1.8 * dx * k, y + 1.7 * Math.sin(Math.PI * Math.min(1, 1.15 * k)), p.z + 1.8 * dz * k - 1.2 * k); g.rotation.z = -dx * 0.9 * k; g.userData.fade = Math.min(1, 2.5 - 2.5 * k); if (k === 1) drop(K, g); }, hit, late); // 没人接：弹开
      passing(X, note, [w.a[0]], 2200, (k) => { note.position.set(p.x + dx * (0.5 + note.userData.w / 2), 1.2, p.z + dz * 1.2 - 1.3); note.userData.fade = Math.min(1, 8 * k, 5 - 5 * k); }, hit + 150);
    });
  });
}
const HALF = 0.4; // 丢在哪：正中间写着连线的标签，停在它前面一点
const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k)), lin = (e) => (e < 0.5 ? Math.sqrt(e / 2) : 1 - Math.sqrt((1 - e) / 2)); // 播放器给的 k 已经缓动过；一段里要分两截的先还原
OVERLAYS.push({
  show: calls,
  read(X) { // 每条看得见的连线，两头各摞着哪几块牌子（从贴着线的往外数）。牌子算哪一头：看它离哪个线头最近
    const signs = {}, ends = Object.values(X.wires).filter((w) => w.g.visible).flatMap((w) => [[w.id + ' a', w.curve.getPoint(0)], [w.id + ' b', w.curve.getPoint(1)]]);
    for (const g of some(X, 'call:').sort((a, b) => a.userData.key < b.userData.key ? -1 : 1)) {
      const p = g.position, off = ([, q]) => Math.hypot(Math.max(0, Math.abs(p.x - q.x) - g.userData.w / 2), p.z - q.z), best = ends.reduce((a, b) => (off(b) < off(a) ? b : a));
      (signs[best[0]] ??= []).push([off(best), texts(g).join(' '), hexOf(g.userData.face)]);
    }
    for (const k in signs) signs[k] = signs[k].sort((a, b) => a[0] - b[0]).map(([, ...q]) => q);
    return { signs };
  },
});

// ───────────── 并排比：不同的地方描边、连线，两个实体之间一块结论牌 ─────────────
const TIES = 4;
const pads = (v) => { const p = v.group.position; return { x: [p.x - v.W / 2 - v.pad.l, p.x + v.W / 2 + v.pad.r], z: [p.z - v.D / 2 - v.pad.back, p.z + v.D / 2 + v.pad.front] }; };
function pairOf(X, q) {
  const { K } = X, T = K.THREE, g = new T.Group(), at = { a: X.V[q.a], b: X.V[q.b] }, A = pads(at.a), B = pads(at.b), seen = new Set();
  const spot = (end, i) => { const v = at[end], b = v.kit.box(v, i), o = v.group.position; return b && { ...b, x: b.x + o.x, z: b.z + o.z }; };
  const outline = (end, i, solo) => { // 一一对应的描实边，只在一边有的描虚边
    const b = spot(end, i), key = b && [b.x, b.z, solo].join();
    if (!b || seen.has(key)) return;
    seen.add(key);
    const [ox, oz] = b.dot || [0, 0], m = K.at(new T.Group(), b.x + ox, b.y, b.z + oz), bar = (len, x, z, turn) => {
      const n = solo ? Math.max(2, Math.round(len / 0.34)) : 1, p = len / n, fat = 0.11;
      for (let k = 0; k < n; k++) { const l = solo ? p * 0.55 : len + fat, s = -len / 2 + p * (k + 0.5); m.add(K.at(K.box(turn ? fat : l, 0.12, turn ? l : fat, C.c5, 0.02, { edges: false }), x - ox + (turn ? 0 : s), 0, z - oz + (turn ? s : 0))); }
    };
    for (const s of [-1, 1]) { bar(b.w, 0, s * b.d / 2, false); bar(b.d, s * b.w / 2, 0, true); }
    m.userData.mark = solo ? 'solo' : 'diff';
    g.add(m);
  };
  for (const { at: i } of q.diff) { outline('a', i); outline('b', i); }
  for (const i of q.onlyA) outline('a', i, true);
  for (const i of q.onlyB) outline('b', i, true);
  const gx = Math.max(A.x[0], B.x[0]) - Math.min(A.x[1], B.x[1]), gz = Math.max(A.z[0], B.z[0]) - Math.min(A.z[1], B.z[1]), drawn = new Set();
  for (const { at: i } of q.diff.slice(0, TIES)) { // 上下叠放：从面对面的两条边出入，靠右一点，让开列号和标题；左右并排：从后沿拱过去，不压着同一行别的格子
    const a = spot('a', i), b = spot('b', i), stacked = gz > gx;
    if (!a || !b || drawn.has([a.x, a.z, b.x, b.z].join())) continue;
    drawn.add([a.x, a.z, b.x, b.z].join());
    const s = Math.sign(b.z - a.z), p = new T.Vector3(a.x + (stacked ? 0.3 * a.w : 0), a.y + 0.06, a.z + (stacked ? s : -1) * a.d / 2), r = new T.Vector3(b.x + (stacked ? 0.3 * b.w : 0), b.y + 0.06, b.z + (stacked ? -s : -1) * b.d / 2), up = stacked ? 0.35 : 0.7 + 0.1 * p.distanceTo(r);
    const c = new T.CubicBezierCurve3(p, p.clone().lerp(r, 0.25).setY(p.y + up), p.clone().lerp(r, 0.75).setY(r.y + up), r), tie = K.solid(new T.TubeGeometry(c, 40, 0.035, 8), C.c5, { edges: false });
    Object.assign(tie.userData, { tie: c, inner: stacked ? [-s, s] : [1, 1] }); g.add(tie); // inner：从两个线头往哪边走一点就到了格子里面
  }
  const s = q.what === 'shape' ? (q.same ? '形状相同' : '形状不同') : q.same ? '相同' : `${q.diff.length + q.onlyA.length + q.onlyB.length} 处不同`, mid = (k) => (Math.max(A[k][0], B[k][0]) + Math.min(A[k][1], B[k][1])) / 2;
  const say = K.at(plate(K, [s], q.same ? { edge: C.c6, fill: '#e6f6ec', ink: mix(C.c6, '#000000', 0.25) } : { edge: C.c5, fill: '#fdeaea', ink: mix(C.c5, '#000000', 0.15) }, 0.46), mid('x'), 0.5, mid('z'));
  say.userData.say = true; g.add(say);
  return g;
}
OVERLAYS.push({
  show(X, st, o) {
    const E = o.beat.flatMap((q, op) => [...(q.op === 'uncompare' ? [{ op, ev: 'off' }] : []), ...o.events.filter((v) => v.op === op && (v.ev === 'compared' || v.ev === 'stale'))]), sigOf = (q) => JSON.stringify([q, ...['a', 'b'].map((k) => [...q.diff.map((d) => d.at), ...(k === 'a' ? q.onlyA : q.onlyB)].map((i) => X.V[q[k]].kit.box(X.V[q[k]], i)))]);
    const put = (q, o, ev) => { // q 没有 = 撤掉
      for (const g of some(X, 'pair')) go(X, g, o.play);
      if (!q) return;
      const g = add(X, pairOf(X, q), 'pair', [q.a, q.b]);
      g.userData.sig = sigOf(q);
      if (!o.play) return;
      arrive.fall(g, as(o, ev).play, 0); g.userData.fade = 0;
      if (ev && q.same) for (const id of [q.a, q.b]) X.ring(id, C.c6, 200);
    };
    if (!E.length) { const g = some(X, 'pair')[0], q = st.compare; if (q ? !g || g.userData.sig !== sigOf(q) : g) put(q, o); return; } // 没有新的结论：展开、收起字段会让描边换地方
    let t = 0;
    const L = E.map((q) => { t = Math.max(t, q.ev === 'compared' && q.op ? 700 : 0); const me = [t, q]; t += { compared: 1100, stale: 700, off: 400 }[q.ev]; return me; }), p = pace(o, t); // 前面的操作先演一会儿再比
    for (const [t, q] of L) later(p, t, () => { put(q.ev === 'compared' ? q : null, p, q); if (q.ev === 'stale') X.ring(q.by, C.c1, 0, q); }); // 作废：变了的那一边闪一下
  },
  read(X) { // 描边圈着哪几处、线连着哪两处：从位置反查
    const g = some(X, 'pair'), where = (p) => X.whereIs(p), out = { say: g.map((q) => texts(q).join('|')).join('|'), tint: '', diff: {}, solo: {}, ties: [] };
    for (const ch of g.flatMap((q) => q.children)) {
      if (ch.userData.mark) { const [id, at] = where(ch.position); (out[ch.userData.mark][id] ??= []).push(at); }
      if (ch.userData.tie) out.ties.push([ch.userData.tie.v0, ch.userData.tie.v3].map((p, n) => where(p.clone().setZ(p.z + 0.2 * ch.userData.inner[n]))));
      if (ch.userData.say) out.tint = hexOf(ch.userData.face);
    }
    const order = (L) => L.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    for (const m of [out.diff, out.solo]) for (const id in m) order(m[id]);
    order(out.ties);
    return { pair: out };
  },
});
