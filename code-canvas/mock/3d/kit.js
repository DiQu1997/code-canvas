// 零件工具箱：所有零件模型只用这里的东西造型，风格才统一。
// 约定：y 朝上，零件底面落在 y=0，脚印以原点为中心（x ∈ [-w/2, w/2]，z ∈ [-d/2, d/2]）。
// 默认相机从 +x、+z 方向斜着往下看：靠 +x / +z 的东西在前面，会挡住它后面（-x / -z）的东西。
import * as THREE from 'three';

export { THREE };
export const INK = '#1b1f27';
export const lum = (c) => { c = new THREE.Color(c); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };
// 印在这个颜色上的字该用深色还是白色
export const inkOn = (color) => (lum(color) > 0.3 ? INK : '#ffffff');
// k < 1 压暗，k > 1 提亮。提亮只动明度，色相和饱和度不变——不然黄色一提亮就发粉，和别的零件对不上
export const shade = (color, k) => {
  const c = new THREE.Color(color);
  if (k <= 1) return '#' + c.multiplyScalar(k).getHexString();
  // 必须在 sRGB 里取色相和明度：three 默认在线性空间里算，琥珀色一提亮会偏成杏粉
  const hsl = c.getHSL({}, THREE.SRGBColorSpace);
  return '#' + c.setHSL(hsl.h, hsl.s, hsl.l + (1 - hsl.l) * Math.min(1, k - 1), THREE.SRGBColorSpace).getHexString();
};

// 圆角盒子的几何体：宽 w（x）、高 h（y）、深 d（z），竖直的四条棱倒圆角 r
export function rbox(w, h, d, r = 0.08) {
  r = Math.max(0.005, Math.min(r, w / 2 - 0.005, d / 2 - 0.005));
  const x = -w / 2, y = -d / 2, s = new THREE.Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r); s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d); s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 5 });
  g.rotateX(-Math.PI / 2);
  return g;
}

// 任意几何体 → 平涂实体：一层纯色 + 深一号的描边，投影子。opt: { edges, opacity, glow }
export function solid(geo, color, opt = {}) {
  const c = new THREE.Color(color);
  const mat = new THREE.MeshLambertMaterial({ color: c, transparent: opt.opacity < 1, opacity: opt.opacity ?? 1 });
  if (opt.glow) { mat.emissive.copy(c); mat.emissiveIntensity = opt.glow; }
  const m = new THREE.Mesh(geo, mat);
  m.userData.glow = !!opt.glow;
  m.castShadow = m.receiveShadow = !(opt.opacity < 1);
  if (opt.edges !== false) {
    m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 40),
      new THREE.LineBasicMaterial({ color: c.clone().multiplyScalar(0.5), transparent: opt.opacity < 1, opacity: opt.opacity ?? 1 })));
  }
  return m;
}
export const box = (w, h, d, color, r = 0.08, opt) => solid(rbox(w, h, d, r), color, opt);
// 竖着的圆柱 / 圆台，底面在 y=0
export function cyl(r, h, color, opt = {}) {
  const g = new THREE.CylinderGeometry(opt.rTop ?? r, r, h, opt.seg ?? 24);
  g.translate(0, h / 2, 0);
  return solid(g, color, opt);
}
export const at = (obj, x, y, z) => { obj.position.set(x, y, z); return obj; };
// 改一个 solid 的颜色（连描边一起）
export function paint(mesh, color) {
  const c = new THREE.Color(color);
  mesh.material.color.copy(c);
  if (mesh.userData.glow) mesh.material.emissive.copy(c); // 材质的 emissiveIntensity 默认就是 1，不能拿它判断"会不会发光"
  for (const ch of mesh.children) if (ch.isLineSegments) ch.material.color.copy(c).multiplyScalar(0.5);
}

// 丝印：平躺的一块字，占 w × d。转视角时引擎会让它掉头，保证从左往右读。
// opt: { ink 字色, sub 第二行小字, rot 字沿 z 方向排（给又窄又长的面用）, bold }
export const silks = [];
export function silk(text, w, d, opt = {}) {
  const lw = opt.rot ? d : w, ld = opt.rot ? w : d;
  const PX = opt.px || 110, cw = Math.max(8, Math.round(lw * PX)), ch = Math.max(8, Math.round(ld * PX)); // px：每个单位长度画多少像素；很大的一块字（盖板）调小它，字就按比例变大、画布不变大
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const g = cv.getContext('2d');
  g.fillStyle = opt.ink || INK; g.textAlign = 'center'; g.textBaseline = 'middle';
  const font = (px, bold) => `${bold ? 700 : 500} ${px}px -apple-system, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif`;
  const fit = (t, px, bold) => {
    g.font = font(px, bold);
    while (px > 10 && g.measureText(t).width > cw * 0.9) { px -= 2; g.font = font(px, bold); }
    return px;
  };
  const two = !!opt.sub;
  const px = fit(String(text), Math.min(ch * (two ? 0.36 : 0.56), 96), opt.bold !== false);
  g.fillText(String(text), cw / 2, two ? ch * 0.36 : ch / 2);
  if (two) {
    g.globalAlpha = 0.8;
    fit(opt.sub, Math.min(px * 0.62, ch * 0.22), false);
    g.fillText(opt.sub, cw / 2, ch * 0.72);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const geo = new THREE.PlaneGeometry(lw, ld);
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.userData.base = opt.rot ? Math.PI / 2 : 0;
  m.rotation.y = m.userData.base;
  m.renderOrder = 1; // 字最后画：半透明的底板（假设 / 空位）排序时可能排在字后面，会把字盖淡
  silks.push(m);
  return m;
}
export function faceSilks(right) {
  for (const m of silks) {
    const b = m.userData.base;
    m.rotation.y = b + (Math.cos(b) * right.x - Math.sin(b) * right.z < -0.01 ? Math.PI : 0);
  }
}

// 状态切换时的小动画：tween(毫秒, k => { ... })，k 从 0 走到 1（已做缓动）。
const tweens = [];
export const hooks = { draw() {} };
export function tween(ms, fn) {
  tweens.push({ t0: performance.now(), ms, fn });
  hooks.draw();
}
export function runTweens(now) {
  for (let i = tweens.length - 1; i >= 0; i--) {
    const t = tweens[i], k = Math.min(1, (now - t.t0) / t.ms);
    t.fn(k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k));
    if (k >= 1) tweens.splice(i, 1);
  }
  return tweens.length > 0;
}

// 统一的灯：一盏天光加一盏带影子的主光
export function lights(scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd9cdb8, 1.25));
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 4;
  scene.add(sun, sun.target);
  return sun;
}
export const EL = Math.atan(1 / Math.SQRT2); // 等距视角的俯角
