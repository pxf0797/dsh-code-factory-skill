---
name: code-factory
description: "把「一次性搭架子」变成可重跑、可止损的代码工厂：判定契约 → 模板渲染 → 六阶段 → 分层门禁 → 交付。触发：建代码工厂、工厂模板、脚手架工厂、标准化新建服务、批量造同类项目、把规范固化成模板、code factory、software factory、scaffold factory、factory template。不用于：一次性脚本、纯 UI 调整、没有既有规范的新项目、需求未稳定、只是代码评审。"
user-invocable: true
---

# Code Factory · 代码工厂

> 一句话：**工厂 = 判定契约 + 门禁 + 触发；模板只是素材。**
> 判据：能不能写进 `exit code` —— 能，就进脚本；要「看情况」，才留在本 skill 的流程里。

## 60 秒路径

1. **先判该不该开工厂**：4 条判据满足 ≥3 条才继续，否则拒绝并给替代方案。
2. **写契约**：`factory.json` 的 `requiredArtifacts`（4–8 条）——「做完」是什么意思。
3. **渲染骨架**：`scaffold.mjs`（唯一写入口，拒绝半成品）。
4. **实现 + 短回圈**：每完成一个能力跑 `gate.mjs --fast`。
5. **全量门禁**：`gate.mjs --full`；红了就修代码，不放宽契约。
6. **全绿后才派 verifier**：L6 只做质量判定，不替代门禁。

## 0. 该不该开工厂（4 条判据，≥3 条才继续）

| # | 判据 | 怎么验 |
|---|---|---|
| J1 | 有**既有规范**可抄（目录/错误码/日志/配置/测试风格） | 能指出 ≥2 个现成服务作为样本 |
| J2 | 同类项目做过 **≥2 次**，第 3 次还在抄同一批文件 | 能列出上次手工复制的文件清单 |
| J3 | 用户诉求是「批量/标准化/固化成模板」 | 原话里有「每次都一样/统一/批量」 |
| J4 | 需要**门禁**把质量压到可执行层 | 存在能写成断言的质量要求 |

**不触发**（判据不足时，不要硬套流程）：

- 一次性脚本 / 单文件工具 → 直接写。
- 纯 UI 调整 / 单点 bug → 直接改（可参考 `design-before-code`）。
- **没有既有规范的新项目** → 模板会退化成个人偏好，第 2 个项目就被推翻。
- **需求还没稳定** → 阶段 2 被打回 2 次就停（这就是「先别盖工厂」）。
- 只是代码评审 → 那是 review 的职责，不是工厂。

**怎么被唤起**：DSH 里只有三条路——模型读 `description` 自己加载（概率性）、用户敲 `/code-factory`（确定）、插件事件（要额外组件）。想提高自动触发率只能改 `description`（用用户原话做触发词 + 写清「不用于」）；抽测方法见 `references/triggers.md`。

## 1. 六阶段

| # | 阶段 | 输入 | 动作 | 产物 | 门禁（不过就停） |
|---|---|---|---|---|---|
| 1 | 触发判定 | 请求 + 既有样本 | 跑上面 4 条判据 | 判定结论（不落盘） | **满足 <3 条 → 终止**，给替代方案 |
| 2 | 需求稳定化 | 判据通过 + 领域术语 | 概念映射；列「必须与既有服务一致的 5 项」（命名/错误码/日志/配置/测试风格） | `factory-spec.md` | 未确认项影响契约 → 停，问人 |
| 3 | 契约与骨架 | `factory-spec.md` | 写/改 `factory.json` → `scaffold.mjs` | 目录树 + `factory.json` | 渲染 exit 0 且**无残留 `{{`**；结构检查（文件存在、无冲突）。**此处不跑终态契约**（骨架还没导出/段落） |
| 4 | 实现循环 | 骨架 + 需求 | 逐能力实现；每个能力跑一次 `gate.mjs --fast` | 代码 + `gate-report.json` | 同一文件连续 2 次红 → 回阶段 2 复查契约 |
| 5 | 全量门禁 | 完整改动 | `gate.mjs --full` | `gate-report.json`（full） | 任一非 skip 项红 → 不交付；skip 必须在交付文案写「未执行」 |
| 6 | 判定与归档 | 全绿报告 | 换一个 agent 跑 verifier（rubric）；按 L6 纪律只报不修 → 交付 | 交付物 + 运行记录 | verifier `fail` → 回阶段 4 并附 issues 原文；`pass_with_issues` 的 blocker 单列。**绿门禁 ≠ 可交付**，还差一次真实入口的证明 |

复跑：阶段 3–6 的事件写 `.dsh/factory/<runId>.jsonl`（`record.mjs` 追加，见 §5.6）。重跑从最后一个绿阶段继续，不重跑阶段 1–2。

## 2. 命令速查

```bash
S=~/.dsh/skills/code-factory/scripts

# 生成骨架（唯一写入口；目标非空会拒绝，加 --force 才覆盖）
node $S/scaffold.mjs --template service-basic --out ../billing --var serviceName=billing

# 门禁：--fast = 语法/类型/lint/单测；--full = + 构建 + 契约
node $S/gate.mjs --fast
node $S/gate.mjs --full --dir . --json gate-report.json   # 并发用 --run-id；明细 --verbose

# 只跑契约
node $S/verify-artifact.mjs --dir . --factory factory.json

# 看当前所有检查（内置 L0–L6 + 契约里的 extraChecks）
node $S/gate.mjs --list-checks

# 记录验证证据与问题（追加式），交付时导出 Markdown
node $S/record.mjs init --dir . --template service-basic
node $S/record.mjs stage --dir . --stage 5
node $S/record.mjs show --dir . --md

# 自检这套工厂自己还能不能跑（改脚本后必跑）
node $S/selftest.mjs
```

## 3. 门禁 L0–L6（摘要，细则见 references/gate-matrix.md）

| 层 | 谁跑 | 判据 | 缺工具 |
|---|---|---|---|
| L0 语法 | `gate.mjs` | `node --check src/**` 全 0 | 无 `src/` → skip |
| L1 类型 | `gate.mjs` | `tsc --noEmit` = 0 | skip + 「未执行」 |
| L2 lint | `gate.mjs` | `eslint .` = 0 | skip + 「未执行」 |
| L3 单测 | `gate.mjs` | 0 failed；**无测试文件 = fail** | 不降级 |
| L4 构建 | `gate.mjs` | `npm run build` = 0 | 无脚本 → skip |
| L5 契约 | `verify-artifact.mjs` | 0 missing / 0 违规 | 有 `factory.json` 时不可 skip |
| L6 质量 | 子 agent | rubric 无 blocker | 不能派 → 人工确认并写明 |
| X1…Xn 自定义 | `gate.mjs` | `factory.json` 的 `extraChecks`：exit 0 = pass | 命令不存在 → skip + 「未执行」 |

**合成规则**：任一 fail → `fail`（退出码 1）；有 skip → `pass_with_skips`；全 pass → `pass`。

## 4. 止损（命中即停）

- 阶段 4→5 循环 ≥3 次仍红 → 转人工。
- 同一模板 30 天用 <2 次 → 删掉，不配当工厂。
- `requiredArtifacts` 连续 2 次与实际产物不一致 → 契约腐坏，先修契约。
- 产物 >30% 文件从未修改 → 模板过度，删模板。
- 需求确认连续 2 次被打回 → 停（需求未稳定）。
- verifier 连续 2 次 fail 且都是架构选型 → 工厂不适用，拆。

## 5. 硬规则（不可违反）

1. **本 skill 不负责触发。** skill 没有事件订阅面；定时/PR/issue 触发只能靠 `schedule_create` 投递 prompt、`gh` 轮询脚本或插件。正文与交付里**不许承诺**「每次 commit 自动跑」。
2. **skill 目录只读。** 产物、`gate-report.json`、`factory.json`、`.dsh/factory/` 一律写在目标项目里，不许写进 skill 目录。
3. **没有 `factory.json` 时，L5 只能 skip。** 不许在交付里声称「契约通过」。
4. **改模板必须同 PR 改 `factory.json`。** 否则契约漂移，L5 变成装饰。
5. **不许把 skip 写成 pass。** 没跑就是没跑；交付文案必须复述未执行项。
6. **verifier 只在门禁全非 fail 后跑。** 顺序反了就是花钱买 lint 能查的问题。
7. **写者不自审。** 改过这批代码的 agent 没有核准权；L6 必须换 agent，且它只报不修。
8. **finding 必须有 run 证据。** 没跑过的观察只能进「未验证清单」，不能当 blocker；证据确信度低于第 4 级（真跑了）不许拦交付。
9. **新检查先证明会红。** 没在真实历史错误上演示过「它会红」的检查不许进 gate；退役一条也要在 `correction-map.md` 留「已退役 + 日期 + 原因」。

## 5.5 扩展：加检查、加子 skill

**加硬性检查**（一次一条，先证明会红）：

1. 同一错误 ≥2 次才物化；能写成类型 / lint / 测试就不写自定义检查。
2. 首选 `factory.json` 的 `extraChecks`（exit 0 = pass，非 0 = fail，`when: always|full`）——不动 skill 代码。
3. 用一条历史错误复现「它会红」，commit 记进 `correction-map.md` 的 `provenBy`。
4. 核对：`node $S/gate.mjs --list-checks` 能看到它。详见 `references/extending.md`。

**加子 skill**（三条同时成立才拆：触发不同 / 可独立使用 / 正文 >1 页）：

- 命名 `code-factory-<stack>` 或 `verify-<app>`；`description` ≤500 字符，触发词不与家族成员重复。
- 不复制 gate / 契约逻辑：用绝对路径引用父 skill 的脚本。
- 必须更新 `references/family-index.md`；带脚本的子 skill 自带 selftest。
- 家族 ≤5 个；仓库形态已定为一个仓库 `skills/<name>/` 平铺，新 skill 从 `skills/_skeleton` 复制。详见 `references/subskills.md`。

## 5.6 记录证据与问题

验证之后只留两样东西：**证据**（指针）与**问题**（finding）。都写进目标项目的 `.dsh/factory/<runId>.jsonl`，追加式，不手改。

```bash
S=~/.dsh/skills/code-factory/scripts
node $S/record.mjs init    --dir . --template service-basic
node $S/record.mjs stage   --dir . --stage 5          # 自动读 gate-report.json
node $S/record.mjs decision --dir . --phase implement --decision "..." --evidence "commit 3a9f1c2" --result "tests green"
node $S/record.mjs finding --dir . --severity major --where "src/index.ts:42" --problem "..." --evidence "cmd → 输出" --level 4
node $S/record.mjs verdict --dir . --reviewer <agent> --verdict pass_with_issues --major 1
node $S/record.mjs show --dir . --md                   # 贴进 PR / 交付说明
```

- `evidence` 只收指针（commit / PR / `file:line` / 命令+输出），禁止散文。
- `blocker` 必须 `--level >= 4`（真跑过），否则脚本直接拒绝。
- 交付时：有 blocker 不交付；有 skip 必须逐条复述「未执行」。详见 `references/evidence-record.md`。

## 6. references（按需读，不要一次全读）

| 文件 | 内容 | 什么时候读 |
|---|---|---|
| `references/gate-matrix.md` | L0–L6 完整矩阵、本机实测、缺工具措辞 | 第一次跑门禁 / 换机器时 |
| `references/factory-contract.md` | `factory.json` 字段、规则、腐坏示例 | 写或改契约时 |
| `references/correction-map.md` | 纠正→检查映射表（模板；复制到项目 `.dsh/factory/`） | 每次人工纠正之后 |
| `references/anti-patterns.md` | 3 致命 + 6 常见 + 止损信号 | 阶段 1 判定、阶段 5 复盘 |
| `references/template-catalog.md` | 模板清单、新增模板 4 步、模板禁入项 | 选模板 / 加模板时 |
| `references/extending.md` | 加硬性检查的三问五步、extraChecks 字段、退役规则 | 每次要给 gate 加一条检查时 |
| `references/subskills.md` | 子 skill 拆分判据、命名、注册表、仓库形态、废弃 | 想新开一个 skill 时 |
| `references/family-index.md` | 家族注册表（code-factory / check / manager） | 增删任何 skill 时 |
| `references/triggers.md` | 三条触发路径、信号表、description 写法、抽测方法 | 发现「该加载却没加载」时 |
| `references/evidence-record.md` | gate/契约/运行记录三者的分工、字段规则、交付用法 | 每次验证结束、要交付时 |

## 7. 不做清单（scope out）

- ❌ 不替代 `orch`：不拆 DAG、不调度多 agent 波次（需要时显式 `/orch`）。
- ❌ 不写 CI 配置、不保证 GitHub Actions 能跑 dsh（未确认）。
- ❌ 不做 code review、不自动做 PR 写操作。
- ❌ 不做通用跨栈脚手架：一版一个栈。
- ❌ 不做部署、数据库迁移、UI 设计系统。
- ❌ 不做「自动修复」：门禁红了只报告 + 给最小修复建议，不改用户业务代码。
- ❌ 不做长驻守护、不做模板市场分发。

## 8. 与现有 skill 的关系

- `code-factory-check`：只读体检，发现新问题类后经 manager 派回本 skill；**本 skill 不反向调用它**。
- `code-factory-manager`：派工与台账；本 skill 只交证据（`enforcedBy` + 命令输出），由它记账。
- `code-factory-intake` / `code-factory-report`：进单标准化、修完出报告；本 skill 只产出事实。
- `orch` 并行任务收尾跑 `gate --fast`；`design-before-code` 提供阶段 2 的概念映射。
- `agent-verify`：L6 的 rubric 与断言写法可复用其思路；本 skill 不复制它的脚本。

## 9. 安装与位置

本 skill 与后续子 skill 统一放在一个仓库里（`dsh-code-factory-skill/skills/<name>/`），安装方式是**符号链接**：

```bash
git clone https://github.com/pxf0797/dsh-code-factory-skill.git
cd dsh-code-factory-skill && ./tools/install.sh    # ~/.dsh/skills/<name> -> <repo>/skills/<name>
ls -la ~/.dsh/skills/                                # code-factory 是指向仓库的符号链接
```

- 改仓库里的文件，DSH 立即看到（符号链接），不需要复制或重启。
- 项目级覆盖仍在：`<project>/.dsh/skills/code-factory`（rank 100 优先于全局）。
- 新子 skill 用 `skills/_skeleton` 复制，`_` 前缀目录不会被安装。

- 带 `scripts/` / `templates/` 的 skill **不能用 `create_skill` 建**（它只写一个 `SKILL.md`，frontmatter 只有 name+description）。本目录是手工创建的。
- **不要**把这个 skill 打包装进 `app.asar`（bundled，rank 600）：asar 内的文件 `cp`/`node` 读不了，渲染脚本会断。
- 回滚：删符号链接 `rm ~/.dsh/skills/code-factory`（只删链接，仓库不动）。无注册表、无 profile 改动、无需重启。

