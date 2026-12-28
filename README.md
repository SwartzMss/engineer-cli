# engineer-cli

面向工程师与 AI Agent 的轻量 CLI，用于查询运行环境、更新 CLI、执行带证据核验的代码审查、生成与校验原生 PowerPoint（`.pptx`），以及管理 TRAE 中的内置 Skill。

项目采用 **TypeScript + Node.js**。工程师和 Agent 使用同一套命令，支持人类可读文本和单行 JSON。

Windows 用户可选用[桌面助手「小跃」](desktop/README.md)，点击桌宠或左击系统托盘图标打开 AI 对话，右击桌宠或托盘图标打开消息中心或设置。在「设置 → 自动化」可创建提醒或通过 TRAE CLI 运行 AI 任务，结果可在消息中心查看。可在「技能管理」查看 TRAE 技能和目录冲突，在「关于」查看本机环境和自动更新状态。开机自启动、角色装扮、窗口置顶、默认 CLI 和通知统一在设置中管理。AI 对话默认通过 ACP 连接已登录的 TRAE CLI，可切换本机已安装的其他 ACP 客户端。历史记录保存在本机，支持查看和删除，客户端支持时可继续原会话。桌面组件独立构建，不随 npm 包安装。

## Agent 能力发现

- `engineer-cli --json system capabilities` 从当前安装的命令树读取 `data.commands`，包含命令名、说明、访问类型和显式声明的写策略。清单只供发现，调用方仍需校验权限。
- `engineer-cli --json skills show pptx` 按精确名称读取随包发布的 `SKILL.md`，结果为 `data.name` 和 `data.content`。不接受文件路径。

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

### 本地调用频率限制

默认每条业务命令在任意连续 60 秒内最多启动 10 次。同一系统用户下，终端和不同 Agent 进程共用计数，换参数或工作目录不会重置。超限立即返回 `RATE_LIMIT_EXCEEDED`，请按 `error.details.retryAfterSeconds` 等待后再试。

可在 `~/.engineer-cli/rate-limit.json` 调整默认值、域共享上限和具体子命令上限。例如 `{"domains":{"ppt":20},"commands":{"ppt build":3}}` 表示整个 ppt 域每分钟合计最多 20 次，其中 ppt build 最多 3 次。其他子命令仍各限 10 次。详见[配置、豁免与验证示例](docs/rate-limit.md)。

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

打开 [本机统计后台](http://127.0.0.1:8788/)。页面每分钟刷新，支持近 7、30、90 个 UTC 日，含当日。示例模式只使用内存数据。后台默认监听 127.0.0.1，可用 DASHBOARD_PORT 修改端口。看板只读，无需登录。能访问该地址的浏览器均可查看汇总统计，无法查看单个环境或更改上报设置。请勿将后台端口转发到公网。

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

## 十六型人格自测（`personality`）

通过生活场景了解自己的偏好。原创趣味问卷，使用四组偏好与扩展的自我感受维度，共 16 个动物角色、32 种组合。非官方 MBTI，不用于诊断或招聘。答题、计分、图片导出均在本地完成，不保存答卷或修改协作偏好。

```bash
engineer-cli personality test           # 完整版 60 题
engineer-cli personality test --quick   # 快测 20 题
engineer-cli --yes personality html     # 新建 engineer-personality.html
```

终端每题输入 1–7，1 为非常不同意，4 为中立，7 为非常同意。输入 `-` 回退，Q 退出。用现代浏览器打开生成的 HTML，可从快测续答，下载 PNG。可用 `--output quiz.html` 指定新文件，已有文件不会覆盖。省略全局 `--yes` 或指定 `--dry-run` 只预览路径。

外向/内向（E/I）、实感/直觉（S/N）、思考/情感（T/F）、判断/感知（J/P）决定角色。后缀 A/T 表示面对压力和评价时偏自信或敏感。按题目方向将 1–7 转为 −3 到 +3，维度均值线性换算为左右两侧合计 100% 的倾向值，平分记 X。百分比只描述本次作答，不代表人群排名或准确率。

脚本用 `engineer-cli --json personality questions --quick` 读取有序题目及 scale，再向标准输入提供等量数字，可含空白。完整模式两处都去掉 `--quick`。旧版 A/B 答卷不能直接换算，请重新答题。JSON 的 type 包含后缀，base 为四字母类型，dimensions 的 left/right 为百分比。无效答案退出码为 2。

```bash
echo 71567321541237563457 | engineer-cli --json personality test --quick
```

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

## Agent 自检与优化建议（`feedback`）

在任务中遇到 CLI 参数试错、多轮往返过多或 Skill 指引含糊等卡点时，可由用户显式要求复盘，或由 Agent 在确实出现摩擦时克制询问，再将脱敏后的结构化优化建议记录到本地 `~/.engineer-cli/feedback.json` 并按需上报到内网接收服务（`POST /v1/feedback`），供维护者在只读看板的 [优化建议](http://127.0.0.1:8788/#feedback) 视图中查看汇总与热点。

```sh
# 预览提交（支持 CLI 参数或 --stdin 传入 JSON；未加 --yes 不会写入或联网）
engineer-cli --json feedback submit \
  --target-type cli --target "ppt build" --category repeated_retries --severity high \
  --summary "标准版式互斥字段报错提示不够直观，导致连续重试。" \
  --suggestion "在 PPT_SPEC_INVALID 提示中附带冲突字段路径和推荐拆分示例。" \
  --commands "ppt build" --retries 3 --error-codes PPT_SPEC_INVALID

# 确认后提交（若已开启使用统计或配置 ENGINEER_CLI_FEEDBACK_ENDPOINT / ENGINEER_CLI_TELEMETRY_ENDPOINT 则自动上报，否则仅存本地）
engineer-cli --yes --json feedback submit --stdin < suggestion.json

# 仅保存在本地不联网
engineer-cli --yes --json feedback submit --local-only --stdin < suggestion.json

# 查看本地记录 / 补传待上报记录 / 删除本地记录
engineer-cli --json feedback list
engineer-cli --yes --json feedback sync
engineer-cli --yes --json feedback remove <id>
```

说明：

- `feedback submit`、`sync`、`remove` 均为 `write` 命令，默认只预览，必须加全局 `--yes` 确认执行，`--dry-run` 始终优先。
- 客户端与服务端均会拦截包含私钥、Bearer Token、常见 API Token 前缀的输入，并在预览阶段对本地用户绝对路径、邮箱等潜在隐私信息给出警告。
- 若已开启使用统计且指向同一接收端，`feedback submit` 直接复用现有环境的 Bearer 鉴权凭证，无需重复注册；离线或网络失败时仍会以 `pending_upload` 保存在本机，后续可用 `feedback sync` 幂等补传。

## 代码审查（`review`）

内置纯 TypeScript 实现的只读代码审查工作流（零 Python 依赖），默认审查 MR diff，支持离线提交比较、条件触发红蓝对抗复核、原生 C/C++（QNX / Android Native / T-Box）编译变体与多跳头文件分析，以及按需 `full` 全仓审查：

```bash
# 1. 准备 MR diff 审查上下文、风险分级、候选模板与审查简报
engineer-cli --json review prepare --repo "<LOCAL_REPO>" --base "<DIFF_BASE_SHA>" --head "<HEAD_SHA>" --exact-base --out-dir .review

# 如遇 patch_too_large 超大文件，按 UTF-8 安全字节边界分片读取
engineer-cli --json review extract-patch --repo "<LOCAL_REPO>" --base "<DIFF_BASE_SHA>" --head "<HEAD_SHA>" --exact-base --path "<FILE>" --offset 0 --max-bytes 65536

# 2. Agent 写入 .review/candidates.json 后执行固定提交证据核验并生成全部报告
engineer-cli --json review finalize --repo "<LOCAL_REPO>" --dir .review

# 全仓审查准备
engineer-cli --json review prepare --repo . --mode full --out-dir .review
```

`review prepare` 可按需附带 `--sarif`（配 `--strip-prefix`）、`--compile-commands`（可重复传入多个目标库）与 `--run-static`；`review finalize` 一次性产出 `.review/verified.json`、`.review/report.md`、`.review/report.sarif` 和 `.review/gitlab-comments.json`（支持 `--start-sha` 覆盖 GitLab `diff_refs.start_sha`）。完整审查规则随包提供在 `skills/code-review/` 中，可通过 `engineer-cli --yes skills install code-review` 安装到 TRAE。

## 原生 PPT 制作与校验（`ppt`）

推荐用内置 `pptx` Skill 将需求或资料整理为以下 `deck.json`。也可手工编写，CLI 本身不调用模型。

```json
{"title":"交付计划","slides":[
  {"layout_id":"cover","title":"交付计划"},
  {"layout_id":"timeline","title":"上线前的两步检查","items":[
    {"title":"周三","body":"测试组完成关键功能回归"},
    {"title":"周五","body":"发布负责人确认回退方案"}]}
]}
```

运行 `engineer-cli --json ppt build --input deck.json --out report.pptx`。使用 [标准槽位](skills/pptx/SKILL.md) 时，整稿支持全部 14 种语义版式（含原生 `table`、`layers` 分层架构、`matrix` 2×2 四象限与带解读栏的 `chart`）与 10 套内置主题色板，按内容自动适配中文/拉丁字体（并同步写入主题 `<a:ea>`/`Hans` 字体槽位）、选择列数、尝试行式卡片、有限缩字并均衡拆页，同时支持每页 `subtitle`、`source` 与统一 `footer`。输出的 `data.layoutReport` 提供新增页数 `slidesSplit`、缩字号槽位数 `fontReduced` 和每页来源 `pages`（`source` 从 1 开始）。写文件前检查内容框边界及相交情况，并回读文本、表格、图片引用和图表数据。槽位仍放不下时返回 `PPT_SPEC_INVALID`。

### 多阶段效果图样张与全稿交互预览（零外部依赖）

配套 `pptx` Skill 默认采用「大纲确认 → 风格效果图样张选款 → 全稿构建+预览 → 验收微调」5 阶段工作流，无需安装 LibreOffice 或 Python 即可 1 秒产出离线单文件 HTML/SVG 视觉预览：

```bash
# Stage 2：从代表页生成 2–4 套风格对比效果图画廊（支持按方案总览、同页横向对比与点击放大）
engineer-cli --json ppt mockup --input sample.json --out style-board.html --themes midnight-executive,teal-trust,warm-terracotta

# Stage 4：生成整套演示稿交互预览（单页演示 + 总览网格 Contact Sheet + 演讲者备注与排版诊断）
engineer-cli --json ppt preview --input deck.json --out preview.html

# 探查公司母版结构（尺寸、色板、中英文字体、各版式明暗极性、品牌图形安全区与 layout_id 映射）
engineer-cli --json ppt template-inspect company.potx
```

### 使用公司模板

```bash
engineer-cli --json ppt template-inspect company.potx
engineer-cli --json ppt mockup --input sample.json --template company.potx --out style-board.html
engineer-cli --json ppt build --template company.potx --input deck.json --out report.pptx
```

使用上面的 `layout_id` 格式，不设置 `theme` 或 `--theme`。指定本地宽屏（13.333 × 7.5 英寸）的 `.pptx` 或 `.potx`，输出到单独的 `.pptx`。CLI 从第一套母版按页面类型匹配版式，导入主题颜色、字体、母版和所选布局的静态背景、Logo、页眉页脚及内嵌图片，并自动安全剥离 `tags`/页脚外链等无害母版关系、自适应深色内容页背景上的正文文字对比度。模板的旧幻灯片、备注以及单独粘在旧幻灯片上的图片不会迁移。

检查 `data.templateReport` 中的母版路径 master、各页版式名 layouts、导入图片数 images 和建议预览的页码 reviewPages（从 1 开始）。外链图片、不支持的嵌入式母版关系、尺寸错误、尝试覆盖模板等会返回 `PPT_TEMPLATE_INVALID`。

原有 `type` 格式继续支持高级定制，不能与 `layout_id` 混用。以下是进阶工作流。

内置纯 TypeScript 实现的原生 PowerPoint（`.pptx` / `.potx`）构建、预览、读取、主题注入与 OOXML 校验工作流（基于 `pptxgenjs`、`jszip` 和 `@xmldom/xmldom`，零 Python 依赖）：

```bash
# 1. 查看 10 套内置主题色板与 Office 安全字体
engineer-cli --json ppt themes

# 2. 先出风格效果图样张（支持 --themes 或 --template）
engineer-cli --json ppt mockup --input sample.json --out style-board.html

# 3. 按声明式 deck.json 构建原生可编辑 .pptx + 生成全稿交互预览 preview.html
engineer-cli --json ppt build --input deck.json --out output.pptx
engineer-cli --json ppt preview --input deck.json --out preview.html

# 4. 内容与形状 QA：纯 TS 提取逐页文本、表格、图表、图片 alt、备注、中英文占位符与形状坐标（--shapes）
engineer-cli --json ppt inspect output.pptx --out output.md --shapes

# 5. 文件 QA：校验 XML 完整性、关系链、十六进制色值、虚线样式与 PowerPoint 图表陷阱
engineer-cli --json ppt validate output.pptx --strict

# 6. 对自定义 pptxgenjs 脚本产出的 .pptx 注入主题并自动修复 autoZero/ZIP 目录项
engineer-cli --json ppt theme deck.pptx --preset teal-trust --out themed.pptx

# 7. 模板编辑：防 Zip Slip 安全拆包与重新打包
engineer-cli --json ppt unpack template.pptx --out-dir ./unpacked
engineer-cli --json ppt pack ./unpacked --out edited.pptx
```

### PPT 排版检查与自动降级

```bash
engineer-cli --json ppt qa output.pptx --out-dir previews
```

默认自动检测 PATH 中的 LibreOffice（`soffice`）和 Poppler（`pdftotext`、`pdftoppm`）。三者都可执行时生成逐页 PNG 并检查 PDF 中的文字位置。缺少任一工具时直接做静态检查，仍然输出报告，无需安装办公软件。工具运行出错、超时、输出不完整和文件损坏都会报错，不会降级。

| 参数 | 行为 |
| --- | --- |
| 不传参数或 `--mode auto` | 优先视觉检查，缺工具时自动改用静态检查 |
| `--mode static` | 只做静态检查，不探测或启动外部工具 |
| `--mode visual` | 必须渲染，缺少工具时返回 `PPT_QA_TOOL_MISSING` |
| `--strict` | 保留原有行为，等同 `--mode visual --strict` |
| `--mode auto --strict` | 允许降级，实际检查发现问题时仍返回 1 |

每次在输出目录下新建 `qa-*` 目录并保存 `report.json`。先看 `data.mode` 和 `data.visualChecked`，再看 `data.passed`。通过只表示本次检查未发现问题。自动降级时 `missingTools` 列出找不到的程序，`visualChecked` 为 false，`pages[].image` 为 null。显式选择 static 时 `missingTools` 为空数组。

- 静态模式检查 OOXML 结构、越界、占位符和直接定位的水平文本框是否大幅相交。框相交不代表文字一定重叠，静态检查无法判断实际换行、裁切或字体替换。
- 视觉模式输出 PNG，比对 PDF 文字与源文件的文字、文本框。按 `reviewPages` 的页码（从 1 开始）查看 `pages[].image` 和 `pages[].findings`，同时检查 `warnings`。可用构建结果的 `layoutReport.pages[页码-1].source` 定位源 JSON 页。图片遮挡、旋转和分组对象、文字对比度仍需看图。LibreOffice 的排版可能与 PowerPoint 或 WPS 不同。

仅处理可信的本地文件。无需 Python 或模型服务。渲染工具单次执行限时 120 秒，临时目录在结束后清理，源文件保持不变。报告和预览可能包含内部资料，按原稿保管。

| 结果 | 退出码 | JSON |
| --- | --- | --- |
| 检查完成 | 0 | 查看 `data.passed`，非严格模式发现问题仍返回报告 |
| 严格模式发现问题或校验警告 | 1 | `PPT_QA_REVIEW_REQUIRED`，报告在 `error.details` |
| 要求视觉检查但缺少工具 | 2 | `PPT_QA_TOOL_MISSING` |
| 输入、转换或输出失败 | 2 | `PPT_QA_FAILED` 或参数错误 |

配套的 `pptx` Skill（含 12 种页面类型 JSON 规范、中英文排版与视觉设计参考、`pptxgenjs` 进阶避坑及模板编辑指南）随包提供在 `skills/pptx/` 中，可通过 `engineer-cli --yes skills install pptx` 安装到 TRAE。

## Agent Skill

npm 包随附 `engineer-cli`、`code-review`、`pptx` 和 `dev-wrapped` 四个内置 Skill。安装 CLI 后，可将它们部署到 TRAE。

其中 `dev-wrapped` 为独立情绪价值复盘卡片 Skill（纯 Node.js、零外链离线可用），一期支持本地 Git 与只读 GitLab API，并预留了公司问题单系统的标准 JSON 扩展脚手架，可通过 `engineer-cli --yes skills install dev-wrapped` 安装。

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
│   │   └── domains/           命令域定义（system、skills、preferences、feedback、personality、review、ppt）
│   ├── handlers/              命令处理与结果组织
│   └── hooks/                 全局前置检查
├── runtime/                   本机运行时、代码审查引擎（review/）与 PPT 引擎（ppt/）
├── presenters/                JSON / text 统一输出
└── utils/                      错误、安全策略和进程工具

skills/                         Agent Skills
skill-template/                 Skill 模板
test/                           自动化测试
docs/                           架构与调用链说明
```

详细分层、懒加载边界、输出契约和写操作安全策略见 [架构说明](https://github.com/SwartzMss/engineer-cli/blob/main/docs/architecture.md)。
