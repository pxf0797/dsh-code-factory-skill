# 证据与问题怎么记

> 验证之后只有两种东西值得留下：**证据**（凭什么说它成立）和**问题**（哪里还不成立）。
> 两者都必须是指针，不是散文——「我检查过了」不是证据。

## 1. 三个文件各管一段

| 文件 | 谁写 | 记什么 | 干什么用 |
|---|---|---|---|
| `gate-report.json` | `gate.mjs` | 每层的命令、exit code、第一行输出、skip 原因 | 机器判定的**原始证据** |
| `contract-report.json` | `verify-artifact.mjs` | 每条契约的 pass/fail 与缺失项 | 契约层的证据 |
| `.dsh/factory/<runId>.jsonl` | `record.mjs` | 阶段流水、决策、findings、判决 | **人回看 + 交付附件**；追加式，一行一个事件 |

前两个是机器产物，不要手改；第三个是叙述层，只追加。

## 2. 什么时候写

| 时机 | 命令 |
|---|---|
| 开始一轮（阶段 3 之前） | `record.mjs init` |
| 每次跑完 gate（阶段 4/5） | `record.mjs stage --stage <n>`（自动读 `gate-report.json`） |
| 做了一个取舍 | `record.mjs decision` |
| 发现问题（L6 或人工） | `record.mjs finding` |
| 一轮验证结束 | `record.mjs verdict` |
| 交付 / 回看 | `record.mjs show --md` |

## 3. 命令（照抄）

```bash
S=~/.dsh/skills/code-factory/scripts
node $S/record.mjs init   --dir . --template service-basic
node $S/record.mjs stage  --dir . --stage 5                # 读 gate-report.json 落一行
node $S/record.mjs decision --dir . --phase implement \
  --decision "用 ERROR_CODES 常量替换字面量" --why "统一错误码" \
  --evidence "commit 3a9f1c2" --result "tests green"
node $S/record.mjs finding --dir . --severity major --where "src/index.ts:42" \
  --problem "port=0 未被拒绝" --fix "start() 增加 <=0 校验" \
  --evidence 'node -e "start({port:0})" → 返回对象而非抛错' --level 4
node $S/record.mjs verdict --dir . --reviewer t4v --verdict pass_with_issues --major 1 --minor 2
node $S/record.mjs show --dir . --md
```

## 4. 字段规则

- **`evidence` 只收指针**：commit SHA、PR 号、`file:line`、产物路径、或「命令 + 一行输出」。禁止「我看了一下」「应该没问题」。
- **`severity`**：`blocker` / `major` / `minor`。`blocker` 必须 `--level >= 4`——脚本会拒绝，因为没跑过的观察不配拦交付。
- **`level`**（1–5，同 `gate-matrix.md` L6）：1 我读了代码觉得会出问题（**等于 0，不能当 blocker**）；2 指到 `file:line`；3 推演坏情况走不到；4 写了脚本/测试并真跑；5 在运行中的应用里复现。
- **`result`** 用封闭词表：`tests green` / `contract pass` / `reverted` / `INCONCLUSIVE` / `open`。
- **append-only**：记错了不删，追加一条 supersede 并说明；历史要留。

## 5. 交付时怎么用

1. `record.mjs show --md` 粘进 PR 描述或交付说明——审查者不用打开任何文件就能判断对错。
2. 有 `blocker` 未清 → 不交付。
3. 有 `skip` → 在文案里逐条复述「未执行」，不许写「通过」。
4. `verdict = pass_with_issues` 时，`major` 单列「已知偏差」。

## 6. 并发时怎么写记录

- **每个 run 一个报告**：`gate.mjs --full --run-id <runId>` → `.dsh/factory/gate-<runId>.json`。不要两个 run 共写 `gate-report.json`（后跑的会覆盖前跑的）。
- **显式 runId**：并发时不要依赖 `.dsh/factory/current`，所有 `record.mjs` 命令都带 `--run-id`；切换用 `record.mjs use --run-id <id>`。
- **证据带版本**：`record finding` 的 `--evidence` 里写上 commit 或 `file:line`，另一个任务改了代码后能看出它过期。
- 运行记录是追加式 JSONL：并发追加不会互相覆盖，但**语义会混**，所以并发必须用不同的 runId。

## 7. 反模式

| 反模式 | 症状 | 修法 |
|---|---|---|
| 记录「检查过了」 | evidence 是一句话 | 只收命令与输出；写不出就说明没检查 |
| findings 写成建议清单 | 每条都是「可以优化」 | 每条必须带「命令 + 实际输出 + 期望输出」 |
| 手改 `.jsonl` | 历史被覆盖 | 只追加；错了加一行 supersede |
| 只记 gate 不记人 | 全是 pass，没人知道为什么这么选 | 取舍也要 `decision` 一行 |
| 把 run 记录写进 skill 目录 | skill 只读 | 一律写目标项目的 `.dsh/factory/` |
