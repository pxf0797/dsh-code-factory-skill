# 问题台账（issues.jsonl）

> 一行一个事件，追加式。它只回答：**这个问题是什么、归谁、现在什么状态、凭什么说修好了。**

## 1. 位置

- 默认：`~/.dsh/family/issues.jsonl`
- 覆盖：`DSH_FAMILY_LEDGER` 环境变量，或每次 `--ledger <path>`
- 为什么不放项目里：同一个问题的归属（skill 家族）跨项目；项目内的产物（`gate-report.json`、`.dsh/factory/*.jsonl`）留在项目里，台账只存指针。

## 1.5 四类事件

| kind | 谁写 | 作用 |
|---|---|---|
| `run`（start/end） | `run-start` / `run-end` | 每次管理一轮；结束必须有派工或原因 |
| `dispatch` | `dispatch` | 派工单：目标 skill + 五段 brief；同时把 issue 推到 `routed` |
| `add` | `add` | 新问题 |
| `update` | `update` | 状态 / 证据 / 落地检查 |

`run-end --outcome dispatched` 要求本轮至少一张派工单；`no-action`/`escalated` 必须写 `--note`。
`dispatch` 缺 `--goal`/`--acceptance` 直接拒绝；同一 issue 只允许一张未关闭派工单。

## 2. 记录形态

```jsonl
{"kind":"run","event":"start","ts":"...","runId":"run-20261213-2201-a3f","goal":"处理 2 条候选","scope":"family"}
{"kind":"add","ts":"...","id":"iss-20261213-001","scope":"family","issueKind":"code","class":"no-todo","title":"src 里出现 TODO","where":"src/index.ts:42","severity":"minor","status":"open","owner":"","enforcedBy":"","evidence":"grep → 1 处","fingerprint":"9f2a1c3d4e5f","runId":"run-20261213-2201-a3f"}
{"kind":"dispatch","ts":"...","id":"dsp-20261213-001","issueId":"iss-20261213-001","target":"code-factory","brief":{"goal":"加 no-todo 检查","acceptance":"注入 TODO 后 gate exit 1","inputs":"factory.json","artifacts":"extraChecks","outOfScope":"不改业务代码"},"runId":"run-20261213-2201-a3f"}
{"kind":"update","ts":"...","id":"iss-20261213-001","status":"routed","owner":"code-factory"}
{"kind":"run","event":"end","ts":"...","runId":"run-20261213-2201-a3f","outcome":"dispatched","note":""}
{"kind":"update","ts":"...","id":"iss-20261213-001","status":"fixed","evidence":"gate --full → X1 fail"}
```

| 字段 | 说明 |
|---|---|
| `id` | `iss-YYYYMMDD-NNN`，按天递增 |
| `scope` | `family` 或项目绝对路径（`--scope project:$(pwd)` 写入时自动去掉前缀） |
| `issueKind` | `code`（代码问题）/ `skill`（skill 本身的问题）/ `process`（流程问题） |
| `class` | 小写 kebab，**同一类问题必须用同一个 class**；它是防重复的唯一依据 |
| `severity` | `blocker` / `major` / `minor`；只有 blocker 挡交付 |
| `owner` | 被派给的 skill 名（`code-factory` / `code-factory-check` / 人） |
| `enforcedBy` | 落地成哪条检查（如 `extraChecks[name=no-todo]` / `L2 eslint`）；空 = 还没物化 |
| `evidence` | 指针：commit / PR / `file:line` / 命令+输出一行 |
| `parent` | 关联的上一条（拆分/回归时用） |

## 3. 指纹与去重

- 指纹 = `sha1(class.toLowerCase()).slice(0,12)`。
- **同一指纹只保留一个未关闭项**。`add` 命中已有未关闭项时输出 `{"duplicate":true,"id":...}` 并退出 0，不新建。
- 想记同类的新实例：`update` 现有项（改 `where`/`evidence`），或先 `fixed`/`wontfix` 掉旧的再开新的。
- 用行号做 class 会因代码移动产生假重复，**不要**。

## 4. 状态机

```
open ──► routed ──► in-progress ──► fixed
  │         │            │
  └─────────┴────────────┴──► blocked ──► in-progress / open / wontfix
                fixed ──► open（回归）
                wontfix ──► open（推翻当初判断）
```

脚本强制校验迁移；`fixed` 必须带 `--evidence`；`wontfix` 必须带 `--note`。

## 5. 证据规范

- 只收指针：`commit 3a9f1c2`、`PR#163`、`src/index.ts:42`、`node scripts/gate.mjs --full → exit 1`。
- 「已修复」「应该没问题」不是证据。
- 一条 issue 的证据应能**独立复现结论**：给出命令的人能自己跑出同样结果。

## 6. 维护节奏

- 每周：`list --status open,routed,blocked`，≥14 天没动的 `blocked` 升级到人。
- 每月：`show --md` 贴进周报；统计 `fixed` 里有 `enforcedBy` 的比例——这个比例就是「问题有没有变成检查」。
- 台账超过 500 行时再考虑归档（把 `fixed` 且超过 90 天的移到 `<ledger>.archive.jsonl`），现在不要提前优化。
