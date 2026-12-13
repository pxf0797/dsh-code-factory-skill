# 家族注册表

> 新增/废弃任何 skill 都要改这张表。规则见 `subskills.md`。
> 状态：`active`（在用）/ `deprecated`（保留 30 天，指向替代者）/ `archived`（已删目录，仅留记录）。

| skill | 定位 | 触发 | 依赖 | 状态 | 自检 | 安装位置 |
|---|---|---|---|---|---|---|
| `code-factory` | 把一次性搭架子变成可重跑、可止损的代码工厂 | 建代码工厂 / 工厂模板 / 脚手架工厂 / 标准化新建服务 / code factory / software factory | 无（本家族根） | active | `node scripts/selftest.mjs` | `~/.dsh/skills/code-factory`（符号链接 → 仓库 `skills/code-factory`） |
| `code-factory-check` | 体检：从纠正记录/运行记录/门禁缺口里找新问题类，交 manager 派单 | 检查有没有新问题 / 工厂体检 / 漏掉的检查 / 这个错是不是又出现了 | `code-factory`（经 manager） | active | `node scripts/selftest.mjs` | `~/.dsh/skills/code-factory-check`（符号链接） |
| `code-factory-intake` | 把一句话问题规范成标准问题卡（class/severity/level/证据/去重探测） | 把问题整理成标准格式 / 转成问题卡 / 登记问题 / intake | 只读台账与项目文件；不写 | active | `node scripts/selftest.mjs` | `~/.dsh/skills/code-factory-intake`（符号链接） |
| `code-factory-report` | 问题解决后出标准问题报告与修复台账 | 写问题报告 / 整理证据 / 修复台账 / fix report | 只读台账、运行记录、门禁报告 | active | `node scripts/selftest.mjs` | `~/.dsh/skills/code-factory-report`（符号链接） |
| `code-factory-manager` | 家族调度与问题台账：分派、状态、证据；不干活 | 管理这些 skill / 家族状态 / 谁在做什么 / 问题台账 / 派给谁 | 只读 `code-factory` 的注册表；台账 `~/.dsh/family/issues.jsonl` | active | `node scripts/selftest.mjs` | `~/.dsh/skills/code-factory-manager`（符号链接） |

## 预留位（按需启用，不预建目录）

| 候选 | 何时才建 | 先别建的理由 |
|---|---|---|
| `code-factory-python` | 出现第 2 个 Python 项目，且 `templates/service-basic` 的 Node/TS 约束反复挡路 | 目前只有栈差异，父 skill 的 `templates/` 就能装下 |
| `verify-<app>` | 第一次对真实 Web/CLI 项目跑工厂，发现「怎么验」要现场想 10 分钟 | pstack 的验证器生成器我们标了延期；等真实需求触发 |
| `code-factory-etl` | 出现第 2 条数据管道，且契约与门禁与 service 不同 | 单条管道不构成 class（同一错误没发生两次） |

## 新增步骤（复制这段照做）

1. 按 `subskills.md` §1 三条判据确认该拆。
2. 建目录 + `SKILL.md`（frontmatter 只 name/description/user-invocable，description ≤500）。
3. 依赖父 skill 脚本时用绝对路径 `~/.dsh/skills/code-factory/scripts/*.mjs`。
4. 在上面第一张表加一行（状态 active，自检命令写清）。
5. 新会话 `skill` 工具验证加载；父 skill `selftest.mjs` 仍绿。
