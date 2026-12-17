// CURRENT（指向当前生效的那本 MANIFEST）
//
// 比喻：一张小纸片上只放着一个箭头。它自己不记任何账，只是指着左边（-x）那本账。
//
// 部件 → 源码
//   薄纸片    CURRENT 文件本身，一个极小的文本文件（db/filename.cc:51-53；doc/impl.md:54-55）
//   箭头      文件里唯一的一行："MANIFEST-00000N\n"，就是那本账的文件名
//             （filename.cc:126-131 SetCurrentFile 写的内容；启动时先读它才知道该读哪本账，
//             db/version_set.cc:869-880 "contains a pointer to the current manifest file"）
//   箭头朝 -x  场景里 MANIFEST 紧挨着摆在它的 -x 一侧
//
// 没有状态。（换账本时"先写临时文件再改名"，filename.cc:130-133，造型上没有表现，只在图例里讲。）
export const demo = [{}];

export default function current(K, { w, d, color, label }) {
  const T = K.THREE, group = new T.Group();
  const baseH = 0.1, arrowH = 0.3;
  group.add(K.box(w, baseH, d, K.shade(color, 0.8), 0.1));   // 纸片压深一号，和纸白托盘分得开

  // 平躺的箭头，尖朝 -x；整体靠前，后面留出站位（小人站在后面不挡箭头和名字）
  const zc = 0.15, shaft = 0.33, head = 0.68, tip = -w / 2 + 0.08, neck = tip + 0.8, tail = w / 2 - 0.08;
  const s = new T.Shape();
  [[tip, 0], [neck, -head], [neck, -shaft], [tail, -shaft], [tail, shaft], [neck, shaft], [neck, head]]
    .forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  const geo = new T.ExtrudeGeometry(s, { depth: arrowH, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  group.add(K.at(K.solid(geo, color), 0, baseH, zc));

  if (label) {
    group.add(K.at(K.silk(label, tail - neck - 0.1, shaft * 2 - 0.06, { ink: K.inkOn(color) }),
      (neck + tail) / 2, baseH + arrowH + 0.012, zc));
  }
  return {
    group,
    top: baseH,
    stand: [0.6, -d / 2 + 0.33],
    legend: [
      { at: [(tip + neck) / 2 + 0.15, baseH + arrowH, zc],            // 箭头的头
        title: '只有一行',
        text: '内容只有一行：当前那本 MANIFEST 的文件名。启动时先读它。',
        ref: ['db/version_set.cc', 869, 871] },
      { at: [tail - 0.3, baseH, (zc + shaft + d / 2) / 2],            // 箭杆前面的纸片：文件本身
        title: '先写再改名',
        text: '换账本时先写一个临时文件再改名覆盖，所以它总指向一本完整的账。',
        ref: ['db/filename.cc', 130, 133] },
    ],
  };
}
