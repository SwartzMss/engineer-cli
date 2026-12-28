# PPT 5 阶段工作流剧本与场景蓝图

本文档配合 [SKILL.md](../SKILL.md) 使用，定义完整制作流程的工作区约定、人工确认卡点（Gates）、常见汇报 Storyline 蓝图以及按页局部精修规范。

---

## 一、工作区目录约定（`.ppt-work/<slug>/`）

每份正式演示稿在当前目录建立独立工作区，保证每一阶段的产物可追溯、可独立返工：

```text
.ppt-work/<slug>/
├── outline.md          # Stage 1：叙事大纲、每页结论与版式节奏规划
├── sample.json         # Stage 2：3 张代表页样张 spec
├── style-board.html    # Stage 2：2–3 套视觉方向效果图对比画廊（交用户选款）
├── assets/             # Stage 3（按需）：架构图、截图、配图等本地图片资源
├── deck.json           # Stage 4：完整声明式演示稿源数据（唯一真源）
├── preview.html        # Stage 4：全稿交互预览（单页精看 + 总览 Contact Sheet）
└── qa/                 # Stage 5：ppt qa 静态或视觉验收报告及 PNG 截图
```

最终交付的原生 `.pptx` 输出到用户指定路径（如 `./Q4-架构评审.pptx`），不覆盖历史模板或原稿。

---

## 二、Stage 1：`outline.md` 标准模板与自检

输出大纲给用户拍板时，使用紧凑清晰的表格结构：

```markdown
# <演示稿标题> — 叙事大纲

- **受众**：<例如：研发 VP & 各业务线架构师>
- **场景**：<现场 15 分钟口头汇报 / 离线飞书预读材料>
- **核心目标**：<听完后希望对方拍板或记住的 1 句话>
- **预计页数**：<例如：11 页（约 1.5 分钟/页）>
- **拟推荐视觉方向（Stage 2 供选）**：<例如：midnight-executive / teal-trust / charcoal-minimal>

| 页码 | 章节 | Action Title（结论型标题） | 拟用版式 | 核心信息与数据/配图规划 |
| :--- | :--- | :--- | :--- | :--- |
| 01 | 封面 | Q4 平台稳定性与构建提效复盘 | `cover` | 副标题 + 团队/日期 |
| 02 | 结论 | 增量缓存与分片使 CI P95 下降 62% | `metrics` | 3 个核心大数字 + 同比数据 |
| 03 | 现状 | 旧构建链路存在三大瓶颈 | `cards` | 3 列卡片拆解根因 |
| 04 | 架构 | 新一代四层构建调度架构 | `layers` | 接入层/调度层/缓存层/执行层 |
| 05 | 对比 | 单轮常规审查 vs 高危红蓝复核 | `comparison` | 两侧分点对比适用面与收益 |
| 06 | 趋势 | 近四个季度发布频次增长 3.2 倍 | `chart` | 柱状图 + 右侧 2 条核心洞察 |
| 07 | 明细 | 各核心仓库接入进度与覆盖率 | `table` | 4 列表格 + 数据来源注脚 |
| 08 | 决策 | Q1 优先级评估矩阵 | `matrix` | 影响面 × 改造成本 2×2 象限 |
| 09 | 计划 | 三阶段灰度推广路线图 | `timeline` | 1 月 / 2 月 / 3 月里程碑 |
| 10 | 尾页 | 需要本次会议确认的 2 项决议 | `closing` | 下一步行动人 + 截止时间 |
```

### Stage 1 节奏自检清单（交付用户确认前必查）
- [ ] **一页一结论**：内容页标题是观点/结论句（如“CI 耗时下降 62%”），不是空泛词（如“CI 介绍”），末尾不加句号。
- [ ] **版式多样性**：连续使用相同内容版式**不超过 2 页**；全稿至少混用 3 种以上内容版式。
- [ ] **数据真实性**：所有数字、百分比、日期均有来源；缺数据时改用结构化定性版式，不硬塞假数据图表。
- [ ] **密度匹配场景**：现场口讲每页 ≤ 4–5 条短句，详细展开写进 `notes`；离线预读可用 `table` 与 `heading + detail` 补齐自解释语境。

---

## 三、Stage 2：效果图样张选款组合建议

挑 3 张最能体现全稿视觉差异的页写入 `sample.json`（推荐：`cover` + 1 张结构页 + 1 张数据/对比页），按汇报场景挑选 **3 套差异化主题**运行 `ppt mockup`：

| 汇报场景 | 推荐 `--themes` 对比组合（A / B / C） |
| :--- | :--- |
| **高管汇报 / 架构评审** | `midnight-executive,charcoal-minimal,ocean-gradient` |
| **工程效能 / 技术分享 / SaaS** | `teal-trust,ocean-gradient,sage-calm` |
| **产品发布 / 商业 Pitch** | `coral-energy,midnight-executive,warm-terracotta` |
| **年度复盘 / 述职 / 总结** | `berry-cream,midnight-executive,forest-moss` |
| **故障复盘（Postmortem）** | `cherry-bold,charcoal-minimal,midnight-executive` |

生成 `style-board.html` 后，提醒用户在浏览器里切换「按方案总览」和「同页横向对比」，点击任意页放大细看，然后回复选定的方案编号或微调要求（例如：“选方案 B，标题字再精简点，封面补日期”）。

---

## 四、5 类高频工程汇报 Storyline 蓝图

### 1. 研发周报 / 月报（6–9 页）
`cover` → `metrics`（核心交付/质量 KPI）→ `cards`（重点项目进展）→ `table`（各需求/里程碑状态明细）→ `chart`（缺陷/吞吐趋势）→ `comparison`（风险项 & 缓解措施）→ `closing`（下周计划与依赖确认）

### 2. 技术方案 / 架构评审（10–14 页）
`cover` → `agenda` → `bullets`（业务背景与约束指标）→ `layers`（整体分层架构）→ `image-text`（核心数据流/时序图）→ `comparison`（方案 A vs 方案 B 权衡）→ `matrix`（风险与收益象限）→ `table`（接口契约 / 容量估算）→ `timeline`（灰度迁移与回退计划）→ `closing`（待评审确认清单）

### 3. 故障复盘 Postmortem（8–10 页）
`cover`（`cherry-bold` 或 `charcoal-minimal`）→ `metrics`（影响时长/受影响面/SLA 损耗）→ `timeline`（精确到分钟的故障发现-定位-止血-恢复时间线）→ `layers`（故障传导链路与薄弱点）→ `bullets`（5-Why 根因拆解）→ `comparison`（暴露的盲区 vs 有效兜底）→ `table`（Action Items：改什么 / 负责人 / DDL / 验收标准）→ `closing`

### 4. 项目立项 / 产品 Pitch（10–12 页）
`cover` → `metrics`（痛点规模/机会数据）→ `comparison`（现状痛点 vs 目标体验）→ `layers` 或 `cards`（核心解法与壁垒）→ `image-text`（原型/案例效果）→ `chart`（ROI / 预期增长曲线）→ `table`（资源投入与里程碑）→ `timeline`（落地节奏）→ `closing`（资源诉求与决策项）

### 5. 工程师晋升 / 年终述职（10–14 页）
`cover` → `metrics`（年度核心量化成果）→ `agenda`（三大战役/职责域）→ `section` + `cards`/`layers`/`chart`（逐个核心项目按 STAR 讲清难点、解法与结果）→ `comparison`（个人能力沉淀 & 团队影响力）→ `timeline`（明年技术规划）→ `closing`

---

## 五、Stage 5：按页局部精修协议

收到用户反馈（如“第 5 页字太密”、“第 8 页换成表格”）时：
1. 读取上次 `ppt build` 返回的 `data.layoutReport.pages[页码 - 1].source`（1-based），精准定位 `deck.json` 中 `slides[source - 1]`。
2. **只修改受影响的源页**（拆分长项、换更合适的 `layout_id`、增删 `subtitle`/`source`），不动用户已满意的其余页面与配色。
3. 重跑 `ppt build` → `ppt preview` → `ppt qa`，告知用户本次改动页码、是否引起后续页码变动，并给出更新后的 `.pptx` 与 `preview.html` 路径。
