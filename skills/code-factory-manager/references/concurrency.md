# 并发与过期：多个任务同时跑会怎么冲突

> 结论先说：**扫描可以并发，领取必须原子，改状态必须乐观锁，代码动过必须重验。**
> 这四个约束分别由 `scan.mjs`（只读）、`issues.mjs add`（文件锁 + 指纹）、`--expect`（乐观锁）、`snapshot`（版本戳）保证。

## 1. 冲突矩阵

| 同时发生 | 会不会冲突 | 靠什么解决 |
|---|---|---|
| 两个任务同时 `scan` | 不会 | `scan.mjs` 纯只读，不改任何文件；两次结果相同（同一份台账与代码） |
| 两个任务同时领同一个 `class` | **会** | `add` 全程持锁：先查指纹再写，第二个拿到 `{"duplicate":true}`，不产生第二条 |
| 两个任务同时改同一条 issue | **会** | `update --expect <旧状态>`：状态被别人改过就 exit 2，让你重读 |
| 两个任务同时跑 `gate` 写报告 | **会** | 用 `gate.mjs --run-id <id>`，报告落到 `.dsh/factory/gate-<id>.json`，互不覆盖 |
| 两个任务同时 `scaffold` 到同一目录 | **会** | 目标非空即拒绝（除非 `--force`）；**同一目标目录不要并行 scaffold** |
| 两个任务同时写同一个 run 记录 | 部分 | JSONL 追加不互相覆盖，但语义会混；**并发时一律显式 `--run-id`**，不要依赖 `current` |
| 一个任务改代码，另一个任务在验证 | **会**（过期） | `snapshot`（HEAD）落账，`list --stale` 标出「证据对应的代码已经变了」 |

## 2. 锁的语义（`issues.mjs`）

- 锁 = 台账旁边的目录 `<ledger>.lock`，用 `mkdir` 创建（原子操作）。
- 持锁时间 = 一次读写台账，毫秒级；**不会跨命令持锁**。
- 别人持有：最多等 **8 秒**，超时退出码 1 并打印锁路径。
- 崩溃残留：锁目录超过 **15 秒**自动接管（`statSync().mtimeMs` 判断），不需要人工删。
- 锁只保护台账；`scan`、`gate`、`scaffold` 各有自己的约束，不共用这把锁。

## 3. 「只处理发生时的问题」怎么避免过期

问题被发现时，代码属于某个版本。等轮到你修，HEAD 可能已经变了。

- 记问题/派工时带上 `--snapshot <git sha>`（`git rev-parse --short HEAD`）。
- `issues.mjs list --stale` 会比对每条项目类 issue 的 `snapshot` 与该项目当前 HEAD，不一致就列出来。
- **`fixed` 之前必须重跑一次证据命令**：如果证据里的 `file:line` 已经漂移、检查已经改名，先 `update --snapshot <新 HEAD>` 再修，不要拿旧证据关闭。
- 允许不重验的唯一情况：区间内只有文档/注释改动（自己确认，并在 `--note` 写一句）。

## 4. 两个 agent 同时接了同一件事

1. 后到的那个 `add` 会拿到 `duplicate` → **立即停手**，不要重复派工，也不要自己另开一条。
2. 想确认对方是否还活着：`issues.mjs get --id <id>` 看 `updatedAt`。
3. 超过 **30 分钟**没有任何更新 → 人可以接管：
   ```bash
   issues.mjs update --id <id> --status open --note "接管：原 owner 30 分钟无更新"
   ```
   接管后 `class` 指纹不变，仍然只有一条，不会变成两条并行任务。

## 5. 恢复与清理

- 锁残留：等 15 秒自动接管；急的话删 `<ledger>.lock`（先确认没有进程在写）。
- 台账行写了一半（磁盘满）：JSONL 单行不完整会导致折叠时跳过该行；用 `tail` 检查最后一行是否合法 JSON，坏行移到 `<ledger>.broken`。
- run 记录：`record.mjs init` 拒绝重复 runId；并发 run 用 `record.mjs use --run-id <id>` 切换 `current`。

## 6. 反模式

| 反模式 | 后果 | 正确做法 |
|---|---|---|
| 不看 `duplicate`，照样派工 | 同一 class 两条派工单，两个人改同一处 | `duplicate` = 别人已领，停 |
| 用 `update` 直接改状态、不带 `--expect` | 覆盖别人的状态推进 | 并发场景一律带 `--expect` |
| 两个 run 共用 `gate-report.json` | 后跑的覆盖前跑的，证据丢失 | 每个 run 用 `--run-id` |
| 拿旧 HEAD 的证据关 issue | 台账说修好了，代码里其实没有 | `fixed` 前重跑证据命令 |
| 为了「避免冲突」串行跑所有任务 | 慢，而且冲突并没消失（人也会忘） | 扫描并行、领取原子、改状态乐观锁 |
