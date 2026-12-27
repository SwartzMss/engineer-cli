# Desktop 桌面助手开发指南

本指南适用于 `desktop/`（Tauri v2 + React 19 + TypeScript + Rust Windows 桌面助手）。根仓库 CLI 规范见 [../AGENTS.md](../AGENTS.md)。

## 1. 产品定位与硬边界

- **定位**：面向个人开发者的 Windows 轻量桌面 AI 协作台（主窗口默认 `1040×700`，参考 Multica Light 交互结构，但聚焦单人日常效率）。
- **禁止引入的概念**：不要添加工作区/组织切换器、成员计费、工单看板、独立「收件箱」一级页签或「知识库」一级页签。
- **固定主导航**：最左侧 `52px` 图标导航栏只保留 3 个一级模块 + 底部设置：**聊天 · 自动化 · 团队 + 设置**。
- **唯一对话引擎**：仅支持本机 **TRAE CLI（ACP）**，不恢复多 CLI 切换器；默认主智能体为 **Mika**（`general`），默认执行权限为 **Full 自动**（`full`）。

## 2. 核心交互约定（改动时请保持一致）

- **聊天**：
  - 侧边栏 `+` 弹出带搜索的智能体选择浮层；无会话空状态保持清爽，不显示多余顶栏与输入区。
  - 输入区支持原生拖拽本地文件/文件夹、多选文件、选文件夹与 `Ctrl+V` 贴图；不再为智能体单独提供「仓库目录选择器」开关。
  - **完成后再提醒**：对话运行中不在左侧「聊天」图标挂未读角标，仅在回复完成或待授权且用户不在当前会话时显示未读与桌宠气泡。
- **自动化**：
  - 左侧顶部平铺「最新动态」活跃项（待授权 > 失败 > 最新未读，最多显示 5 条，超出显示「查看全部」，无未读时极简折叠成一行，绝不挤占下方规则列表）；悬停单条提供快捷「标为已读 / 删除」，标题栏提供「全部已读 / 全部动态」。
  - 点击任意动态，右侧整屏展示详情阅读器（支持安全 Markdown 渲染、失败浅红告警卡、执行步骤、产物文件与跳转规则）；「全部动态」归档仅保留 **未读 / 全部** 两类（未处理的待授权项归入「未读」）。
  - 规则详情保持三段式：**运行指令/巡检项目 + 触发器卡片 + 纵向可展开运行历史**（实时流式进度、失败筛选、分页加载）。
  - 失败判定：CLI 巡检（`updates` 失败、`skills` 冲突）与 AI 业务失败（`[STATUS:FAILED]`）必须记录为 `failed`。
  - 删除规则、单条运行记录、单条动态与清空历史均须使用统一居中二次确认卡，且不得插入顶部提示条导致布局闪跳。
- **团队与弹窗**：
  - 「新建/编辑自动化」与「新建/编辑智能体」统一采用居中双栏 Studio 弹窗。
  - 智能体自动检测本机 `traecli models --json`（与 `~/.trae/traecli.toml` 默认模型）及本机已安装的 TRAE CLI Skills，支持分类搜索头像图标与 6 色底色（`avatar` 字段兼容 `<tone>` 与 `<tone>:<icon>`）。
- **设置、桌宠与托盘**：
  - 设置页采用左右两栏带搜索的分组导航，导航图标使用标准线性齿轮。
  - 有未读或待授权动态且未开启免打扰时，悬浮球显示红/橙角标，系统托盘小宠物以 4 帧弹跳动画提示；全部已读或免打扰时恢复静态图标。

## 3. 视觉体系与代码纪律

- **Design Tokens**：统一沿用 Stitch 方向 A（克制极简纸感）定义于 [`src/tokens.css`](src/tokens.css)——纯白画布 `#FFFFFF`、浅灰蓝侧栏 `#F6F7FB`、`1px` 细线 `#DFE1EC`、钴蓝主色 `#004AC6` / 浅钴容器 `#EEF0FF`，禁止引入旧版深绿/青色样式残留；时间戳、耗时与计数统一启用 `tabular-nums`。
- **图标与文案**：全界面简体中文；功能控件仅用干净的线性 SVG，不用 emoji 作界面按钮图标（用户自选的智能体头像除外），不使用 Unicode 箭头字符（`←` `→` `↗`）。
- **安全与零新增依赖**：
  - 优先复用现有能力，未经确认不新增 npm 或 Cargo 依赖，保持 `cargo test --locked` 通过。
  - Markdown 渲染必须输出安全 React 节点（见 [`src/MarkdownView.tsx`](src/MarkdownView.tsx)），禁止 `dangerouslySetInnerHTML`。
  - 面向前端暴露的 Tauri 命令须校验窗口来源（`window.label() == "main"` 或 `"pet"`）与输入边界。

## 4. 更新机制、构建与验证

- **共享 npm 更新源（方案 B）**：CLI 与桌面主程序共用 `~/.engineer-cli/auto-update.json` 的自定义 `registry`（留空沿用本机 `.npmrc`）。桌面端通过 [`src-tauri/src/updater.rs`](src-tauri/src/updater.rs) 拉取 `@swartzmss/engineer-assistant-win32-x64`，校验 PE 头与 SHA-256 后使用 Windows 原地原子重命名替换（`.exe` → `.exe.old`、`.exe.new` → `.exe`，失败回滚），下次启动清理 `.old`。打包命令：`npm run desktop:pack-release`。
- **本地重新编译 Release**：编译前先结束占用文件的运行实例，再构建并携带全局 npm 前缀启动：

  ```powershell
  taskkill /F /IM engineer-assistant.exe 2>$null
  Start-Sleep -Seconds 2
  cd desktop; npm run tauri -- build --no-bundle
  $env:npm_config_prefix = (npm prefix -g).Trim()
  Start-Process ".\src-tauri\target\release\engineer-assistant.exe"
  ```

- **PR 前必跑验证**（并同步更新根目录 [`CHANGELOG.md`](../CHANGELOG.md) 的 `## 未发布` 小节）：

  ```powershell
  cd desktop
  npm run build
  node --experimental-strip-types --test checks/placement.ts
  cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
  cargo test --locked --manifest-path src-tauri/Cargo.toml
  ```
