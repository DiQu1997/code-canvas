// 道具工具箱：画数据结构用的一套现成道具，所有场景用同一套，同一样东西到处长得一样。
// 名字都用 CS 的通用术语，函数名就是术语本身。
//
//   讲规矩（只能这样存取）   queue  Queue：先进先出，画成传送带
//                           stack  Stack：后进先出，画成弹簧托盘筒
//   讲关系（谁对着谁）       array    Array / 2D Array：按下标直接存取的一排或一片格子
//                           map      Map（Dictionary）：一行行 key → value
//                           pointer  Pointer / Reference：一处记着"另一样东西在哪"，画成一根箭头；两根可以指向同一样东西（共用）
//                           tree     Tree：节点加连线；能长孩子、把一个节点从中间劈开（前缀树的 split）、摘叶子
//   讲数量（还剩多少）       capacity  Capacity：used / reserved / free 按比例分段的一根条，fits(n) 演"n 放不放得下"
//   在它们之间走的东西       item     Item：同一个元素从一个道具走到另一个道具，始终是同一个 3D 对象
//
// 每个道具是一个函数 (K, opts) => { group, footprint: [宽, 深], …操作 }，K 是工具箱 kit.js。
// 操作都返回 Promise，动画放完才算完，所以可以一个接一个地 await。道具的原点在脚印中心，底面在 y = 0。

export const PALETTE = ['#ff8787', '#74c0fc', '#8ce99a', '#ffd43b', '#b197fc', '#ffa94d', '#63e6be', '#f783ac'];

// ───────────────────────── 共用的小东西 ─────────────────────────
// 瞬间完成：打开以后所有动画一步到位、不等。用道具搭的场景要直接跳到第 N 步时，先开着它把前面的操作重放一遍，再关掉放这一步的动画。
let INSTANT = false;
export const instant = (on) => { INSTANT = !!on; };
// 动画：ms 毫秒里 k 从 0 走到 1（已做缓动），放完 resolve
export const play = (K, ms, fn) => (INSTANT ? (fn(1), Promise.resolve()) : new Promise((res) => K.tween(ms, (k) => { fn(k); if (k >= 1) res(); })));
export const wait = (ms) => (INSTANT ? Promise.resolve() : new Promise((res) => setTimeout(res, ms)));
const lerp = (a, b, k) => a + (b - a) * k;

// 一样东西淡出再拿掉
export async function vanish(K, obj, ms = 260) {
  const mats = [];
  obj.traverse((o) => { if (o.material) { o.material.transparent = true; mats.push(o.material); } });
  await play(K, ms, (k) => { mats.forEach((m) => { m.opacity = 1 - k; }); obj.scale.setScalar(1 - 0.35 * k); });
  if (obj.parent) obj.parent.remove(obj);
}

// 把 obj 交给 parent，沿一道小弧线移到 parent 里的 to = [x, y, z]，并摆正。obj 原来挂在哪都行：交接时世界位置不跳。
// 物件在道具之间走，靠的就是它。
export async function carry(K, obj, parent, to, { ms = 420, lift = 0.9 } = {}) {
  parent.attach(obj);
  const p0 = obj.position.clone(), q0 = obj.quaternion.clone(), s0 = obj.scale.clone();
  const p1 = new K.THREE.Vector3(...to), q1 = new K.THREE.Quaternion(), s1 = new K.THREE.Vector3(1, 1, 1);
  await play(K, ms, (k) => {
    obj.position.lerpVectors(p0, p1, k); obj.position.y += Math.sin(Math.PI * k) * lift;
    obj.quaternion.slerpQuaternions(q0, q1, k); obj.scale.lerpVectors(s0, s1, k);
  });
}

// 一个点在 parent 坐标里的位置；a 可以是一个 3D 对象（取它的世界位置）或一个世界坐标
function localOf(K, parent, a) {
  const v = a.isObject3D ? a.getWorldPosition(new K.THREE.Vector3()) : a.clone();
  parent.updateWorldMatrix(true, false);
  return parent.worldToLocal(v);
}

// ───────────────────────── Item ─────────────────────────
// 在道具之间走的东西：一条请求、一个 token、一条消息。kind: 'crate' 货箱（默认）/ 'tile' 扁的小牌（放进格子里的数）。
// 返回的就是一个 3D 对象，名字和颜色在 userData 里。
// kind: 'tag' 名牌：一块按字数定宽的扁牌，给"8 个 token""文字"这种不止一两个字的东西用。
export function item(K, { label, color = '#dee2e6', kind = 'crate' }) {
  const g = new K.THREE.Group(), n = [...String(label)].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 1 : 0.6), 0);
  const [w, h, d] = kind === 'tile' ? [0.66, 0.16, 0.66] : kind === 'tag' ? [Math.max(1.0, Math.min(3.6, 0.5 + 0.36 * n)), 0.22, 0.78] : [0.78, 0.6, 0.78];
  g.add(K.box(w, h, d, color, 0.1));
  g.add(K.at(K.silk(String(label), w * (kind === 'tag' ? 0.92 : 0.82), d * 0.82, { ink: K.inkOn(color) }), 0, h + 0.012, 0));
  g.userData = { label, color, kind, h };
  return g;
}

// ───────────────────────── Queue：传送带 ─────────────────────────
// 滚筒往出口那头略微倾斜：东西自己往前滚，到挡板前停下排成一排。两头开口，中间插不进去，所以先进先出。
export function queue(K, { slots = 6 } = {}) {
  const T = K.THREE, group = new T.Group(), belt = new T.Group();
  const GAP = 0.96, L = slots * GAP + 1.5, TOP = 1.0, TILT = 0.06;
  belt.rotation.z = -TILT; belt.position.y = TOP;
  group.add(belt);
  for (const z of [-0.52, 0.52]) belt.add(K.at(K.box(L, 0.26, 0.1, '#868e96', 0.03), 0, -0.2, z));
  const rollG = new T.CylinderGeometry(0.1, 0.1, 0.94, 14); rollG.rotateX(Math.PI / 2);
  for (let x = -L / 2 + 0.2; x < L / 2 - 0.1; x += 0.36) belt.add(K.at(K.solid(rollG, '#ced4da', { edges: false }), x, -0.1, 0));
  for (const x of [-L / 2 + 0.3, L / 2 - 0.3]) for (const z of [-0.52, 0.52]) {
    group.add(K.at(K.box(0.12, TOP - 0.3 - x * Math.sin(TILT), 0.12, '#868e96', 0.03), x, 0, z)); // 腿是竖直的，挂在 group 上
  }
  const gate = K.at(K.box(0.1, 0.62, 1.0, '#e8590c', 0.03), L / 2 - 0.42, 0, 0); // 出口的挡板
  belt.add(gate);
  const bin = new T.Group(); // 出口下面的接料筐
  bin.add(K.box(1.2, 0.1, 1.2, '#adb5bd', 0.06));
  for (const [x, z, w, d] of [[0, -0.55, 1.2, 0.1], [0, 0.55, 1.2, 0.1], [0.55, 0, 0.1, 1.2]]) bin.add(K.at(K.box(w, 0.5, d, '#adb5bd', 0.03), x, 0.1, z));
  group.add(K.at(bin, L / 2 + 0.75, 0, 0));
  group.add(K.at(K.silk('进', 0.9, 0.7, { ink: '#868e96' }), -L / 2 - 0.2, 0.012, 1.25));
  group.add(K.at(K.silk('出', 0.9, 0.7, { ink: '#e8590c' }), L / 2 + 0.75, 0.012, 1.25));

  const items = []; // items[0] 在最前面（挨着挡板）
  const slotX = (i) => L / 2 - 0.95 - i * GAP, IN = -L / 2 + 0.5;
  const api = {
    group, footprint: [L + 2.6, 2.4], items,
    get full() { return items.length >= slots; },
    // 入队：物件落到入口（凭空来的从上方落下，从别的道具来的飞过来），自己滚到队尾
    async push(it) {
      if (api.full) return false;
      const i = items.length;
      items.push(it);
      if (!it.parent) { belt.add(K.at(it, IN, 2.4, 0)); await play(K, 240, (k) => { it.position.y = 2.4 * (1 - k * k); }); } else await carry(K, it, belt, [IN, 0, 0]);
      await play(K, 160 + 90 * (slotX(i) - IN), (k) => { it.position.x = lerp(IN, slotX(i), k); });
      return true;
    },
    // 出队：挡板抬起，最前面那个滚出去，后面的各往前挪一格。keep: 停在出口交给你（接着 carry 到别处）；否则掉进筐里消失
    async shift({ keep = false } = {}) {
      if (!items.length) return null;
      const it = items.shift(), x0 = it.position.x, x1 = keep ? L / 2 + 0.15 : L / 2 + 0.75;
      await play(K, 160, (k) => { gate.position.y = 0.75 * k; });
      await Promise.all([
        play(K, 420, (k) => { it.position.x = lerp(x0, x1, k); if (!keep) it.position.y = k > 0.55 ? -(k - 0.55) / 0.45 * 0.75 : 0; }),
        ...items.map((o, i) => play(K, 380, (k) => { o.position.x = lerp(slotX(i + 1), slotX(i), k); })),
      ]);
      await play(K, 140, (k) => { gate.position.y = 0.75 * (1 - k); });
      if (!keep) vanish(K, it, 500);
      return it;
    },
  };
  return api;
}

// ───────────────────────── Stack：弹簧托盘筒 ─────────────────────────
// 食堂的取盘机：只有顶上开口，底下一根弹簧托着。放进去整摞沉一格，拿走最上面的整摞弹回一格；想拿下面的，上面的得先拿走。
export function stack(K, { cap = 7 } = {}) {
  const T = K.THREE, group = new T.Group();
  const R = 0.56, TH = 0.3, RIM = 0.5 + cap * TH + 0.25; // RIM：筒口的高度，最上面那个的顶正好齐着它
  group.add(K.cyl(0.95, 0.16, '#868e96', { seg: 36 }));
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2;
    group.add(K.at(K.cyl(0.05, RIM + 0.15, '#adb5bd', { edges: false, seg: 10 }), Math.cos(a) * (R + 0.14), 0.16, Math.sin(a) * (R + 0.14)));
  }
  const ring = new T.Mesh(new T.TorusGeometry(R + 0.14, 0.05, 8, 40), new T.MeshLambertMaterial({ color: 0xe8590c }));
  ring.rotation.x = Math.PI / 2; ring.position.y = RIM + 0.31;
  group.add(ring);
  class Coil extends T.Curve { // 弹簧：一根螺旋管，靠 y 方向的缩放压扁 / 弹回
    getPoint(t, v = new T.Vector3()) { const a = t * Math.PI * 2 * 7; return v.set(Math.cos(a) * 0.36, t, Math.sin(a) * 0.36); }
  }
  const spring = K.at(new T.Mesh(new T.TubeGeometry(new Coil(), 180, 0.04, 6), new T.MeshLambertMaterial({ color: 0x495057 })), 0, 0.16, 0);
  group.add(spring);
  const pile = new T.Group(); // 托板 + 上面的一摞（整体上下动）
  pile.add(K.cyl(R + 0.02, 0.08, '#495057', { seg: 32 }));
  group.add(pile);
  group.add(K.at(K.silk('只有顶上能放、能拿', 2.6, 0.5, { ink: '#868e96' }), 0, 0.012, 1.5));

  const items = []; // 最后一个在最上面
  const pileY = (n) => 0.16 + RIM - 0.08 - n * TH;
  const settle = (y) => { pile.position.y = y; spring.scale.y = Math.max(0.05, y - 0.16); };
  settle(pileY(0));
  const api = {
    group, footprint: [2.6, 2.6], items,
    get full() { return items.length >= cap; },
    async push(label, color) {
      if (api.full) return false;
      const n = items.length, p = new T.Group();
      p.add(K.cyl(R, TH - 0.04, color, { seg: 32 }));
      p.add(K.at(K.silk(label, 0.86, 0.5, { ink: K.inkOn(color) }), 0, TH - 0.028, 0));
      items.push({ label, p });
      pile.add(K.at(p, 0, 0.08 + n * TH + 2.2, 0));
      await Promise.all([
        play(K, 300, (k) => { p.position.y = 0.08 + n * TH + 2.2 * (1 - k * k); }),
        play(K, 360, (k) => settle(lerp(pileY(n), pileY(n + 1), k))),
      ]);
      return true;
    },
    async pop() {
      if (!items.length) return null;
      const n = items.length, { label, p } = items.pop(), y0 = p.position.y;
      await Promise.all([
        play(K, 320, (k) => { p.position.y = y0 + 1.5 * k; p.position.x = 1.6 * k * k; }),
        play(K, 360, (k) => settle(lerp(pileY(n), pileY(n - 1), k))),
      ]);
      vanish(K, p, 420);
      return label;
    },
  };
  return api;
}

// ───────────────────────── Array / 2D Array ─────────────────────────
// 一片编了号的格子：按"第几行、第几列"直接伸手，不用挨个数。一行的就是数组，多行的就是表。
// rowLabels / colLabels：印在左边 / 上边的名字（不给就印 0、1、2…）；cols 太多时可以关掉列号（colLabels: false）。
export function array(K, { rows = 1, cols = 8, cell = 0.86, rowLabels, colLabels, title } = {}) {
  const T = K.THREE, group = new T.Group();
  const LW = rowLabels === false ? 0 : 0.9, TH = colLabels === false ? 0 : 0.62, PAD = 0.2, Y = 0.14;
  const W = cols * cell + LW + PAD * 2, D = rows * cell + TH + PAD * 2 + (title ? 0.55 : 0);
  group.add(K.box(W, Y, D, '#e9ecef', 0.12));
  const x0 = -W / 2 + PAD + LW + cell / 2, z0 = -D / 2 + PAD + TH + cell / 2;
  const at = (r, c) => [x0 + c * cell, Y + 0.04, z0 + r * cell];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { // 每一格一个浅坑
    const [x, , z] = at(r, c);
    group.add(K.at(K.box(cell - 0.1, 0.04, cell - 0.1, '#f8f9fa', 0.06, { edges: false }), x, Y, z));
  }
  if (TH) for (let c = 0; c < cols; c++) group.add(K.at(K.silk(String(colLabels ? colLabels[c] : c), cell * 0.8, 0.4, { ink: '#868e96', bold: false }), x0 + c * cell, Y + 0.012, z0 - cell / 2 - 0.36)); // 离第一行远一点：格里放了东西以后不挡住列号
  if (LW) for (let r = 0; r < rows; r++) group.add(K.at(K.silk(String(rowLabels ? rowLabels[r] : r), 0.8, cell * 0.6, { ink: '#495057' }), -W / 2 + PAD + LW / 2, Y + 0.012, z0 + r * cell));
  if (title) group.add(K.at(K.silk(title, Math.min(W - 0.4, 4), 0.42, { ink: '#868e96' }), 0, Y + 0.012, D / 2 - 0.36));

  const held = {}; // "r,c" → 这一格里的东西
  const key = (r, c) => `${r},${c}`;
  const api = {
    group, footprint: [W, D], rows, cols,
    at, get: (r, c) => held[key(r, c)] || null,
    // 这一格的位置，给箭头当起点 / 终点用（世界坐标）
    spot(r, c) { group.updateWorldMatrix(true, false); const [x, y, z] = at(r, c); return group.localToWorld(new T.Vector3(x, y + 0.2, z + cell * 0.36)); }, // 落在这一格靠前的边上，不盖住格里的字
    // 把一个物件放进这一格（从哪来都行）
    async put(r, c, it, opt) { held[key(r, c)] = it; await carry(K, it, group, at(r, c), opt); },
    // 在这一格写一个数：落下一块小牌；格里原来有东西就先拿走
    async write(r, c, label, color = '#ffffff') {
      const old = held[key(r, c)];
      if (old) vanish(K, old, 220);
      const it = item(K, { label, color, kind: 'tile' }), [x, y, z] = at(r, c);
      held[key(r, c)] = it;
      group.add(K.at(it, x, y + 1.8, z));
      await play(K, 240, (k) => { it.position.y = y + 1.8 * (1 - k * k); });
      return it;
    },
    // 把这一格里的东西拿出来交给你（还挂在原处，接着 carry 到别处）
    take(r, c) { const it = held[key(r, c)]; delete held[key(r, c)]; return it || null; },
    async clear(r, c) { const it = api.take(r, c); if (it) await vanish(K, it, 260); },
    // 指给读者看：这一格里的东西抬一下
    async flash(r, c) {
      const it = held[key(r, c)], [, y] = at(r, c);
      if (!it) return;
      await play(K, 200, (k) => { it.position.y = y + 0.4 * k; });
      await wait(350);
      await play(K, 200, (k) => { it.position.y = y + 0.4 * (1 - k); });
    },
  };
  return api;
}

// ───────────────────────── Map（Dictionary）─────────────────────────
// 平铺的一行行"键 → 值"。存 = 多一行；同一个键再存 = 只换箭头那头的值；取 = 一粒光点顺着箭头从键走到值。
export function map(K, { rows = 6, keyName = 'key', valName = 'value' } = {}) {
  const T = K.THREE, group = new T.Group();
  const RH = 0.8, W = 6.2, D = rows * RH + 1.0, KX = -1.95, VX = 2.0, A0 = -1.1, A1 = 1.2, Y = 0.14;
  group.add(K.box(W, Y, D, '#e9ecef', 0.12));
  group.add(K.at(K.silk(keyName, 1.5, 0.5, { ink: '#868e96' }), KX, Y + 0.012, -D / 2 + 0.38));
  group.add(K.at(K.silk(valName, 1.3, 0.5, { ink: '#868e96' }), VX, Y + 0.012, -D / 2 + 0.38));
  const rowZ = (i) => -D / 2 + 1.05 + i * RH;
  const tile = (text, w, color) => {
    const g = new T.Group();
    g.add(K.box(w, 0.22, 0.58, color, 0.08));
    g.add(K.at(K.silk(String(text), w - 0.16, 0.5, { ink: K.inkOn(color) }), 0, 0.232, 0));
    return g;
  };
  const shaft = () => { // 从键指向值；grow 那一段从键那头长出来
    const g = new T.Group(), grow = new T.Group();
    grow.add(K.at(K.box(A1 - A0, 0.05, 0.09, '#495057', 0.02, { edges: false }), (A1 - A0) / 2, 0, 0));
    const head = new T.Mesh(new T.ConeGeometry(0.16, 0.36, 14), new T.MeshLambertMaterial({ color: 0x495057 }));
    head.rotation.z = -Math.PI / 2; head.position.set(A1 + 0.16, 0.03, 0);
    g.add(K.at(grow, A0, 0, 0), head);
    return { g, grow, head };
  };
  const entries = []; // 按存进来的先后排
  const drop = (obj, x, i) => { group.add(K.at(obj, x, Y + 2.0, rowZ(i))); return play(K, 240, (k) => { obj.position.y = Y + 2.0 * (1 - k * k); }); };
  const api = {
    group, footprint: [W, D], entries,
    get full() { return entries.length >= rows; },
    async put(key, val, color = '#74c0fc') {
      const old = entries.find((e) => e.key === key);
      if (old) { // 已有的键：只换值
        const was = old.val, v0 = old.v, i = entries.indexOf(old);
        await play(K, 220, (k) => { v0.position.y = Y + 0.9 * k; v0.position.x = VX + 0.9 * k; });
        vanish(K, v0, 300);
        old.v = tile(val, 1.3, '#ffffff'); old.val = val;
        await drop(old.v, VX, i);
        return { row: i, replaced: was };
      }
      if (api.full) return null;
      const i = entries.length, e = { key, val, k: tile(key, 1.5, color), a: shaft(), v: tile(val, 1.3, '#ffffff') };
      entries.push(e);
      await drop(e.k, KX, i);
      e.a.grow.scale.x = 0.001; e.a.head.visible = false;
      group.add(K.at(e.a.g, 0, Y + 0.13, rowZ(i)));
      await play(K, 220, (k) => { e.a.grow.scale.x = Math.max(0.001, k); });
      e.a.head.visible = true;
      await drop(e.v, VX, i);
      return { row: i, replaced: null };
    },
    async get(key) {
      const e = entries.find((x) => x.key === key);
      if (!e) { // 没有这个键：一块虚的键，后面没有箭头
        const ghost = tile(key, 1.5, '#ced4da');
        ghost.traverse((o) => { if (o.material) { o.material.transparent = true; o.material.opacity = 0.55; } });
        group.add(K.at(ghost, KX, Y + 0.3, rowZ(Math.min(entries.length, rows - 1)) + (api.full ? RH * 0.55 : 0)));
        await wait(750);
        await vanish(K, ghost, 320);
        return { val: null };
      }
      const bead = K.at(K.solid(new T.SphereGeometry(0.13, 16, 12), '#ff5c00', { edges: false, glow: 0.6 }), A0, Y + 0.2, e.k.position.z);
      await play(K, 200, (k) => { e.k.position.y = Y + 0.3 * k; });
      group.add(bead);
      await play(K, 360, (k) => { bead.position.x = lerp(A0, A1 + 0.3, k); });
      group.remove(bead);
      await play(K, 200, (k) => { e.v.position.y = Y + 0.45 * k; });
      await wait(650);
      await play(K, 220, (k) => { e.k.position.y = Y + 0.3 * (1 - k); e.v.position.y = Y + 0.45 * (1 - k); });
      return { val: e.val, row: entries.indexOf(e) };
    },
    // 删掉一行，下面的各往上挪一行
    async remove(key) {
      const i = entries.findIndex((x) => x.key === key);
      if (i < 0) return false;
      const [e] = entries.splice(i, 1);
      await Promise.all([e.k, e.a.g, e.v].map((o) => vanish(K, o, 260)));
      await Promise.all(entries.slice(i).map((x, j) => play(K, 260, (k) => { const z = lerp(rowZ(i + j + 1), rowZ(i + j), k); x.k.position.z = z; x.a.g.position.z = z; x.v.position.z = z; })));
      return true;
    },
  };
  return api;
}

// ───────────────────────── Pointer / Reference ─────────────────────────
// 从一样东西指向另一样：一道拱起来的线加一个箭头。两根箭头可以指向同一样东西——"两处共用同一份"就这么画。
// from / to：一个 3D 对象或一个世界坐标；parent：箭头挂在哪（通常是整个场景那一层）。
export function pointer(K, { parent, from, to, color = '#495057', lift = 1.1 }) {
  const T = K.THREE, group = new T.Group(), mat = new T.MeshLambertMaterial({ color });
  parent.add(group);
  const a = localOf(K, parent, from), b = localOf(K, parent, to);
  const head = new T.Mesh(new T.ConeGeometry(0.13, 0.32, 14), mat);
  let tube = null, curve = null;
  function shape(end, part = 1) { // 画到 end 为止；part < 1 时只画前面一段（长出来的过程）
    const mid = a.clone().lerp(end, 0.5); mid.y = Math.max(a.y, end.y) + lift;
    curve = new T.QuadraticBezierCurve3(a, mid, end);
    if (tube) { group.remove(tube); tube.geometry.dispose(); }
    tube = new T.Mesh(new T.TubeGeometry(curve, 36, 0.035, 8), mat);
    tube.geometry.setDrawRange(0, Math.floor(36 * part) * 8 * 6);
    group.add(tube);
    const tip = curve.getPoint(1), dir = curve.getTangent(1);
    head.position.copy(tip).addScaledVector(dir, -0.12);
    head.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir);
    head.visible = part >= 1;
  }
  shape(b, 0);
  group.add(head);
  const api = {
    group,
    // 从起点长出来
    async grow(ms = 380) { await play(K, ms, (k) => shape(b, k)); return api; },
    // 改指向：箭头那头滑到另一样东西上
    async retarget(to2, ms = 420) {
      const b0 = b.clone(), b1 = localOf(K, parent, to2);
      await play(K, ms, (k) => { b.lerpVectors(b0, b1, k); shape(b); });
    },
    // 顺着箭头走一遍：一粒光点从起点到终点
    async pulse(ms = 420) {
      const bead = K.solid(new T.SphereGeometry(0.11, 14, 10), '#ff5c00', { edges: false, glow: 0.6 });
      group.add(bead);
      await play(K, ms, (k) => { bead.position.copy(curve.getPoint(k)); });
      group.remove(bead);
    },
    async remove() { await vanish(K, group, 240); },
  };
  return api;
}

// ───────────────────────── Tree ─────────────────────────
// 节点加连线，从左往右长：根在左，孩子在右边上下排开。能长出孩子、能把一个节点从中间劈成两段、能摘掉叶子；
// 每次变动整棵树自己重新排开。节点上印的字由你定（一段 token、一个范围、一个名字）。
export function tree(K, { dx = 2.5, dz = 1.0, rootLabel = '根' } = {}) {
  const T = K.THREE, group = new T.Group(), nodes = {}, Y = 0.02;
  const widthOf = (label) => Math.max(0.9, Math.min(2.2, 0.5 + 0.2 * [...String(label)].length));
  function face(n) { // 重画节点上的牌（字或颜色变了）
    while (n.g.children.length) n.g.remove(n.g.children[0]);
    n.w = widthOf(n.label);
    n.g.add(K.box(n.w, 0.22, 0.62, n.color, 0.1));
    n.g.add(K.at(K.silk(String(n.label), n.w - 0.14, 0.52, { ink: K.inkOn(n.color) }), 0, 0.232, 0));
  }
  function make(id, label, color, parent) {
    const n = { id, label, color, parent, kids: [], g: new T.Group(), bar: null };
    face(n);
    group.add(n.g);
    if (parent) { parent.kids.push(n); n.bar = K.solid(new T.BoxGeometry(1, 0.05, 0.07), '#868e96', { edges: false }); group.add(n.bar); }
    nodes[id] = n;
    return n;
  }
  const root = make('root', rootLabel, '#adb5bd', null);
  function targets() { // 每个节点该在哪：深度定 x，叶子从上到下依次排，父节点在孩子们中间
    let leaf = 0; const pos = {};
    (function walk(n, depth) {
      if (!n.kids.length) pos[n.id] = [depth * dx, leaf++ * dz];
      else { n.kids.forEach((k) => walk(k, depth + 1)); pos[n.id] = [depth * dx, (pos[n.kids[0].id][1] + pos[n.kids[n.kids.length - 1].id][1]) / 2]; }
    })(root, 0);
    const span = (leaf - 1) * dz / 2, depthMax = Math.max(...Object.values(pos).map((p) => p[0]));
    for (const id of Object.keys(pos)) { pos[id][0] -= depthMax / 2; pos[id][1] -= span; }
    return pos;
  }
  function bars() { // 连线跟着节点走：从父节点的右边到孩子的左边
    for (const n of Object.values(nodes)) {
      if (!n.bar) continue;
      const p = n.parent, ax = p.g.position.x + p.w / 2, az = p.g.position.z, bx = n.g.position.x - n.w / 2, bz = n.g.position.z;
      const len = Math.max(0.01, Math.hypot(bx - ax, bz - az));
      n.bar.position.set((ax + bx) / 2, Y + 0.1, (az + bz) / 2);
      n.bar.rotation.y = -Math.atan2(bz - az, bx - ax);
      n.bar.scale.x = len;
    }
  }
  async function relayout(ms = 340) {
    const to = targets(), from = Object.fromEntries(Object.values(nodes).map((n) => [n.id, [n.g.position.x, n.g.position.z]]));
    await play(K, ms, (k) => {
      for (const n of Object.values(nodes)) n.g.position.set(lerp(from[n.id][0], to[n.id][0], k), Y, lerp(from[n.id][1], to[n.id][1], k));
      bars();
    });
  }
  { const to = targets(); root.g.position.set(to.root[0], Y, to.root[1]); }
  const bounce = async (n) => { await play(K, 160, (k) => { n.g.position.y = Y + 0.35 * k; }); await play(K, 180, (k) => { n.g.position.y = Y + 0.35 * (1 - k); }); };
  const api = {
    group, footprint: [dx * 3 + 3, dz * 5 + 1], nodes,
    // 给读者指一个节点（箭头的起点 / 终点也用它）
    node: (id) => nodes[id].g,
    // 在 parentId 下面长出一个孩子
    async add(parentId, id, label, color = '#74c0fc') {
      const p = nodes[parentId], n = make(id, label, color, p);
      n.g.position.copy(p.g.position); n.g.scale.setScalar(0.2);
      await Promise.all([relayout(), play(K, 340, (k) => n.g.scale.setScalar(0.2 + 0.8 * k))]);
      return n;
    },
    // 把节点 id 从中间劈开：前半段变成一个新的父节点 headId（接在原来的位置上），原节点只剩后半段、挂到它下面。
    // 原节点的孩子不动，仍然挂在原节点（后半段）下面。
    async split(id, headId, headLabel, tailLabel, headColor = '#adb5bd') {
      const n = nodes[id], p = n.parent;
      await bounce(n);
      const head = make(headId, headLabel, headColor, p);
      p.kids.splice(p.kids.indexOf(head), 1);            // make 把它排到了最后；放回原节点的位置
      p.kids[p.kids.indexOf(n)] = head;
      head.kids.push(n); n.parent = head;
      head.g.position.copy(n.g.position);
      n.label = tailLabel; face(n);
      await relayout(420);
      return head;
    },
    // 摘掉一片叶子
    async remove(id) {
      const n = nodes[id];
      if (!n || n.kids.length || !n.parent) return false;
      n.parent.kids.splice(n.parent.kids.indexOf(n), 1);
      delete nodes[id];
      await Promise.all([vanish(K, n.g, 280), vanish(K, n.bar, 280)]);
      await relayout();
      return true;
    },
    // 换一个节点上的字或颜色（比如上了锁、换了主人）
    async relabel(id, label, color) { const n = nodes[id]; n.label = label; if (color) n.color = color; face(n); await bounce(n); await relayout(200); },
    mark: (id) => bounce(nodes[id]),
  };
  return api;
}

// ───────────────────────── Capacity ─────────────────────────
// 一个有上限的数量，画成一根横放的玻璃管：里面按比例的几段彩色液柱是各笔账（used、reserved…），还透明着的那一截就是 free。
// 管子下面的底座上，每一段对着一条同色的线和"名字 数"。
// fits(n)：往管里再推进长 n 的一段——装得下就留在里面；装不下，多出来的那截从管口伸出去、是红的，然后整段退回去。
// segs: [{ key, label, color }]，从左到右；total：整根管子代表多少。
export function capacity(K, { total, segs, width = 9, freeLabel = 'free' }) {
  const T = K.THREE, group = new T.Group(), tube = new T.Group();
  const u = width / total, AY = 0.78, R = 0.4, RI = 0.31, X0 = -width / 2;
  const along = (r, seg = 28) => { const g = new T.CylinderGeometry(r, r, 1, seg); g.rotateZ(Math.PI / 2); return g; }; // 沿 x 方向、长 1 的圆柱，用 scale.x 定长度
  const bar = (color, opt) => K.solid(along(RI), color, { edges: false, ...opt });
  const span = (m, x, len) => { m.visible = len > 0.002; m.scale.x = Math.max(0.002, len); m.position.set(x + len / 2, AY, 0); };
  // 底座和两个托架
  group.add(K.box(width + 1.3, 0.1, 1.9, '#f1f3f5', 0.14));
  for (const x of [-width * 0.33, width * 0.33]) group.add(K.at(K.box(0.34, AY - R + 0.04, 0.62, '#ced4da', 0.06), x, 0.1, 0));
  group.add(tube);
  // 液柱：每笔账一段
  const parts = segs.map((sg) => ({ ...sg, value: 0, mesh: bar(sg.color), note: null }));
  parts.forEach((p) => tube.add(p.mesh));
  // 玻璃管：两头圆的透明壳 + 两端的箍 + 每 4 格一道刻度环
  const glassG = new T.CapsuleGeometry(R, width, 10, 32); glassG.rotateZ(Math.PI / 2);
  const glass = K.at(new T.Mesh(glassG, new T.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, depthWrite: false })), 0, AY, 0);
  glass.renderOrder = 2;
  tube.add(glass);
  const hoop = (x, thick, color) => { const m = new T.Mesh(new T.TorusGeometry(R + 0.005, thick, 8, 40), new T.MeshLambertMaterial({ color })); m.rotation.y = Math.PI / 2; m.position.set(x, AY, 0); tube.add(m); };
  hoop(X0, 0.035, 0x868e96); hoop(-X0, 0.035, 0x868e96);
  const step = total <= 16 ? 1 : total <= 64 ? 4 : Math.ceil(total / 16);
  for (let i = step; i < total; i += step) hoop(X0 + i * u, 0.012, 0xced4da);

  const used = () => parts.reduce((a, p) => a + p.value, 0);
  function place(vals) { let x = X0; parts.forEach((p, i) => { span(p.mesh, x, vals[i] * u); x += vals[i] * u; }); }
  const notes = new T.Group(); group.add(notes);
  function label() { // 底座上：每一段对着一条同色的线和"名字 数"；free 那一截是一条虚灰线
    while (notes.children.length) notes.remove(notes.children[0]);
    const row = (x, len, color, text, ink) => {
      if (len < 0.05) return;
      notes.add(K.at(K.box(Math.max(0.06, len - 0.1), 0.03, 0.07, color, 0.02, { edges: false }), x + len / 2, 0.1, 0.5));
      if (len > 0.55) notes.add(K.at(K.silk(text, Math.min(Math.max(len - 0.1, 0.6), 3.2), 0.46, { ink, bold: len > 1.4 }), x + len / 2, 0.112, 0.8));
    };
    let x = X0;
    for (const p of parts) { row(x, p.value * u, p.color, p.value * u > 1.5 ? `${p.label} ${p.value}` : String(p.value), '#495057'); x += p.value * u; }
    row(x, (total - used()) * u, '#ced4da', (total - used()) * u > 1.5 ? `${freeLabel} ${total - used()}` : String(total - used()), '#868e96');
  }
  place(parts.map(() => 0)); label();
  const api = {
    group, footprint: [width + 1.3, 1.9], total,
    get free() { return total - used(); },
    value: (key) => parts.find((p) => p.key === key).value,
    // 改几段的值：set({ used: 17, held: 11 })，液柱滑到新的长度
    async set(vals, ms = 380) {
      const from = parts.map((p) => p.value), to = parts.map((p) => (vals[p.key] ?? p.value));
      parts.forEach((p, i) => { p.value = to[i]; });
      notes.visible = false;
      await play(K, ms, (k) => place(from.map((v, i) => lerp(v, to[i], k))));
      label(); notes.visible = true;
    },
    // 问一句"装得下 n 吗"。strict：要严格小于 free 才算装得下。into：装得下时记进哪一段（不给就只是比一下，比完退回去）。
    async fits(n, { label: text = String(n), color = '#8ce99a', strict = false, into } = {}) {
      const free = api.free, ok = strict ? n < free : n <= free, x = X0 + used() * u;
      const inLen = Math.min(n, free) * u, outLen = Math.max(0, n - free) * u;
      const inside = bar(color, { opacity: 0.75 }), outside = bar('#fa5252', { opacity: 0.85 }), tag = new T.Group();
      tag.add(K.box(1.5, 0.07, 0.46, color, 0.1));
      tag.add(K.at(K.silk(text, 1.36, 0.4, { ink: K.inkOn(color) }), 0, 0.082, 0));
      tube.add(inside, outside); group.add(K.at(tag, x + (inLen + outLen) / 2, AY + R + 0.5, 0));
      span(inside, x, 0); span(outside, -X0, 0);
      await play(K, 200 + 30 * n, (k) => { // 往里推：先填 free 那一截，装不下的接着从管口伸出去
        const len = (inLen + outLen) * k;
        span(inside, x, Math.min(len, inLen)); span(outside, -X0 + R * 0.6, Math.max(0, len - inLen));
      });
      if (ok) {
        await wait(380);
        tube.remove(inside, outside);
        vanish(K, tag, 260);
        if (into) await api.set({ [into]: api.value(into) + n }, 1);
        return true;
      }
      for (let i = 0; i < 3; i++) await play(K, 90, (k) => { tube.position.x = 0.07 * Math.sin(Math.PI * 2 * k); }); // 装不下：晃一下
      tube.position.x = 0;
      await wait(420);
      await play(K, 300, (k) => { const len = (inLen + outLen) * (1 - k); span(inside, x, Math.min(len, inLen)); span(outside, -X0 + R * 0.6, Math.max(0, len - inLen)); });
      tube.remove(inside, outside);
      vanish(K, tag, 220);
      return false;
    },
  };
  return api;
}
