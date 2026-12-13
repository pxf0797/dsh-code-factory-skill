---
name: code-factory-manager
description: "代码工厂家族的调度与台账：只分派任务、记问题、跟踪状态与证据，不亲自干活。触发：管理这些 skill、家族状态、现在谁在做什么、问题台账、这些问题的进展、派给谁做、skill 家族治理。不用于：写代码、建工厂、加检查、改模板、跑门禁（那些是 code-factory 的活）。"
user-invocable: true
---

# Code Factory Manager · 家族调度与台账

> 一句话：**它只回答三个问题——这件事该谁做、现在卡在哪、凭什么说做完了。**
> 它不写代码、不改模板、不跑门禁、不加检查。动手的一律转交，自己只留一张派工单和一行账。

## 0. 边界（先记住这个再往下读）

| 做 | 不做 |
|---|---|
| 判定「这件事归哪个 skill」 | 写实现、改模板、加检查 |
| 出派工单（目标、验收、产物、预算） | 亲自跑 `gate.mjs` / `scaffold.mjs` |
| 记问题、改状态、存证据指针 | 替被派发的 skill 决定方案 |
| 汇总家族健康度（未关闭问题、过期 skill） | 修改其它 skill 的文件 |

判断口径：**只要这件事会产生「文件内容的变化」，就不归 manager。** manager 的产物只有三类：派工单、台账行、汇总。

## 0.5 每次被调用都必须产出清单（设计保证）

manager 每被调用一次，就是一个 **run**。没有清单的 run 是不合法的：

```
run-start --goal "..."          # 开局：写运行记录
  ├─ add      记问题
  ├─ dispatch 派工（自动把问题推到 routed）
  └─ update   改状态 / 补证据
run-end --outcome dispatched|no-action|escalated   # 收尾：必须有派工或有原因
show --md                       # 产出清单（贴进对话/PR/周报）
```

产出四张清单，全部由同一个 JSONL 折叠出来：

| 清单 | 内容 | 回答什么 |
|---|---|---|
| 运行 | 每轮的目标、结束状态、派工数 | 这一轮到底做了什么 |
| 派工单 | 目标 skill、验收、产物、不做 | 派给谁、做完怎么算 |
| 问题 | 状态、严重度、归属、落地检查 | 现在卡在哪 |
| 证据 | 每条问题的 evidence 与 snapshot | 凭什么说修好了（`show --md` 的最后一节） |

**为什么不是「靠自觉」**——三条机械保证：

1. `dispatch` 必须有 `--goal` + `--acceptance`，缺一段直接 exit 2（「优化一下」派不出去）。
2. `run-end --outcome dispatched` 但本轮 0 张派工单 → exit 2；`no-action`/`escalated` 必须带 `--note`。想空手结束，必须留下原因。
3. `audit` 是硬门禁：悬空 run、缺段派工单、无证据关闭 → **退出码 1**；手工补记的问题没有 run → 提醒（`issue-without-run`），不进 1。忘了收尾，下一轮一开始就红。

## 1. 三张表撑起全部职责

| 表 | 位置 | 谁写 | 作用 |
|---|---|---|---|
| 家族注册表 | `~/.dsh/skills/code-factory/references/family-index.md` | 人（加 skill 时） | 谁属于这个家族、装在哪、自检命令 |
| 问题台账 | `~/.dsh/family/issues.jsonl`（`$DSH_FAMILY_LEDGER` 可改） | `issues.mjs` | 每个问题的状态、归属、落地检查、证据 |
| 派工单 | 台账 JSONL 的 `dispatch` 事件（`issues.mjs dispatch`） | manager | 派给谁、验收是什么，事后可回看 |

台账是**追加式 JSONL**：新增写一条 `add`，状态变化写一条 `update`，读取时按 id 折叠。不要手改，不要删行。

## 2. 分派流程（五步，每步都有物理产物）

1. **识别信号**：用户说了什么、`code-factory-check` 报了哪些候选、台账里有没有超期未动的问题。
2. **定归属**：查 `references/routing.md` 的信号表。归不了的，不要硬派——标 `blocked` 并写清缺什么信息。
3. **查重**：`issues.mjs list --status open,routed`。同一 `class`（指纹）已有未关闭项 → 不新建，改为 `update` 现有项。
4. **出派工单**：五段式，缺一段就是没派清楚：

   ```
   目标：<一句话，可验收>
   输入：<文件/提交/报告路径，不要贴正文>
   验收：<命令 + 期望退出码，或可判定的条件>
   产物：<写到哪>
   不做：<禁止顺手改的范围>
   ```

5. **收证据改状态**：被派发的 skill 回来后，用它的证据（commit / `file:line` / 命令输出）把台账推到 `in-progress`、`fixed` 或 `blocked`；**关闭时同时回填 `--enforcedBy`**（factory 交的检查标识），否则修复台账的「落地检查」列永远是空的。**没有证据不许 `fixed`**——脚本会拒绝。

## 3. 命令速查

```bash
M=~/.dsh/skills/code-factory-manager/scripts/issues.mjs

node $M run-start --goal "处理 code-factory-check 报的 2 条候选"
node $M add --class no-todo --title "src 里出现 TODO" --scope project:$(pwd) \
  --severity minor --where "src/index.ts:42" --evidence "grep -n TODO src → 1 处"
node $M dispatch --issue iss-20261213-001 --target code-factory \
  --goal "加 no-todo 检查" --acceptance "注入 TODO 后 gate --full exit 1" \
  --inputs "factory.json" --artifacts "extraChecks + correction-map" --out-of-scope "不改业务代码"
node $M run-end --outcome dispatched
node $M audit                                  # 清单完整性硬校验（违规 exit 1）
node $M update --id iss-20261213-001 --status fixed --evidence "gate --full → X1 fail" --enforcedBy "extraChecks[name=no-todo]"
node $M show --md                              # 四张清单
R=~/.dsh/skills/code-factory-report/scripts
node $R/report.mjs --issue iss-20261213-001 --dir <project>   # fixed 后写单条报告
node $R/report.mjs --all --dir <project> --out 修复台账.md     # 收尾出修复台账
```

## 3.5 看状态（每次操作后都该看）

```bash
node $M status --dir <project>   # 一屏：现在 / 在办 / 待办·阻塞 / 门禁 / 工厂 / 下一步（--verbose 加最近事件）
node $M status --watch 2         # 终端里每 2 秒重绘（Ctrl-C 退出）
node $M status --json            # 给脚本或页面用
```

状态是**投影**：从台账 + `gate-report.json` 实时折叠，不新增字段、不落盘。`下一步` 只给一条建议，优先级固定（run 空转 → 超时未推进 → 有待办没开 run → 有阻塞 → 等在办回证据）。`status` 看当下，`audit` 查完整性，两者不能互替。详见 `references/observability.md`。

## 3.6 输出纪律（人只看核心状态）

默认每条命令只打 **1–6 行**：状态 + 计数 + 失败项 + 下一步。完整证据在文件里（`--json` / `--md` / `--verbose`），终端不重复刷。

| 命令 | 默认输出 |
|---|---|
| `status` | 现在 / 在办 / 计数 / 门禁 / 工厂 / 下一步（`--verbose` 才显示最近事件） |
| `audit` | 1 行（✓ 或 ✗ 数量）；细节用 `--verbose` |
| `dispatch` / `update` / `run-end` | 1–2 行 |

原则：**终端给人看的是「要不要动手」，不是日志。** 需要证据时再展开。

## 4. 状态机（脚本强制）

```
open ──► routed ──► in-progress ──► fixed
  │         │            │
  └─────────┴────────────┴──► blocked ──► in-progress / open / wontfix
                fixed ──► open（回归）
                wontfix ──► open（推翻了当初的判断）
```

| 状态 | 含义 | 进入条件 |
|---|---|---|
| `open` | 已记录，未派 | 有 class + title |
| `routed` | 已派给某个 skill | 有派工单 + owner |
| `in-progress` | 对方已开工 | 有对应 runId 或 branch |
| `fixed` | 已修好 | **必须有 evidence 指针** |
| `blocked` | 卡住 | 必须写清等谁/等什么 |
| `wontfix` | 决定不修 | 必须写原因，30 天后可重开 |

## 4.5 并发与过期（多任务同时跑时）

多个任务同时跑不会互相踩，靠四条约束，不是靠「注意一下」：

| 约束 | 机制 |
|---|---|
| 扫描可以并发 | `scan.mjs` 只读，不改状态；两次结果相同 |
| **领取必须原子** | `add` 全程持文件锁，同 class 第二个人拿到 `{"duplicate":true}` → **立即停手** |
| **改状态必须乐观锁** | `update --expect <旧状态>`；被改过就 exit 2，重读再改 |
| **代码动过要重验** | 记账带 `--snapshot <HEAD>`；`list --stale` 标出过期；`fixed` 前重跑证据 |

被抢单 / 接管 / 锁残留 / 崩溃恢复的细节见 `references/concurrency.md`。

## 5. 与另外两个 skill 的关系（单向，不许成环）

```
用户/定时 ──► code-factory-check（发现新问题，出候选）
                    │ 候选 ≤3 条
                    ▼
             code-factory-manager（查重 → 派工单 → 记账）
                    │ 一次一条
                    ▼
             code-factory（加检查 / 改模板 / 跑门禁）
                    │ 回填 enforcedBy + evidence
                    ▼
             code-factory-manager（状态 → fixed）
```

- **intake → manager**：交标准问题卡；manager 用它 `add` / `dispatch`。
- **manager → report**：`fixed` 后出单条报告；收尾 `--all` 出修复台账。
- **manager → code-factory**：派工，不代做。
- **check → manager**：交候选；manager 查重后才派。
- **code-factory → 任何人**：不回调。干完只交证据，由 manager 记账。
- **禁止**：manager 调 check 做验证（那是 gate + verifier 的职责）；check 直接改代码；code-factory 反过来触发 check。

## 6. 硬规则

1. **不执行。** manager 的运行记录里不应出现「我改了什么文件」。出现即越界。
2. **一次只派一件事。** 一次给一个 skill 派 3 件 = 三件都做不深。
3. **没有验收判据不派。** 「优化一下」不是派工单。
4. **没有证据不 `fixed`。** 脚本强制；绕过去等于把假绿写进台账。
5. **台账只追加。** 记错了用 `update` 加一条说明，不改历史。
6. **每轮必须有 run。** 先 `run-start`，最后 `run-end`；没有 run 的派工单不合法（`dispatch` 会拒绝）。
7. **空轮也要留痕。** 没有新问题时 `run-end --outcome no-action --note "扫描 0 候选"`，不许悄悄结束。
8. **fixed 之后出报告。** 调 `code-factory-report --issue <id> --dir <project>` 写 `.dsh/reports/<id>.md`；没有报告文件的 fixed 会被 `audit` 提醒。
9. **不替 skill 做技术决策。** 「用 lint 还是类型」是 code-factory 的判断题，manager 只问「谁来做」。

## 7. references

| 文件 | 内容 | 什么时候读 |
|---|---|---|
| `references/routing.md` | 信号 → 归属 对照表、升级到人的条件 | 每次要派活/判归属时 |
| `references/issue-ledger.md` | 台账字段、指纹规则、状态迁移细则、证据规范 | 第一次记账 / 状态推不动时 |
| `references/concurrency.md` | 并发冲突矩阵、锁语义、过期重验、接管与恢复 | 多任务同时跑 / 状态被抢时 |
| `references/observability.md` | 状态投影的三数据源、一屏视图、watch/JSON、为什么不做百分比 | 想「一眼看到在干什么」时 |

## 8. 不做清单

- ❌ 不写代码、不改模板、不加检查、不跑门禁。
- ❌ 不调 `code-factory-check` 做验证（验证是 gate + verifier 的活）。
- ❌ 不维护第二份家族注册表（注册表在 `code-factory/references/family-index.md`，本 skill 只读）。
- ❌ 不做项目管理（排期/工时/OKR）；它只管「问题 → 谁 → 状态 → 证据」这一条线。
- ❌ 不自动创建 skill；新增 skill 走 `code-factory/references/subskills.md` 的流程。
