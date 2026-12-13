# 持续增加硬性检查

> 检查是资产，但每加一条都在增加两种成本：**假绿**（检查看起来在跑，其实拦不住）和**维护**（半年后没人记得它为什么在）。
> 所以加检查要过三问、走五步，且**一次只加一条**。

## 1. 加之前先过三问

| # | 问题 | 不满足时 |
|---|---|---|
| Q1 | 这个错误发生过 **≥2 次**吗？ | 只记进 `correction-map.md`，不物化。一次的错误是事故，两次的才是 class |
| Q2 | 能拿**一条真实历史错误**演示它会红吗？ | 先别加。写不出来的检查等于在赌自己不会写错 |
| Q3 | 它跑多久？ | >5s 不进 `--fast`；>2min 不进 gate（改成独立脚本或 CI） |

## 2. 加在哪：从高到低，选第一个能成立的

| 落点 | 怎么做 | 什么时候用 |
|---|---|---|
| **架构** | 删旧路、单一真源、错 import 编译不过 | 这门错误可以被「写不出来」消除 |
| **类型** | `strict`、品牌类型、收窄公共 API | 坏状态能在类型层表达 |
| **lint** | 内置规则或自定义 rule | 模式能被 AST 匹配 |
| **测试** | 加一条行为测试（不是实现测试） | 行为可复现 |
| **契约** | `factory.json` 的 `requiredArtifacts` | 文件/导出/段落存在性 |
| **自定义检查** | `factory.json` 的 `extraChecks` | 以上都不行，但有确定命令 |
| **新层（改 `gate.mjs`）** | 只有「跨项目共享且无法预配置」才做 | 最后手段，默认不做 |

**不要跳级。** 能写成类型就不写 lint，能写 lint 就不写测试，能用契约就不改脚本。

## 3. 加一条自定义检查（3 分钟，不动 skill 代码）

在目标项目的 `factory.json` 里加一项：

```json
{
  "extraChecks": [
    {
      "name": "no-console",
      "cmd": "node",
      "args": ["scripts/check-no-console.mjs"],
      "when": "always"
    },
    {
      "name": "bundle-size",
      "cmd": "node",
      "args": ["scripts/check-size.mjs", "--max", "200kb"],
      "when": "full"
    }
  ]
}
```

| 字段 | 必填 | 语义 |
|---|---|---|
| `name` | 是 | 报告里的层名（`X1`、`X2` 是自动编号） |
| `cmd` | 是 | 可执行文件；不存在时记 **skip + 「未执行」**，不是 pass |
| `args` | 否 | 字符串数组 |
| `when` | 否 | `always`（fast 也跑）或 `full`（默认，只在 `--full` 跑） |
| `timeoutMs` | 否 | 预留；当前用全局 `--timeout`（默认 180s） |

判定：**exit 0 = pass，非 0 = fail**。跑完看 `node scripts/gate.mjs --list-checks`，确认它确实被列出来。

## 4. 证明它会红（必做，别跳）

```bash
# 用历史错误复现：把修复暂时退掉，检查应该红
git stash push -- <被修复的文件>
node scripts/gate.mjs --full        # 预期：X? 层 fail
git stash pop
node scripts/gate.mjs --full        # 预期：绿
```

把这次复现的 commit/PR 号记进 `correction-map.md` 的 `provenBy`。没做这一步的检查，默认会误报，先把当噪声。

## 5. 登记（否则半年后没人知道它为什么在）

在 `references/correction-map.md` 加一行：

| 日期 | 纠正内容 | 落层 | 为什么不能更高 | enforcedBy | provenBy |
|---|---|---|---|---|---|
| 2026-12-20 | 用了 console.log | X（extraChecks） | 不是类型错误，lint 规则还没写 | `factory.json extraChecks[name=no-console]` | PR#163 |

`enforcedBy` 必须能指向具体命令或文件。写不出来 = 这条还没物化，回到 §1。

## 6. 反模式

| 反模式 | 症状 | 修法 |
|---|---|---|
| 检查里访问网络/外部服务 | 偶尔红偶尔绿，最后所有人都跳过 | 只允许离线判定；外部依赖放 CI |
| 用 `\|\| true` 或 `exit 0` 包一层 | 永远绿 | 检查脚本自身也要有反例（`selftest` 里演示它红） |
| 把主观判断写成检查 | `mustContain: ["代码优雅"]` | 主观的留 L6 rubric，别进 gate |
| 一次加 5 条 | 没人维护，红了一片没人看 | 一次一条，绿了再加下一条 |
| 只加不删 | gate 越来越慢，红的原因没人懂 | 30 天没红过且错误不再出现 → 退役 |

## 7. 退役

删除一条检查时，三件事一起做：

1. 从 `factory.json` 的 `extraChecks`（或 `requiredArtifacts`）删掉；
2. 在 `correction-map.md` 对应行标 **已退役 + 日期 + 原因**（不要删行——历史要留）；
3. 跑一次 `node scripts/selftest.mjs`，确认工厂自身没被改坏。

退役的触发条件：连续 30 天没红过 **且** 对应错误类型不再出现（`correction-map` 没有新行）。

## 8. 什么时候该改 `gate.mjs` 而不是加 extraChecks

只有两种情况：

- 这条检查要在**所有项目**默认生效（比如新增一门语言的栈识别）；
- 检查需要读 gate 的内部状态（例如「前一层 pass 才跑」）。

其余一律 `extraChecks`。理由：skill 会被多个项目共用，`gate.mjs` 每次改动都要跑 `selftest.mjs` 并重推仓库；`extraChecks` 只改目标项目自己的文件。
