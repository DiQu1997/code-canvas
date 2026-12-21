// 几个零件共用的小东西。造型只用引擎的工具箱 kit.js（K），取色照 mock/3d/model-spec.md。
export const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };   // 三条请求的身份色，和已交付的 SGLang 页面相同
export const PAPER = '#fffaf0', INK = '#1b1f27', GREY = '#ced4da', STEEL = '#868e96';
export const HOT = '#1971c2';      // 这一站刚动过的东西：Scheduler 线程的蓝（SGLang 项目里的约定）
export const TREE = '#2f9e44';     // 前缀树的主色；池子和行表里"在树上"的槽也用它的深浅

// 槽的四种去向 → 颜色。池子、行表、计数牌共用，所以同一个槽在三处是同一个颜色。
export function slotColor(K, kind, who) {
  if (kind === 'free') return [PAPER, INK];
  if (kind === 'evict') return [K.shade(TREE, 1.62), INK];
  if (kind === 'prot') return [K.shade(TREE, 0.72), '#ffffff'];
  if (kind === 'req') return [RID[who] || STEEL, '#ffffff'];
  return [GREY, STEEL];
}

// 留用的造型：set() 每次从头报一遍"此刻有哪些东西、各在哪"，同一个 key 的 mesh 只造一次，这次没报到的藏起来。
// 这样 set 可以从任意状态跳到任意状态，又不必每一步重造贴字的纹理。
export function retained(group) {
  const items = new Map();
  let live = new Set();
  return {
    begin() { live = new Set(); },
    put(key, make, x, y, z) {
      let m = items.get(key);
      if (!m) { m = make(); items.set(key, m); group.add(m); }
      m.visible = true;
      m.position.set(x, y, z);
      live.add(key);
      return m;
    },
    end() { for (const [k, m] of items) if (!live.has(k)) m.visible = false; },
  };
}

// 一块贴着字的小牌：底板 + 字
export function plate(K, text, w, d, color, opt = {}) {
  const g = new K.THREE.Group(), h = opt.h ?? 0.06;
  g.add(K.box(w, h, d, color, opt.r ?? 0.06, { opacity: opt.opacity, edges: opt.edges }));
  g.add(K.at(K.silk(text, w - 0.08, d - 0.06, { ink: opt.ink || K.inkOn(color), sub: opt.sub, bold: opt.bold }), 0, h + 0.012, 0));
  return g;
}

// 零件的底座 + 名字条（名字印在前沿，从 +z 方向看不被挡；副标题小一号跟在后面）
export function base(K, w, d, color, label, sub) {
  const g = new K.THREE.Group(), ink = K.inkOn(color);
  g.add(K.box(w, 0.12, d, color, 0.14));
  const lw = Math.min(w * 0.42, 0.62 * label.length + 0.3), z = d / 2 - 0.42;
  g.add(K.at(K.silk(label, lw, 0.72, { ink }), -w / 2 + 0.22 + lw / 2, 0.132, z));
  if (sub) {
    const sw = Math.min(w - lw - 0.7, 0.3 * sub.length + 0.4);
    g.add(K.at(K.silk(sub, sw, 0.46, { ink, bold: false }), -w / 2 + 0.22 + lw + 0.2 + sw / 2, 0.132, z + 0.04));
  }
  return g;
}
