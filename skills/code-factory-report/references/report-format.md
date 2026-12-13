# 报告格式：字段来源与缺失判定

## 1. 单条报告（`--issue`）

| 小节 | 字段 | 来源 |
|---|---|---|
| 表头 | 问题 / 类别 / 状态 / 严重度 / 归属 / 落地检查 / 位置 | 台账 `title/class/status/severity/owner/enforcedBy/where` |
| 表头 | 代码版本 / 关闭时间 | 台账 `snapshot` / `updatedAt` |
| 证据 | 台账证据 | 台账 `evidence`（原样） |
| 证据 | 运行记录 | `.dsh/factory/*.jsonl` 中同 `where` 的 finding（含 runId 与 level） |
| 验证 | 门禁 | `gate-report.json` 的 `status` 与 skip 层 |
| 验证 | 当前 HEAD | `git rev-parse --short HEAD`（仅当 scope 是项目路径） |

## 2. 修复台账（`--all`）

只收 `fixed` / `wontfix` / `blocked`（默认已关闭口径 = 前两者），一行一条：

```
| id | 问题 | 状态 | 严重度 | 落地检查 | 证据 |
```

规则：

- `fixed` 无证据 → 证据列写 **缺失**，并在 stderr 汇总；`--strict` 时退出码 1。
- 不隐去 `wontfix` 的原因（写在状态列后缀或 note），避免「看起来都修好了」。
- 表头带台账路径与最近门禁状态，读者不用追问出处。

## 3. 缺失判定（什么算「没有证据」）

| 情况 | 判定 |
|---|---|
| `evidence` 为空 | 缺失 |
| `evidence` 是散文（如「已修复」「没问题」） | 缺失（由使用者判断，报告只原样呈现） |
| 只有 `snapshot` 没有 `evidence` | 缺失 |
| 有 `evidence` 但 `snapshot` 与 HEAD 不一致 | 不算缺失，但标「已变化 → 需重验」 |

## 4. 与台账字段的映射

| 台账字段 | 报告位置 |
|---|---|
| `id` / `title` / `class` | 表头与表格行 |
| `severity` / `status` | 表头与表格行 |
| `owner` / `enforcedBy` | 表头与「落地检查」列 |
| `evidence` | 「证据」小节 / 表格证据列 |
| `snapshot` | 「代码版本」+ HEAD 比对 |
| `history` | 不直接展示；需要时用 `issues.mjs get --id` |

## 5. 输出位置

- `--issue <id> --dir <project>`：写 `<project>/.dsh/reports/<id>.md`（manager 的 audit 会检查它是否存在）。
- `--all`：写 `<project>/.dsh/reports/修复台账.md`；`--out <file>` 覆盖路径。
- 没有 `--dir` 且没有 `--out`：打印到 stdout。
- `--json`：直接输出结构化数据，供脚本或页面消费。

## 6. 反模式

| 反模式 | 为什么不行 | 正确做法 |
|---|---|---|
| 报告里写「验证通过」 | 结论归 verifier；报告只抄门禁状态 | 原样写 `pass_with_skips（L1,L2 未执行）` |
| 缺失证据时用「已人工确认」补 | 把没证据说成有证据 | 写「缺失」，`--strict` 拦下 |
| 把 HEAD 变化直接判为失效 | 报告不做判断 | 标「已变化 → 需重验」 |
| 汇总只贴 fixed | 隐藏 wontfix / blocked | 默认全量关闭口径，或显式说明筛选 |
