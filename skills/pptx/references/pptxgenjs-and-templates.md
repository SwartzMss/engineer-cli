# `pptxgenjs` 进阶避坑与现有模板编辑指南

90% 的新建 PPT 推荐直接用声明式 `engineer-cli --json ppt build`。只有在以下两种进阶场景才需要参考本文件：
1. 需要超越 `deck.json` 能力的高度定制化 `pptxgenjs` 脚本（如组合双轴图表、特殊几何图形）。
2. 需要直接修改已有 `.pptx` 或套用公司 `.potx` 品牌母版。

---

## 一、手写 `pptxgenjs` 脚本时的关键避坑清单

1. **先设 `pres.layout` 再加幻灯片**：默认 `LAYOUT_16x9` 是 `10" × 5.625"`，不是 `13.3"`（`LAYOUT_WIDE` 才是 `13.333" × 7.5"`）。越界坐标不会被裁剪，只会消失在画布外。
2. **十六进制色值严禁带 `#`，严禁 8 位带透明度**：必须写 `"1E2761"`。透明填充用 `transparency: 0-100`，阴影透明用 `opacity: 0.0-1.0`。
3. **禁止复用同一个 options/shadow 对象**：`pptxgenjs` 会原地把英寸改写成 EMU；每次 `addText`/`addShape` 必须传新对象。
4. **阴影 `offset` 必须 ≥ 0**：负值会损坏文件；向上投影请设 `angle: 270` + 正 `offset`。
5. **非占位符 `addText` 务必加 `isTextBox: true`**：否则 PowerPoint 和屏幕阅读器会把文本识别成普通图形。
6. **文字与图形左对齐时加 `margin: 0`**：消除文本框内置内边距偏移。
7. **字距选项是 `charSpacing`，不是 `letterSpacing`**（后者会被静默忽略）。
8. **列表必须用 `bullet: true` + `breakLine: true`（最后一项除外）**：不要手打 `•` 符号；段间距用 `paraSpaceAfter`，不要滥用 `lineSpacing`。
9. **堆叠柱状/条形图严禁 `dataLabelPosition: "outEnd"`**：PowerPoint 会直接报错损坏；必须用 `"ctr"`、`"inEnd"` 或 `"inBase"`。
10. **双轴组合图必须同时声明两组 `valAxes` 和两组 `catAxes`**，否则 PowerPoint 会丢弃整个图表并弹窗修复。
11. **`pres.company` 与 `defineSlideMaster()` 的 `title` 不会被自动转义**：含 `&` 时必须写 `&amp;`。
12. **绝不重排 `<p:presentation>` 子元素顺序**：保持 `<p:notesMasterIdLst>` 紧跟 `<p:sldIdLst>` 之后。
13. **脚本生成后必跑 `engineer-cli ppt theme` + `validate`**：
    ```bash
    node generate.mjs
    engineer-cli --json ppt theme deck.pptx --preset teal-trust
    engineer-cli --json ppt validate deck.pptx --strict
    engineer-cli --json ppt inspect deck.pptx
    ```
    `ppt theme` 会把 12 槽位主题色真正写入 `ppt/theme/theme1.xml`、自动修复 `<c:crossesAt val="autoZero"/>`、校验非法颜色与虚线样式，并剔除云端协作敏感的 ZIP 目录项。

---

## 二、复用母版生成新稿

```bash
engineer-cli --json ppt build --input deck.json --template company.pptx --out new.pptx
```

模板可以是本地 .pptx 或 .potx，页面大小需为 13.333 × 7.5 英寸。使用标准 layout_id 且不要指定主题。封面优先用 title，章节和结束页用 secHead，双栏用 twoObj，图表用 chart，图文用 picTx。缺少专用布局时优先取空白、仅标题或正文布局，最后回退到第一版式。仅选第一套母版。原生模板负责背景和品牌，内容使用标准槽位，不自动填充模板占位符。生成后核对版式名与图片数，检查字体、文字对比度、边界和页脚。若模板含外链或特殊对象导致失败，请用静态图片版模板，避免直接丢弃品牌要求。

## 三、修改已有文件的内容

无需 Python 或系统 `zip` 命令，全部使用 `engineer-cli ppt` 完成：

```bash
# 1. 读取现有结构、页序、文本、表格与主题色
engineer-cli --json ppt inspect template.pptx

# 2. 安全拆包到临时目录（自动防 Zip Slip）
engineer-cli --json ppt unpack template.pptx --out-dir ./.ppt-work/unpacked

# 3. 按需修改 ./.ppt-work/unpacked/ppt/slides/slideN.xml

# 4. 打包输出到新文件（切勿直接覆盖原模板）
engineer-cli --json ppt pack ./.ppt-work/unpacked --out ./output.pptx

# 5. 双重 QA：文件完整性 + 内容与占位符残留检查
engineer-cli --json ppt validate ./output.pptx --strict
engineer-cli --json ppt inspect ./output.pptx
```

### 编辑 OOXML 时的硬性规则

- **先做结构调整，再改文本内容**：增删页、调页序（`<p:sldIdLst>`）和清理孤儿资源务必在改文字之前完成。
- **保留原有 XML 命名空间前缀**：只做精准局部修改，不要用会重写前缀的 XML 序列化器整文件重排。
- **模板槽位数 ≠ 实际条目数**：模板有 4 张卡片而你只有 3 条数据时，必须删掉第 4 张卡片的整个形状组（框+图+字），不要只清空文字留下空框。
- **逐段使用 `<a:p>`**：列表项每条一个 `<a:p>`，复制兄弟节点的 `<a:pPr>` 保留行距和项目符号样式；不要把多条拼接塞进一个 `<a:t>`。
- **保留首尾空格**：带首尾空格的 `<a:t>` 必须写 `<a:t xml:space="preserve">`。
- **删除带动画的形状时同步清理 `<p:timing>`**：否则 PowerPoint 打开时会提示修复文档。
- **`.potx` 模板保持扩展名**：编辑 `.potx` 时输出文件名也保留 `.potx`（或在 `[Content_Types].xml` 中确认主文档 ContentType）。

---

## 四、视觉验收与复测

```bash
engineer-cli --json ppt qa output.pptx --out-dir previews
```

1. 仅对可信的本地文件运行。默认自动检测 soffice、pdftotext、pdftoppm。若 mode 为 static，核对 findings 和 warnings，PPT_STATIC_FRAME_OVERLAP 表示文本框相交，需结合源稿复核。可正常交付静态检查合格的文件，注明未渲染，不要求安装软件。只有 visual 模式生成 PNG。用户指定必须生成预览时用 --mode visual。只加 --strict 也要求渲染，允许静态降级的严格检查请显式加 --mode auto --strict。
2. 默认从 data 读报告，若用了 --strict 且返回 PPT_QA_REVIEW_REQUIRED，从 error.details 读报告。按页查看 image、findings 与 warnings。PPT_RENDER_OVERLAP 表示词框大幅相交，PPT_RENDER_OUTSIDE 指向页边界，PPT_RENDER_OVERFLOW 指向疑似文本框溢出，PPT_RENDER_TEXT_MISSING 表示 PDF 文字层未找到部分原文。有预览时先查看 PNG 排除字体替换或解析误差。
3. 对标准稿按 `layoutReport.pages[页码-1].source` 找回输入页（从 1 开始）。把超长条目分成多个完整短句、减少本页项目或切换版式，保持事实、数值、单位与顺序。自定义页可以调整框的位置或尺寸。确认有权限才改已有文件，优先修改工作副本，避免覆盖模板或原稿。
4. 重新 build 到新文件并再次 qa。分页可能变化，使用新报告核对全部受影响页面，比较修改前后的报告和可用预览。未改善时报告剩余问题和路径，勿无限重试。检查图片是否遮挡标题、图表标签是否挤压、页脚是否清晰、背景对比度是否足够。区分自动检查与实际目检。
