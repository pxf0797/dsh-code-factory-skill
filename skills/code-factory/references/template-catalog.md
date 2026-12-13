# 模板目录

> 一版只支持一个栈。新增模板的成本不在写文件，而在**契约 + 门禁 + catalog 三处同步**。

## 现有模板

### `service-basic`（node-ts，零依赖最小服务）

| 项 | 值 |
|---|---|
| 适用 | Node ≥22 的单体小服务 / 内部 API / CLI 的起点；团队已有命名/错误码/日志约定 |
| 必填变量 | `serviceName`（小写、kebab 或 npm 合法包名） |
| 产出 | `package.json`、`src/index.ts`、`test/index.test.ts`、`AGENTS.md`、`factory.json` |
| 门禁 | L0 语法 + L3 单测真跑；L1/L2 装依赖后才真跑；L4 `node --check`；L5 4 条契约 |
| 不该用 | 需要框架（Express/Nest/Fastify）的项目、需要构建产物（打包/转译）的项目、多语言仓库 |
| 契约要点 | `mustExport: start, SERVICE_NAME, log, ERROR_CODES`；测试存在性；README 段落 |

生成：

```bash
node ~/.dsh/skills/code-factory/scripts/scaffold.mjs \
  --template service-basic --out ../billing-service --var serviceName=billing
```

## 新增一个模板的 4 步

1. `templates/<id>/`：放文件，用 `{{var}}` 占位；随模板附一个 `factory.json`（契约）。
2. `references/template-catalog.md`：加一行（适用 / 变量 / 产出 / 门禁 / 不该用）。
3. `factory.json` 的 `requiredArtifacts`：至少覆盖「入口文件 + 测试文件 + 说明文件」。
4. 跑 `node scripts/selftest.mjs`，并**手工加一条该模板的生成+门禁验证**（selftest 目前只覆盖 service-basic，新增模板时要么扩 selftest，要么在 PR 里贴一次性验证输出）。

## 模板里不该有的东西

| 不该有 | 原因 |
|---|---|
| 空业务目录（`controllers/`、`services/`、`models/` 全空） | 会让 agent 觉得「必须按这个结构填」，产出 90% 空文件 |
| `.env` / 密钥 / 真实域名 | 模板会进 git，一次泄漏永久泄漏 |
| CI 配置（`.github/workflows`） | 与仓库平台强绑定；且本 skill 不承诺 CI 集成 |
| 依赖锁文件（`package-lock.json`） | 由目标项目自己 `npm i` 生成，模板锁死会与目标环境冲突 |
| 超过 8 个文件 | 超出即过度脚手架；先问「这个文件第 2 个项目会不会改」 |
| 单元测试之外的测试（e2e/性能） | 跑不起来会成为永久 skip，污染门禁 |

## 模板腐烂的早期信号

- 连续 2 个项目生成后，都删掉了同一个文件 → 删掉它。
- 生成后需要手工改 3 处以上才能跑 → 变量设计错了，不是模板不够全。
- 模板里的注释开始出现「TODO: 适配 X」 → 这个模板想服务两类项目，拆开。
