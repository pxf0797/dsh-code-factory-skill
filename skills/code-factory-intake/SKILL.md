---
name: code-factory-intake
description: "把一句问题、一条体检候选或一个 finding 规范成标准问题卡（class/严重度/位置/证据级/复现），让 code-factory-manager 能直接派工；只识别与格式化，不判断真假、不修复。触发：把问题整理成标准格式、登记问题、这段报错算什么问题、转成问题卡、问题标准化、intake、problem card。不用于：修代码、派工、跑门禁、写台账。"
user-invocable: true
---

# Code Factory Intake · 问题标准化

> 一句话：**把「一句话问题」变成 manager 能直接派的标准卡。**
> 它只做识别与补全：不判断真假、不写台账、不修代码。判断真假是 check 与 gate 的事，派工是 manager 的事。

## 0. 标准问题卡（唯一输出格式）

```json
{
  "standard": "code-factory/problem/v1",
  "class": "代码里遗留-todo",
  "title": "代码里遗留 TODO",
  "scope": "project:/abs/path 或 family",
  "severity": "major",
  "where": "src/index.ts:16",
  "evidence": "grep -n TODO src → 16:// TODO...",
  "level": 4,
  "repro": "",
  "acceptanceHint": "",
  "owner": "code-factory",
  "checks": { "coveredBy": null, "knownGap": false, "duplicateOf": null },
  "fingerprint": "66c3dae3892d"
}
```

| 字段 | 规则 |
|---|---|
| `class` | kebab-case，**用错误类型命名**，不用行号；它是去重指纹的来源 |
| `severity` | `blocker` / `major` / `minor`；`blocker` 必须 `level ≥ 4` |
| `evidence` | 只收指针：`命令 → 输出`、commit、PR、`file:line`；散文会被拒绝 |
| `level` | 1–5（同 L6）：1 我读了觉得有问题；4 真跑过；5 在运行的应用里复现 |
| `where` | `file:line` 或 `src/**`；没有就留空，别编 |
| `checks` | 只读探测结果：已被某检查覆盖 / 纠正表有缺口 / 台账已有同类 |

## 1. 三道校验（不合格直接 exit 2）

1. **必填**：`problem`（或 `title`）+ `class` + `evidence`；
2. **证据**：长度 <8 或明显是散文 → 拒绝，并说明「只收指针」；
3. **级别**：`blocker` 且 `level <4` → 拒绝（没真跑过的观察不能拦交付）。

## 2. 只读探测（不写任何东西）

| 探测 | 来源 | 用途 |
|---|---|---|
| `coveredBy` | 项目 `factory.json` 的 `extraChecks`、纠正表已物化行 | 已覆盖 → 先查「为什么没拦住」，别重复建 |
| `knownGap` | 纠正表 `enforcedBy` 为空/待接入的行 | 已知缺口 → 直接补检查，不用重新分类 |
| `duplicateOf` | `~/.dsh/family/issues.jsonl`（同指纹） | 已有同类 → 不新建，改用 `update` |

## 3. 命令

```bash
I=~/.dsh/skills/code-factory-intake/scripts

node $I/intake.mjs --problem "代码里遗留 TODO" \
  --where "src/index.ts:16" --evidence "grep -n TODO src → 16:// TODO..." \
  --severity major --level 4
node $I/intake.mjs ... --json            # 标准卡（喂给 manager）
node $I/intake.mjs --class no-todo --problem "no-todo 检查漏了" --evidence "cmd → out"
```

## 4. 与 manager 的衔接（单向）

```
raw problem / scan 候选 / finding
        │
        ▼
code-factory-intake  ──标准卡(JSON)──►  code-factory-manager
                                          ├─ checks.duplicateOf → 不新建，update
                                          ├─ checks.coveredBy  → 派工先查「为何没拦住」
                                          └─ 否则 add + dispatch
```

intake **不调 manager**、不写台账；manager 读它的 JSON 后自行 `add`/`dispatch`。

## 5. 硬规则

1. **只识别，不判断真假**：能不能复现是 check/gate/finding 的事。
2. **不写任何文件**：输出只在 stdout。
3. **不修**：产出的是问题卡，不是修复方案。
4. **`level` 要诚实**：没有真跑过就写 3，不许为了能标 blocker 而写 4。

## 6. references

| 文件 | 内容 | 什么时候读 |
|---|---|---|
| `references/standard-format.md` | 字段细则、命名规则、好/坏示例、与台账字段的对应 | 第一次用 / 卡片被 manager 退回时 |

## 7. 不做清单

- ❌ 不写台账、不派工（manager 的活）。
- ❌ 不跑门禁、不做代码评审（gate / verifier 的活）。
- ❌ 不判断「这是不是真问题」——只保证格式正确、字段可追溯。
