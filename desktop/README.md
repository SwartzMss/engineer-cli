# 小跃 · Windows 桌面助手

桌面助手由「桌宠」与一体化「主工作台」两个窗口组成。单击桌宠或左击托盘图标打开主工作台；右侧内容区与左侧可折叠导航整合了 **AI 对话**、**能力中心**、**任务中心**、**消息中心** 与 **设置**，并自动同步当前角色形象到窗口标题栏与系统托盘图标。子进程统一设置 `CI=1`，跳过命令结束后的自动更新和统计。现有 CLI 用户无需安装桌面依赖。

| 桌面端调用的 CLI 能力 | engineer-cli --json 参数 | 用途 |
| --- | --- | --- |
| 本机环境 | `system status` | CLI 版本、Node.js、平台与架构 |
| CLI 能力目录 | `system capabilities` | 能力中心可检索命令列表与访问权限标签 |
| 偏好记忆 | `preferences list / add / edit / remove` | 可视化管理本机 `~/.engineer-cli/preferences.json` |
| TRAE 技能管理 | `skills list / show / install / update / uninstall` | 查看 `SKILL.md`、安装、更新、卸载与冲突排查 |
| 十六型人格自测 | `--yes personality html --output <path>` | 生成离线自测页面并用默认浏览器打开 |
| 自动更新状态 | `system auto-update status` | 本机策略和上次检查记录，不发起更新检查 |

## 能力中心

在左侧导航或托盘菜单进入「能力中心」，包含四个分页：

- **快捷任务**：提供 **代码评审（`code-review`）**、**PPT 制作（`pptx`）**、**开发者复盘（`dev-wrapped`）** 与 **十六型人格自测（`personality`）**。前三项可选择「后台执行」（直接派发到任务中心）或「发到对话」（填充到 TRAE CLI 输入框）；人格自测一键生成离线 HTML 并在浏览器打开。
- **偏好记忆**：直接查看、添加、编辑和删除本机长期协作偏好，供各 Skill 复用。
- **Skill 中心**：查看内置 TRAE Skill 的安装状态与冲突目录，支持预览/复制 `SKILL.md`、单项或全部安装/更新及卸载。
- **CLI 能力**：动态展示 `engineer-cli` 全部子命令，支持按关键词和命令域过滤，并可一键发到对话试用。

## 任务中心（后台任务 + 定时计划）

在左侧导航或托盘菜单进入「任务中心」：

- **后台任务（默认视图）**：支持点击「新建后台任务」或从能力中心一键派发一次性后台 AI 任务（`schedule = "once"`），进行中与待授权任务置顶展示，详情页支持查看实时输出、处理单次工具授权、停止、重新执行以及一键打开生成的本地产物文件（`.pptx` / `.html` / `.md` / `.svg` / `.png` / `.pdf` 等）。
- **定时计划**：点击「新建定时计划」创建提醒或定时 AI 任务，支持按间隔（1 至 10080 分钟）、每天、工作日（周一至周五）或每周指定一天，暂停后仍可手动执行。

- **提醒**　每次将提醒内容送到消息中心。
- **AI 任务**　使用已登录的 TRAE CLI，每次通过 ACP 建立独立会话，以只读模式在应用数据目录下的 `automation-workspace` 中执行。工具权限由 TRAE CLI 实施，收到授权请求后在详情页选择允许一次或拒绝。执行限时 5 分钟，含等待授权最多 15 分钟，失败后可重新执行。

原定时检查首次启动时从 monitor.json 迁移为技能目录冲突检查和 CLI 更新记录检查，沿用原开关和免打扰设置。新安装默认暂停。这两条检查只读取本机记录，不触发升级，查询失败后等待 3 秒重试一次。旧版自建查询仍能执行、调整计划或删除，不能新建或更换检查项。两条内置任务默认间隔 15 分钟，可单独调整或暂停，不能删除。

## 消息中心

通知可按每次执行、首次及结果变化、仅失败等条件发送。技能和更新检查还可仅在发现新异常或可用更新时通知。默认展示「未读」分栏，支持按「未读 / 待处理 / 全部」筛选、单条标记已读或未读、单条删除与清空已读。开启免打扰后消息仍会保存，桌宠不弹气泡、不显角标且静音。点击任意消息可在站内独立详情卡片查看完整结果、一键打开产物文件或就地处理授权。

任务内容、执行结果、通知和已读状态以明文保存在本机 `%LOCALAPPDATA%\com.swartzmss.engineer-assistant\automation.sqlite3`。请勿填写密钥。历史记录保留 30 天，消息最多保留最近 50 条。删除自建定时计划也会清除其历史和关联消息。TRAE CLI 可能另行保存会话。

## 试用

在 Windows x64 上准备 WebView2、Node.js 22.12+ 和已全局安装的 CLI。可从 GitHub Actions 的 Windows desktop 成功运行中下载 `engineer-assistant-windows-x64`，解压后运行未签名的 `engineer-assistant.exe`。它不包含 Node.js、CLI 或 WebView2。

默认从 `%APPDATA%\npm\node_modules\@swartzmss\engineer-cli\dist\cli.js` 加载。使用自定义 npm 前缀时，在同一个 PowerShell 中执行以下命令。

```powershell
$env:npm_config_prefix = npm prefix -g
.\engineer-assistant.exe
```

- 单击桌宠或左击系统托盘图标打开主工作台，拖动可移动桌宠，点击通知气泡或未读角标打开消息中心。
- 右击桌宠、悬浮球或系统托盘图标会打开同一份菜单，可进入 AI 对话、能力中心、任务中心、消息中心、显示或隐藏小跃、打开设置或退出。隐藏只影响本次运行。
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

## AI 对话

打开主工作台即可进入 **AI 对话**，左侧栏展示本地聊天记录（按已置顶、今天、昨天和更早分组，右键单条会话可置顶、行内重命名或删除）与新建对话入口。选中消息文字后可右击复制，输入框右键支持剪切、复制、粘贴和全选。「查看技能」和「检查环境」只会填入问题，确认发送后才会交给 TRAE CLI。小跃通过 [ACP](https://agentclientprotocol.com/protocol/v1/prompt-turn) 连接本机 TRAE CLI（`traecli acp serve`，Windows 优先启动 `traex.exe`），直接使用已有的登录状态和默认模型，首次使用前可运行 `traecli login status` 检查或 `traecli login` 登录。

- 仅使用已安装且支持 ACP v1 的客户端。未检测到的选项不可选。更改 PATH 后请退出并重新启动小跃。普通 Codex 和 Claude 命令需要另外安装相应的 ACP 适配器。
- Enter 发送，Shift + Enter 换行。每轮只发送本次输入，由同一 ACP 会话保留上下文。停止生成、新建对话、切换客户端、关闭 AI 对话窗口或单轮超时（5 分钟，等待授权确认的时间不计入）后关闭当前连接。
- 点击「历史记录」按今天、昨天和更早查看对话，点击「管理」可改名、删除或清空。打开会话时先显示最近 20 轮，可加载更早消息。下次发送时优先通过原客户端的 ACP session/resume 或 session/load 恢复。客户端不支持恢复或原会话失效时仍可查看记录，请新建对话继续。小跃不会自动把旧消息拼入新提示词。
- 完成的交互对话从此版本起保存在本机 automation.sqlite3，包含提问、回答、工具名称、客户端和会话编号。明文保存至手动删除，不进入使用统计。未完成的回合不会保存，旧版本没有保存的消息无法补回。删除只作用于小跃本地记录。所选 CLI 可能自行保留会话并向其模型服务发送内容。
- 工作目录为 `%LOCALAPPDATA%\EngineerAssistant\workspace`。小跃为 TRAE 请求只读沙箱和按需审批，其他客户端遵循各自配置。只使用可信客户端。小跃不提供文件或终端 RPC，也不自行执行模型文本中的命令。
- 工具由客户端调度，可在一次回复中显示多个工具。收到 [ACP 授权请求](https://agentclientprotocol.com/protocol/v1/tool-calls) 时，核对操作和参数后选择“拒绝”或“仅允许这次”。仅提供永久授权的请求会被拒绝。CLI 本身允许的操作可能无需询问。
- 开发验证可在 `desktop/src-tauri` 执行 `cargo test --locked trae_roundtrip -- --ignored`。此项会使用本机 TRAE 登录向模型发送两条测试消息，常规测试跳过它。
