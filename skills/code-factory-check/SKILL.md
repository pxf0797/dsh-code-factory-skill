---
name: code-factory-check
description: "代码工厂的体检：从纠正记录、运行记录、门禁缺口里找出「新的一类问题」，交给 code-factory 物化成检查；同一类只触发一次，有预算，不递归。触发：检查有没有新问题、工厂体检、有没有漏掉的检查、这个错是不是又出现了、新问题分类、该加什么检查。不用于：修代码、加检查、跑门禁、改模板（那些是 code-factory 的活）。"
user-invocable: true
---

# Code Factory Check · 只发现，不动手

> 一句话：**它负责「有没有新的一类问题没被门禁接住」，不负责修。**
> 发现之后最多派一次、派给 `code-factory`；同一类问题一辈子只派一次（除非检查被退役）。

## 0. 三个 skill 的单向关系（这就是防递归的结构）

```
code-factory-check  ──候选(≤3)──►  code-factory-manager  ──派工单──►  code-factory
        ▲                                  │                          │
        └────── 不调用（只读台账）◄────────┘                          │
                                                                       │
                                        证据 + enforcedBy 回填 ◄────────┘
```

- **check → manager → factory**，单向。check 不调 check，factory 不调 check，manager 不调 check。
- check 只读台账（判断「是否已在处理」），不写台账；写台账是 manager 的事。
- check 不运行门禁、不改文件；`scan.mjs` 是纯只读。

## 1. 什么算「新问题」：三道闸

一个候选只有**全部通过**才算新问题：

1. **工厂没覆盖**：不是 `factory.json` 的 `requiredArtifacts` / `extraChecks` 里的检查，也不在 `correction-map.md` 里已有 `enforcedBy` 的行。
2. **台账里没出现过**：`~/.dsh/family/issues.jsonl` 中同 class 指纹只要出现过（任意状态）→ 标 `duplicate`，不再派；`fixed` 后仍会列出，但不会路由。
3. **够格成 class**：同类错误出现过 ≥2 次，或能指出一条真实历史错误并复现它。

「人工层」的纠正（L4/L6 rubric）**不算缺口**——它本来就不该物化成程序检查。

## 2. 四步流程

| # | 动作 | 产物 |
|---|---|---|
| 1 | **扫描**：`node scan.mjs --dir <project>` | 候选列表（含 duplicate 标记）+ 提示项 + 预算 |
| 2 | **复查候选**：逐条确认「是不是同一类」「有没有已覆盖」；拿不准的标 `info` 不进派发 | 复查结论（对话里） |
| 3 | **派发（≤3 条，一次一条）**：走 `code-factory-manager` 出派工单，目标 `code-factory`，要求产出 `enforcedBy` 或 `deferred` 原因 | 派工单 + 台账 `routed` |
| 4 | **回填与关闭**：拿到 `enforcedBy` 后，把台账推到 `fixed`（证据 = 检查在真实错误上变红的输出） | 台账 `fixed` + evidence |

每一步的触发都由**上一个产物**决定，不靠记性。

## 3. 递归与重复防护（摘要，细则见 `references/loop-guard.md`）

| 防护 | 规则 |
|---|---|
| 单向依赖 | check 只能经 manager 派给 factory；factory 只能回证据，不能反向触发 check |
| 指纹去重 | 指纹 = `sha1(class)`；同 class 有未关闭台账项 → 不再派 |
| 预算 | 每次扫描最多派 **3** 条；每张派工单只处理 **1** 个 class |
| 一生一次 | 同 class 全生命周期只派一次；`fixed` 后仍可能被列出，但标 `duplicate` 不路由 |
| 重开条件 | 仅两种：① 对应检查被退役；② `provenBy` 失效（检查在历史错误上不再变红） |
| 终止 | 候选集来自有限台账与文件，`routed` 项不会再次成候选；扫描不写状态，不会自激 |

## 4. 命令速查

```bash
C=~/.dsh/skills/code-factory-check/scripts

# 扫描（只读）：候选 + 提示 + 预算
node $C/scan.mjs --dir .                        # 读 <dir>/.dsh/factory/correction-map.md + 运行记录
node $C/scan.mjs --dir . --json                 # 结构化
node $C/scan.mjs --dir . --max 1 --since 7.days # 缩小预算/窗口

# 派发与记账走 manager（check 不写台账）
M=~/.dsh/skills/code-factory-manager/scripts/issues.mjs
node $M add --class <class> --title "..." --evidence "scan 输出" --owner code-factory
node $M update --id <id> --status routed --enforcedBy "<目标检查>"
```

## 4.5 输出纪律

默认只打「候选 N（可派 M）＋每条一行＋提示条数」；标题、证据、提示详情用 `--verbose`，结构化用 `--json`。终端不是日志。

## 5. 判定标准（避免把噪声当问题）

- **class 用「错误类型」命名**，不用行号/文件名：`error-code-literal`、`port-zero-unchecked`。行号会漂移，行号做 class 会产生假重复。
- **severity**：`blocker` 只给「会直接导致交付不可信」（假绿、跳过关键层）；其余 `major`；提示性 `minor`/info。
- **提示项不派**：`gate-skips`、`changed-without-tests` 是 info，只在报告里提一句；它们要么是环境问题（装工具），要么需要人判断。
- **一次只处理一条**：3 条候选不是让你一次改 3 处，而是排队。

## 6. 硬规则

1. **只读**：`scan.mjs` 不改任何文件、不跑门禁、不写台账。
2. **不修**：check 不产生代码改动；要改，经 manager 派给 code-factory。
3. **不递归**：禁止 check 调用 check、factory 调用 check、manager 用 check 做验证。
4. **不超预算**：>3 条候选时，其余标「超预算」，等本轮关闭后再扫。
5. **没有 run 证据的候选不进派发**：只靠「读代码觉得有问题」的候选标 info。

## 7. references

| 文件 | 内容 | 什么时候读 |
|---|---|---|
| `references/loop-guard.md` | 状态机、预算、重开条件、终止性说明 | 担心重复/递归，或要改这套规则时 |
| `references/scan-protocol.md` | 四个信号源的读法、误报处理、severity 判定 | 第一次跑 scan / 候选有争议时 |

## 8. 不做清单

- ❌ 不实现修复、不改 `factory.json`、不写 `correction-map.md`。
- ❌ 不跑 `gate.mjs` / `selftest.mjs`（那是 code-factory 的执行证据）。
- ❌ 不做代码评审（那是 L6 verifier 的活）。
- ❌ 不维护台账（那是 manager 的活）。
- ❌ 不自动创建检查；只交候选与派工建议。
