# 标准问题卡：字段与示例

## 1. 字段来源

| 卡字段 | 从哪来 | 落到台账哪一列 |
|---|---|---|
| `class` | 错误类型名（人给或从描述推导） | `class`（指纹来源） |
| `title` | 一句话，动词/名词明确 | `title` |
| `severity` | 影响面：blocker=假绿/跳关键层 | `severity` |
| `where` | `file:line`；没有就空着 | `where` |
| `evidence` | 指针：命令 → 输出 / commit / PR | `evidence` |
| `level` | 1–5，诚实标 | 台账里对应 finding 的 `level` |
| `repro` | 复现步骤（可选） | 写进 `note` 或派工单 `inputs` |
| `acceptanceHint` | 可判定的完成条件 | 派工单 `acceptance` |
| `checks.*` | intake 只读探测 | 不落台账，供 manager 决策 |

## 2. class 命名

- 用**错误类型**，不用行号 / 文件名 / 人：
  - ✅ `error-code-literal`、`port-zero-unchecked`、`no-direct-console`
  - ❌ `line-47`、`src-index-ts`、`zhangsan-bug`
- 中文可以：`日志字段名不统一` → `日志字段名不统一`（slug 保留中文）。
- 同一类问题**必须复用同一个 class**，否则指纹不同、去重失效、同一问题会被派两次。

## 3. 好 / 坏示例

好：

```bash
node intake.mjs \
  --problem "直接调用 console.log 绕过 log()" \
  --class no-direct-console \
  --where "src/index.ts:47" \
  --evidence "grep -n console.log src/index.ts → 47:console.log('debug')" \
  --severity major --level 4 \
  --acceptance "src 里直接 console.log 时 gate exit 1"
```

坏（会被拒绝）：

```bash
node intake.mjs --problem "代码有点问题"            # 缺 evidence
node intake.mjs --problem "看着不对" --evidence "我觉得有 bug"  # evidence 是散文
node intake.mjs --problem "严重" --severity blocker --level 3 --evidence "x → y"  # blocker 需 level≥4
```

## 4. level 的含义（别虚报）

| level | 证据形态 | 能当 blocker 吗 |
|---|---|---|
| 1 | 读了代码觉得有问题 | 不能 |
| 2 | 指到 `file:line` | 不能 |
| 3 | 推演坏情况走不到（排除） | 不能 |
| 4 | 写了脚本/测试并真跑 | 能 |
| 5 | 在运行的应用里复现 | 能 |

## 5. 探测结果怎么用

| 探测 | manager 的动作 |
|---|---|
| `duplicateOf` 非空 | 不 `add`，直接 `update` 现有项（或先关闭旧项） |
| `coveredBy` 非空 | 派工单目标改成「查为什么没拦住」而不是「加新检查」 |
| `knownGap` 为 true | 直接派「补上 enforcedBy 指向的检查」，省一轮分类 |

## 6. 常见退回原因

1. `evidence` 是散文或太短 → 补命令与输出。
2. `class` 用了行号 → 改成错误类型名（否则下次行号变就是新问题）。
3. `severity=blocker` 但没有 level 4 证据 → 降级为 major，或先去跑一遍。
4. `where` 与 `evidence` 对不上（一处说 47 行，证据是 16 行）→ 先核对再提交。
