# 归属判定与派工

> manager 的核心判断只有一个：**这件事该谁做**。归错人的成本比晚派一天高得多。

## 1. 信号 → 归属

| 信号 | 归谁 | 派工单要点 | 不要派 |
|---|---|---|---|
| 要新建工厂 / 加模板 / 把流程固化 | `code-factory` | 模板 id、变量、验收：`gate --full` 非 fail | 别写成「优化一下脚手架」 |
| 某个错误反复出现，要加一条硬检查 | `code-factory` | 错误复现方式、落层（L0–L5 / extraChecks）、验收：注入错误后检查变红 | 别指定用哪个脚本；落层由 code-factory 判 |
| 已有检查但没拦住 / 误报多 | `code-factory` | 检查 id、误报样例、验收：修后旧样例不再误报 | 别让 manager 改检查 |
| `code-factory-check` 报出的新候选（≤3 条） | `code-factory` | 一次一条；带上指纹与复现命令 | 别把 3 条塞进一张单 |
| 要验证某个产物 / 跑门禁 / 出证据 | `code-factory` | 目录、`--full`、验收：`gate-report.json` 状态 | 别让 manager 自己跑 |
| 要新增/拆分/废弃一个 skill | **人**（manager 只记录） | 记录「为什么需要」，指向 `subskills.md` 三条判据 | 别自动创建 skill |
| 用户给了一句问题/报错，没有分类 | `code-factory-intake` | 原话 + 位置 + 证据；产出标准卡 | 别让 manager 自己编 class |
| 问题已 fixed，要证据包或修复台账 | `code-factory-report` | issue id 或 --all；写到 `.dsh/reports/` | 别手写报告 |
| 家族触发词冲突、description 抢话 | **人**（manager 记一条 `skill` 类问题） | 冲突的两个 skill + 命中样例 | 别擅自改别人的 description |
| 普通业务 bug / UI 问题 / 需求没稳 | **不归本家族** | 退回原请求，说明不在职责内 | 别硬套工厂流程 |
| 台账里躺了 ≥14 天的 `blocked` | **人** | 列出等谁/等什么、已尝试路径 | 别自动重派（重派前必须换输入） |

## 2. 一次派工的五个字段（缺一不派）

```
目标：一句话，能被「是/否」判定
输入：文件路径 / commit / 报告路径（不贴正文）
验收：命令 + 期望退出码，或可判定的条件
产物：写到哪个文件/目录
不做：明确禁止顺手改的范围
```

例：

```
目标：给 service-basic 加一条「禁止 TODO」的硬检查
输入：/Users/xfpan/Documents/deepseek-harness/project/.dsh/factory 下的运行记录；模板 skills/code-factory/templates/service-basic
验收：往 src/index.ts 注入 // TODO 后 gate --full 退出码为 1；撤销后为 0
产物：目标项目 factory.json 的 extraChecks + correction-map 一行（含 provenBy）
不做：不要改模板业务代码；不要新增文件
```

## 3. 升级到人的条件（命中任一条就停）

1. 没有可判定的验收标准（说不清什么算完成）。
2. 涉及删除、发布、改公共 API、花钱。
3. 两个 skill 都能接（触发词重叠）——先由人定边界。
4. 同一 class 连续 `blocked` 2 次。
5. `code-factory-check` 的候选超过预算（>3），需要人定优先级。
6. 家族规模要超过 5 个 skill（`subskills.md` 的上限）。

## 4. 不该由 manager 做的事（写在这里是为了别人好验收）

- 不跑 `gate.mjs` / `scaffold.mjs` / `selftest.mjs`——那是被派发方的执行证据。
- 不改 `factory.json`、模板、检查脚本。
- 不判断「用类型还是 lint」——技术取舍归 `code-factory`。
- 不合并两条 issue（新问题就新开一条，用 `--parent` 关联）。
