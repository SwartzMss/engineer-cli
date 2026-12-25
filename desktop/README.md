# 小跃 · Windows 桌面助手

右击系统托盘图标打开 AI 对话、消息中心或设置。三个窗口可同时打开，重复点击会聚焦已有窗口。设置页执行下表中的固定查询，子进程设置 `CI=1`，跳过命令结束后的自动更新和统计。现有 CLI 用户无需安装桌面依赖。

| 设置中的查询 | engineer-cli --json 后的参数 | 结果 |
| --- | --- | --- |
| 本机环境 | `system status` | CLI 版本、Node.js、平台与架构 |
| TRAE 技能 | `skills list` | 内置技能的全局安装状态 |
| 自动更新状态 | `system auto-update status` | 本机策略和上次检查记录，不发起更新检查 |

## 消息中心

从托盘打开“消息中心”，或点击AI 对话右上角的「消息中心」。在「设置 → 消息通知」管理定时检查和免打扰。定时检查默认关闭。开启后先查一次，随后每轮完成 15 分钟后再查。助手运行时即使关闭面板或隐藏桌宠，后台也会继续。停止后会丢弃当前轮次的结果。

- 仅查询 TRAE 技能目录冲突和本机已保存的更新结果。更新提示反映上次 CLI 检查的记录，不连接 npm 查询新版本，也不安装更新。
- 遇到冲突、已有可用版本记录、更新检查失败或查询出错时，桌宠显示 8 秒气泡。点击气泡打开消息中心，点击「查看技能」或「查看更新」会打开设置中的「技能管理」或「关于」并刷新状态，消息窗口保持打开。
- 同一来源的相同问题在本次运行中只提示一次。后台观察到恢复后，再出现会重新提示。开启免打扰后仍保留消息，关闭免打扰不会补弹旧提醒。
- 最近 50 条消息和已读状态只保留到退出助手。仅定时检查和免打扰开关写入应用配置目录的 `monitor.json`。
- 目前由 Rust 内部的 `Notice` 和 `Inbox::observe` 处理状态变化。未开放网络端口，尚未接入外部 IDE Hook。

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
- **消息通知**　定时检查和免打扰与消息中心共用原有配置。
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

点击桌宠即可打开 **AI 对话**。顶部可切换客户端、打开消息中心或新建对话。选中消息文字后可右击复制，输入框右键支持剪切、复制、粘贴和全选。「查看技能」和「检查环境」只会填入问题，确认发送后才会交给客户端。小跃默认通过 [ACP](https://agentclientprotocol.com/protocol/v1/prompt-turn) 连接 TRAE CLI，直接使用客户端已有的登录状态和默认模型。首次使用前可在终端执行 `traecli login status` 检查登录状态。如未登录，请运行 `traecli login`。无需向小跃提供 API 地址、密钥或模型 ID。

| 客户端 | 对应的本机 ACP 命令 |
| --- | --- |
| TRAE CLI | `traecli acp serve`，优先启动其 Windows 可执行文件 `traex.exe` |
| Codex ACP | `codex-acp` |
| Claude Agent ACP | `claude-agent-acp` 或 `claude-code-acp` |
| OpenCode | `opencode acp` |
| Gemini CLI | `gemini --acp` |

- 仅使用已安装且支持 ACP v1 的客户端。未检测到的选项不可选。更改 PATH 后请退出并重新启动小跃。普通 Codex 和 Claude 命令需要另外安装相应的 ACP 适配器。
- Enter 发送，Shift + Enter 换行。每轮只发送本次输入，由同一 ACP 会话保留上下文。停止生成、新建对话、切换客户端、关闭 AI 对话窗口或单轮超时（5 分钟，等待授权确认的时间不计入）后结束会话。小跃仅在窗口中展示最近 20 轮，不读取旧版自定义 API 配置或聊天记录。所选 CLI 可能自行保留会话并向其模型服务发送内容。
- 工作目录为 `%LOCALAPPDATA%\EngineerAssistant\workspace`。小跃为 TRAE 请求只读沙箱和按需审批，其他客户端遵循各自配置。只使用可信客户端。小跃不提供文件或终端 RPC，也不自行执行模型文本中的命令。
- 工具由客户端调度，可在一次回复中显示多个工具。收到 [ACP 授权请求](https://agentclientprotocol.com/protocol/v1/tool-calls) 时，核对操作和参数后选择“拒绝”或“仅允许这次”。仅提供永久授权的请求会被拒绝。CLI 本身允许的操作可能无需询问。
- 开发验证可在 `desktop/src-tauri` 执行 `cargo test --locked trae_roundtrip -- --ignored`。此项会使用本机 TRAE 登录向模型发送两条测试消息，常规测试跳过它。
