# AGENTS.md · {{serviceName}}

> 这份文件是给 agent 看的「README」。它只写**可执行的命令**与**不可商量的约定**，不写抽象原则。

## 运行

```bash
node src/index.ts          # 启动（PORT 环境变量可覆盖端口）
node --test                # 跑全部测试
node --check src/index.ts  # 语法检查（build 脚本即此命令）
```

## 目录

- `src/index.ts` —— 唯一入口与对外导出（`start` / `log` / `SERVICE_NAME` / `ERROR_CODES`）
- `test/index.test.ts` —— 行为测试，命名 `*.test.ts`
- `factory.json` —— 产物契约（谁能改它：改模板的人，且必须同 PR 改 `verify-artifact` 的规则）

## 不可商量的约定

1. **错误码**只从 `ERROR_CODES` 取，业务代码里不得出现字符串字面量错误码。
2. **日志**只用 `log(event, fields)`；字段名 `ts/level/service/event` 固定，业务字段跟随事件语义。
3. **新增对外能力**必须同时：`src/index.ts` 导出 + `test/` 有对应测试 + `factory.json` 的 `requiredArtifacts` 仍成立。
4. **不引入运行时依赖**做本可以用标准库完成的事；确需引入时先在 PR 说明理由。
5. 改动超过 3 个文件时，先说明改动边界，再动手。
6. **每条新规则必须写明谁在跑它**：门禁哪一层、哪条 lint、还是人工评审。写不出执行者的规则不算数（记进 `correction-map.md` 的 `enforcedBy`）。

## 门禁（合并前必须全绿）

```bash
node <code-factory>/scripts/gate.mjs --full
```

`gate-report.json` 里出现 `fail` 不许合并；出现 `skip` 必须在 PR 描述里复述「哪些检查未执行」。
