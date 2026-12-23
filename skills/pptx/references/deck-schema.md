> 默认新建请用 [固定版式](../SKILL.md)。本文为进阶 type 格式，整稿只选一种格式。

# 声明式 `deck.json` 规范（`engineer-cli ppt build`）

`engineer-cli --json ppt build --input deck.json --out out.pptx` 接收一份结构化 JSON，自动生成原生可编辑 PowerPoint `.pptx`。相比手写底层坐标脚本，声明式 JSON 消除了 `pptxgenjs` 常见的格式损坏风险。

## 顶层字段

```json
{
  "title": "Q4 架构演进与效能复盘",
  "author": "工程效能团队",
  "subject": "季度技术汇报",
  "company": "Acme & Co",
  "layout": "16x9",
  "theme": "teal-trust",
  "footer": "工程效能团队 · 2026 Q4",
  "showSlideNumbers": true,
  "slides": [ ]
}
```

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `title` | `string`（必填） | 演示稿标题（写入文档属性）。 |
| `author` / `subject` / `company` | `string`（可选） | 文档元数据（`company` 含 `&` 会自动 XML 转义）。 |
| `layout` | `"16x9" \| "wide" \| "16x10" \| "4x3"` | 默认 `"16x9"`（10" × 5.625"）；`"wide"` 为 13.333" × 7.5"。 |
| `theme` | 预设名字符串 或 自定义对象 | 可用 `engineer-cli --json ppt themes` 查看 10 套预设；自定义对象见下方。 |
| `footer` | `string`（可选） | 内容页左下角统一页脚文字。 |
| `showSlideNumbers` | `boolean`（可选） | 默认 `true`，内容页右下角显示 `N / Total`。 |
| `slides` | `SlideSpec[]`（必填，1–200 页） | 逐页定义；每页均支持可选的 `section`（开启新章节）与 `notes`（演讲者备注）。 |

### 自定义主题对象

只需覆盖想改的槽位，其余自动继承 `basePreset`（默认 `midnight-executive`）。**所有颜色必须是 6 位十六进制，不能带 `#`**。

```json
{
  "theme": {
    "name": "Engineering Slate",
    "basePreset": "teal-trust",
    "headFontFace": "Microsoft YaHei",
    "bodyFontFace": "Microsoft YaHei",
    "colors": {
      "accent1": "0F4C81",
      "accent2": "1B9AAA",
      "dk2": "0F4C81"
    }
  }
}
```

---

## 12 种页面类型（`type`）

### 1. `cover` — 封面页
```json
{
  "type": "cover",
  "variant": "dark",
  "tag": "QUARTERLY REVIEW",
  "title": "Q4 平台稳定性与架构升级",
  "subtitle": "零停机迁移实践与 2027 路线图",
  "meta": "平台架构组 · 2026 年 12 月",
  "image": { "path": "./assets/hero.png", "alt": "架构封面图", "fit": "cover" },
  "notes": "开场 1 分钟说明本次汇报核心背景。"
}
```

### 2. `section` — 章节过渡页
```json
{
  "type": "section",
  "section": "现状与瓶颈",
  "label": "01",
  "title": "当前架构的核心瓶颈",
  "subtitle": "从构建耗时、发布频率与故障恢复三个维度拆解",
  "variant": "dark"
}
```

### 3. `bullets` — 要点页（可选右侧 Callout 或配图）
```json
{
  "type": "bullets",
  "title": "引入增量构建后，CI 平均耗时下降 62%",
  "subtitle": "基于最近 30 天 1,420 次主干流水线统计",
  "items": [
    { "heading": "远程缓存命中率达 84%", "detail": "跨 PR 复用未变更模块编译产物。" },
    { "heading": "测试分片并行执行", "detail": "单测阶段从 14 分钟收敛到 3.5 分钟。" },
    "高危改动保留完整回归门禁，零质量妥协"
  ],
  "callout": {
    "label": "KEY RESULT",
    "value": "-62%",
    "heading": "端到端 CI 耗时",
    "text": "P95 流水线从 28 分钟降至 10.6 分钟，开发日均多合并 1.4 个 PR。"
  }
}
```

### 4. `two-column` — 双栏对比页（Before/After、方案对比、利弊分析）
```json
{
  "type": "two-column",
  "title": "单轮审查与条件红蓝对抗的成本收益对比",
  "left": {
    "heading": "单轮常规审查",
    "tone": "neutral",
    "items": [
      "适合低风险小改动与文档调整",
      "单次读码，平均耗时最短",
      "高危改动易出现局部视角误报"
    ]
  },
  "right": {
    "heading": "高危定向红蓝复核",
    "tone": "accent",
    "items": [
      "仅在命中高危信号或出现 High/Critical 时触发",
      "蓝队必须提供固定提交原文反证",
      "大幅降低误触发 request_changes 的概率"
    ]
  }
}
```

### 5. `cards` — 卡片网格页（2–8 张，支持 `columns: 2 | 3 | 4`）
```json
{
  "type": "cards",
  "title": "四大核心能力模块",
  "columns": 2,
  "cards": [
    { "badge": "PHASE 1", "stat": "0 依赖", "heading": "纯 TS 证据核验", "body": "移除 Python 依赖，Windows/macOS/Linux 开箱即用。" },
    { "badge": "PHASE 2", "stat": "12 项", "heading": "OOXML 安全校验", "body": "自动捕获颜色、虚线、图表坐标与关系断链。" },
    { "badge": "PHASE 3", "stat": "10 套", "heading": "内置主题色板", "body": "自动写入 theme1.xml，告别默认 Office 蓝。" },
    { "badge": "PHASE 4", "stat": "100%", "heading": "原生可编辑输出", "body": "文本、表格、图表均为原生 PowerPoint 对象。" }
  ]
}
```

### 6. `metrics` — 大数字指标页（2–4 个核心指标 + 可选底部结论）
```json
{
  "type": "metrics",
  "title": "Q4 核心交付指标全部超额达成",
  "metrics": [
    { "value": "99.96%", "label": "核心服务可用性", "detail": "同比提升 0.08pp，零 P0 事故", "accent": true },
    { "value": "10.6m", "label": "CI P95 耗时", "detail": "较 Q3 缩短 17.4 分钟" },
    { "value": "3.2x", "label": "日均发布频次", "detail": "全自动灰度回滚覆盖率 100%" }
  ],
  "takeaway": "下一步重点：将同等增量缓存机制推广至移动端原生构建流水线。"
}
```

### 7. `timeline` — 路线图 / 流程时间线（2–6 步）
```json
{
  "type": "timeline",
  "title": "三阶段迁移实施路线",
  "steps": [
    { "step": "01", "date": "1 月", "heading": "双写影子流量", "detail": "新旧引擎并行校验，零业务感知。" },
    { "step": "02", "date": "2 月", "heading": "按租户灰度切流", "detail": "分 10% → 50% → 100% 逐步放量。" },
    { "step": "03", "date": "3 月", "heading": "下线旧集群", "detail": "回收 42% 闲置算力，归档运维手册。" }
  ]
}
```

### 8. `table` — 原生可编辑表格页
```json
{
  "type": "table",
  "title": "各模块测试覆盖率与构建耗时",
  "headers": ["模块", "单测覆盖率", "平均耗时", "负责人"],
  "rows": [
    ["review runtime", "94%", "1.2s", "平台组"],
    ["ppt runtime", "92%", "0.8s", "工具链组"],
    ["skills installer", "96%", "0.4s", "工具链组"]
  ],
  "columnWidths": [3, 1.5, 1.5, 2],
  "caption": "数据来源：main 分支最近 7 日夜间全量测试报告。"
}
```

### 9. `chart` — 原生可编辑图表页（可选右侧分析解读）
支持 `chartType`: `"bar"` | `"col"` | `"line"` | `"area"` | `"pie"` | `"doughnut"` | `"scatter"` | `"radar"`。
堆叠柱状/条形图（`barGrouping: "stacked" | "percentStacked"`）会自动锁定安全数据标签位置（`ctr`），避免 PowerPoint 报错。

```json
{
  "type": "chart",
  "title": "近四个季度发布频次持续攀升",
  "chartType": "col",
  "barGrouping": "clustered",
  "chartTitle": "月均发布次数",
  "categories": ["Q1", "Q2", "Q3", "Q4"],
  "series": [
    { "name": "核心服务", "values": [18, 24, 35, 52] },
    { "name": "前端应用", "values": [26, 31, 44, 68] }
  ],
  "commentary": {
    "heading": "关键洞察",
    "items": [
      "Q3 引入自动化门禁后发布频次提速 45%",
      "Q4 变更失败率同步从 4.1% 降至 1.2%"
    ]
  }
}
```

### 10. `image` — 配图展示页（`layout: "right" | "left" | "full"`）
```json
{
  "type": "image",
  "title": "新架构数据流全景图",
  "layout": "right",
  "image": { "path": "./diagrams/architecture.png", "alt": "数据流架构图", "fit": "contain" },
  "items": [
    "入口网关统一完成鉴权与限流",
    "异步事件总线解耦离线分析链路"
  ],
  "caption": "图 1：生产集群拓扑（所有图片路径相对 deck.json 所在目录解析）。"
}
```

### 11. `closing` — 总结与行动项页
```json
{
  "type": "closing",
  "variant": "dark",
  "title": "下一步行动与确认事项",
  "subtitle": "请各位在周五前确认 Q1 试点仓库清单",
  "nextSteps": [
    "本周三：完成 3 个核心仓库 CLI 升级",
    "下周一：开启夜间全量基线对比看板"
  ],
  "contact": "联系：engineering-tools@example.com"
}
```

### 12. `custom` — 自定义坐标逃生舱
当固定版式不够用时，可在 `custom` 页里自由组合 `text`、`shape`、`image`、`table` 元素（坐标单位为英寸，16:9 画布宽 `10"`、高 `5.625"`），仍享有自动主题色注入与 OOXML 校验。

```json
{
  "type": "custom",
  "title": "自定义示意图",
  "background": "light",
  "elements": [
    { "kind": "shape", "shape": "roundRect", "x": 0.6, "y": 1.4, "w": 3.8, "h": 2.6, "fill": "F4F7FB", "lineColor": "D6E0EE", "rectRadius": 0.08 },
    { "kind": "text", "text": "输入层：CLI + Skill", "x": 0.85, "y": 1.7, "w": 3.3, "h": 0.5, "fontSize": 16, "bold": true, "color": "1E2761" }
  ]
}
```
