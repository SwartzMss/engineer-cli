# 小跃 · Windows 桌面助手

桌面助手由「桌宠」与 Multica 风格浅色三列主窗口（`1040 × 700`）组成：最左侧为 52px 图标轨，中间为随模块切换的 236px 上下文侧栏，右侧为宽敞主画布，整合了 **收件箱**、**知识库**、**团队（CLI Agents）**、**多智能体并行聊天**、**自动化** 与 **设置**，并自动同步当前角色形象到窗口标题栏与系统托盘图标。子进程统一设置 `CI=1`，跳过命令结束后的自动更新和统计。现有 CLI 用户无需安装桌面依赖。

| 桌面端调用的 CLI 能力 | engineer-cli --json 参数 | 用途 |
| --- | --- | --- |
| 本机环境 | `system status` | 团队 → 运行时 与 设置 → 关于展示 CLI / Node.js / 系统版本 |
| CLI 能力目录 | `system capabilities` | 设置 → 关于 内置可检索命令目录与访问权限标签 |
| 偏好记忆 | `preferences list / add / edit / remove` | 团队 → 偏好记忆 可视化管理本机 `~/.engineer-cli/preferences.json` |
| TRAE 技能管理 | `skills list / show / install / update / uninstall` | 团队 → Skills 查看 `SKILL.md`、安装、更新、卸载与冲突排查 |
| 自动更新状态 | `system auto-update status` | 本机策略和上次检查记录，不发起更新检查 |

## 团队（CLI Agents 与资源）

点击左侧图标轨进入「团队」，次级侧栏分为 **智能体** 与 **资源** 两组：

- **全部智能体 / 自定义智能体**：默认内置 4 位 CLI 智能体（**通用助手**、**代码评审官**、**PPT 设计师**、**复盘分析官**），支持本地自由新建、编辑和删除自定义智能体（配置名称、System Prompt、挂载技能、关联知识库文档、默认执行权限与是否开启仓库目录选择器），配置保存在本机 SQLite。
- **Skills**：查看内置 TRAE Skill 的安装状态、阅读 `SKILL.md`、单项或全部安装/更新及卸载。
- **偏好记忆**：管理全体智能体共享的本机长期协作偏好。
- **运行时**：查看 TRAE CLI 在线状态、切换全局默认执行权限（`Full 自动` / `工作区可写` / `只读审批`，默认 `Full 自动`）与本机 CLI 环境。

## 知识库

点击左侧图标轨进入「知识库」，本地 SQLite 存储的 Markdown 文档双栏编辑器，支持按标题/分类检索、编辑、删除、一键「带此文档去对话」，也可在「团队」中挂载给任意智能体在首轮对话时自动作为参考上下文注入。

## 自动化

点击左侧图标轨进入「自动化」，左右双栏管理周期性无人值守规则：

- **提醒**　每次将提醒内容送到收件箱。
- **AI Agent**　可指派团队内任意内置或自定义智能体，按周期（支持按间隔自适应分钟/小时/天、每天、工作日、每周）使用独立的 TRAE CLI ACP 会话执行，右侧实时流式展示执行步骤与输出，并自动识别本地产物文件一键打开。执行限时 5 分钟，含等待授权最多 15 分钟。

原定时检查首次启动时从 monitor.json 迁移为技能目录冲突检查和 CLI 更新记录检查，沿用原开关和免打扰设置。新安装默认暂停。这两条检查只读取本机记录，不触发升级，查询失败后等待 3 秒重试一次。旧版自建查询仍能执行、调整计划或删除，不能新建或更换检查项。两条内置任务默认间隔 15 分钟，可单独调整或暂停，不能删除。

## 收件箱

通知可按每次执行、首次及结果变化、仅失败等条件发送。技能和更新检查还可仅在发现新异常或可用更新时通知。采用双栏 Master-Detail 布局，默认展示「未读」分栏，支持按「未读 / 待处理 / 全部」筛选、单条已读/未读/删除与清空已读；右侧直接展示完整结果、实时步骤、本地产物文件一键打开与就地工具授权。开启免打扰后消息仍会保存，桌宠不弹气泡、不显角标且静音。

智能体配置、知识文档、聊天记录、任务执行结果、通知和已读状态以明文保存在本机 `%LOCALAPPDATA%\com.swartzmss.engineer-assistant\automation.sqlite3`。请勿填写密钥。执行历史保留 30 天，消息最多保留最近 50 条。TRAE CLI 可能另行保存会话。

## 试用

在 Windows x64 上准备 WebView2、Node.js 22.12+ 和已全局安装的 CLI。可从 GitHub Actions 的 Windows desktop 成功运行中下载 `engineer-assistant-windows-x64`，解压后运行未签名的 `engineer-assistant.exe`。它不包含 Node.js、CLI 或 WebView2。

默认从 `%APPDATA%\npm\node_modules\@swartzmss\engineer-cli\dist\cli.js` 加载。使用自定义 npm 前缀时，在同一个 PowerShell 中执行以下命令。

```powershell
$env:npm_config_prefix = npm prefix -g
.\engineer-assistant.exe
```

- 单击桌宠或左击系统托盘图标打开主窗口，拖动可移动桌宠，点击通知气泡或未读角标打开收件箱。
- 右击桌宠、悬浮球或系统托盘图标会打开同一份菜单，可进入对话、团队、知识库、自动化、收件箱、显示或隐藏小跃、打开设置或退出。隐藏只影响本次运行。
- 空闲 60 秒后小跃休眠，鼠标移入唤醒。系统开启减少动态效果时保留静态标志。
- 关闭面板会释放窗口，关闭桌宠会隐藏它。完全退出请使用托盘菜单。
- 如果无法连接，请先在终端运行 `engineer-cli --json system status`。确认 Node.js 在 PATH 中，修改环境变量后重启助手。单次查询超时为 10 秒。

## 设置

在主工作台左侧底部或托盘菜单进入「设置」，更改自动保存：

- **常规**　开机自启动默认关闭，每次启动都会显示小跃；可切换桌宠置顶、将小跃移回屏幕中央，并查看 TRAE CLI 检测状态。
- **角色装扮**　选择小跃、小忍者、未来猫、小柴犬、小幽灵或小恐龙，同步更新桌宠、窗口图标与系统托盘图标；支持桌宠/悬浮球模式与小/中/大三档尺寸。
- **消息通知**　可切换免打扰与轻柔消息提示音。
- **关于**　查看小跃和工程 CLI 的版本、Node.js、系统架构、自动更新策略和上次检查记录。「检查更新」仅预览 CLI 更新，不安装软件。源码链接安装需自行同步和构建。

## 添加内置角色

在 `src/characters/<id>/index.tsx` 提供 128 × 128 坐标系的 SVG 组件，在 `characters/index.tsx` 注册名称与组件，并在 `src-tauri/src/settings.rs` 的角色白名单和测试中加入相同 ID。通过 `motion.css` 定义部件动画，遵循系统减少动态效果设置。配置中只保存角色 ID，不加载用户提供的脚本或外部路径。

## 从仓库开发

安装 Rust stable MSVC 工具链、Visual Studio C++ 生成工具和 Windows SDK。在仓库根目录执行以下命令。

```powershell
npm install
npm run build
cd desktop
npm ci
npm run tauri -- dev
```

调试版优先使用仓库的 `dist/cli.js`。修改 CLI 后要在根目录重新构建。仅用浏览器打开 Vite 页面无法调用原生窗口或查询 CLI。

## 验证

在 desktop 目录执行以下命令。Windows 测试会用到上面构建好的 CLI。

```powershell
npm run build
node --experimental-strip-types --test checks/placement.ts
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run tauri -- build --no-bundle
```

实机检查时，在 100% 和 150% 缩放的两块屏幕间拖动，确认松手不会误开面板。从托盘隐藏再显示小跃，确认仍可点击和拖动。对照终端检查版本和架构，关闭面板后再次打开。分别记录仅托盘、桌宠空闲、面板打开时的 CPU 和总工作集，计入 WebView2 子进程。退出后确认进程结束。

## 聊天（多智能体并行对话）

打开主窗口默认进入 **聊天**，左侧会话栏支持搜索、置顶「进行中」后台会话与历史记录（按已置顶、今天、昨天和更早分组，右键单条会话可置顶、行内重命名或删除）；顶部与欢迎页可随时切换团队内任意智能体，开启仓库选择器的智能体会在输入框上方自动展示带 **Windows 原生文件夹选择器** 的目标仓库栏。

- 支持多会话在后台同时运行，发送后可立即切去新建下一轮对话或关闭主窗口，后台智能体完成后会通过桌宠提醒；对话气泡内自动识别本地产物文件路径（`.pptx` / `.html` / `.md` / `.svg` / `.png` / `.pdf` 等）提供一键打开。
- 输入框左下角提供三档执行权限快捷切换（`Full 自动` / `工作区可写` / `只读审批`，默认 `Full 自动`），并与「团队 → 运行时」「设置 → 常规」实时同步。
- 小跃通过 [ACP](https://agentclientprotocol.com/protocol/v1/prompt-turn) 连接本机 TRAE CLI（`traecli acp serve`，Windows 优先启动 `traex.exe`），直接使用已有的登录状态和默认模型，首次使用前可运行 `traecli login status` 检查或 `traecli login` 登录。

- 仅使用已安装且支持 ACP v1 的客户端。未检测到的选项不可选。更改 PATH 后请退出并重新启动小跃。普通 Codex 和 Claude 命令需要另外安装相应的 ACP 适配器。
- Enter 发送，Shift + Enter 换行。每轮只发送本次输入，由同一 ACP 会话保留上下文。停止生成、新建对话、切换客户端、关闭 AI 对话窗口或单轮超时（5 分钟，等待授权确认的时间不计入）后关闭当前连接。
- 点击「历史记录」按今天、昨天和更早查看对话，点击「管理」可改名、删除或清空。打开会话时先显示最近 20 轮，可加载更早消息。下次发送时优先通过原客户端的 ACP session/resume 或 session/load 恢复。客户端不支持恢复或原会话失效时仍可查看记录，请新建对话继续。小跃不会自动把旧消息拼入新提示词。
- 完成的交互对话从此版本起保存在本机 automation.sqlite3，包含提问、回答、工具名称、客户端和会话编号。明文保存至手动删除，不进入使用统计。未完成的回合不会保存，旧版本没有保存的消息无法补回。删除只作用于小跃本地记录。所选 CLI 可能自行保留会话并向其模型服务发送内容。
- 工作目录为 `%LOCALAPPDATA%\EngineerAssistant\workspace`。小跃为 TRAE 请求只读沙箱和按需审批，其他客户端遵循各自配置。只使用可信客户端。小跃不提供文件或终端 RPC，也不自行执行模型文本中的命令。
- 工具由客户端调度，可在一次回复中显示多个工具。收到 [ACP 授权请求](https://agentclientprotocol.com/protocol/v1/tool-calls) 时，核对操作和参数后选择“拒绝”或“仅允许这次”。仅提供永久授权的请求会被拒绝。CLI 本身允许的操作可能无需询问。
- 开发验证可在 `desktop/src-tauri` 执行 `cargo test --locked trae_roundtrip -- --ignored`。此项会使用本机 TRAE 登录向模型发送两条测试消息，常规测试跳过它。
