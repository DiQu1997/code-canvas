// models/modeldir.js —— 磁盘 · 模型目录（板外的大底座，三个文件零件摆在它上面）
//
// 比喻：一只金属硬盘盒，盒面嵌着一只带标签页的纸托盘。金属盒 + 盘片 = 掉电不丢的磁盘，纸托盘 = 一个目录。
//
// 部件 → 源码
//   纸托盘（大平面）   模型就是磁盘上的一个目录 ~/huggingface/Qwen3-0.6B/（example.py:7）；Config 先断言它是目录（nanovllm/config.py:21）
//   后沿标签页         目录的路径；零件名字印在右边空地上
//   右边的盘片 + 磁头臂 "这是磁盘"：持久存储，和电路板、显卡不是一种东西；nano-vllm 只在开机时从这里读，不往里写
//                      （全仓库只有三处读它：config.py:24、llm_engine.py:32、utils/loader.py:14-15）
//   前沿两个接口座     两根排线各通往一个进程：
//                        左 rank 0：读 config.json（config.py:24）、权重（model_runner.py:32 → loader.py:14-16）、分词器（llm_engine.py:32）
//                        右 rank 1：spawn 时拿到的是已经读好的 Config（llm_engine.py:27），自己只读权重（model_runner.py:32）
//   （config.json / 分词器 / *.safetensors 是别的零件，摆在托盘上）
//
// 没有状态。top 是托盘平面的高度；x ∈ [-15.8, 5.4]、z ∈ [-1.6, 2.2] 这一片是平的、空的。
export const demo = [{}];

const METAL = '#ced4da', STEEL = '#868e96', GOLD = '#e0b34a';

export default function modeldir(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z) => { group.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, top = 0.4, caseH = 0.2;
  const rim = K.shade(color, 0.9), ink = K.inkOn(color);

  // 金属盒 + 纸托盘：托盘前沿缩进，露出一条金属边，接口座就插在这条边上
  const trayZ0 = -hd + 0.1, trayZ1 = hd - 0.64;
  add(K.box(w - 0.06, caseH, d - 0.06, STEEL, 0.22), 0, 0, 0);
  add(K.box(w - 0.24, top - caseH, trayZ1 - trayZ0, color, 0.16), 0, caseH, (trayZ0 + trayZ1) / 2);

  // 后沿：左边高出来一截是文件夹的标签页，印目录的路径；右边一道矮边
  const x0 = -hw + 0.12, x1 = hw - 0.12, bz0 = trayZ0, bz1 = -1.66, bzc = (bz0 + bz1) / 2, bd = bz1 - bz0;
  const tabW = 8.6, tabTop = 0.8, railTop = 0.56;
  add(K.box(tabW, tabTop - top, bd, rim, 0.14), x0 + tabW / 2, top, bzc);
  add(K.box(x1 - x0 - tabW - 0.1, railTop - top, bd - 0.5, rim, 0.1), (x0 + tabW + 0.1 + x1) / 2, top, bz0 + (bd - 0.5) / 2);
  add(K.silk(sub || '~/huggingface/Qwen3-0.6B/', tabW - 0.6, bd - 0.2, { ink }), x0 + tabW / 2, tabTop + 0.012, bzc);
  // 两侧一道矮边，把托盘围成一个容器
  const sideW = 0.22, sz0 = bz1, sz1 = trayZ1 - 0.02;
  add(K.box(sideW, railTop - top, sz1 - sz0, rim, 0.06), x0 + sideW / 2, top, (sz0 + sz1) / 2);
  add(K.box(sideW, railTop - top, sz1 - sz0, rim, 0.06), x1 - sideW / 2, top, (sz0 + sz1) / 2);

  // 右边空地：大号名字（全景时也读得出），再往右是一张盘片 + 主轴 + 磁头臂，"这是磁盘"
  const nx0 = 6.2, nx1 = 12.6, nz = -0.75, nD = 1.5;
  if (label) add(K.silk(label, nx1 - nx0, nD, { ink }), (nx0 + nx1) / 2, top + 0.012, nz);
  const px = 14.35, pz = -0.45, pr = 1.3;
  add(K.cyl(pr + 0.1, 0.03, STEEL, { seg: 48 }), px, top, pz);            // 盘片底下的凹槽
  add(K.cyl(pr, 0.06, METAL, { seg: 48 }), px, top + 0.03, pz);
  add(K.cyl(pr * 0.6, 0.005, '#dfe3e7', { seg: 48, edges: false }), px, top + 0.09, pz); // 盘面上的一圈磁道
  add(K.cyl(0.24, 0.14, STEEL, { seg: 24 }), px, top + 0.09, pz);           // 主轴
  const ax = px + 1.25, az = pz + 1.75;                                       // 磁头臂的转轴在盘片右前方
  add(K.cyl(0.26, 0.22, STEEL, { seg: 24 }), ax, top, az);
  const tx = px - 0.25, tz = pz + 0.7;                                        // 磁头落在盘面上的这一点
  const armL = Math.hypot(tx - ax, tz - az), ang = Math.atan2(-(tz - az), tx - ax);
  const arm = new T.Group();
  arm.position.set(ax, top + 0.16, az);
  arm.rotation.y = ang;
  arm.add(K.at(K.box(armL, 0.06, 0.14, STEEL, 0.05), armL / 2, 0, 0));
  arm.add(K.at(K.box(0.16, 0.05, 0.2, K.INK, 0.04), armL, -0.03, 0));      // 磁头
  group.add(arm);
  const headPos = new T.Vector3(armL, 0, 0).applyEuler(arm.rotation).add(arm.position);

  // 前沿两个接口座：排线从 +z 插进来。矮，和托盘差不多平
  const sockD = 0.74, sockH = top + 0.03, sockZ = hd - 0.03 - sockD / 2;   // 后沿压进托盘一点点（z ≥ 2.2 才开始），顶面只比托盘高 0.03
  const socket = (xa, xb, text) => {
    const xc = (xa + xb) / 2, sw = xb - xa;
    add(K.box(sw, sockH, sockD, K.INK, 0.08), xc, 0, sockZ);
    add(K.box(sw - 0.3, 0.025, 0.09, GOLD, 0.02, { edges: false }), xc, sockH, hd - 0.12);
    add(K.silk(text, 2.4, 0.56, { ink: '#ffffff' }), xc, sockH + 0.012, sockZ - 0.06);
    return [xc, sockH, sockZ];
  };
  const s0 = socket(-13.5, -9.9, 'rank 0');
  const s1 = socket(12.1, 15.7, 'rank 1');

  return {
    group,
    top,
    stand: [7.2, 1.2],
    legend: [
      { at: [x0 + tabW / 2, tabTop, bzc],
        title: '一个目录',
        text: '模型就是磁盘上的一个目录；开机时 Config 先断言路径是目录。',
        ref: ['nanovllm/config.py', 21, 21] },
      { at: [headPos.x, headPos.y, headPos.z],
        title: '只在开机时读',
        text: '配置、分词器、权重都在建引擎时读完；之后生成时不再碰磁盘。',
        ref: ['nanovllm/engine/llm_engine.py', 17, 34] },
      { at: s0,
        title: 'rank 0 读三样',
        text: '你的进程读 config.json、整份权重，最后读分词器。',
        ref: ['nanovllm/engine/llm_engine.py', 20, 32] },
      { at: s1,
        title: 'rank 1 只读权重',
        text: '第二个进程拿到的是已经读好的 Config，自己只把整份权重读一遍。',
        ref: ['nanovllm/engine/llm_engine.py', 27, 27] },
    ],
  };
}
