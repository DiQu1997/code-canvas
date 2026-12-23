#!/bin/bash
# 独占浏览器再跑一条命令：几个人（几个 agent）同时在这台机器上干活时，浏览器测试叠在一起会出假失败。
#   tools/with_browser.sh node tools/walk_scene.cjs ../3d-toolbox.html shots/
# 靠一个锁目录排队；最多等 40 分钟；锁超过 25 分钟没动就当它的主人已经死了。
LOCK="${TMPDIR:-/tmp}/code-canvas-browser.lock"
for i in $(seq 1 480); do
  if mkdir "$LOCK" 2>/dev/null; then
    echo "$$ $*" > "$LOCK/owner"
    trap 'rm -rf "$LOCK"' EXIT
    "$@"
    exit $?
  fi
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +25 2>/dev/null)" ]; then rm -rf "$LOCK"; continue; fi
  sleep 5
done
echo "with_browser: 等了 40 分钟还没轮到（$(cat "$LOCK/owner" 2>/dev/null)）" >&2
exit 75
