# 反模式与止损

## 三个致命（会让你以为工厂在跑，其实没有门禁）

### A1 假绿

- **信号**：`gate-report.json` 里 skip 很多，但交付文案写「全部通过」；或 `gate.mjs` 在工具缺失时打 pass。
- **为什么致命**：它把「没检查」伪装成「检查过」，比没有门禁更危险。
- **处置**：三态纪律（pass/fail/skip）+ 有 skip 时顶层 `pass_with_skips` + 交付必须复述未执行项。
- **自检**：`grep -c '"status": "skip"' gate-report.json` 与交付文案里的「未执行」条数是否一致。

### A2 契约漂移

- **信号**：改了模板/产物，`factory.json` 没改，`verify-artifact.mjs` 永远通过。
- **为什么致命**：契约失效后，L5 变成装饰，只剩 L3 单测在拦（而单测可能也是 agent 写的）。
- **处置**：契约与模板同 PR；`selftest.mjs` 里有一条「删掉导出必须红」，跑它就能发现契约是否还有效。
- **自检**：`node scripts/selftest.mjs`，第 4 项失败即契约已失效。

### A3 无判定源的自动化

- **信号**：触发了、跑得欢、PR 全是「almost right」；门禁全绿但 review 意见一堆。
- **为什么致命**：这是把「写代码」的瓶颈换成「审代码」的瓶颈，产能并没有提高。
- **处置**：停止接触发器，先补契约、holdout 或 rubric；把「新发现的问题」写进 `correction-map.md` 再谈自动化。

## 五个常见（成本可控，但会拖死人）

| # | 反模式 | 信号 | 处置 |
|---|---|---|---|
| B1 | 模板即架构 | 20 个文件进模板，产出 90% 没被改过（`git status` 无业务 diff） | 删模板，只留最少骨架；`unmodifiedFileRatio > 0.3` 即触发 |
| B2 | agent 自写测试作弊 | 测试断言恒真（`assert.ok(true)`）、或测试与实现同 PR 由同一 agent 写 | 测试文件路径写进 `requiredArtifacts`；关键断言由契约规定 |
| B3 | verifier 前置 | 门禁没绿就派 agent review | 顺序硬约束：L0–L5 全非 fail 才进 L6 |
| B4 | SKILL.md 膨胀 | 正文 >200 行；细节堆在正文里 | 细节下沉 references，正文只留判定与顺序 |
| B5 | 跨栈通用 | 一个模板同时吃 Node/Python/Go，变量爆炸 | 一版只支持一个栈；新栈 = 新模板 + 新 catalog 行 |
| B6 | 橡皮图章 L6 | verifier 没跑任何命令就给了 pass；或 findings 全是「建议」没有一条带输出 | 只接受「命令 + 实际输出」的 finding；没跑过的进「未验证清单」，不算 blocker |

## 止损条件（命中即停，不要「再试一次看看」）

| 条件 | 信号 | 动作 |
|---|---|---|
| 阶段 4→5 循环 ≥3 次仍红 | `factory/runId.json` 的 attempts ≥3 | 转人工，不再自动重试 |
| 30 天内同模板使用 <2 次 | 使用日志 | 不配当工厂，删掉，回到 copy-paste |
| `requiredArtifacts` 连续 2 次与实际产物不一致 | `verify-artifact` 时红时绿 | 先修契约，再跑 |
| 需求确认连续 2 次被打回 | `factory-spec.md` 变更记录 | 需求未稳定，停（「先别盖工厂」） |
| 产物 >30% 文件从未修改 | `git status --porcelain` 后人工判断 | 模板过度，删模板 |
| verifier 连续 2 次 fail 且 issues 均为架构选型 | verifier 输出 | 工厂不适用该类项目，拆 |

## 反向信号（说明工厂在工作，别误判为问题）

- 门禁经常红但修得快 → 正常，回圈短。
- `correction-map.md` 行数在涨、模板行数没涨 → 正是要的状态。
- 有人开始抱怨「这个检查挡住我了」→ 检查开始有约束力了，接着看是规则太粗还是确实该改。
