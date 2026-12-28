# 声明式 `deck.json` 完整规范

`engineer-cli` 支持两套声明式格式（**同一份 `deck.json` 只选一种，不要混用 `layout_id` 和 `type`**）：
1. **标准版式格式（`layout_id`，默认推荐）**：14 种覆盖 95% 汇报场景的原生版式，内置 DP 均衡自动分页、同页同类槽位字号对齐、回读核验、`ppt mockup` 多风格样张对比、`ppt preview` 交互预览及 `--template` 企业母版适配。
2. **进阶自由格式（`type` / `custom`）**：用于自定义 12 槽位主题对象、散点图/雷达图、双轴脚本前原型或自由坐标逃生舱。

---

## 第一部分：标准版式格式（`layout_id`，默认主路径）

### 顶层结构

```json
{
  "title": "Q4 平台稳定性与架构演进",
  "theme": "teal-trust",
  "footer": "平台架构组 · 2026 Q4",
  "slides": [ ]
}
```

| 顶层字段 | 说明 |
| :--- | :--- |
| `title` | 必填，演示稿标题（≤80 字符）。 |
| `theme` | 可选，10 套内置预设之一（默认 `midnight-executive`）。**使用 `--template` 时省略本字段**。 |
| `footer` | 可选，内容页左下角统一页脚（≤64 字符）。 |
| `slides` | 必填，1–200 页。自动拆页后总输出上限 200 页。 |

**通用每页字段**：每页必填 `layout_id`、`title`（≤28 字符，建议 20 字内），均支持可选 `subtitle`（≤64）、`source`（≤80，页面左下角数据来源/注脚）、`notes`（≤4000，自动拆页后保留在首续页）。所有文本槽位单行（不含换行符）。

### 14 种 `layout_id` 完整示例

#### 1. `cover` / `section` / `closing`（深色视觉锚点页）
```json
{
  "layout_id": "cover",
  "tag": "QUARTERLY REVIEW",
  "title": "Q4 平台稳定性与构建提效",
  "subtitle": "零停机迁移实践与 2027 技术路线图",
  "meta": "平台架构组 · 2026 年 12 月",
  "notes": "开场 1 分钟交代本次汇报背景与待拍板事项。"
}
```

#### 2. `agenda`（结构化编号目录卡，≤6 项/页）
```json
{
  "layout_id": "agenda",
  "title": "本次汇报聚焦四个核心议题",
  "items": [
    { "heading": "核心交付结果", "detail": "Q4 关键稳定性与构建效率指标达成情况" },
    { "heading": "架构升级实践", "detail": "四层构建调度与分布式缓存落地细节" },
    "高危变更审查与故障兜底机制",
    "Q1 试点推广计划与资源确认"
  ]
}
```

#### 3. `bullets`（克制列表要点页，≤5 项/页）
`items` 支持纯字符串（≤100）或 `{ heading (≤28), detail (≤90) }`。
```json
{
  "layout_id": "bullets",
  "title": "增量缓存与并行分片使构建耗时下降 62%",
  "subtitle": "基于最近 30 天 1,420 次主干 CI 流水线统计",
  "items": [
    { "heading": "远端缓存命中率达 84%", "detail": "跨 PR 复用未变更模块编译产物，消除重复全量构建" },
    { "heading": "单测按历史耗时动态分片", "detail": "测试阶段从 14 分钟收敛至 3.5 分钟" },
    "高危路径保留全量回归门禁，零质量妥协"
  ],
  "source": "数据来源：main 分支 CI 指标看板（2026-11-28 至 2026-12-28）"
}
```

#### 4. `metrics`（KPI 大数字冲击页，≤3 个/页）
`title` 放核心指标值（≤18），`body` 放指标名（或简述），可选 `detail`（≤80 同比/说明）与 `accent: true`（深色高亮主指标卡）。
```json
{
  "layout_id": "metrics",
  "title": "Q4 核心交付与稳定性指标全面超额达成",
  "items": [
    { "title": "99.96%", "body": "核心服务可用性", "detail": "同比提升 0.08pp，季度零 P0 故障", "accent": true },
    { "title": "10.6m", "body": "CI P95 构建耗时", "detail": "较 Q3 的 28 分钟缩短 62%" },
    { "title": "3.2x", "body": "日均发布频次", "detail": "自动灰度回滚覆盖率 100%" }
  ],
  "source": "统计口径：核心 12 个生产服务集群"
}
```

#### 5. `comparison`（双栏对比页，固定 2 栏，右侧自动深色高亮）
支持 `{ title, items[] }`（最多 6 条分点，强烈推荐！）或传统 `{ title, body }`。
```json
{
  "layout_id": "comparison",
  "title": "单轮审查与条件红蓝对抗的投入产出对比",
  "items": [
    {
      "title": "常规单轮审查",
      "items": [
        "适合低风险小改动与文档调整",
        "单次读码，平均耗时最短",
        "高危并发改动易出现局部视角漏报或误报"
      ]
    },
    {
      "title": "条件触发红蓝复核（推荐）",
      "items": [
        "仅在命中高危信号或出现 High/Critical 时触发",
        "蓝队必须提供固定提交原文反证才可驳回",
        "误触发阻塞率下降 70%，高危漏报显著收窄"
      ]
    }
  ]
}
```

#### 6. `cards`（圆角卡片网格页，≤4 张/页，溢出自动转行式或均衡拆页）
```json
{
  "layout_id": "cards",
  "title": "四大核心工程能力升级",
  "items": [
    { "badge": "PHASE 1", "stat": "零依赖", "title": "纯 TS 运行时", "body": "移除 Python 依赖，内网离线开箱即用" },
    { "badge": "PHASE 2", "stat": "14 种", "title": "语义化版式库", "body": "覆盖表格、图表、分层架构与四象限矩阵" },
    { "badge": "PHASE 3", "stat": "先看图", "title": "样张视觉对齐", "body": "多方案风格效果图对比，选定后再量产" },
    { "badge": "PHASE 4", "stat": "100%", "title": "原生可编辑", "body": "文本、形状、表格、图表均可在 Office 自由编辑" }
  ]
}
```

#### 7. `layers`（原生分层架构 / 技术栈图，2–5 层）
每层可选填 `modules`（1–5 个横向模块卡片）或 `body`（单段层说明），二选一。
```json
{
  "layout_id": "layers",
  "title": "新一代平台四层解耦架构",
  "subtitle": "所有组件均生成原生可编辑形状，可在 PowerPoint 直接微调",
  "items": [
    { "title": "接入交互层", "modules": ["CLI 终端", "桌面工作台", "TRAE Skill", "Webhook"] },
    { "title": "编排引擎层", "modules": ["大纲策展", "风格样张", "DP 分页引擎", "质量验收"] },
    { "title": "原生构建层", "modules": ["OOXML 注入", "企业母版复用", "原生图表/表格"] },
    { "title": "底层存储", "body": "纯本地文件系统与 SQLite 状态库，零外网强依赖，保障内网数据安全" }
  ]
}
```

#### 8. `matrix`（2×2 象限 / 优先级 / SWOT 矩阵，固定 4 项）
按左上 → 右上 → 左下 → 右下顺序排列，可选 `xAxis` / `yAxis` 坐标轴标签。
```json
{
  "layout_id": "matrix",
  "title": "Q1 治理项优先级四象限评估",
  "xAxis": "实施复杂度（低 → 高）",
  "yAxis": "收益",
  "items": [
    { "badge": "P0 立即落地", "title": "速赢项", "body": "开启远端构建缓存与测试分片，2 周内可回收 50% 耗时" },
    { "badge": "P1 重点投入", "title": "战略项", "body": "全仓统一企业母版自动探查与多端可视化工作台集成" },
    { "badge": "P2 顺手优化", "title": "常规项", "body": "补齐历史模板字体规范与团队常见汇报骨架库" },
    { "badge": "暂缓评估", "title": "低优项", "body": "老旧 4:3 投影仪专用版式与非标二进制 .ppt 兼容" }
  ]
}
```

#### 9. `table`（原生可编辑表格，2–6 列，超 7 行自动均衡分页并重复表头）
```json
{
  "layout_id": "table",
  "title": "核心模块测试覆盖率与构建耗时明细",
  "headers": ["模块", "单测覆盖率", "平均耗时", "责任团队"],
  "rows": [
    ["review runtime", "94%", "1.2s", "平台架构组"],
    ["ppt runtime", "95%", "0.8s", "研发工具组"],
    ["skills installer", "96%", "0.4s", "研发工具组"]
  ],
  "columnWidths": [3, 1.5, 1.5, 2],
  "source": "数据来源：main 分支最近 7 日夜间全量回归报告"
}
```

#### 10. `chart`（原生可编辑数据图表 + 可选右侧分析解读）
支持 `chartType`：`col` / `bar` / `line` / `area` / `pie` / `doughnut`；可选 `barGrouping`（`clustered` / `stacked` / `percentStacked`）、`showValues`、`commentary`（1–4 条解读要点）。
```json
{
  "layout_id": "chart",
  "title": "近四个季度发布频次增长 3.2 倍",
  "chartType": "col",
  "barGrouping": "clustered",
  "categories": ["2026 Q1", "2026 Q2", "2026 Q3", "2026 Q4"],
  "series": [
    { "name": "核心服务", "values": [18, 24, 35, 52] },
    { "name": "前端应用", "values": [26, 31, 44, 68] }
  ],
  "showValues": true,
  "commentary": [
    "Q3 上线自动门禁后，核心服务发布频次提速 45%",
    "Q4 变更失败率同步由 4.1% 降至 1.2%"
  ],
  "source": "统计周期：2026-01 至 2026-12"
}
```

#### 11. `timeline`（里程碑 / 路线图，≤5 步/页）
```json
{
  "layout_id": "timeline",
  "title": "三阶段灰度推广路线图",
  "items": [
    { "date": "1月", "title": "试点仓库验证", "body": "选择 3 个高频仓库接入新流程并收集体验反馈" },
    { "date": "2月", "title": "部门全量推广", "body": "同步发布公司标准母版适配包与常见场景骨架" },
    { "date": "3月", "title": "固化质量门禁", "body": "将预览与静态检查接入团队外发交付标准" }
  ]
}
```

#### 12. `image-text`（配图 + 说明页，≤4 条/页）
```json
{
  "layout_id": "image-text",
  "title": "端到端构建缓存命中路径",
  "path": "./assets/cache-topology.png",
  "position": "left",
  "alt": "构建缓存拓扑图",
  "items": [
    { "heading": "本地一级缓存", "detail": "单机热编译毫秒级命中" },
    { "heading": "集群共享二级缓存", "detail": "CI Runner 之间按内容哈希复用产物" }
  ],
  "source": "图 1：生产构建集群缓存拓扑"
}
```

---

## 第二部分：进阶 `type` 格式（仅特殊需求使用）

当且仅当需要**自定义 12 槽位主题对象**、**散点图（`scatter`）/ 雷达图（`radar`）**、**4:3 / 16:10 画布**，或需要 **`custom` 自由坐标逃生舱**时，可使用 `type` 格式（不支持 `--template` 与自动分页，需自行控制容量并在生成后用 `ppt preview` + `ppt qa` 严检）。

### 顶层字段（`type` 格式）
`title`、`author?`、`subject?`、`company?`、`layout?`（`16x9` | `wide` | `16x10` | `4x3`）、`theme?`（预设名或自定义对象，色值均为 6 位十六进制且**不带 `#`**）、`footer?`、`showSlideNumbers?`、`slides`。

```json
{
  "title": "自定义主题与自由排版示例",
  "layout": "wide",
  "theme": {
    "name": "Engineering Slate",
    "basePreset": "teal-trust",
    "headFontFace": "Microsoft YaHei",
    "bodyFontFace": "Microsoft YaHei",
    "colors": { "accent1": "0F4C81", "accent2": "1B9AAA", "dk2": "0F4C81" }
  },
  "slides": [
    {
      "type": "custom",
      "title": "自由坐标示意图",
      "background": "light",
      "elements": [
        { "kind": "shape", "shape": "roundRect", "x": 0.72, "y": 1.65, "w": 4.2, "h": 2.4, "fill": "F2F9FA", "lineColor": "CBE4E8", "rectRadius": 0.08 },
        { "kind": "text", "text": "输入层：CLI + Workflow", "x": 0.96, "y": 1.95, "w": 3.7, "h": 0.5, "fontSize": 18, "bold": true, "color": "0F4C81" }
      ]
    }
  ]
}
```

`type` 格式支持 12 种页面类型：`cover`、`section`、`bullets`（带 `callout` 或 `image`）、`two-column`、`cards`、`metrics`、`timeline`、`table`、`chart`（含 `scatter` / `radar`）、`image`（`left`/`right`/`full`）、`closing`、`custom`（自由组合 `text`/`shape`/`image`/`table`，坐标单位为英寸）。
