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

## 运行记录（`.dsh/factory/<runId>.json`）

阶段 3–6 每次跑都写这个文件，用于**断点续跑**与止损判定（`attempts` 是止损条件的数据来源）。

```json
{
  "runId": "20261213-2130-billing",
  "template": "service-basic",
  "stage": 4,
  "attempts": 2,
  "lastGreen": { "stage": 3, "at": "2026-12-13T21:30:11+08:00" },
  "gate": { "status": "pass_with_skips", "report": "gate-report.json" },
  "notes": "阶段 4 第一次红：src/index.ts 端口校验缺失"
}
```

规则：

- 重跑从「最后一个 `lastGreen.stage`」继续；阶段 1–2 不重跑（需求与判定已经确认过）。
- `attempts` 每跑一次阶段 5 +1；到 `stopConditions.maxGateRounds` 即止损，转人工。
- `runId` 由 `<YYYYMMDD-HHmm>-<serviceName>` 组成，一个目标目录一个 runId；换目标目录 = 新 runId。
- 这个文件属于目标项目，跟着项目走（要进 `.gitignore` 还是提交由团队决定；默认建议提交，便于复盘）。
