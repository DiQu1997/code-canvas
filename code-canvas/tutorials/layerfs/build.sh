#!/bin/bash
# 重建这份教程：2D 一页（layerfs.html），同样的场景出 3D 八页（3d/）。
# 源码要在 .src/：git clone https://github.com/Ephemeral-AI-Lab/layerfs .src && git -C .src checkout 59a99a4863
# 内容都在 zoom.json（模块、函数卡）、scene.json（最上层）、scenes/（每个模块一段）里；示例数字用 python3 -I model.py --example 算。
set -e
cd "$(dirname "$0")"
python3 ../../build_zoom.py zoom.json --repo .src --out layerfs.html
mkdir -p 3d
n=1
for s in scene scenes/{workspace,tree,commit,history,merge,objects,storage}; do
  name="$(basename "$s")"; [ "$name" = scene ] && name=overview
  ../../mock/3d/tools/build_scene.sh "$PWD/$s.json" "$PWD/3d/$n-$name.html"
  n=$((n + 1))
done
