# 门禁矩阵（L0–L6）

> 门禁的唯一职责：把「什么算做完」从散文变成 `exit code`。判断类的工作留给 L6 verifier。
> 三态：`pass` / `fail` / `skip`。**skip 不是 pass**——有 skip 就必须在交付文案里写「未执行」。

## 完整矩阵

| 层 | 执行者 | 命令 | 通过判据 | 失败判据 | 缺工具时 |
|---|---|---|---|---|---|
| L0 语法 | `gate.mjs` | `node --check <src 文件>` | 全部 exit 0 | 任一非 0 | 无 `src/` → skip |
| L1 类型 | `gate.mjs` | `tsc --noEmit`（本地 bin 优先，其次 PATH） | exit 0 | 任一类型错误 | **skip + 「未执行」** |
| L2 lint | `gate.mjs` | `eslint .` / `ruff check .` | exit 0 | 任一 error | **skip + 「未执行」** |
| L3 单测 | `gate.mjs` | `node --test`（不带位置参数）/ `pytest -q` | exit 0 且 0 failed | 有 failed | **无测试文件 = fail**，不是 skip |
| L4 构建 | `gate.mjs` | `npm run build` / 栈对应命令 | exit 0 | 非 0 或超时 | 无 build 脚本 → skip |
| L5 契约 | `verify-artifact.mjs` | 校验 `factory.json.requiredArtifacts` | 0 missing / 0 违规 | 任一缺失 | 有 `factory.json` 时**不可 skip**；无文件才 skip |
| L6 质量判定 | `subagent`（rubric） | 读 `gate-report.json` + diff 打分 | 无 blocker | 有 blocker | 不能派子 agent → 降级「人工确认」并写明 |

## L6 的裁决规则

L6 是唯一「花钱让模型看代码」的层，所以它有纪律，不是自由评审。

1. **只报不修。** verifier 给出 finding 与改法，**不改产物**。一旦允许它顺手改，它就会倾向宣布「已修复」。
2. **只保留被 run 证明的 finding。** 每条 finding 必须附「命令 + 实际输出 + 期望输出」。没跑过的观察进「未验证清单」，不进 blocker。
3. **写者不自审。** 写过这批改动的 agent 无核准权；L6 必须换一个 agent。
4. **绿门禁不授权交付。** `gate-report.json` 全非 fail 只是必要条件；还得有一次在**真实产物/真实入口**上的证明（CLI 真跑一次、服务真起一次、页面真点一次）。没有这一条，「全绿」只是「没查出问题」。
5. **证据确信度 5 级**，报 finding 时必须标出停在哪一级：

| 级 | 证据形态 | 能不能当 blocker |
|---|---|---|
| 1 | 「我读了代码，觉得会出问题」/「你说的是」 | **不能**（等于 0） |
| 2 | 指到 `file:line` 或库源码 | 只能当「待验证」 |
| 3 | 逐步推演，证明坏情况走不到 | 只能当「已排除」记录 |
| 4 | **写了脚本/测试并真跑，错了会响** | **可以** |
| 5 | 在运行中的应用里复现 | **可以，且最优先** |

第 3 级与第 4 级的差别是这套规则的全部意义：**读起来对的报告，无论对错都像对的。**

## 输出纪律

默认只打「状态 + 计数 + ✗ 项 + 未执行层」，逐层明细用 `--verbose`。终端给人看的是「能不能交付」，不是日志。

## 判定合成

```
任一 L0–L5 = fail          → status = fail（不进 L6，退出码 1）
全部非 fail 且有 skip      → status = pass_with_skips（退出码 0）
全部 pass                  → status = pass
```

- `pass_with_skips` 可以交付，但交付文案必须**逐条复述**：哪些层未执行、为什么（缺工具 / 无配置）。
- L6 只在 L0–L5 全非 fail 之后才跑。顺序反了就是花钱让 agent 查 lint 能查出来的问题。
- verifier 判 `fail` 时：修的是代码，不是门禁。**不许为了让门禁绿去改测试或放宽契约。**

## 本机实测（2026-12-13，macOS / Node v25.6.1）

| 事实 | 结论 |
|---|---|
| `node --check src/index.ts`（含 interface、类型标注） | exit 0 —— Node ≥23 的类型剥离让语法检查对 TS 也有效 |
| `node --test test/`（目录作参数） | **失败**：Node 把目录当模块路径。必须用 `node --test`（无位置参数）由 Node 自己发现 |
| `tsc` / `eslint` / `pnpm` | 均未安装 → L1/L2 必然 skip，直到目标项目自己装依赖 |
| `node --test` 跑 `.test.ts` | 可用（类型剥离），import 时必须写全扩展名 `../src/index.ts` |

> 换机器/换 Node 版本要重测这三条；L0 在旧 Node（<23）上对 `.ts` 会失败，那属于环境不符，不是代码错。

## 缺工具时的标准措辞（照抄，不要改写）

```
L1 类型检查：tsc 未安装，未执行。
L2 lint：eslint 未安装，未执行。
```

**不要写**「类型检查通过」「lint 无问题」——没跑就是没跑。

## 给目标项目装依赖（可选，但装了才有多层真跑）

```bash
cd <target> && npm i -D typescript eslint
```

装完重跑 `gate.mjs --full`；若 L1/L2 从 skip 变 pass，说明之前的「绿」只是假绿——把这件事写进 PR 描述。

## 与 orch 的关系

`gate.mjs` 是**单仓库、单次运行**的门禁；`orch` 是多任务编排。二者不互相替代：
- 工厂内部要并行多个能力实现 → 用 `orch` 的 DAG，每个任务收尾各跑一次 `gate.mjs --fast`。
- `orch` 的 verifier 可以直接读 `gate-report.json` 作为输入，不必自己重跑命令。
