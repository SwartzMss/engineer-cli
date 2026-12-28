# Skills 目录规范

每个 Skill 使用一个有明确业务或能力含义的目录名：

```text
skills/
└── <skill-name>/
    ├── SKILL.md
    ├── references/
    ├── scripts/
    └── assets/
```

## 目录职责

- `SKILL.md`：Skill 唯一入口，说明适用场景、触发条件、边界和工作流程。
- `references/`：存放按需读取的详细说明、操作步骤和领域知识。
- `scripts/`：存放只服务于当前 Skill 的可执行辅助脚本。
- `assets/`：存放模板、图片等静态资源。

后三个目录均为可选项。没有实际内容时不要创建空目录。

## 命名规则

- 使用小写 kebab-case，例如工具入口 `engineer-cli`。
- 任务型 Skill 仅在能力跨平台或确实需要独立触发、独立安装时单独建立；不要为平台内每个子命令都创建一个顶层 Skill。
- 不使用 `shared`、`common`、`example`、`misc` 等无法说明职责的名称。
- 不同 Skill 之间确实存在公共规则时，先判断是否应沉淀为 CLI 的公共行为或单独的规范文档，不要为了复用而强行创建一个通用 Skill。

## 职责边界

- CLI 实现确定性的命令能力。
- Skill 指导 Agent 何时、为何以及如何组合 CLI 命令。
- Reference 承载条件触发的详细知识。
- Skill 脚本只补充 CLI 尚未提供、且确实需要脚本完成的辅助处理；不要复制一份 CLI 已有的命令实现。
- `engineer-cli` 是工具级入口 Skill，负责 CLI 定位、命令发现和通用调用约定；它不是承载跨 Skill 公共规则的 `common/shared` Skill，也不负责具体业务工作流。

## Agent 调用约定

- Skill 调用 CLI 时优先使用 `engineer-cli --json <domain> <action>`。
- 全局参数必须放在第一个命令域之前。
- Agent 应读取结构化 Envelope 的 `status`、`data` 和 `error.code`。
- 遇到错误时优先遵循 `error.hint` 和 `error.authCommand`，不要通过解析错误文本猜测恢复步骤。
- 写操作必须先预览；只有用户明确授权后才能添加 `--yes`。

Skill 应通过相对路径引用自身的 references、scripts 和 assets，不依赖用户机器上的固定绝对路径。

## TRAE 安装与管理

当前第一阶段只适配 TRAE，Skill 源目录仍是仓库根目录的 `skills/`。

- 全局目录：Windows 为 `%USERPROFILE%/.trae-cn/skills/`；macOS / Linux 为 `~/.trae-cn/skills/`。
- 项目目录：`<workspace>/.trae/skills/`。

CLI 安装后，使用以下命令部署随 npm 包分发的 Skill：

```bash
engineer-cli skills list
engineer-cli skills install --all
engineer-cli --yes skills install --all
engineer-cli --yes skills install engineer-cli
engineer-cli --yes skills install --all --scope project --workspace .
engineer-cli --yes skills update --all
engineer-cli --yes skills uninstall --all
```

安装、更新和卸载默认只预览；必须在 `skills` 命令域前添加全局 `--yes` 才会修改文件。安装不会覆盖未由 engineer-cli 管理的同名目录；更新和卸载也只处理带有合法 `.engineer-cli-managed.json` 标记的 Skill。更新会替换已管理目录的内容。

npm 安装不会自动修改 TRAE 用户目录。Skill 文件由 CLI 从当前 npm 包内的 `skills/` 目录复制，不需要访问外网。

## 当前 Skills

### engineer-cli

- 目录：`skills/engineer-cli/`
- 用途：说明 CLI 定位、命令发现、全局参数、JSON 输出和通用调用边界。
- 覆盖本机状态、npm 更新、个人协作偏好与 TRAE Skill 管理。

### code-review

- 目录：`skills/code-review/`
- 用途：面向内网与离线场景的只读代码审查工作流，按风险触发红蓝对抗复核并调用 `engineer-cli --json review ...` 完成上下文提取、证据核验与报告输出。
- 覆盖 MR `diff` 审查、全仓 `full` 体检、通用规则及嵌入式 C/C++、QNX、Android Native、T-Box 规则参考。

### pptx

- 目录：`skills/pptx/`
- 用途：多阶段原生可编辑 PowerPoint（`.pptx` / `.potx`）制作、风格效果图样张对比、全稿交互预览、企业母版探查复用与质量验收工作流，调用 `engineer-cli --json ppt ...`（纯 TypeScript，零 Python 依赖）。
- 覆盖 5 阶段人工确认工作流（大纲策展 → `ppt mockup` 风格效果图样张选款 → 资产准备 → `ppt build` + `ppt preview` 全稿构建预览 → `ppt qa` 验收与按页精修）、14 种标准版式（含原生表格、分层架构与四象限矩阵）、10 套主题色板与中英文排版规范、企业母版探查/复用及模板改稿指南。

### dev-wrapped

- 目录：`skills/dev-wrapped/`
- 用途：工程师年度/阶段复盘与情绪价值卡片工作流（纯 Node.js，零外部依赖、零 Python 依赖、零外链 CDN），面向内网与离线场景。
- 一期支持本地 Git 仓库与只读 GitLab API 采集，内置统一 Provider 契约与问题单扩展脚手架，并支持7 个系列共 68 位角色画像（原创矢量图腾、专属配色、可选本地头像内嵌）与自定义 JSON 角色包，可生成可脱敏分享的多皮肤卡片（小票风 / 赛博终端风 / RPG 英雄卡 HTML & SVG）、终端文本小票及述职素材草稿。

## 设计约定

- Skill 按平台或独立能力组织；Reference 按具体子命令、操作或工作流组织。
- `SKILL.md` 保持为轻量入口，只放平台定位、触发条件、边界和 Reference 路由。
- Agent 先读取对应的 `SKILL.md`，再根据当前任务按需读取 Reference；不要一次性加载整个 `references/`。
- Reference 使用相对路径链接，并随所属 Skill 目录一起安装。
- Skill 安装器从 `skills/` 一级目录发现 Skill，并递归复制整个目录；新增 Reference 不需要修改 CLI 安装器。
- Skills 随 npm 包中的 `skills/` 目录分发，但不会因为安装 CLI 而自动注册到 Agent。安装时需要按目标 Agent 的目录规范部署。
