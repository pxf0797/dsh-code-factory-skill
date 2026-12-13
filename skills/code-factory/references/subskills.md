# 子 skill 管理

> 子 skill 的成本不在写，而在 **catalog 常驻 + 家族失序**：每多一个 skill，模型每次对话都要多读一条 description；半年后没人说得清哪个该用。
> 所以先判要不要拆，再按注册表管。

## 1. 要不要新开一个 skill（三条同时成立才拆）

| # | 判据 | 不成立时 |
|---|---|---|
| S1 | **触发不同**：用户会用什么话术需要它？与父 skill 的触发词重叠 → 加进父 skill 的 references | 写进 `references/`，不单开 |
| S2 | **能独立使用**：不加载父 skill 也能跑完 | 它是父 skill 的一节，不是子 skill |
| S3 | **有一定体量**：正文 >1 页，或有自己的 scripts/templates | 三五十行的事，references 就够 |

反例（不要拆）：给 service-basic 加一个 Python 变体却只有模板差异 → 那是父 skill 的 `templates/` + `template-catalog.md` 一行。
正例：`verify-<app>`（每个应用一份，触发词是「验证这个页面」，与工厂的「建工厂」完全不同）。

## 2. 命名（前缀家族，一眼看出归属）

| 前缀 | 用途 | 例子 |
|---|---|---|
| `code-factory-<stack>` | 栈包：拥有自己的 templates 与 extraChecks 预设 | `code-factory-python` |
| `code-factory-<role>` | 角色包：只承担一种职责，互相单向依赖 | `code-factory-check`（发现）、`code-factory-manager`（调度） |
| `verify-<app>` | 项目验证：每个 app 一份，永不共用 | `verify-billing-web` |
| `code-factory-<domain>` | 领域包（如数据管道） | `code-factory-etl` |

禁止：`code-factory2`、`my-factory`、`test-skill` 这类无定位名——注册表会退化成一堆不知道谁的目录。

## 3. 家族注册表（`references/family-index.md`）

**新增任何子 skill，必须同时更新这张表**，否则半年后没人知道它归谁。表列：

| 列 | 写什么 |
|---|---|
| `skill` | 目录名（= frontmatter name） |
| 定位 | 一句话：它解决什么 |
| 触发 | 与其它成员**不重复**的触发词 |
| 依赖 | 是否依赖父 skill 的脚本，依赖哪些 |
| 状态 | `active` / `deprecated` / `archived` |
| 自检 | 它的自检命令（没有就写「无」） |
| 安装位置 | 全局 `~/.dsh/skills/` 或项目级 |

## 4. 新子 skill 的 6 步

1. 建目录 `<root>/<name>/`，写 `SKILL.md`；frontmatter 只放 `name`、`description`、`user-invocable`。
2. `description` ≤500 字符，含中英触发词；**与家族其它成员不重复**，否则 catalog 里两个 skill 抢同一句话。
3. **不复制 gate/契约逻辑**：引用父 skill 脚本的绝对路径（`~/.dsh/skills/code-factory/scripts/gate.mjs`），或在「依赖」列声明。复制一份 = 两份会漂。
4. 带 `scripts/` 或 `templates/` 的 skill 只能用 `write`/`bash` 手工建——`create_skill` 只写一个 `SKILL.md`（frontmatter 只有 name+description）。
5. 更新 `references/family-index.md`，并在父 skill 的「不做清单」里补一句边界（防止职责重叠）。
6. 验证：新会话里 `skill` 工具能加载它；父 skill 的 `node scripts/selftest.mjs` 仍全绿。

## 5. 仓库形态（已定：一个仓库，`skills/` 下平铺）

家族统一放在 `dsh-code-factory-skill` 仓库里，不再一 skill 一仓库。布局：

```
dsh-code-factory-skill/
├── skills/
│   ├── code-factory/          # 根的 active skill
│   ├── <name>/                # 新子 skill（同层平铺）
│   └── _skeleton/             # 骨架，永不安装（`_` 前缀被 install.sh 跳过）
├── tools/install.sh           # 把 skills/* 链接到 ~/.dsh/skills
└── README.md
```

- **安装用符号链接**：`./tools/install.sh` 建 `~/.dsh/skills/<name> -> <repo>/skills/<name>`。改仓库即生效，不需要复制、不会漂移。
- **`_` 开头的目录不会被安装**：骨架、草稿、实验都放 `_draft-*`，不会进 catalog。
- **项目级覆盖**：仍可把某个 skill 复制到 `<project>/.dsh/skills/`（rank 100 优先），但日常开发在仓库里改。
- **仓库根不放 `SKILL.md`**：DSH 只认 `skills/<name>/SKILL.md`，根目录放了会被当成资源、也不会被加载。

**什么时候才拆成独立仓库**（满足任一条）：

- 它与家族其它成员没有共享触发或脚本，且发布节奏完全不同；
- 它需要不同的许可证或对外分发；
- 仓库体积/依赖开始拖慢 `install.sh`。

拆出去的步骤：新建仓库 → `git subtree split -P skills/<name>` → 两边更新 `family-index.md` 的「安装位置」列。

## 6. 加载成本与上限

DSH 只把每个 skill 的 `description` 注入 catalog（常驻），正文按需加载。所以：

- 家族建议 **≤5 个 skill**；超过就把最弱的并回 references。当前已是 **5/5**（code-factory / check / manager / intake / report）——再加必须先合并。
- `description` 写「一句定位 + 触发词」，不要写功能清单（catalog 会被撑长，且 500 字符是硬上限）。
- 同一个家族里不要出现两个 skill 都能接同一句话的情况——模型会随便挑一个。

## 7. 升级、废弃与自检

- **版本**：用 git tag（`v1.2.0`）。SKILL.md 的 `metadata.version` DSH 不读，不要指望它。
- **废弃**：先把 description 改成「（已废弃，改用 `<新名>`）」，保留 30 天，再删目录并更新注册表；不要直接删。
- **自检**：带脚本的子 skill 必须有自己的 `selftest`，并在注册表「自检」列写上命令。父 skill 的 selftest 不会覆盖子 skill。
- **漂移**：子 skill 引用父 skill 脚本时用绝对路径；父 skill 改脚本要同时检查子 skill 是否仍兼容（写进父 skill 的 CHANGELOG 习惯，或用 git tag）。

## 8. 与 pstack 的对照

pstack 有 60 个 skill，问题不在数量，而在**没有注册表与边界**：`bro`、`ketchup`、`make-bot-ui` 和 `correct`、`blast-radius` 混在一起，新人不知道加载哪个。

只学它两条：

- `correct` 的「同一错误两次才算 class」「修在能生效的最高层」；
- `authoring-a-skill` 的「**When in doubt, delete**；只留会改变决策的文字」。

不学：多 vendor panel、22 本 playbook 的路由、跨模型复审（依赖换厂商，单人场景是自评的变装）。

## 9. 新增子 skill 的校验清单

```
[ ] 目录名 kebab-case，家族内唯一
[ ] frontmatter name 与目录名一致
[ ] description ≤500 字符，触发词不与家族成员重复
[ ] SKILL.md 里引用的文件都存在（相对路径逐个 glob）
[ ] 不复制 gate/契约逻辑；依赖已在注册表声明
[ ] family-index.md 已加行（状态 active）
[ ] 新会话 `skill` 能加载
[ ] 父 skill 的 selftest 仍全绿
```

八条全过才算加完；缺一条就是给自己留了一个半年后要考古的目录。
