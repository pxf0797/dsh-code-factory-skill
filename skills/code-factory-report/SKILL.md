---
name: code-factory-report
description: "问题解决后把台账与运行记录整理成标准问题报告和修复台账表（问题/状态/证据/验证），供 manager 交付与复盘；只整理事实，不判断能否交付。触发：写问题报告、整理证据、修复台账、问题清单、交付报告、fix report、problem report。不用于：修代码、派工、改台账、替人做验收结论。"
user-invocable: true
---

# Code Factory Report · 问题报告与修复台账

> 一句话：**把「已发生的事实」整理成标准报告，不新增判断。**
> 它只读台账、运行记录、门禁报告；产出两类 Markdown：单条问题报告、全部已关闭问题的修复台账。

## 0. 两种产物

### A. 单条问题报告（`--issue <id>`）

```markdown
# 问题报告 iss-20261213-001
| 项 | 值 |        # 问题 / 类别 / 状态 / 严重度 / 归属 / 落地检查 / 位置 / 代码版本 / 关闭时间
## 证据
- 台账证据：gate --full → X1 fail；删除后 pass
- 运行记录（demo-verify，level 4）：grep ... （src/index.ts:16）
## 验证
- 门禁：pass_with_skips（L1, L2 未执行）
- 当前 HEAD：abc1234（记录时 abc1234，一致）
```

### B. 修复台账（`--all`）

```markdown
# 修复台账
| id | 问题 | 状态 | 严重度 | 落地检查 | 证据 |
|---|---|---|---|---|---|
| iss-…-001 | 代码里遗留 TODO | fixed | major | extraChecks[name=no-todo] | gate --full → X1 fail；删除后 pass |
| iss-…-002 | 缺指标 | fixed | minor | - | **缺失** |
```

`fixed` 没有证据的条目必须显示 **缺失**，不许隐去。

## 1. 数据来源（只读）

| 来源 | 取什么 |
|---|---|
| `~/.dsh/family/issues.jsonl`（`$DSH_FAMILY_LEDGER`） | 问题、状态、归属、`enforcedBy`、`evidence`、`snapshot` |
| `<project>/.dsh/factory/*.jsonl` | 同 `where` 的 finding（含 level），作为运行记录证据 |
| `<project>/gate-report.json` | 最近门禁状态与未执行层 |
| `git -C <scope> rev-parse --short HEAD` | 当前版本，用于判断证据是否过期 |

## 2. 命令

```bash
R=~/.dsh/skills/code-factory-report/scripts

node $R/report.mjs --issue iss-20261213-001 --dir <project>   # 写 <project>/.dsh/reports/<id>.md
node $R/report.mjs --all --dir <project>                    # 写 <project>/.dsh/reports/修复台账.md
node $R/report.mjs --all --out 修复台账.md                   # 指定路径
node $R/report.mjs --all --strict                            # 有缺失证据就 exit 1
node $R/report.mjs --all --json                              # 结构化
```

## 3. 证据规则

- 只照抄台账里的 `evidence`（指针），**不替它补**；没有就写「缺失」。
- 运行记录证据按 `where` 匹配，标明来自哪个 run 与 level。
- 门禁行必须写出未执行层（skip），不许只写「通过」。
- `snapshot` 与当前 HEAD 不一致 → 标「已变化 → 需重验」，不自行判失效。

## 4. 与 manager 的衔接

```
代码修好 → manager update fixed（带 evidence）
              │
              ▼
      code-factory-report --issue <id>  →  <project>/.dsh/reports/<id>.md
              │
              ▼
   manager 收尾：report --all → 修复台账（贴进交付/周报）
```

- report **不调 manager**、不写台账；manager 负责调用它并把输出贴出去。
- `fixed` 之后没有报告文件 → manager 的 `audit` 会提醒（`fixed-without-report`）。

## 4.5 输出位置

- 给了 `--dir` 就一定有文件：`--issue` → `.dsh/reports/<id>.md`；`--all` → `.dsh/reports/修复台账.md`。
- `--out <file>` 覆盖默认路径；都没有时打到 stdout。

## 5. 硬规则

1. **只整理事实**：不写「验证通过」这类结论；门禁状态原样抄。
2. **不补证据**：缺失就写缺失，`--strict` 时 exit 1。
3. **不写台账**：只读。
4. **不过期推断**：HEAD 不一致只标记，是否重验由人/verifier 决定。

## 6. references

| 文件 | 内容 | 什么时候读 |
|---|---|---|
| `references/report-format.md` | 两种产物的字段来源、缺失判定、与台账字段的映射 | 第一次生成 / 报告被质疑时 |

## 7. 不做清单

- ❌ 不做修复、不派工、不改台账。
- ❌ 不替人下验收结论（那是 verifier + 人）。
- ❌ 不生成周报/OKR 之类的管理文档。
