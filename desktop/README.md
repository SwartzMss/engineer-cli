# 小跃 · Windows 桌面助手

点击小跃或从托盘打开任务中心。快捷操作执行下表中的固定查询，子进程设置 `CI=1`，跳过命令结束后的自动更新和统计。现有 CLI 用户无需安装桌面依赖。

| 快捷操作 | engineer-cli --json 后的参数 | 结果 |
| --- | --- | --- |
| 本机环境 | `system status` | CLI 版本、Node.js、平台与架构 |
| TRAE 技能 | `skills list` | 内置技能的全局安装状态 |
| 自动更新状态 | `system auto-update status` | 本机策略和上次检查记录，不发起更新检查 |
| PPT 主题 | `ppt themes` | 主题名称与 ID |

首次从任务中心进入时自动检查本机环境。每次只执行一个任务，关闭面板后任务继续。重新打开可查看最近 20 次任务的结果、时间与耗时。选择记录只回看，点击“重新查询”或“重试”才会再次执行。记录只存于内存，退出助手后清空。

## 消息中心

从托盘打开“消息中心”，或展开任务中心顶部的消息栏。定时检查默认关闭。开启后先查一次，随后每轮完成 15 分钟后再查。助手运行时即使关闭面板或隐藏桌宠，后台也会继续。停止后会丢弃当前轮次的结果。

- 仅查询 TRAE 技能目录冲突和本机已保存的更新结果。更新提示反映上次 CLI 检查的记录，不连接 npm 查询新版本，也不安装更新。
- 遇到冲突、已有可用版本记录、更新检查失败或查询出错时，桌宠显示 8 秒气泡。点击气泡打开消息中心，点击消息里的按钮重新查询对应状态。
- 同一来源的相同问题在本次运行中只提示一次。后台观察到恢复后，再出现会重新提示。开启免打扰后仍保留消息，关闭免打扰不会补弹旧提醒。
- 最近 50 条消息和已读状态只保留到退出助手。仅定时检查和免打扰开关写入应用配置目录的 `monitor.json`。后台查询不占用手动任务历史。
- 目前由 Rust 内部的 `Notice` 和 `Inbox::observe` 处理状态变化。未开放网络端口，尚未接入外部 IDE Hook。

## 试用

在 Windows x64 上准备 WebView2、Node.js 22.12+ 和已全局安装的 CLI。可从 GitHub Actions 的 Windows desktop 成功运行中下载 `engineer-assistant-windows-x64`，解压后运行未签名的 `engineer-assistant.exe`。它不包含 Node.js、CLI 或 WebView2。

默认从 `%APPDATA%\npm\node_modules\@swartzmss\engineer-cli\dist\cli.js` 加载。使用自定义 npm 前缀时，在同一个 PowerShell 中执行以下命令。

```powershell
$env:npm_config_prefix = npm prefix -g
.\engineer-assistant.exe
```

- 单击小跃打开任务中心，拖动移动窗口。
- 右击系统托盘图标可打开任务中心、隐藏桌宠或启用整窗鼠标穿透。选“显示小跃并恢复交互”可取消穿透。
- 托盘可切换 108 × 108 的桌宠和 52 × 52 的悬浮球（逻辑像素）。切换会恢复窗口显示和鼠标交互。两种模式均可拖动和点击。
- 本机 WebView 存储会记住模式和位置。重启时若旧屏幕已移除，会回到屏幕中央。重接显示器后也可从托盘选“移回屏幕中央”。隐藏和鼠标穿透仅本次生效。
- 空闲 60 秒后小跃休眠，鼠标移入唤醒。任务执行时显示旋转标志，成功显示勾号，失败显示感叹号。系统开启减少动态效果时保留静态标志。
- 关闭面板会释放窗口，关闭桌宠会隐藏它。完全退出请使用托盘菜单。
- 如果无法连接，请先在终端运行 `engineer-cli --json system status`。确认 Node.js 在 PATH 中，修改环境变量后重启助手。单次任务超时为 10 秒。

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

实机检查时，在 100% 和 150% 缩放的两块屏幕间拖动，确认松手不会误开面板。开启穿透后点击桌宠下方的编辑器，再从托盘恢复点击。对照终端检查版本和架构，关闭面板后再次打开。分别记录仅托盘、桌宠空闲、面板打开时的 CPU 和总工作集，计入 WebView2 子进程。退出后确认进程结束。

## AI 对话

在任务中心右上角选择 **AI 对话**。首次填写服务的 API 地址和模型 ID，例如 `http://localhost:8000/v1` 和 vLLM 启动时配置的模型名。也支持完整的 `/v1/chat/completions` 地址。使用支持 OpenAI Chat Completions 流式接口的服务，按需填写 API Key。助手不会自行选择公网服务。

- 直连模型，不跟随重定向。HTTP 会明文传输请求和密钥，建议优先使用 HTTPS。每次请求最长 120 秒。服务需提供 SSE 文本增量并以 `[DONE]` 结束。
- 输入问题后按 Enter 发送，Shift + Enter 换行。可停止当前生成，关闭任务窗口也会取消对话。停止或失败后问题会回到输入框。
- API 地址、模型名和最近 10 轮成功对话以明文保存于本机 WebView 存储。下次发送会带上这些对话。点“清空对话”删除本机历史，切换服务地址或模型并保存也会清空。密钥只保留在当前任务窗口，改地址或关闭窗口后须重填。
- 默认不开启工具。开启后每次提问最多执行 4 步，每步调用一个工具。相同请求不会重复执行。服务需支持流式 function calling。对话展示工具执行顺序，查询不写入手动任务列表。
- 默认工具只返回版本与架构、技能名称与状态、更新策略与结果、PPT 主题名与 ID。另行勾选技能权限后，模型可获取内置技能名称并请求对应的 SKILL.md 正文（上限 32 KiB）。仅对可信模型开放。
- 请求安装单个 TRAE 全局技能时，桌面端先运行 `--dry-run skills install <name>` 并结束模型调用。检查名称、版本、目标路径后选择拒绝或确认。确认时重新预览，只有预览一致才执行 `--yes skills install <name>`。关闭窗口不会批准待处理的请求。安装路径不发给模型。
- 旧版 CLI 没有命令清单时仅提供原有四项只读查询。要体验技能读取与安装预览，可从同一次 Windows desktop 构建下载并解压 `engineer-cli-npm`，在解压目录执行 `npm install -g ./swartzmss-engineer-cli-0.1.0.tgz`。依赖需使用 npm 源或本地缓存，安装会替换全局版本。执行 `engineer-cli --json system capabilities` 核对。
- 示例提问：“先查我的本机环境，再列出已安装的 TRAE 技能。”或“读取 pptx 技能并说明使用方法。”或“帮我预览安装 pptx。”
