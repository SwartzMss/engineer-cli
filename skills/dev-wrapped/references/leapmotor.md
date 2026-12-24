# 零跑年度座驾

在 dev-wrapped 目录使用 Node.js 18.19 或更高版本，无需安装依赖。12 款车模为 AI 生成的非官方萌系概念插画，造型、配色和车牌仅用于工程师纪念卡。

## 快速体验

```sh
node scripts/preview-leapmotor.mjs .wrapped/gallery
```

用浏览器打开 .wrapped/gallery/index.html，切换车型后可导出 SVG 或 PNG。图鉴使用模拟数据，预览脚本会更新目标目录内同名文件。

## 用自己的数据制卡

沿用已有的 recap.json，按工作记录自动匹配车型。只给出车型系列时自动选取，添加 --character 可手动选择。卡片布局由车型决定，覆盖 --theme，头像和角色文案不参与车卡绘制。

```sh
node scripts/render-card.mjs --recap .wrapped/recap.json --cast leapmotor --safe --strip-raw --html-out .wrapped/car.html --svg-out .wrapped/car.svg
node scripts/render-card.mjs --recap .wrapped/recap.json --cast leapmotor --character d19 --safe --strip-raw --svg-out .wrapped/d19.svg
```

也可在 aggregate-recap.mjs 聚合时指定 --cast leapmotor。车卡 HTML 只嵌入成品 SVG。分享前检查卡面数值，--safe 会隐藏姓名，仍保留工作量统计。--cast all 沿用原 68 个人物。

| ID | 主题 | 主指标 / 次指标 |
|---|---|---|
| t03 | 轻量效率派 | 小改动 / 活跃日 |
| a05 | 创意先锋 | 功能提交 / 小改动 |
| a10 | 多面探索者 | 仓库 / 功能提交 |
| b01 | 高效交付者 | 合并 / 活跃日 |
| b10 | 均衡多面手 | 均衡度 / 评审 |
| lafa5 | 性能极客 | 性能 / 重构 |
| c01 | 技术实干家 | 重构 / 小改动 |
| c10 | 跨域开拓者 | 仓库 / 评审 |
| c11 | 可靠中坚 | 活跃日 / 修复 |
| c16 | 团队守护者 | 评审 / 测试 |
| d19 | 疑难攻坚手 | 高优问题 / 修复 |
| d99 | 全局统筹者 | 跨仓协作 / 合并 |

主次指标按 2 比 1 加权，缺少的数据按零计，同分按表格顺序选取。各指标上限与换算见 scripts/lib/garage.mjs。趣味里程为提交数 × 2、评审数 × 5、已解决问题数 × 10 之和。虚拟车牌末三位取自里程。雷达图反映交付、持续、优化、质量、评审和跨仓活动，仅用于个人回顾，不用于考核或实际车辆性能对比。
