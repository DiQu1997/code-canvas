// 单个零件的预览：把同一个模型按 demo 里的每个状态各摆一份，排成一排，供截图自检。
import * as K from './kit.js';

export function run(mod, cfg) {
  const THREE = K.THREE, errs = (window.__errs = []);
  const states = mod.demo && mod.demo.length ? mod.demo : [{}];
  const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('gl'), antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(2);
  renderer.setClearColor(0xf4ecdd);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(), sun = K.lights(scene);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.16 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

  const az = Math.PI / 4;
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(K.EL), Math.sin(K.EL), Math.cos(az) * Math.cos(K.EL));
  const right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az)), up = new THREE.Vector3().crossVectors(dir, right);
  const span = (cfg.w + cfg.d) / Math.SQRT2 + 1.6; // 一份零件在屏幕横向占多宽
  const models = [], labels = document.getElementById('labels');
  states.forEach((st, i) => {
    const g = new THREE.Group();
    g.position.copy(right).multiplyScalar((i - (states.length - 1) / 2) * span);
    g.add(K.box(cfg.w + 0.7, 0.4, cfg.d + 0.7, cfg.on === 'disk' ? '#fffaf0' : '#243049', 0.1));
    let m;
    try {
      m = mod.default(K, { w: cfg.w, d: cfg.d, color: cfg.color, label: cfg.label, sub: cfg.sub, threads: cfg.threads });
      if (m.set) m.set(st, false);
      if (m.tick) m.tick(1.5);
    } catch (e) { errs.push(String(e && e.stack || e)); return; }
    g.add(K.at(m.group, 0, 0.4, 0));
    // 脚印框：超出这个框就是越界
    const hw = cfg.w / 2, hd = cfg.d / 2;
    const frame = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
      [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => new THREE.Vector3(x, 0.41, z))),
      new THREE.LineBasicMaterial({ color: 0xff3b30 }));
    g.add(frame);
    if (i === 0) for (const l of m.legend || []) { // 图例的锚点：洋红小球，应当正好落在它说的那个部件上
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff00aa, depthTest: false }));
      dot.renderOrder = 9;
      g.add(K.at(dot, l.at[0], 0.4 + l.at[1], l.at[2]));
    }
    if (i === 0) { // 第一份上面站一个线程小人，看站位和比例
      const tok = new THREE.Group(), [sx, sz] = m.stand || [0, 0];
      tok.add(K.cyl(0.22, 0.46, cfg.threads.caller, { rTop: 0.1, edges: false, seg: 20 }));
      tok.add(K.at(K.solid(new THREE.SphereGeometry(0.17, 20, 14), cfg.threads.caller, { edges: false }), 0, 0.6, 0));
      tok.scale.setScalar(1.3);
      g.add(K.at(tok, sx, 0.4 + m.top, sz));
    }
    scene.add(g);
    models.push({ m, g, st });
    const el = document.createElement('div');
    el.textContent = JSON.stringify(st);
    labels.appendChild(el);
    models[models.length - 1].el = el;
  });
  // 过渡动画也跑一遍，只为抓异常
  try {
    for (const { m } of models) if (m.set) { m.set(states[states.length - 1], true); K.runTweens(performance.now() + 60000); }
    models.forEach(({ m, st }) => { if (m.set) { m.set(st, true); K.runTweens(performance.now() + 60000); m.set(st, false); } });
  } catch (e) { errs.push(String(e && e.stack || e)); }

  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -300, 600);
  function frame() {
    const W = innerWidth, H = innerHeight;
    renderer.setSize(W, H, false);
    const halfW = Math.max(states.length * span / 2 + 0.4, 2), half = Math.max(halfW / (W / H), (cfg.w + cfg.d) * 0.42 + 1.4);
    const target = new THREE.Vector3(0, 0.9, 0);
    cam.top = half; cam.bottom = -half; cam.left = -half * W / H; cam.right = half * W / H;
    cam.position.copy(target).addScaledVector(dir, 150); cam.lookAt(target); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    K.faceSilks(right);
    sun.position.set(-10, 26, 4); sun.target.position.set(0, 0, 0);
    const s = sun.shadow.camera; s.left = s.bottom = -30; s.right = s.top = 30; s.near = 1; s.far = 90; s.updateProjectionMatrix();
    renderer.render(scene, cam);
    for (const { g, el } of models) {
      const q = g.position.clone().addScaledVector(up, -half * 0.86).project(cam);
      el.style.left = (q.x * 0.5 + 0.5) * W + 'px';
    }
  }
  frame();
  window.__ready = true;
}

// 零件内部场景的预览：一次只摆一个大场景，window.__go(k) 切到第 k 小步，供逐步截图。
export function runDeep(mod, cfg) {
  const THREE = K.THREE, errs = (window.__errs = []);
  const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('gl'), antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setClearColor(0xf4ecdd);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(), sun = K.lights(scene);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.16 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.01; ground.receiveShadow = true; scene.add(ground);
  let m;
  try { m = mod.deep(K, { color: cfg.color, label: cfg.label, sub: cfg.sub, threads: cfg.threads }); } catch (e) { errs.push(String(e && e.stack || e)); window.__ready = true; return; }
  scene.add(m.group);
  const [w, d] = m.size, h = m.height || 3;
  // 占地框：超出这个框就是越界
  scene.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
    [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => new THREE.Vector3(x, 0.01, z))),
    new THREE.LineBasicMaterial({ color: 0xff3b30 })));
  const dots = new THREE.Group(); scene.add(dots);
  const az = Math.PI / 4;
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(K.EL), Math.sin(K.EL), Math.cos(az) * Math.cos(K.EL));
  const right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az)), up = new THREE.Vector3().crossVectors(dir, right);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -300, 600);
  const cap = document.getElementById('labels');
  let view = null;
  function frame() {
    const W = innerWidth, H = innerHeight;
    renderer.setSize(W, H, false);
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    const vw = view || [-w / 2, -d / 2, w / 2, d / 2, h]; // 这一步指定了 view 就框那一块，和页面上一致
    for (const x of [vw[0], vw[2]]) for (const y of [0, vw[4] ?? 1.6]) for (const z of [vw[1], vw[3]]) {
      const q = new THREE.Vector3(x, y, z), a = q.dot(right), b = q.dot(up);
      u0 = Math.min(u0, a); u1 = Math.max(u1, a); v0 = Math.min(v0, b); v1 = Math.max(v1, b);
    }
    const half = Math.max((v1 - v0) / 2 + 0.8, ((u1 - u0) / 2 + 0.8) / (W / H));
    const target = new THREE.Vector3().addScaledVector(right, (u0 + u1) / 2).addScaledVector(up, (v0 + v1) / 2);
    cam.top = half; cam.bottom = -half; cam.left = -half * W / H; cam.right = half * W / H;
    cam.position.copy(target).addScaledVector(dir, 150); cam.lookAt(target); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    K.faceSilks(right);
    sun.position.set(-10, 26, 4); sun.target.position.set(0, 0, 0);
    const s = sun.shadow.camera; s.left = s.bottom = -30; s.right = s.top = 30; s.near = 1; s.far = 90; s.updateProjectionMatrix();
    renderer.render(scene, cam);
  }
  window.__n = m.steps.length;
  window.__go = (k) => {
    const st = m.steps[k];
    try {
      if (k > 0) { m.set(m.steps[k - 1].state || {}, false); m.set(st.state || {}, true); K.runTweens(performance.now() + 60000); } // 过渡也跑一遍，只为抓异常
      m.set(st.state || {}, false);
    } catch (e) { errs.push(`第 ${k + 1} 步: ` + String(e && e.stack || e)); }
    view = st.view || null;
    dots.clear(); // 洋红小球 = 这一步各条标注的锚点
    for (const n of st.notes || []) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff00aa, depthTest: false }));
      dot.renderOrder = 9; dot.position.set(...n.at); dots.add(dot);
    }
    cap.innerHTML = `<div style="left:50%">第 ${k + 1} / ${m.steps.length} 步 · ${st.title} · 代码 ${st.code ? st.code[0] + ':' + st.code[1] + '-' + st.code[2] : '（无）'} · 标注：${(st.notes || []).map((x) => x.title).join(' | ') || '（无）'}</div>`;
    frame();
    return errs.length;
  };
  window.__go(0);
  window.__ready = true;
}
