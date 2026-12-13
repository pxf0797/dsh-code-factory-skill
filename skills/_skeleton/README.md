# 新子 skill 骨架

这是给 `skills/` 下新增子 skill 用的占位骨架。它**不会**被 `tools/install.sh` 安装（目录名以 `_` 开头），也不该出现在 skill catalog 里。

## 怎么用

```bash
cd /Users/xfpan/Documents/deepseek-harness/dsh-code-factory-skill

# 1. 复制骨架（改名成你的 skill 名，kebab-case）
cp -R skills/_skeleton skills/<your-skill>
mv skills/<your-skill>/SKILL.md.tmpl skills/<your-skill>/SKILL.md

# 2. 填 SKILL.md
#    - frontmatter 只放 name / description / user-invocable
#    - description ≤500 字符，触发词不与家族成员重复
#    - {{...}} 全部替换掉，不允许留占位符

# 3. 装到 DSH（符号链接，改 repo 即生效）
./tools/install.sh

# 4. 验证
#    新会话里 `skill` 工具能加载它；父 skill 的自检仍绿：
node skills/code-factory/scripts/selftest.mjs
```

## 加完必须做

1. 在 `skills/code-factory/references/family-index.md` 加一行（定位 / 触发 / 依赖 / 状态 / 自检 / 安装位置）。
2. 如果它依赖 `code-factory` 的脚本，用绝对路径 `~/.dsh/skills/code-factory/scripts/*.mjs`，**不要复制**。
3. 如果它带脚本，自己写一个自检（`scripts/selftest.mjs`），并在注册表「自检」列写上命令。
4. 检查 §「新增子 skill 的校验清单」（在 `skills/code-factory/references/subskills.md`）八条全过。

## 不要做

- 不要把 `SKILL.md.tmpl` 改名成 `SKILL.md` 留在 `_skeleton` 里（会被扫描成 skill）。
- 不要在仓库根放第二个 `SKILL.md`——DSH 只认 `skills/<name>/SKILL.md`。
- 不要在子 skill 里复制 gate / 契约逻辑。
