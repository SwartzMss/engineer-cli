# engineer-cli 架构说明

engineer-cli 提供本地运行状态、npm 自更新和 TRAE Skill 管理。CLI 与 Agent 使用相同的命令和结构化输出。

## 源码结构

| 位置 | 职责 |
| --- | --- |
| `src/cli.ts`、`src/cli/index.ts` | CLI 入口、全局选项、上下文与根钩子 |
| `src/cli/commands/` | 命令域注册、访问元数据、统一执行 |
| `src/cli/handlers/` | 连接命令与具体操作，整理结果 |
| `src/runtime/` | 环境状态、npm 更新、偏好、遥测与代码审查引擎（`review/`） |
| `src/presenters/` | 文本与 JSON 输出 |
| `src/utils/` | 结构化错误、子进程执行和写操作策略 |
| `skills/` | 随包分发的 TRAE Skills（`engineer-cli/`、`code-review/`） |
| `test/` | 自动化测试 |

## 命令调用链

根入口先识别全局参数和顶层命令域。根帮助使用 `src/cli/commands/register.ts` 中的描述。执行命令时才加载对应命令域，调用子命令时再加载 Handler。每个可执行命令通过 `setCommandMetadata` 声明完整命令名和访问类型。Handler 返回结构化数据，由统一执行器交给 Presenter。

全局参数放在命令域之前。`--timeout` 接受 1 到 2147483647 毫秒，供 npm 更新检查和 Registry 请求使用。参数错误通过 `CliError` 返回。

## 输出与写操作

默认输出为人类可读文本。`--json` 将结果作为一行 JSON 写到 stdout，进度事件写到 stderr。结果包含 `status`、`data`、`error` 和 `context`。`success` 带有执行结果，`preview` 带有预览数据，`error` 带有错误码和适用的修复提示。

`system status` 和 `skills list` 为只读命令。自更新和 Skill 安装、更新、卸载使用统一的 `preview` / `commit` 执行路径。默认预览，`--yes` 确认执行，`--dry-run` 优先于 `--yes`。

## npm 更新和 Skill 部署

`system update` 按 npm 配置查询 `@swartzmss/engineer-cli` 的 `latest`。预览返回当前版本、最新版本和变更记录链接。确认安装时使用全局目录下的锁，安装后核对版本。源码链接通过更新源码并重新构建来升级。

`skills` 从包内读取 Skill，支持 TRAE 全局和项目作用域。安装会检查同名目录，更新和卸载只处理带有效管理标记的目录。部署方式见 [README](../README.md#trae-skill-安装与管理)，文件组织见 [Skills 目录规范](../skills/README.md)。

## 每日调度与使用统计

统一执行器在业务命令完成时调用 `src/runtime/maintenance.ts`。检查时间和自动安装选择保存在用户目录的 `.engineer-cli/auto-update.json`，安装复用现有 npm 全局目录校验和锁。可选统计通过 `src/runtime/telemetry.ts` 累计并封存 SQLite 计数，客户端和独立接收端共用 `src/api/usage.ts` 的 Zod 协议。参见[调度与接收服务](usage-telemetry.md)。

接收端在 SQLite 中按环境保存 Token 摘要，负责验证凭证、去重和写入。看板以只读方式打开同一数据库，仅通过 GET /stats 和 /growth 提供聚合统计，无需登录。

## 代码审查

`review` 命令域（`prepare`、`finalize`、`extract-patch`）按懒加载注册，核心逻辑全部位于 `src/runtime/review/`（纯 TypeScript + Git 子进程，无 Python 依赖）。`prepare` 和 `finalize` 声明为 `local` 访问类型，产物写入 `.review/`；`extract-patch` 声明为 `read`。规则文档随 `skills/code-review/` 分发。

## 个人协作偏好

`preferences` 通过本地运行时读写当前用户的 JSON 文件。提交时持有独占锁，并用同目录临时文件替换原文件。Skill 的读取时机、记录范围和确认方式见[个人协作偏好](personal-preferences.md)。

## Agent 性能与可观测性

现有使用统计按日汇总命令次数。[Agent 调用效率与性能可观测性提案](agent-performance-observability.md)计划在本地按任务分析单次调用耗时，独立于现有统计开关和上报协议。任务级追踪、聚合命令和缓存优化仍处于设计阶段。

## 验证

`npm run check` 执行类型检查、构建和测试。更新集成测试使用本地模拟 Registry 和临时 npm 前缀，Skill 文件操作使用临时项目。命令、测试与发版流程见 [AGENTS.md](../AGENTS.md)。
