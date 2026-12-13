# 递归与重复防护

> 用户的原话要求：**发现问题会去触发 code-factory，但不能无限递归；只要是新问题、没有 code-factory 在处理这类内容，才检查出来并触发。**

这套规则要保证三件事：不会自己调自己、不会同一类问题派第二次、任何一次扫描都会结束。

## 1. 单向依赖图（结构上不许成环）

```
check ──候选──► manager ──派工单──► factory
  │                                   │
  └──只读台账（不写、不调 manager 干活）◄──证据回填──┘
```

| 允许 | 禁止 |
|---|---|
| check 读台账判断「是否在处理」 | check 写台账（写是 manager 的事） |
| check 把候选交给 manager | check 直接调用 code-factory 的脚本 |
| manager 派工给 factory | manager 调 check 做验证 |
| factory 回 `enforcedBy` + 证据 | factory 反向触发 check |
| 人手动跑 check | check 定时/循环自触发 |

**为什么结构上不会递归**：`scan.mjs` 是纯只读，不写状态、不改文件；唯一的状态变化由 manager 的 `issues.mjs` 写入，而 manager 只在「人/agent 明确调用」时执行。没有任何一方在自己的流程里回调另一方。

## 2. 问题状态机

```
            ┌──────────── 重开条件 ─────────────┐
            ▼                                  │
 open ──► routed ──► in-progress ──► fixed ────┘（仅当检查被退役 / provenBy 失效）
   │         │            │
   └─────────┴────────────┴──► blocked ──► in-progress / open / wontfix
```

- `open`：扫描发现、尚未派。
- `routed`：已有派工单（`owner=code-factory`），**此时同指纹不会再被 scan 路由**。
- `in-progress` / `blocked`：执行中 / 卡住（写清等谁）。
- `fixed`：检查已物化并有证据；同 class 仍会被扫到，但标 `duplicate`，**不再路由**（由检查兜底）。
- `wontfix`：决定不修；同 class 标 `duplicate` 不路由，除非人手动 `open`。

## 3. 预算

| 预算 | 值 | 谁强制 |
|---|---|---|
| 每次扫描最多路由 | 3 条 | `scan.mjs --max`（默认 3） |
| 每张派工单处理 | 1 个 class | manager 的派工模板 |
| 每次派发的最小间隔 | 无（靠状态拦） | 台账状态 |
| 同一 class 一生可派次数 | 1（除重开） | 指纹 + 状态 |

超预算的候选在输出里标「超预算，本次不派」，**不排队落盘**——下一轮重新扫，避免产生一个隐形的待办队列。

## 4. 重开条件（唯一的两种）

1. **检查被退役**：`correction-map.md` 对应行标「已退役」，且 `factory.json` 里已无此检查。
2. **provenBy 失效**：拿历史错误复现，检查不再变红（说明它被改废了）。

满足任一条，人工把台账 `update --status open`，下一轮扫描才会重新成为候选。

## 4.5 并发扫描怎么办

- 多个任务同时 `scan` 是安全的：它只读，不写台账、不改文件。
- 两份扫描会给出同一批候选；**谁去派发由 `add` 决定**：`add` 持锁，同一 class 只有一个人能领，另一个人拿到 `duplicate` 就停。
- 因此不需要给扫描加锁，也不需要「扫描任务队列」；冲突收口在领取那一步。

## 5. 终止性（为什么一定会停）

- 候选集来自有限来源：`correction-map.md` 行数、`.dsh/factory/*.jsonl` 里的 finding 数、`gate-report.json` 的层数。
- 每次扫描最多新增 3 条 `routed`；`routed`/`in-progress`/`fixed` 的指纹在下一轮被识别为 duplicate 或 guarded，不再进入路由。
- 没有定时器、没有自调用，扫描只在人/agent 发起时运行。
- 因此路由次数被「不同 class 的数量」封顶，不会指数增长。

## 6. 反模式

| 反模式 | 为什么危险 | 正确做法 |
|---|---|---|
| check 直接调 factory 脚本加检查 | 变成「检查器顺手改代码」，越权且无法追踪 | 交 manager 派工 |
| 用行号/文件名做 class | 代码一改就变新 class，无限派 | 用错误类型命名 class |
| 扫描结果落成待办队列 | 队列越长越像无限递归，且没人清 | 每轮重扫，超预算不落盘 |
| check 定时跑 | 无人值守下反复派工，没人处理 | 人/agent 显式触发 |
| 「顺手」把 fixed 改回 open | 同 class 反复派 | 只有两种重开条件 |
| manager 用 check 验证修复 | 形成 check→manager→check 环 | 验证走 gate + verifier |

## 7. 怎么验证防护有效

```bash
C=~/.dsh/skills/code-factory-check/scripts
node $C/scan.mjs --dir . --json > /tmp/a.json
node $C/scan.mjs --dir . --json > /tmp/b.json
# 期望：两次 route 的 fingerprint 集合相同（扫描无副作用）
```

再加一条：把某条候选 `add` 进台账（`routed`）后重扫，它应出现在 `candidates` 里但 `duplicate: true`，且不在 `route` 里。这两条就是「不重复、不自激」的验收。
