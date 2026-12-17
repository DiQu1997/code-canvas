// models/shelf.js —— 磁盘 · 数据库目录（板外的大底座，别的文件零件摆在它上面）
//
// 比喻：一只插着排线的硬盘盒，盒面是一只带标签页的文件托盘。金属盒 = 掉电不丢的盘，纸托盘 = 一个目录。
//
// 部件 → 源码
//   纸托盘（大平面）   一个数据库就是一个目录里的一组文件：doc/impl.md:8-9；
//                      所有文件名都是 dbname + "/..."：db/filename.cc:20-26、69-75
//   后沿标签页         目录名 dbname（印着这个零件的名字）
//   LOCK 小卡 + 挂锁   db/filename.cc:57 LockFileName；打开库时先锁目录，一个目录只给一个进程用：db/db_impl.cc:300
//   LOG 小卡           db/filename.cc:63-65 InfoLogFileName；给人看的文字日志：db/db_impl.cc:108-109
//   -x 侧的接口座      目录里每个文件都只经 Env 打开 / 读写：include/leveldb/env.h:74-119；排线从这里插进来
//   （*.log / *.ldb / MANIFEST / CURRENT 是别的零件，摆在托盘上）
//
// 没有状态。top 是托盘平面的高度；x ∈ [-4.3, 4.5]、z ∈ [-5.0, 5.7] 这一片是平的、空的。
export const demo = [{}];

const METAL = '#ced4da', STEEL = '#868e96', GOLD = '#e0b34a';

export default function shelf(K, { w, d, color, label }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z) => group.add(K.at(m, x, y, z));
  const hw = w / 2, hd = d / 2, top = 0.4, caseH = 0.2;
  const rim = K.shade(color, 0.9), ink = K.inkOn(color);

  // 金属盘盒，上面嵌一只纸托盘：一灰一白两层，前沿露出一条金属边，和深色的电路板不是一种东西
  const lip = 0.6; // 托盘前沿（+z）比盘盒缩进这么多；文件区只到 z = 5.7
  add(K.box(w - 0.08, caseH, d - 0.08, STEEL, 0.2), 0, 0, 0);
  add(K.box(w - 0.3, top - caseH, d - 0.15 - lip, color, 0.14), 0, caseH, (0.15 - lip) / 2);

  // 后沿（-z）：左边一段高出来，是文件夹的标签页，名字印在上面；右边矮一截，放两个不进数据的小文件
  const x0 = -hw + 0.15, x1 = hw - 0.15, zb = -hd + 0.75, bd = 1.2; // 后沿这条带子：z ∈ [-hd+0.15, -hd+1.35]
  const tabW = 5.6, tabTop = 0.84, railTop = 0.6;
  add(K.box(tabW, tabTop - top, bd, rim, 0.12), x0 + tabW / 2, top, zb);
  add(K.box(x1 - x0 - tabW, railTop - top, bd, rim, 0.1), (x0 + tabW + x1) / 2, top, zb);
  if (label) add(K.silk(label, tabW - 1.4, 0.95, { ink }), x0 + 1.25 + (tabW - 1.4) / 2, tabTop + 0.012, zb);
  // 标签页左端一个小图标：一张盘片 + 主轴 + 磁头臂 —— "这是盘"
  add(K.cyl(0.42, 0.05, METAL, { seg: 32 }), x0 + 0.62, tabTop, zb);
  add(K.cyl(0.09, 0.09, STEEL, { seg: 16 }), x0 + 0.62, tabTop, zb);
  const arm = K.box(0.54, 0.04, 0.08, STEEL, 0.03);
  arm.rotation.y = 0.84;
  add(arm, x0 + 0.96, tabTop + 0.05, zb);
  add(K.cyl(0.07, 0.11, STEEL, { seg: 12 }), x0 + 1.14, tabTop, zb - 0.2);

  // LOCK：一张小卡，上面一把挂锁
  const cardW = 1.5, cardD = 0.9, cardH = 0.08, cy = railTop + cardH;
  const lockX = x0 + tabW + 0.2 + cardW / 2, logX = lockX + cardW + 0.2;
  add(K.box(cardW, cardH, cardD, METAL, 0.06), lockX, railTop, zb);
  add(K.box(0.3, 0.24, 0.18, GOLD, 0.04), lockX - 0.48, cy, zb);
  add(K.solid(new T.TorusGeometry(0.09, 0.028, 8, 16, Math.PI), STEEL, { edges: false }), lockX - 0.48, cy + 0.24, zb);
  add(K.silk('LOCK', 0.9, 0.55, { ink: K.INK }), lockX + 0.24, cy + 0.012, zb);
  // LOG：一张小卡，几行字
  add(K.box(cardW, cardH, cardD, color, 0.06), logX, railTop, zb);
  add(K.silk('LOG', 0.8, 0.55, { ink: K.INK }), logX - 0.3, cy + 0.012, zb);
  for (let i = 0; i < 3; i++) add(K.box(i === 2 ? 0.3 : 0.46, 0.014, 0.05, STEEL, 0.01, { edges: false }), logX + (i === 2 ? 0.34 : 0.42), cy, zb + (i - 1) * 0.2);

  // 左沿（-x）：一道矮边，中间是接口座（排线贴地从 -x 插进来，z ∈ [-1.5, 2.1]），座顶一条金触点
  const portZ = 0.3, portD = 3.9, portW = 0.45, portH = 0.8, rimW = 0.3;
  const zA = -hd + 0.15 + bd, zB = portZ - portD / 2, zC = portZ + portD / 2, zD = hd - lip;
  add(K.box(rimW, railTop - top, zB - zA, rim, 0.06), x0 + rimW / 2, top, (zA + zB) / 2);
  add(K.box(rimW, railTop - top, zD - zC, rim, 0.06), x0 + rimW / 2, top, (zC + zD) / 2);
  add(K.box(portW, portH, portD, K.INK, 0.06), -hw + portW / 2, 0, portZ);
  add(K.box(0.17, 0.05, portD - 0.4, GOLD, 0.03), -hw + portW / 2, portH, portZ);

  // 小人站在托盘右后方的空地上（日志文件右边、第 0 层后面），不压到任何文件
  return { group, top, stand: [3.6, -2.0] };
}
