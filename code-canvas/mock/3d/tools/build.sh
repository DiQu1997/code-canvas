#!/bin/bash
# 构建一个项目的页面：tools/build.sh <项目名> <源码仓库路径>  →  mock/3d-<项目名>.html
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
source "$HERE/tools/env.sh"
cd "$HERE"
if [ "$3" = "--layers" ]; then   # 分层版：tools/build.sh <项目名> <源码仓库路径> --layers  →  mock/3d-<项目名>-layers.html
  python3 build.py "projects/$1" --repo "$2" --out "../3d-$1-layers.html" --layers
else
  python3 build.py "projects/$1" --repo "$2" --out "../3d-$1.html"
fi
