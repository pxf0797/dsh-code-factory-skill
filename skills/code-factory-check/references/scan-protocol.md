# 扫描协议：四个信号源怎么读

> `scan.mjs` 只找**可能**的问题；是不是真的 class，要人/agent 复查一次。它宁可少报，也不把噪声塞进派发。

## 1. 来源一：`correction-map.md` 的缺口

读法：优先读项目本地 `<dir>/.dsh/factory/correction-map.md`（其次 `<dir>/correction-map.md`），只认「日期开头」的表格行，取 `纠正内容` 与 `enforcedBy` 两列。skill 里的那份只是模板，不参与扫描。

| enforcedBy 内容 | 判定 |
|---|---|
| 空 / `待接入…` / `缺失` / `-` | **缺口** → 候选（reason `known-unenforced`） |
| `人工` / `L4 rubric` / `L6` | 人工层 → **不**算缺口 |
| 具体检查（`extraChecks[name=x]`、`mustContain`、`L3`…） | 已物化 → 跳过 |

复查要点：这一行是不是已经过期（检查早加了但表没更新）？是的话让 manager 记一条 `skill` 类问题去修表，不要把「表旧」当「代码问题」派给 code-factory。

## 2. 来源二：运行记录里的 finding

读法：`.dsh/factory/*.jsonl` 中 `kind=finding` 且 `severity ∈ {blocker, major}`。

- 已被 `factory.json` 的 `extraChecks` 覆盖（名称互相包含）→ 过滤。
- 已经有台账项 → 显示为 `duplicate`，不路由。
- 只有 `level >= 4` 的 finding 才算证据（见 `code-factory` 的 L6 规则）；level < 4 的标 info。

复查要点：同一个根因的多条 finding 合并成一个 class；不要按 where 拆成多个。

## 3. 来源三：门禁的 skip 层（只提示）

`gate-report.json` 里 `status=skip` 的层 → info `gate-skips`。

它几乎总是**环境问题**（没装 tsc/eslint），不是新问题类。处理方式：

- 想补：派 `code-factory` 装依赖或改配置（属于派工，不是候选）。
- 不补：交付文案里复述「未执行」即可，不进入问题台账。

## 4. 来源四：最近改动但没有测试改动（只提示）

`git log --since` 里的源文件改动 vs 测试文件改动。

- 只在「改了 ≥1 个源文件且 0 个测试文件」时提示。
- 它可能只是配置/文案改动，所以**不路由**，由人判断是否值得记一条。

## 5. severity 判定

| 级别 | 判据 | 例子 |
|---|---|---|
| `blocker` | 会让「全绿」失真：假绿、跳层、契约失效 | 检查永远 pass、L5 不可 skip 却 skip 了 |
| `major` | 真实错误可复现，但没到假绿 | 边界条件未校验、错误码字面量 |
| `minor` | 风格/一致性，或只有提示价值 | 命名不统一、TODO |

复查时只允许**上调**（minor→major），下调要写原因。

## 6. 误报处理

- 候选复查后判定为「不是问题」→ 不进派发，也不要写台账（台账只记真问题）。
- 同一候选连续两轮被判「不是问题」→ 在 `correction-map.md` 对应行补 `enforcedBy: 人工`，让它以后不再被扫成缺口。
- `scan.mjs` 的输出只用于下一轮判断，不落盘成队列。

## 7. 输出字段

```json
{
  "candidates": [{ "fingerprint": "9f2a1c3d4e5f", "class": "port-zero-unchecked", "title": "port=0 未被拒绝", "severity": "major", "reason": "open-finding", "source": "run-record", "duplicate": false, "ledgerId": null }],
  "route": [{ "fingerprint": "...", "class": "...", "title": "...", "severity": "major" }],
  "deferredCount": 0,
  "info": [{ "class": "gate-skips", "title": "2 层未执行：L1, L2" }]
}
```

`route` 才是要派的；`candidates` 里 `duplicate: true` 的是在办的，`info` 只提示。
