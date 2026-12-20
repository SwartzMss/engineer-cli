# engineer-cli

面向工程师与 AI Agent 的轻量 CLI，用于查询运行环境、更新 CLI，以及管理 TRAE 中的 engineer-cli Skill。

项目采用 **TypeScript + Node.js**。工程师和 Agent 使用同一套命令，支持人类可读文本和单行 JSON。

## 环境要求

- Node.js 18.19.0 或更高版本
- npm

建议使用仍受支持的 Node.js LTS 版本。

## 安装

从 npm 安装并检查 CLI 是否可用：

```bash
npm install -g @swartzmss/engineer-cli
engineer-cli --json system status
```

如果需要从源码仓库本地安装：

```bash
npm install
npm run build
npm install -g .
```

npm 包名为 `@swartzmss/engineer-cli`，安装后运行 `engineer-cli`。

### 更新 CLI

对作为 npm 包全局安装的 CLI，`system update` 按 npm 的 Registry 配置查询 `@swartzmss/engineer-cli` 的 `latest`，仅在其发布了更高的稳定版本时升级。使用 `npm install -g .` 建立源码链接时，请更新源码并重新运行 `npm run build`。

```bash
engineer-cli system update                   # 查询并预览
engineer-cli --yes system update             # 查询并安装新版
engineer-cli --yes --dry-run system update   # 强制仅预览
engineer-cli --json system update            # 以 JSON 查看版本和变更记录链接
```

更新结果显示当前版本、npm 上的最新版本和变更记录链接。脚本和 Agent 可读取 JSON 里的 `data.currentVersion`、`data.latestVersion` 和 `data.changelogUrl`。

### 自动更新与使用统计

npm 全局安装默认在首次业务命令结束后查询新版，此后每隔 24 小时由下一次调用触发。源码链接不参与自动升级。默认只检查，开启自动安装后将安装更高的稳定版，下次运行使用新版本。状态中的 `outcome` 显示最近的检查结果。自动检查或安装可能延长本次进程的退出时间，失败不改变业务命令的退出码。

```sh
engineer-cli system auto-update status
engineer-cli --yes system auto-update enable
engineer-cli --yes system auto-update check-only
engineer-cli --yes system auto-update disable
```

使用统计默认关闭。统一服务地址暂未内置，可用 --endpoint 指定，也可预设 ENGINEER_CLI_TELEMETRY_ENDPOINT 后省略该参数。支持 HTTPS 和可信内网 HTTP。HTTP 会明文传输凭证，限受控网络使用。所有设置变更去掉 `--yes` 可预览，`--dry-run` 优先。

```sh
engineer-cli system telemetry status
engineer-cli --yes system telemetry enable --endpoint http://127.0.0.1:8787/v1/usage
engineer-cli --yes system telemetry disable
```

确认开启后 CLI 会向指定服务注册随机环境 ID，自动保存独立凭证。注册失败时保留本地计数，下一轮推送重试。用 `engineer-cli --json system telemetry status` 查看 `registration` 和后台对应的 `installation` 编号。请勿分享本地统计数据库。

开启后在用户目录的 `.engineer-cli/telemetry.sqlite` 按 UTC 日累计命令、结果、Skill 安装变化和版本。上报还包含随机环境 ID、平台、批次 ID 与触发原因。不会发送命令参数、个人偏好、路径或错误原文。升级成功且有数据时立即推送，平时从首次计数或上次尝试起满 24 小时后随下一次业务调用推送。两者同时到期只发一次。未送达的计数保留近 90 个 UTC 日。

设置 `DO_NOT_TRACK=1` 或 `ENGINEER_CLI_TELEMETRY=0` 临时停止统计。CI 环境及显式 `--dry-run` 跳过自动调度。关闭统计会清除本机 ID 与待发数据。更换接收地址前需先关闭。服务端已接收的数据按其保留规则清理。参见[接收服务与统计查询](docs/usage-telemetry.md)。

### 浏览器统计后台

在服务器使用 Node.js 24+，按[部署说明](docs/usage-telemetry.md)配置持久的 USAGE_SECRET、数据库和监听地址。从仓库根目录同时启动接收端与后台，所有 CLI 指向同一接收地址。

```sh
npm run build:server
npm run start:services
```

打开 [本机统计后台](http://127.0.0.1:8788/)。页面每分钟刷新，支持近 7、30、90 个 UTC 日，含当日。示例模式只使用内存数据。后台默认监听 127.0.0.1，可用 DASHBOARD_PORT 修改端口。能访问后台的浏览器可直接查看使用概览与增长分析。仅进入「环境管理」时需要管理员登录。首次管理时从运行后台的用户主目录读取 `.engineer-cli/admin-setup-8788.txt` 中的一次性初始化码，在浏览器为 admin 设置至少 12 个字符的密码。端口变更时文件名跟随端口。登录后可在「环境管理」按编号停用或恢复统计，不影响 CLI 命令使用。客户端下次联系服务时获知停用，清空待发计数并暂停采集，保留历史统计。此后随 CLI 使用每 24 小时最多检查一次。恢复后自动换发 Token，沿用原编号。管理员会话有效期 8 小时，退出或重启后台会使相应会话失效。请勿将后台端口转发到公网。

[增长分析](http://127.0.0.1:8788/#growth) 对比最近两个完整的 7 天或 30 天周期，预留一个完整 UTC 日等待上报。可查看新增、活跃、累计环境、命令增减和次日及第 7 日留存。首次活跃和累计数只覆盖现存 90 天历史。

### 发布说明

发布新版本时，更新 `package.json` 的 `version`，并把「未发布」中本次发布的条目归入对应版本的小节。[CHANGELOG.md](CHANGELOG.md)

从源码目录执行 `npm run check` 和 `npm pack --dry-run`，确认测试通过及打包内容符合预期。使用有 `@swartzmss` 发布权限的 npm 账号登录后，执行 `npm publish --access public --registry https://registry.npmjs.org/`。

## 本地开发

```bash
npm install
npm run check
```

## 使用

工程师和 Agent 使用同一个 `engineer-cli` 命令。全局选项放在第一个命令域之前：

```bash
# 人类可读输出
engineer-cli system status

# Agent / 脚本使用单行 JSON
engineer-cli --json system status

# 查看命令帮助
engineer-cli --help
```

JSON 模式下，最终结果写入 stdout 且只占一行；进度事件写入 stderr，不会污染管道中的 JSON。

`--timeout <毫秒>` 用于 `system update`，设置 npm 更新检查与 Registry 请求的超时。默认 20000，接受 1 到 2147483647 之间的整数。

## 个人协作偏好

同一系统用户的各个 IDE 和仓库共用 `~/.engineer-cli/preferences.json`，无需 Git。首次读取返回空列表，确认保存时创建文件。每条偏好包含稳定的 `id` 和 `text`。

```sh
engineer-cli --json preferences list
engineer-cli preferences add "代码评审时先列阻塞合入的问题"       # 预览
engineer-cli --yes preferences add "代码评审时先列阻塞合入的问题"
engineer-cli --yes preferences edit <id> "代码评审时按严重程度列出问题"
engineer-cli --yes preferences remove <id>
```

总入口 Skill 在每个会话首次启用时读取偏好。用户明确要求记住的跨项目习惯可以直接保存；推测出的习惯或范围不清的约定先向用户确认。已有安装可用 `engineer-cli --yes skills update engineer-cli` 同步 Skill。

## Agent Skill

npm 包随附 `engineer-cli` Skill，说明命令发现、JSON 输出和更新预览。安装 CLI 后，可将该 Skill 部署到 TRAE。

### TRAE Skill 安装与管理

默认安装到当前用户的 TRAE 全局目录：

- Windows：`%USERPROFILE%/.trae-cn/skills/`
- macOS / Linux：`~/.trae-cn/skills/`

也可以安装到当前项目的 `.trae/skills/`，项目目录必须已经存在。

```bash
# 查看包内 Skill 及目标目录中的安装状态
engineer-cli skills list

# 预览安装全部 Skill（默认只预览，不写入）
engineer-cli skills install --all

# 确认后安装全部 Skill
engineer-cli --yes skills install --all

# 安装单个 Skill
engineer-cli --yes skills install engineer-cli

# 安装到项目目录
engineer-cli --yes skills install --all --scope project --workspace .

# 更新由 engineer-cli 管理的 Skill
engineer-cli --yes skills update --all

# 卸载由 engineer-cli 管理的 Skill
engineer-cli --yes skills uninstall --all
```

说明：

- `skills install`、`skills update` 和 `skills uninstall` 默认只预览；必须在命令域前添加全局参数 `--yes` 才会执行文件变更，`--dry-run` 始终优先。
- 默认作用域为 `global`。`--scope project` 用 `--workspace` 指定安装目标所在的项目，未指定时使用当前工作目录。Skill 来源固定为当前 npm 包。
- 安装时不会覆盖已有的同名目录。只有包含 engineer-cli 管理标记的 Skill 才能由 `update` 或 `uninstall` 修改或删除。
- `update` 会替换对应的 engineer-cli 管理目录内容；请勿在已安装目录内维护需要保留的本地修改。
- npm 安装不会自动修改 TRAE 配置目录，Skill 部署由用户显式执行上述命令。

## 架构

```text
src/
├── cli.ts                    可执行入口
├── cli/
│   ├── index.ts              根命令、全局选项、根钩子
│   ├── commands/
│   │   └── domains/           命令域定义（system、skills、preferences）
│   ├── handlers/              命令处理与结果组织
│   └── hooks/                 全局前置检查
├── runtime/                   本机运行时能力
├── presenters/                JSON / text 统一输出
└── utils/                      错误、安全策略和进程工具

skills/                         Agent Skills
skill-template/                 Skill 模板
test/                           自动化测试
docs/                           架构与调用链说明
```

详细分层、懒加载边界、输出契约和写操作安全策略见 [架构说明](https://github.com/SwartzMss/engineer-cli/blob/main/docs/architecture.md)。
