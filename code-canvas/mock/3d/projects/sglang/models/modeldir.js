// models/modeldir.js —— 磁盘 · 模型目录（板外的大底座，三个文件零件摆在它上面）
//
// 比喻：一只金属硬盘盒，盒面嵌着一只带标签页的纸托盘。金属盒 + 盘片 = 掉电不丢的磁盘，纸托盘 = 一个目录。
// 
//
// 部件 → 源码（SGLang @ adda3cac78）
//   纸托盘（大平面）   演示里的 model_path "Qwen/Qwen3-0.6B"：它不是本地目录时，先从 Hugging Face 下到本地缓存目录再读
//                      （python/sglang/srt/model_loader/loader.py:622, 658-665）
//   后沿标签页         目录名；后沿右边一道矮边上印零件名字（flat = 'far'），最右一张小盘片 + 磁头 = "这是磁盘"
//   前沿接口座         通往板 S 的排线：权重只有 Scheduler 进程读（model_executor/model_runner.py:879 load_model）。
//                      Scheduler 开机时先载分词器、再起模型执行器读权重（managers/scheduler.py:671-688）
//                      分词器另由主进程、Detokenizer 各载一份（见 tokfile.js）；config.json 主进程也读（见 cfgfile.js）——这两处场景里没有排线
//   （config.json / 分词器 / *.safetensors 是别的零件，摆在托盘上）
//
// 没有状态。top 是托盘平面的高度。三个文件摆在 x ∈ [-10, 10]、z ∈ [-1.4, 2.0]（零件坐标），这一片是平的、空的。
export const demo = [{}];

const METAL = '#ced4da', STEEL = '#868e96', GOLD = '#e0b34a';

export default function modeldir(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z) => { group.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, top = 0.4, caseH = 0.2;
  const rim = K.shade(color, 0.9), ink = K.inkOn(color);

  // 金属盒 + 纸托盘：托盘前沿缩进，露出一条金属边，接口座就插在这条边上
  const trayZ0 = -hd + 0.08, trayZ1 = hd - 0.8;
  add(K.box(w - 0.06, caseH, d - 0.06, STEEL, 0.22), 0, 0, 0);
  add(K.box(w - 0.2, top - caseH, trayZ1 - trayZ0, color, 0.16), 0, caseH, (trayZ0 + trayZ1) / 2);

  // 后沿：左边高出来一截是文件夹的标签页，印目录名；右边一道矮边印零件名字
  const x0 = -hw + 0.1, x1 = hw - 0.1, bz0 = trayZ0, bz1 = -1.5, bzc = (bz0 + bz1) / 2, bd = bz1 - bz0;
  const tabW = 7.2, tabTop = 0.8, railTop = 0.52;
  add(K.box(tabW, tabTop - top, bd, rim, 0.14), x0 + tabW / 2, top, bzc);
  add(K.silk(sub || 'Qwen/Qwen3-0.6B', tabW - 0.6, bd - 0.25, { ink }), x0 + tabW / 2, tabTop + 0.012, bzc);
  const rx0 = x0 + tabW + 0.1;
  add(K.box(x1 - rx0, railTop - top, bd, rim, 0.1), (rx0 + x1) / 2, top, bzc);
  // 两侧一道矮边，把托盘围成一个容器
  const sideW = 0.2, sz0 = bz1, sz1 = trayZ1 - 0.02;
  add(K.box(sideW, railTop - top, sz1 - sz0, rim, 0.06), x0 + sideW / 2, top, (sz0 + sz1) / 2);
  add(K.box(sideW, railTop - top, sz1 - sz0, rim, 0.06), x1 - sideW / 2, top, (sz0 + sz1) / 2);

  // 后沿右边：大号名字（全景时也读得出），最右是一张小盘片 + 主轴 + 磁头臂，"这是磁盘"
  const px = x1 - 0.85, pz = bzc, pr = 0.6;
  const nx0 = rx0 + 0.4, nx1 = px - pr - 0.4;
  if (label) add(K.silk(label, nx1 - nx0, Math.min(0.95, bd - 0.2), { ink }), (nx0 + nx1) / 2, railTop + 0.012, bzc);
  add(K.cyl(pr, 0.05, METAL, { seg: 40 }), px, railTop, pz);
  add(K.cyl(pr * 0.6, 0.005, '#dfe3e7', { seg: 40, edges: false }), px, railTop + 0.05, pz); // 盘面上的一圈磁道
  add(K.cyl(0.12, 0.1, STEEL, { seg: 20 }), px, railTop + 0.05, pz);                           // 主轴
  const ax = px - 0.15, az = pz + pr + 0.05;                                                     // 磁头臂转轴在盘片前沿
  add(K.cyl(0.13, 0.14, STEEL, { seg: 20 }), ax, railTop, az);
  const tx = px - 0.3, tz = pz + 0.05;                                                           // 磁头落在盘面上的这一点
  const armL = Math.hypot(tx - ax, tz - az), ang = Math.atan2(-(tz - az), tx - ax);
  const arm = new T.Group();
  arm.position.set(ax, railTop + 0.1, az);
  arm.rotation.y = ang;
  arm.add(K.at(K.box(armL, 0.04, 0.09, STEEL, 0.03), armL / 2, 0, 0));
  arm.add(K.at(K.box(0.1, 0.04, 0.13, K.INK, 0.03), armL, -0.02, 0));                          // 磁头
  group.add(arm);
  const headPos = new T.Vector3(armL, 0, 0).applyEuler(arm.rotation).add(arm.position);

  // 前沿接口座：通往板 S 的排线从 +z 插进来（场景里排线落在 x ∈ [-2, 1.6]）。矮，和托盘差不多平
  const sockD = 0.74, sockH = top + 0.03, sockZ = hd - 0.04 - sockD / 2;
  const sxa = -1.95, sxb = 1.55, sxc = (sxa + sxb) / 2;
  add(K.box(sxb - sxa, sockH, sockD, K.INK, 0.08), sxc, 0, sockZ);
  add(K.box(sxb - sxa - 0.3, 0.025, 0.08, GOLD, 0.02, { edges: false }), sxc, sockH, hd - 0.1);
  add(K.silk('Scheduler', 2.8, 0.56, { ink: '#ffffff' }), sxc, sockH + 0.012, sockZ - 0.06);

  return {
    group,
    top,
    stand: [-hw + 0.9, hd - 0.75],
    legend: [
      { at: [x0 + tabW / 2, tabTop, bzc],
        title: '一个目录',
        text: '这个名字不是本地目录时，先从 HF 下载到本地缓存再读。',
        ref: ['python/sglang/srt/model_loader/loader.py', 658, 665] },
      { at: [headPos.x, headPos.y, headPos.z],
        title: '开机时读',
        text: 'Scheduler 开机时先载分词器，再起模型执行器、把权重读进 GPU。',
        ref: ['python/sglang/srt/managers/scheduler.py', 671, 688] },
      { at: [sxc, sockH, sockZ],
        title: '权重只给 S',
        text: '只有 Scheduler 进程读权重；主进程和 Detokenizer 不碰权重。',
        ref: ['python/sglang/srt/model_executor/model_runner.py', 879, 879] },
    ],
  };
}
