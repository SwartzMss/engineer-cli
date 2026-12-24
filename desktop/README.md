# 小跃 · Windows 桌面助手

第一版提供桌宠、系统托盘和本机环境检查。仅调用 `engineer-cli --json system status`，没有后台轮询、模型连接或任意命令执行入口。现有 CLI 用户无需安装桌面依赖。

## 试用

在 Windows x64 上准备 WebView2、Node.js 22.12+ 和已全局安装的 CLI。可从 GitHub Actions 的 Windows desktop 成功运行中下载 `engineer-assistant-windows-x64`，解压后运行未签名的 `engineer-assistant.exe`。它不包含 Node.js、CLI 或 WebView2。

默认从 `%APPDATA%\npm\node_modules\@swartzmss\engineer-cli\dist\cli.js` 加载。使用自定义 npm 前缀时，在同一个 PowerShell 中执行以下命令。

```powershell
$env:npm_config_prefix = npm prefix -g
.\engineer-assistant.exe
```

- 单击小跃打开本机环境，拖动移动窗口。检查时间来自 CLI 返回的时间戳，点击“重新检查”可刷新。
- 右击系统托盘图标可直接查看环境、隐藏桌宠或启用整窗鼠标穿透。选“显示小跃并恢复交互”可取消穿透。
- 托盘可切换 108 × 108 的桌宠和 52 × 52 的悬浮球（逻辑像素）。切换会恢复窗口显示和鼠标交互。两种模式均可拖动和点击。
- 本机 WebView 存储会记住模式和位置。重启时若旧屏幕已移除，会回到屏幕中央。重接显示器后也可从托盘选“移回屏幕中央”。隐藏和鼠标穿透仅本次生效。
- 空闲 60 秒后小跃休眠，鼠标移入唤醒。环境检查时显示旋转标志，成功显示勾号，失败显示感叹号。系统开启减少动态效果时保留静态标志。
- 关闭面板会释放窗口，关闭桌宠会隐藏它。完全退出请使用托盘菜单。
- 如果无法连接，请先在终端运行 `engineer-cli --json system status`。确认 Node.js 在 PATH 中，修改环境变量后重启助手。单次检查超时为 10 秒。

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
