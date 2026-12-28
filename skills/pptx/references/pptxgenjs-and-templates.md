# 企业母版复用、已有 PPT 改稿、`pptxgenjs` 避坑与 QA 复测

---

## 一、复用公司 `.potx` / `.pptx` 母版

### 1. 先探查，再套用（告别盲套母版）
在写 `sample.json` / `deck.json` 之前，先运行探查命令看清公司母版的真实结构：

```bash
engineer-cli --json ppt template-inspect company.potx
```

重点核对返回结果中的：
- `data.slideSize.isWidescreen1333`：标准版式要求宽屏 `13.333 × 7.5` 英寸。
- `data.extractedTheme`：实际提取到的品牌 12 槽位色板与中英文字体。
- `data.layouts`：各版式名称、类型、背景色、明暗极性（`isDark`）与固定品牌图形坐标（`brandBoxes`），提前预判 Logo/页脚所在安全区。
- `data.recommendedMappings`：每种 `layout_id` 会自动匹配到的母版版式名。

### 2. 出模板样张效果图 → 全稿构建
```bash
# Stage 2：先出模板适配样张效果图供确认
engineer-cli --json ppt mockup --input sample.json --template company.potx --out style-board.html

# Stage 4：确认后全稿构建 + 交互预览（不填 theme，不覆盖原模板）
engineer-cli --json ppt build --input deck.json --template company.potx --out report.pptx
engineer-cli --json ppt preview --input deck.json --template company.potx --out preview.html
```

- 仅继承第一套母版与选中版式的静态背景、品牌 Logo、内嵌图片和主题色字体；模板原有幻灯片、备注和普通页上的散落图片不会混入新稿。
- 常见无害母版元数据关系（`tags`、页脚外链 `hyperlink`、`customXml`、`themeOverride`）会自动安全剥离；外链图片仍会被拦截以防内网外泄。
- 构建后核对 `data.templateReport.layouts`、`images` 和 `reviewPages`，对 `reviewPages` 标出的页码优先检查对比度与品牌元素避让。

---

## 二、修改已有 `.pptx` / `.potx` 文件

无需 Python 或系统 `zip` 命令，先用 `--shapes` 摸清每页形状坐标与文本，再精准拆包修改：

```bash
# 1. 读取结构、文本、表格、主题色与每页形状清单（id/name/x/y/w/h/textPreview）
engineer-cli --json ppt inspect template.pptx --shapes

# 2. 安全拆包到临时目录（自动防 Zip Slip）
engineer-cli --json ppt unpack template.pptx --out-dir ./.ppt-work/unpacked

# 3. 精准局部修改 ./.ppt-work/unpacked/ppt/slides/slideN.xml

# 4. 打包输出到新文件（切勿覆盖原件）
engineer-cli --json ppt pack ./.ppt-work/unpacked --out ./output.pptx

# 5. 双重 QA：结构校验 + 内容/占位符核对 + 排版检查
engineer-cli --json ppt validate ./output.pptx --strict
engineer-cli --json ppt inspect ./output.pptx
engineer-cli --json ppt qa ./output.pptx --out-dir ./.ppt-work/qa
```

### 编辑 OOXML 的硬性规则
- **先结构、后文本**：增删页、调 `<p:sldIdLst>` 页序和清理孤儿资源务必在改文字之前完成。
- **保留原有命名空间前缀**：只做精准局部替换，不用会重写前缀的序列化器整文件重排。
- **槽位多于数据时删掉整组形状**：模板有 4 张卡而你只有 3 条数据，必须删除第 4 张卡的整个形状组，绝不留空框。
- **逐段用 `<a:p>`**：列表项每条一个 `<a:p>` 并复用兄弟节点的 `<a:pPr>`；带首尾空格的 `<a:t>` 必须加 `xml:space="preserve"`。
- **删带动画的形状时同步清理 `<p:timing>`**，否则 PowerPoint 会弹窗修复。
- **编辑 `.potx` 模板时保留 `.potx` 扩展名**。

---

## 三、质量验收（`ppt qa`）与局部复测闭环

```bash
engineer-cli --json ppt qa output.pptx --out-dir ./.ppt-work/qa
```

1. **自动环境探测与降级**：默认检测 `soffice`（含 Windows/macOS LibreOffice 常见默认安装目录）、`pdftotext`、`pdftoppm`。
   - **视觉模式（`mode: "visual"`）**：生成逐页 PNG 并比对 PDF 文字层位置与完整性，报告 `PPT_RENDER_OUTSIDE`、`PPT_RENDER_OVERFLOW`、`PPT_RENDER_OVERLAP`、`PPT_RENDER_TEXT_MISSING`。优先查看 `reviewPages` 与 `templateReport.reviewPages` 并集对应的 PNG，正式交付逐页看图。
   - **静态模式（`mode: "static"`）**：无需安装办公软件，仍检查 OOXML 结构、画布越界、中英文占位符残留（`PPT_PLACEHOLDER_TEXT`）、文本框重叠（`PPT_STATIC_FRAME_OVERLAP`）、图文/表/图遮挡（`PPT_STATIC_MEDIA_OVERLAP`）及明显文本溢出（`PPT_STATIC_TEXT_OVERFLOW`）。静态合格时可交付 `.pptx` 与 `preview.html`，注明未经过 Office 真渲染目检，不强迫用户装软件。
   - 用户显式要求真渲染截图用 `--mode visual`；允许静态降级的严格检查用 `--mode auto --strict`；仅传 `--strict` 强制要求视觉检查，失败报告在 `error.details` 中。
2. **定位与复测**：对标准稿按 `layoutReport.pages[页码-1].source` 定位源 `deck.json` 的第 `source` 页（1-based），把超长项拆分、换更匹配版式或精简文案（不丢事实与数字），重新执行 `ppt build` + `ppt preview` + `ppt qa`。若连续两次未改善则明确汇报剩余问题与路径，避免死循环。

---

## 四、手写 `pptxgenjs` 进阶脚本避坑清单

95% 场景请直接用声明式 `ppt build`；仅在需要双轴组合图或特殊矢量几何时手写脚本，并务必遵守：
1. **先设 `pres.layout` 再加页**：`LAYOUT_16x9` 是 `10"×5.625"`，`LAYOUT_WIDE` 才是 `13.333"×7.5"`。
2. **色值严格 6 位十六进制且无 `#`**：透明度用 `transparency: 0-100` / `opacity: 0-1`。
3. **严禁复用同一个 options / shadow 对象**：`pptxgenjs` 会原地把英寸改写为 EMU。
4. **阴影 `offset` 必须 ≥ 0**：向上投影设 `angle: 270` + 正 `offset`。
5. **非占位符 `addText` 必加 `isTextBox: true` 与 `margin: 0`**；字距用 `charSpacing`（不是 `letterSpacing`）。
6. **堆叠柱/条形图严禁 `dataLabelPosition: "outEnd"`**（必须用 `"ctr"` / `"inEnd"` / `"inBase"`）；双轴组合图必须同时声明两组 `valAxes` 与两组 `catAxes`。
7. **`pres.company` 与 `defineSlideMaster().title` 含 `&` 需手动转义为 `&amp;`**；绝不重排 `<p:presentation>` 子元素顺序。
8. **脚本跑完必过主题注入与严格校验**：
   ```bash
   node generate.mjs
   engineer-cli --json ppt theme deck.pptx --preset teal-trust
   engineer-cli --json ppt validate deck.pptx --strict
   engineer-cli --json ppt inspect deck.pptx
   ```
