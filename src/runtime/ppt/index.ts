export { buildDeckFromSpec, type BuildDeckOptions, type BuildDeckResult } from "./builder.js";
export {
  inspectPptxBuffer,
  inspectPptxFile,
  PLACEHOLDER_PATTERNS,
  type InspectedChart,
  type InspectedImage,
  type InspectedShape,
  type InspectedSlide,
  type InspectOptions,
  type InspectResult,
} from "./inspect.js";
export {
  renderDeckPreview,
  renderStyleMockup,
  type PreviewDeckOptions,
  type PreviewDeckResult,
  type StyleMockupDirection,
  type StyleMockupOptions,
  type StyleMockupResult,
} from "./preview.js";
export {
  inspectTemplate,
  type TemplateInspectResult,
  type TemplateLayoutSummary,
} from "./standard/template.js";
export {
  applyThemeToFile,
  applyThemeToZip,
  checkXmlWellFormed,
  packPptx,
  parseRelationships,
  partRelsPath,
  relsOwnerPart,
  resolveOpcTarget,
  unpackPptx,
  VALID_PRST_DASHES,
  xmlEscape,
  xmlUnescape,
  type ApplyThemeResult,
  type OpcRelationship,
  type PackResult,
  type UnpackResult,
} from "./ooxml.js";
export {
  customThemeSchema,
  deckSpecSchema,
  slideSpecSchema,
  themeRefSchema,
  type BulletItem,
  type CustomElement,
  type DeckSpec,
  type SlideSpec,
} from "./schema.js";
export {
  BUILTIN_THEMES,
  DEFAULT_THEME_ID,
  getBuiltinTheme,
  normalizeHex6,
  resolveTheme,
  SAFE_FONTS,
  THEME_COLOR_SLOTS,
  type CustomThemeInput,
  type PptTheme,
  type ThemeColors,
  type ThemeColorSlot,
} from "./themes.js";
export {
  validatePptxBuffer,
  validatePptxFile,
  type ValidateResult,
  type ValidationIssue,
} from "./validate.js";
export { qaPptx, RendererUnavailable } from "./qa.js";
