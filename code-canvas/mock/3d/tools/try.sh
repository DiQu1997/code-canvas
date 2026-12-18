#!/bin/bash
# 单独预览一个零件模型：tools/try.sh <项目名或项目目录> <模型名> [--deep]
# 截图在 projects/<项目>/.try/：<模型>.near.png / .far.png，或 --deep 时每一小步一张 <模型>.deep-<步号>.png（尺寸 = 页面里 3D 区）
HERE="$(cd "$(dirname "$0")/.." && pwd)"
source "$HERE/tools/env.sh"
P="$1"; shift; case "$P" in /*) ;; *) P="$HERE/projects/$P" ;; esac
exec python3 "$HERE/try.py" "$P" "$@"
