#!/bin/bash
# 把一份场景脚本构建成自包含的 3D 页面：tools/build_scene.sh <场景.json> <输出.html>
# 每一拍的状态由 node scene_core.mjs 算（2D 渲染器用的同一份规矩），不开浏览器。
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
source "$HERE/tools/env.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
python3 "$HERE/tools/build_scene.py" data "$1" "$TMP/data.json"
"$CANVAS_ESBUILD" "$HERE/scene3d.js" --bundle --minify --format=iife --target=es2020 --alias:three="$CANVAS_THREE/build/three.module.js" --log-level=warning > "$TMP/scene.js"
python3 "$HERE/tools/build_scene.py" page "$TMP/data.json" "$TMP/scene.js" "$2"
