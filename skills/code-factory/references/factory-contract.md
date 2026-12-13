# 产物契约（factory.json）

> 契约回答一个问题：**这个产物「做完了」是什么意思？**
> 它必须是布尔判定，不能是「看起来差不多」。

## 位置

- 目标项目根目录的 `factory.json`（由 `scaffold.mjs` 从模板生成）。
- `gate.mjs --full` 会自动发现它并跑 L5；也可用 `--factory <path>` 指定。

## 字段

```json
{
  "template": "service-basic",
  "stack": "node-ts",
  "vars": { "serviceName": "billing" },
  "requiredArtifacts": [
    { "path": "package.json",        "mustContain": ["\"name\": \"billing\""] },
    { "path": "src/index.ts",        "mustExport":  ["start", "SERVICE_NAME"] },
    { "path": "test/index.test.ts",  "mustContain": ["node:test"] },
    { "path": "AGENTS.md",           "mustContain": ["## 运行"] }
  ],
  "gates": { "syntax": true, "type": true, "lint": true, "test": true, "build": true, "contract": true },
  "stopConditions": { "maxGateRounds": 3, "unmodifiedFileRatio": 0.3 }
}
```

| 字段 | 必填 | 语义 |
|---|---|---|
| `template` / `stack` | 建议 | 溯源用；`stack` 影响 `gate.mjs` 选命令 |
| `vars` | 否 | 渲染时用过的变量，留档便于复跑 |
| `requiredArtifacts[]` | **是**（非空） | 每条契约；空数组会被 `verify-artifact.mjs` 拒绝（exit 2） |
| `requiredArtifacts[].path` | 是 | 相对路径，支持 `*` / `**` 通配 |
| `requiredArtifacts[].mustExist` | 否 | 默认 `true`；写 `false` 表示「这个文件不该出现」 |
| `requiredArtifacts[].mustExport` | 否 | 字符串或数组；检查 `export function/const/class name`、`export { name }`、`exports.name =` |
| `requiredArtifacts[].mustContain` | 否 | 字符串或数组；子串必须出现（区分大小写） |
| `requiredArtifacts[].mustNotContain` | 否 | 子串不得出现（用于禁掉 `@ts-ignore`、`TODO:` 等） |
| `gates` | 否 | 哪些层启用；缺省全开 |
| `stopConditions` | 否 | 止损阈值，供 SKILL.md 的阶段 4/5 判读 |

## extraChecks（自定义硬性检查）

除了内置 L0–L5，契约还能声明项目自己的检查。加一条 = 加一个对象，不需要改 skill 代码。

```json
"extraChecks": [
  { "name": "no-console", "cmd": "node", "args": ["scripts/check-no-console.mjs"], "when": "always" },
  { "name": "bundle-size", "cmd": "node", "args": ["scripts/check-size.mjs", "--max", "200kb"], "when": "full" }
]
```

| 字段 | 必填 | 语义 |
|---|---|---|
| `name` | 是 | 报告里的层名（`X1`、`X2` 由位置自动编号） |
| `cmd` | 是 | 可执行命令；找不到时记 **skip + 「未执行」**（不是 pass） |
| `args` | 否 | 字符串数组 |
| `when` | 否 | `always`（fast 也跑）或 `full`（默认） |

判定：**exit 0 = pass，非 0 = fail**。查看全部检查：`node scripts/gate.mjs --list-checks`。

加检查的纪律（三问、证明会红、退役）见 `extending.md`。

## 规则（违反即视为契约腐坏）

1. **改模板必须同 PR 改 `factory.json`**：新增文件 +1 条；改名同时改路径；删文件同时删条目。
2. **不得用 `mustContain` 校验业务语义**（例如「这个函数返回 200」）。语义归 L3 测试与 L6 verifier。
3. **不得把 agent 写的测试当契约来源**：契约由模板维护者定，不由 agent 定。否则 agent 会写出「断言自己实现」的测试。
4. **契约数量控制在 4–8 条**：多了没人维护，少了等于没契约。

## 示例：一次真实的契约腐坏

```
改模板：src/index.ts 的 start 改名 bootstrap
未改契约：mustExport: ["start"]
结果：gate L5 红 → 但有人把 mustExport 改成 ["bootstrap"] 并删掉旧导出
正确做法：保留 start 作为公开导出（向后兼容），或同时改模板 + 契约 + 调用方，并在 PR 说明破坏性变更
```

## verify-artifact.mjs 的输出

```json
{
  "status": "pass|fail",
  "checked": [{ "path": "src/index.ts", "found": 1, "rules": ["export:start"], "ok": true }],
  "issues": [{ "path": "src/index.ts", "rule": "export:start", "problem": "未找到导出 start" }]
}
```

写入 `contract-report.json`；`gate.mjs` 读退出码，不读文本。

## 运行记录（`.dsh/factory/<runId>.jsonl`）

阶段 3–6 的事件都写进这个文件：**追加式 JSONL**，一行一个事件，只追加不修改。用 `record.mjs` 写，不要手改。

| kind | 记什么 | 谁写 |
|---|---|---|
| `meta` | runId / template / dir | `record.mjs init` |
| `stage` | 阶段号 + `gate-report.json` 的状态与各层摘要（含 skip 原因） | `record.mjs stage` |
| `decision` | 阶段 / 决策 / 理由 / 证据指针 / 结果 | `record.mjs decision` |
| `finding` | 严重度 / 位置 / 问题 / 改法 / 证据 / 证据级 1–5 | `record.mjs finding` |
| `verdict` | reviewer / pass·pass_with_issues·fail / blocker·major·minor 数 | `record.mjs verdict` |

```jsonl
{"ts":"2026-12-13T13:39:13Z","kind":"meta","runId":"20261213-2240-ledger","template":"service-basic","dir":"/abs/path"}
{"ts":"...","kind":"stage","stage":5,"status":"pass_with_skips","summary":{"pass":4,"fail":0,"skip":2},"layers":[...]}
{"ts":"...","kind":"finding","severity":"major","where":"src/index.ts:42","problem":"port=0 未被拒绝","fix":"...","evidence":"node -e ... → 返回对象","level":4}
```

规则：

- **追加式**：记错了不删，追加一条 supersede；历史要留。
- `finding.severity = blocker` 必须 `level >= 4`，否则 `record.mjs` 直接拒绝（exit 2）。
- `evidence` 只收指针：commit / PR / `file:line` / 命令+输出一行。
- 重跑从最后一个 `stage.status` 非 fail 的阶段继续；阶段 1–2 不重跑。
- `attempts`（止损用）取自 `stage` 行里阶段 5 的出现次数。
- `runId` 由 `record.mjs init` 生成；当前 run 记在 `.dsh/factory/current`，后续命令不必重复传。
- 交付时 `record.mjs show --md` 导出 Markdown，贴进 PR 或交付说明。

字段语义与反模式见 `evidence-record.md`。
