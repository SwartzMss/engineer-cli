# 小跃 · Windows 桌面助手

右击系统托盘图标打开 AI 对话、消息中心或设置。三个窗口可同时打开，重复点击会聚焦已有窗口。设置页执行下表中的固定查询，子进程设置 `CI=1`，跳过命令结束后的自动更新和统计。现有 CLI 用户无需安装桌面依赖。

| 设置中的查询 | engineer-cli --json 后的参数 | 结果 |
| --- | --- | --- |
| 本机环境 | `system status` | CLI 版本、Node.js、平台与架构 |
| TRAE 技能 | `skills list` | 内置技能的全局安装状态 |
| 自动更新状态 | `system auto-update status` | 本机策略和上次检查记录，不发起更新检查 |

## 自动化

右击桌宠或托盘图标，打开「设置 → 自动化」，点击「新建自动化」。例如，选「提醒」，填写名称和提醒内容，选择「工作日」和 17:30，点击「创建并启用」。可以先「立即执行」验证效果，再从消息中心查看结果。暂停后仍可手动执行。要中断当次执行，请在详情中选择「停止」。

- **提醒**　每次将提醒内容送到消息中心。
- **AI 任务**　仅支持已登录的 TRAE CLI，每次通过 ACP 建立独立会话，与对话窗口的默认客户端无关。小跃以只读模式启动，在应用数据目录下的 automation-workspace 中执行，任务内容会发给模型。工具权限由 TRAE CLI 实施，收到授权请求后在消息详情中选择允许一次或拒绝。执行限时 5 分钟，含等待授权最多 15 分钟，失败后可手动重跑。

小跃运行时按本机时间执行，支持每隔 1 至 10080 分钟、每天、工作日（周一至周五）或每周指定一天。隐藏桌宠和关闭面板不影响调度。退出助手或电脑休眠期间不会执行。错过一分钟及以上的计划默认跳过，可改为恢复后补执行一次。同类任务不会并行。

原定时检查首次启动时从 monitor.json 迁移为技能目录冲突检查和 CLI 更新记录检查，沿用原开关和免打扰设置。新安装默认暂停。这两条检查只读取本机记录，不触发升级，查询失败后等待 3 秒重试一次。旧版自建查询仍能执行、调整计划或删除，不能新建或更换检查项。两条内置任务默认间隔 15 分钟，可单独调整或暂停，不能删除。

## 消息中心

通知可按每次执行、首次及结果变化、仅失败等条件发送。技能和更新检查还可仅在发现新异常或可用更新时通知。开启免打扰后消息仍会保存，桌宠不会弹气泡。点击消息中的详情按钮查看结果或处理授权。

任务内容、执行结果、通知和已读状态以明文保存在本机 %LOCALAPPDATA%\com.swartzmss.engineer-assistant\automation.sqlite3。请勿填写密钥。历史记录保留 30 天，消息最多保留最近 50 条。删除自建任务也会清除其历史和关联消息。TRAE CLI 可能另行保存会话。

## 试用

在 Windows x64 上准备 WebView2、Node.js 22.12+ 和已全局安装的 CLI。可从 GitHub Actions 的 Windows desktop 成功运行中下载 `engineer-assistant-windows-x64`，解压后运行未签名的 `engineer-assistant.exe`。它不包含 Node.js、CLI 或 WebView2。

默认从 `%APPDATA%\npm\node_modules\@swartzmss\engineer-cli\dist\cli.js` 加载。使用自定义 npm 前缀时，在同一个 PowerShell 中执行以下命令。

```powershell
$env:npm_config_prefix = npm prefix -g
.\engineer-assistant.exe
```

- 单击桌宠或左击系统托盘图标打开 AI 对话，拖动可移动桌宠，点击通知气泡打开消息中心。
- 右击桌宠、悬浮球或系统托盘图标会打开同一份菜单，可进入 AI 对话、消息中心、显示或隐藏小跃、打开设置或退出。隐藏只影响本次运行。
- 空闲 60 秒后小跃休眠，鼠标移入唤醒。系统开启减少动态效果时保留静态标志。
- 关闭面板会释放窗口，关闭桌宠会隐藏它。完全退出请使用托盘菜单。
- 如果无法连接，请先在终端运行 `engineer-cli --json system status`。确认 Node.js 在 PATH 中，修改环境变量后重启助手。单次查询超时为 10 秒。

## 设置

右击系统托盘图标，选择「设置」。独立窗口中的更改自动保存。也可从消息中心进入。

- **常规**　开机自启动默认关闭，每次启动都会显示小跃。可切换窗口置顶，或将小跃移回屏幕中央。若原屏幕已断开，小跃会自动移回屏幕中央。
- **角色装扮**　选择小跃、小忍者、未来猫、小柴犬、小幽灵或小恐龙。切换立即生效，重启后保留。桌宠的小、中、大号边长为 84、108、144 逻辑像素，悬浮球为 42、52、68。默认中号。AI 生成时显示思考动画。
- **AI 对话**　从本机检测到的客户端中选择默认 CLI。首次发送消息时创建会话。更换默认值不会中断已有会话。
- **技能管理**　查看内置 TRAE 技能的安装状态和冲突目录，点击「刷新」重新查询。
- **自动化**　管理计划、定时检查和执行记录，处理待授权请求。
- **消息通知**　可开启免打扰。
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

点击桌宠即可打开 **AI 对话**。顶部可切换客户端、打开历史记录或消息中心、新建对话。选中消息文字后可右击复制，输入框右键支持剪切、复制、粘贴和全选。「查看技能」和「检查环境」只会填入问题，确认发送后才会交给客户端。小跃默认通过 [ACP](https://agentclientprotocol.com/protocol/v1/prompt-turn) 连接 TRAE CLI，直接使用客户端已有的登录状态和默认模型。首次使用前可在终端执行 `traecli login status` 检查登录状态。如未登录，请运行 `traecli login`。无需向小跃提供 API 地址、密钥或模型 ID。

| 客户端 | 对应的本机 ACP 命令 |
| --- | --- |
| TRAE CLI | `traecli acp serve`，优先启动其 Windows 可执行文件 `traex.exe` |
| Codex ACP | `codex-acp` |
| Claude Agent ACP | `claude-agent-acp` 或 `claude-code-acp` |
| OpenCode | `opencode acp` |
| Gemini CLI | `gemini --acp` |

- 仅使用已安装且支持 ACP v1 的客户端。未检测到的选项不可选。更改 PATH 后请退出并重新启动小跃。普通 Codex 和 Claude 命令需要另外安装相应的 ACP 适配器。
- Enter 发送，Shift + Enter 换行。每轮只发送本次输入，由同一 ACP 会话保留上下文。停止生成、新建对话、切换客户端、关闭 AI 对话窗口或单轮超时（5 分钟，等待授权确认的时间不计入）后关闭当前连接。
- 点击「历史记录」按今天、昨天和更早查看对话，点击「管理」可改名、删除或清空。打开会话时先显示最近 20 轮，可加载更早消息。下次发送时优先通过原客户端的 ACP session/resume 或 session/load 恢复。客户端不支持恢复或原会话失效时仍可查看记录，请新建对话继续。小跃不会自动把旧消息拼入新提示词。
- 完成的交互对话从此版本起保存在本机 automation.sqlite3，包含提问、回答、工具名称、客户端和会话编号。明文保存至手动删除，不进入使用统计。未完成的回合不会保存，旧版本没有保存的消息无法补回。删除只作用于小跃本地记录。所选 CLI 可能自行保留会话并向其模型服务发送内容。
- 工作目录为 `%LOCALAPPDATA%\EngineerAssistant\workspace`。小跃为 TRAE 请求只读沙箱和按需审批，其他客户端遵循各自配置。只使用可信客户端。小跃不提供文件或终端 RPC，也不自行执行模型文本中的命令。
- 工具由客户端调度，可在一次回复中显示多个工具。收到 [ACP 授权请求](https://agentclientprotocol.com/protocol/v1/tool-calls) 时，核对操作和参数后选择“拒绝”或“仅允许这次”。仅提供永久授权的请求会被拒绝。CLI 本身允许的操作可能无需询问。
- 开发验证可在 `desktop/src-tauri` 执行 `cargo test --locked trae_roundtrip -- --ignored`。此项会使用本机 TRAE 登录向模型发送两条测试消息，常规测试跳过它。
