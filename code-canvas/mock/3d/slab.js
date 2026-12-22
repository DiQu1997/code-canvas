// 兜底零件，也是零件模型的最小写法示例：一块带丝印的圆角板。
//
// 每个模型文件默认导出一个函数 (K, opts) => { group, top, stand?, set?, tick? }
//   K     工具箱（kit.js）
//   opts  { w, d, color, label, sub, h?, threads }  脚印宽深、主色、名字、副标题、线程颜色表
//   group 这个零件的全部造型，底面在 y=0，不许超出脚印
//   top   线程小人站上来时脚底的高度
//   stand 小人站的位置 [x, z]（零件自己的坐标），不给就站正中
//   set   (state, animate) => void  切换到某个状态；animate 为真时用 K.tween 过渡
//   tick  (秒) => void  待机时的小动作（可选，尽量不用）
export default function slab(K, { w, d, color, label, sub, h = 0.5, flat, lid }) {
  const group = new K.THREE.Group();
  group.add(K.box(w, h, d, color, flat ? 0.1 : 0.16));
  if (lid) { // 盖板：一大块合着的东西。名字要在全景里读得出，所以字按盖板的大小放大；小人站在远端的角上，不压字
    const s = K.silk(label, w * 0.86, Math.min(d * 0.42, w * 0.3), { ink: K.inkOn(color), sub, px: Math.min(110, 760 / w) });
    group.add(K.at(s, 0, h + 0.012, d * 0.14)); // 字靠前半边：靠里的半边留给在板子上走的 Item
    return { group, top: h, stand: [-w * 0.36, -d * 0.34] };
  }
  if (label) {
    const far = flat === 'far'; // 大底座：名字印在远端一条窄边上，中间留给放在它上面的东西
    const s = far ? K.silk(label, w * 0.8, 0.95, { ink: K.inkOn(color) })
      : K.silk(label, w, d, { ink: K.inkOn(color), sub, rot: d > w * 2 });
    group.add(K.at(s, 0, h + 0.012, far ? -d / 2 + 0.62 : 0));
  }
  return { group, top: h };
}
