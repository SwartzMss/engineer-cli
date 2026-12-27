# 变更记录

## 未发布

- 小跃桌面助手完成第二轮 Multica 交互精修与 TRAE CLI 原生集成：
  - **默认主助手 Mika & 悬浮选人**：默认主智能体升级为 `Mika`（保留并自动迁移旧默认配置）；聊天栏 `+` 改为带实时搜索与在线状态点的悬浮智能体选择卡片，空状态收口为简洁引导并去除重复顶栏与冗余「新建对话」按钮。
  - **聊天文件与目录附件**：支持直接拖拽本地文件/文件夹进窗口、回形针多选文件、文件夹按钮选目录以及 `Ctrl+V` 粘贴截图；移除智能体里冗余的「仓库目录选择器」单独开关。
  - **自动发现本机 TRAE CLI Skills**：自动扫描 `~/.trae/skills`、`~/.trae-cn/skills`、`~/.agents/skills` 与 `.system` 目录中真实已安装的技能，支持搜索浏览 `SKILL.md` 并在智能体配置页直接按需勾选优先使用的 Skills。
  - **独立双栏「新建/编辑自动化」工作台与左右分栏「设置」**：自动化新建/编辑升级为居中双栏 Studio 弹窗（左侧 Runbook 编辑器 + 右侧输出模式/执行者/定点与间隔时间表）；设置页重构为左右两栏带搜索的分组导航并替换为标准机械齿轮图标；暂时隐藏知识库导航入口。
  - **完成后再提醒**：后台聊天运行中不再在左侧聊天图标挂未读角标，改为仅在回复完成（或待权限确认）且用户不在当前会话时显示未读角标，窗口失焦时触发桌宠单行气泡与提示音，点击气泡直达对应会话。

- 小跃桌面助手按 Multica 现代浅色双栏工作台（`1040×700`）重构，不引入工作区概念，聚焦「收件箱 / 聊天 / 知识库 / 自动化 / 团队」五大正交模块：
  - **团队（CLI Agents）**：左侧花名册 + 右侧即时配置面板，内置 4 位专职 Agent（通用助手、代码评审官、PPT 设计师、复盘分析官），支持本地自由增删改自定义 Agent，配置名称、System Prompt、挂载技能、关联知识文档、默认权限与仓库目录选择器；侧边栏直列团队成员与实时运行状态灯，点名即可开聊。
  - **知识库**：本地 Markdown 知识文档双栏编辑器（可挂载给任意 Agent 自动注入上下文，或一键带文档去对话），并集成全局偏好记忆（`preferences.json`）与内置技能库（右侧实时预览 `SKILL.md` 与安装/更新/卸载）。
  - **多 Agent 并行聊天与自动化**：支持多会话后台并行执行与左侧「进行中」置顶、Windows 原生文件夹选择器、三档权限便捷切换（默认 `Full 自动`）、实时执行轨迹与产物文件一键打开；自动化支持双栏 Runbook 编辑与执行历史流，支持指派任意 Agent 与自适应间隔单位（分钟/小时/天）；收件箱升级为双栏 Master-Detail 预览。无需修改原有 CLI 配置或脚本。

- 小跃的 AI 对话新增「历史记录」，从本版本起将已完成的聊天以明文保存在本机，可通过支持恢复的原客户端继续对话。「管理」中可改名、删除或清空。

- 小跃新增「设置 → 自动化」，可创建提醒或使用 TRAE CLI 运行 AI 任务。原定时检查自动迁移为两条内置任务，保留启用状态和免打扰设置。执行记录在本机保留 30 天，消息中心跨重启保留最近 50 条消息。无需修改 CLI 配置或脚本。

- 小跃新增「设置 → 角色装扮」，可在六个角色、桌宠和悬浮球两种模式、三档大小之间切换。悬浮球使用与角色搭配的浅色背景。选择自动保存，已有用户保留原模式和位置，默认角色为小跃、大小为中号。

- 新增 `feedback` 命令域（`feedback submit / list / sync / remove`）、服务端 `POST /v1/feedback` 与只读看板「优化建议」视图（`#feedback` / `GET /feedback`），并在 `engineer-cli` Skill 中加入克制的任务后体验复盘指引（支持显式复盘和出现多次报错/绕路时的摩擦询问）。提交默认预览并内置密钥拦截与隐私提醒，确认后存本机并按需复用鉴权通道幂等上报，无需更改原有命令用法；升级时请先升级服务端再升级 CLI。

- 小跃的 AI 对话、消息中心和设置可在独立窗口中同时使用。消息列表为空时只显示「暂无未读消息」。单击桌宠或左击托盘图标直达 AI 对话，桌宠、悬浮球与托盘共用右键菜单，保留 AI 对话、消息中心、显示或隐藏、设置和退出。各窗口不再弹出浏览器右键菜单，对话保留文字编辑操作。「设置 → 常规」可调整开机自启动、窗口置顶和位置。AI 对话固定底部输入框，消息独立滚动。「查看技能」和「检查环境」可快速填入问题。「设置 → AI 对话」可选择默认 CLI，不再显示连接状态。小跃启动时始终显示，开机自启动默认关闭。移除鼠标穿透功能，无需手动清理旧配置。

- 小跃修复：单轮 5 分钟超时不再计入等待授权确认的时间；桌宠位置恢复失败时消息中心仍会启动。无需调整配置。

- 新增本地命令限流。默认每条业务命令在连续 60 秒内最多调用 10 次，可通过 `~/.engineer-cli/rate-limit.json` 配置域总量和子命令上限。脚本遇到 `RATE_LIMIT_EXCEEDED` 时请按 `error.details.retryAfterSeconds` 等待。

- personality 改用通用生活场景、七级选项和 A/T 后缀，离线页内置 16 个动物角色。脚本需将快测从 16 题改为 20 题，重新采集 1–7 数字答案（不再接受 A/B）。type 带后缀，dimensions 由四组票数改为五组百分比。

- 年终卡片新增火影忍者、海贼王、龙珠、名侦探柯南、三国演义和西游记。使用 `--cast all` 跨系列匹配 68 位角色并查看战斗与团队人格。默认仍关闭角色画像，无需更改旧脚本。

- `dev-wrapped` Skill 新增英雄角色画像能力（`--cast marvel` / `--persona-pack <file.json>` / `--character <id>` / `--avatar <image>`）：内置 8 位漫威工程角色加权匹配器（含隐藏副人格 `runnerUp`）与 8 套原创矢量 SVG 图腾，三套卡片皮肤自动联动角色配色，支持离线 Base64 内嵌本地头像且兼容旧版 `recap.json` 与 `--safe --strip-raw` 物理脱敏。

- 新增只读命令 `system capabilities` 和 `skills show <name>`。

- 小跃 AI 对话改用本机 ACP 客户端，默认使用 TRAE CLI。移除自定义 API 地址、密钥和模型设置。请先在终端登录相应 CLI。工具由所选 CLI 调度，授权请求支持逐次确认。新对话不再导入旧的本地历史。

- 小跃新增消息中心与免打扰。可选每 15 分钟检查 TRAE 技能冲突和上次更新结果，默认关闭，不改变原有 CLI 自动更新策略。

- 小跃移除任务中心、操作记录和 PPT 主题入口。TRAE 技能和目录冲突移至「设置 → 技能管理」，本机环境和自动更新状态移至「设置 → 关于」。CLI 命令和安装方式不变。

- 小跃新增悬浮球模式，自动记住显示模式和位置，可从托盘移回屏幕中央。桌宠会显示休眠、检查中、成功与失败状态。

- 新增可选的 Windows 桌面助手「小跃」，支持拖动、托盘隐藏和本机环境检查。现有 CLI 安装、命令和 JSON 格式不变。

- `ppt qa` 默认检测渲染工具，缺少工具时自动输出静态报告，无需安装办公软件。报告新增 mode、visualChecked、missingTools，静态模式的 pages[].image 为 null。依赖 PNG 的脚本请使用 `--mode visual`。仅传 `--strict` 仍强制视觉检查，允许降级时用 `--mode auto --strict`。不影响 ppt build。

- 新增独立 `dev-wrapped` TRAE Skill（纯 Node.js、零依赖、内网离线可用）：一期支持本地 Git 仓库与只读 GitLab API 采集，并内置统一 Provider 数据契约与问题单扩展脚手架，可一键生成支持脱敏切换的三皮肤交互式卡片（编程小票风 / 赛博终端风 / RPG 角色面板风 HTML & SVG）、终端小票及述职素材草稿。

- 新增可选的 `ppt qa <file.pptx> --out-dir previews`，在本机用 LibreOffice 和 Poppler 渲染 PNG，按页报告文字越界、疑似溢出、重叠和缺字。每次独立保存 report.json 与预览图，`--strict` 在发现问题时返回 1。原有构建和文件校验无需安装这些工具。

- 新增 `ppt build --template company.potx`，也支持宽屏 .pptx。标准版式可继承第一套母版、匹配的布局、主题字体与嵌入图片，返回 `data.templateReport`。请使用独立 .pptx 输出路径并移除 theme。新增纯 JS 依赖 `@xmldom/xmldom`，离线安装时一并缓存。不传模板的用法不变。

- 标准 PPT 在可容纳的最少页数内均衡分配条目，例如 5 张短卡片分成 3+2。同页同类文字统一字号，`fontReduced` 统计实际缩小的全部槽位。调整封面、列表、时间轴、双栏对比和指标页样式，JSON 无需更改。

- `ppt build` 新增固定版式 `layout_id`（内置 pptx Skill 默认使用），自动缩字、按项分页并回读输出，标准模式返回 `data.layoutReport`。旧 `type` 格式仍可用。图表轴与数据长度不匹配、散点图 X 轴不一致、全幅图片带列表、要点页同时指定图片和侧栏、侧栏同时给正文与列表等会丢失内容的输入现在返回 `PPT_SPEC_INVALID`（退出码 2），请按字段提示拆开或修正。

- 新增纯 TypeScript 实现的 `ppt` 命令域（`ppt themes`、`ppt build`、`ppt inspect`、`ppt validate`、`ppt theme`、`ppt unpack`、`ppt pack`）及内置 `pptx` TRAE Skill：基于 `pptxgenjs` + `jszip`、零 Python 依赖，支持声明式 JSON 生成 12 种原生可编辑页面、10 套主题色板自动注入 `theme1.xml`、纯 TS 提取文本/表格/图表/备注与占位符残留、OOXML 与 PowerPoint 兼容陷阱校验及防 Zip Slip 模板拆包/打包，并接入统一 JSON 输出与使用统计。

- 新增纯 TypeScript 实现的 `review` 命令域（`review prepare`、`review finalize`、`review extract-patch`）及内置 `code-review` TRAE Skill，支持 MR diff 与全仓审查、固定提交证据与反证核验、原生 C/C++（QNX / Android Native / T-Box）上下文收集、SARIF 导入、静态分析及 Markdown / SARIF / GitLab MR 评论输出，不再依赖 Python，并接入统一 JSON 输出与使用统计。

- 多个 CLI 可通过可信内网 HTTP 向同一服务上报。新增 npm run start:services 同时启动接收端和后台。启用时可从 ENGINEER_CLI_TELEMETRY_ENDPOINT 读取地址，未设置时仍需 --endpoint。先升级服务端再升级 CLI。持有恢复凭证的环境过期后显示 recovery_pending，下次推送自动换发 Token。

- 使用统计改为按环境自动注册和 Bearer 鉴权。新接收端拒绝旧客户端的无凭证上报，请同步升级。统计看板改为只读，概览与增长分析无需登录。移除管理员账号、环境管理及 /admin 接口，读取汇总数据请改用 /stats 和 /growth。

- 统计后台新增增长分析，可比较两个周期的活跃环境、首次活跃环境、命令增减和查看次日及第 7 日留存，无需更改 CLI 配置。

- 新增本机统计后台，可查看活跃环境、命令排行、执行结果、系统和版本分布。运行 npm run start:dashboard 启动。

- npm 全局安装默认每 24 小时随命令检查一次更新。用 `system auto-update enable` 开启自动安装，用 `disable` 停止自动检查。设置变更需加 `--yes` 确认。
- 新增默认关闭的 `system telemetry` 和独立的 TypeScript + SQLite 接收服务。开启后，成功升级或每日到期时批量上报。原有命令 JSON 和退出码保持不变。

- 新增 `preferences list/add/edit/remove`。Skill 首次启用时读取本机个人协作偏好，可在不同仓库与 IDE 中复用。
- GitLab、Jenkins 和 GDB 调试由 Agent 使用各自可用的工具处理。
- 更正总入口 Skill 的 JSON 说明，Agent 可以读取写操作的预览结果。
- `--timeout` 超出取值范围或格式错误时，CLI 会在执行请求前返回参数错误。
- 从源码链接运行 `system update` 时，CLI 会提示更新并重新构建源码，或改为安装 npm 包。
- 单个 TRAE Skill 的管理标记为 JSON `null` 时，将该 Skill 标记为冲突，并继续列出其他 Skill。

## 0.1.0

首次公开发布 `@swartzmss/engineer-cli`。

- 可使用 `system status` 查询 CLI 版本和本地运行环境。
- 随包提供 `engineer-cli` TRAE Skill，支持安装、更新和卸载。
- 可通过 `system update` 查询 npm 上的最新版本、查看变更记录和安装更新。
