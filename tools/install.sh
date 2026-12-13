#!/usr/bin/env bash
# 把 skills/ 下的每个 skill 安装到 DSH 的 skills 目录（默认符号链接，改仓库即生效）。
#
# 用法：
#   ./tools/install.sh              # 符号链接安装
#   ./tools/install.sh --copy       # 复制安装（不随仓库自动更新）
#   ./tools/install.sh --dry-run    # 只打印要做什么
#   DSH_SKILLS_DIR=/path ./tools/install.sh   # 覆盖目标目录
#
# 跳过：目录名以 _ 或 . 开头的（如 _skeleton），以及没有 SKILL.md 的目录。
# 安全：目标位置若已是普通目录（旧副本），拒绝覆盖并提示先移走。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${DSH_SKILLS_DIR:-$HOME/.dsh/skills}"
MODE="link"
DRY=""

for arg in "$@"; do
  case "$arg" in
    --copy) MODE="copy" ;;
    --dry-run) DRY="1" ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "未知参数：$arg（用 --help）" >&2; exit 2 ;;
  esac
done

[ -d "$ROOT/skills" ] || { echo "找不到 $ROOT/skills" >&2; exit 1; }
mkdir -p "$TARGET"

installed=0
for dir in "$ROOT"/skills/*/; do
  name="$(basename "$dir")"
  case "$name" in _*|.*) continue ;; esac
  if [ ! -f "$dir/SKILL.md" ]; then
    echo "跳过 $name（没有 SKILL.md）"
    continue
  fi

  dest="$TARGET/$name"
  if [ -e "$dest" ] && [ ! -L "$dest" ]; then
    echo "拒绝：$dest 已存在且不是符号链接。" >&2
    echo "  可能是旧的手工副本：先备份并移走（mv \"$dest\" \"$dest.bak\"），再重跑。" >&2
    exit 1
  fi

  if [ "$MODE" = "copy" ]; then
    echo "${DRY:+[dry] }复制 $name → $dest"
    [ -n "$DRY" ] && continue
    rm -rf "$dest"
    mkdir -p "$dest"
    cp -R "$dir". "$dest/"
  else
    echo "${DRY:+[dry] }链接 $name → $dest"
    [ -n "$DRY" ] && continue
    ln -sfn "${dir%/}" "$dest"
  fi
  installed=$((installed + 1))
done

echo ""
echo "${DRY:+[dry] }已处理 $installed 个 skill → $TARGET"
echo "验证：新会话里用 skill 工具加载；或检查 SKILL.md 可读："
echo "  head -3 \"$TARGET/code-factory/SKILL.md\""
