/**
 * Curated PowerPoint theme palettes and Office-safe typography.
 *
 * Palette inspirations and the 12-slot OOXML theme scheme conventions follow
 * Apache-2.0 practices from anthropics/skills (skills/pptx).
 */

export const THEME_COLOR_SLOTS = [
  "dk1",
  "lt1",
  "dk2",
  "lt2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
] as const;

export type ThemeColorSlot = (typeof THEME_COLOR_SLOTS)[number];

export type ThemeColors = Record<ThemeColorSlot, string>;

export interface PptTheme {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly headFontFace: string;
  readonly bodyFontFace: string;
  readonly colors: ThemeColors;
  /** Surface/tint tokens derived from the palette for declarative slides. */
  readonly surfaces: {
    readonly darkBg: string;
    readonly lightBg: string;
    readonly cardBg: string;
    readonly cardBorder: string;
    readonly mutedText: string;
    readonly darkMutedText: string;
  };
}

export const SAFE_FONTS = {
  latin: [
    "Calibri",
    "Arial",
    "Cambria",
    "Times New Roman",
    "Courier New",
    "Bookman Old Style",
    "Century Schoolbook",
  ],
  cjk: [
    "Microsoft YaHei",
    "PingFang SC",
    "Noto Sans SC",
    "SimHei",
  ],
  avoid: ["Aptos"],
} as const;

export function normalizeHex6(raw: string, fieldName: string): string {
  const trimmed = raw.trim();
  if (!/^[0-9A-Fa-f]{6}$/.test(trimmed)) {
    throw new Error(
      `${fieldName} must be exactly 6 hex digits with no leading "#" (got ${JSON.stringify(raw)}).`,
    );
  }
  return trimmed.toUpperCase();
}

export const BUILTIN_THEMES: readonly PptTheme[] = [
  {
    id: "midnight-executive",
    name: "Midnight Executive",
    description: "Deep navy authority with crisp ice-blue highlights for executive and architecture decks.",
    headFontFace: "Calibri",
    bodyFontFace: "Calibri",
    colors: {
      dk1: "141B34",
      lt1: "FFFFFF",
      dk2: "1E2761",
      lt2: "F2F5FA",
      accent1: "1E2761",
      accent2: "3A6EA5",
      accent3: "5B8FB9",
      accent4: "D97706",
      accent5: "2E8B57",
      accent6: "64748B",
      hlink: "2563EB",
      folHlink: "4F46E5",
    },
    surfaces: {
      darkBg: "1E2761",
      lightBg: "FFFFFF",
      cardBg: "F4F7FB",
      cardBorder: "D6E0EE",
      mutedText: "556078",
      darkMutedText: "CADCFC",
    },
  },
  {
    id: "teal-trust",
    name: "Teal Trust",
    description: "Clean teal and seafoam palette tailored for engineering, SaaS, and technical reviews.",
    headFontFace: "Calibri",
    bodyFontFace: "Calibri",
    colors: {
      dk1: "132A2E",
      lt1: "FFFFFF",
      dk2: "028090",
      lt2: "F1F8F9",
      accent1: "028090",
      accent2: "00A896",
      accent3: "02C39A",
      accent4: "F59E0B",
      accent5: "3B82F6",
      accent6: "64748B",
      hlink: "028090",
      folHlink: "05668D",
    },
    surfaces: {
      darkBg: "0E3B43",
      lightBg: "FFFFFF",
      cardBg: "F2F9FA",
      cardBorder: "CBE4E8",
      mutedText: "4B646B",
      darkMutedText: "BCE7E5",
    },
  },
  {
    id: "forest-moss",
    name: "Forest & Moss",
    description: "Grounded forest green and moss accents for sustainability, operations, and strategy decks.",
    headFontFace: "Cambria",
    bodyFontFace: "Calibri",
    colors: {
      dk1: "1B2E1E",
      lt1: "FFFFFF",
      dk2: "2C5F2D",
      lt2: "F4F7F2",
      accent1: "2C5F2D",
      accent2: "5F8D4E",
      accent3: "97BC62",
      accent4: "C97B36",
      accent5: "3D7068",
      accent6: "6B7B6E",
      hlink: "2C5F2D",
      folHlink: "4A7856",
    },
    surfaces: {
      darkBg: "1E4222",
      lightBg: "FFFFFF",
      cardBg: "F4F8F2",
      cardBorder: "D4E2CF",
      mutedText: "4F6252",
      darkMutedText: "CBE0C1",
    },
  },
  {
    id: "ocean-gradient",
    name: "Ocean Depth",
    description: "Deep ocean blue and slate teal for cloud infrastructure, platform, and roadmap briefings.",
    headFontFace: "Calibri",
    bodyFontFace: "Calibri",
    colors: {
      dk1: "162038",
      lt1: "FFFFFF",
      dk2: "065A82",
      lt2: "F0F6FA",
      accent1: "065A82",
      accent2: "1C7293",
      accent3: "21295C",
      accent4: "E07A5F",
      accent5: "2A9D8F",
      accent6: "5C6F84",
      hlink: "065A82",
      folHlink: "21295C",
    },
    surfaces: {
      darkBg: "13294B",
      lightBg: "FFFFFF",
      cardBg: "F2F7FA",
      cardBorder: "CFE0EC",
      mutedText: "4E6178",
      darkMutedText: "BDD7EA",
    },
  },
  {
    id: "charcoal-minimal",
    name: "Charcoal Minimal",
    description: "High-contrast monochrome charcoal and sharp cobalt accent for clean editorial clarity.",
    headFontFace: "Arial",
    bodyFontFace: "Arial",
    colors: {
      dk1: "1A1D21",
      lt1: "FFFFFF",
      dk2: "36454F",
      lt2: "F4F5F6",
      accent1: "36454F",
      accent2: "2563EB",
      accent3: "64748B",
      accent4: "D97706",
      accent5: "059669",
      accent6: "94A3B8",
      hlink: "2563EB",
      folHlink: "475569",
    },
    surfaces: {
      darkBg: "222831",
      lightBg: "FFFFFF",
      cardBg: "F5F6F8",
      cardBorder: "DCE0E6",
      mutedText: "5B6470",
      darkMutedText: "CBD2D9",
    },
  },
  {
    id: "warm-terracotta",
    name: "Warm Terracotta",
    description: "Confident terracotta with muted sage for product design, storytelling, and brand reviews.",
    headFontFace: "Cambria",
    bodyFontFace: "Calibri",
    colors: {
      dk1: "2B211E",
      lt1: "FFFFFF",
      dk2: "B85042",
      lt2: "F8F5F1",
      accent1: "B85042",
      accent2: "6B8E7E",
      accent3: "D48C70",
      accent4: "4A5D6E",
      accent5: "A7BEAE",
      accent6: "7D6B65",
      hlink: "B85042",
      folHlink: "8A3B31",
    },
    surfaces: {
      darkBg: "4A231E",
      lightBg: "FFFFFF",
      cardBg: "FAF6F3",
      cardBorder: "E8D8D2",
      mutedText: "6B5B56",
      darkMutedText: "F0D6CE",
    },
  },
  {
    id: "coral-energy",
    name: "Coral Energy",
    description: "Energetic navy and coral contrast suited for product launches and growth pitches.",
    headFontFace: "Calibri",
    bodyFontFace: "Calibri",
    colors: {
      dk1: "1E2440",
      lt1: "FFFFFF",
      dk2: "2F3C7E",
      lt2: "F6F7FB",
      accent1: "2F3C7E",
      accent2: "E64C53",
      accent3: "D99B26",
      accent4: "3B82F6",
      accent5: "10B981",
      accent6: "64748B",
      hlink: "2F3C7E",
      folHlink: "B91C1C",
    },
    surfaces: {
      darkBg: "252F66",
      lightBg: "FFFFFF",
      cardBg: "F7F8FC",
      cardBorder: "D9DFEE",
      mutedText: "59627A",
      darkMutedText: "D3DAF2",
    },
  },
  {
    id: "berry-cream",
    name: "Berry & Slate",
    description: "Refined burgundy and dusty rose for leadership, research, and annual review decks.",
    headFontFace: "Cambria",
    bodyFontFace: "Calibri",
    colors: {
      dk1: "2B1922",
      lt1: "FFFFFF",
      dk2: "6D2E46",
      lt2: "FAF5F7",
      accent1: "6D2E46",
      accent2: "A26769",
      accent3: "4A5568",
      accent4: "C58940",
      accent5: "4C8577",
      accent6: "8A727B",
      hlink: "6D2E46",
      folHlink: "4E2032",
    },
    surfaces: {
      darkBg: "4D1E31",
      lightBg: "FFFFFF",
      cardBg: "FAF6F8",
      cardBorder: "E5D4DB",
      mutedText: "6E5660",
      darkMutedText: "EAD2DB",
    },
  },
  {
    id: "sage-calm",
    name: "Sage Calm",
    description: "Balanced slate-blue and eucalyptus sage for technical documentation and onboarding decks.",
    headFontFace: "Calibri",
    bodyFontFace: "Calibri",
    colors: {
      dk1: "1E2E33",
      lt1: "FFFFFF",
      dk2: "3A6270",
      lt2: "F3F7F6",
      accent1: "3A6270",
      accent2: "5D9388",
      accent3: "84B59F",
      accent4: "D48A47",
      accent5: "50808E",
      accent6: "6E8085",
      hlink: "3A6270",
      folHlink: "2D4E59",
    },
    surfaces: {
      darkBg: "24424D",
      lightBg: "FFFFFF",
      cardBg: "F4F8F7",
      cardBorder: "D2E1DE",
      mutedText: "52686E",
      darkMutedText: "C9E0DA",
    },
  },
  {
    id: "cherry-bold",
    name: "Cherry Bold",
    description: "Bold crimson paired with deep navy for incident postmortems, risk briefings, and keynotes.",
    headFontFace: "Arial",
    bodyFontFace: "Calibri",
    colors: {
      dk1: "1F1A1D",
      lt1: "FFFFFF",
      dk2: "990011",
      lt2: "FBF6F6",
      accent1: "990011",
      accent2: "2F3C7E",
      accent3: "475569",
      accent4: "D97706",
      accent5: "15803D",
      accent6: "78716C",
      hlink: "990011",
      folHlink: "2F3C7E",
    },
    surfaces: {
      darkBg: "66000B",
      lightBg: "FFFFFF",
      cardBg: "FBF7F7",
      cardBorder: "E8D6D8",
      mutedText: "635658",
      darkMutedText: "F4CDD1",
    },
  },
] as const;

export const DEFAULT_THEME_ID = "midnight-executive";

const THEME_BY_ID = new Map<string, PptTheme>(
  BUILTIN_THEMES.map((theme) => [theme.id, theme]),
);

export interface CustomThemeInput {
  readonly name: string;
  readonly headFontFace?: string;
  readonly bodyFontFace?: string;
  readonly colors: Partial<Record<ThemeColorSlot, string>>;
  readonly basePreset?: string;
}

export function getBuiltinTheme(id: string): PptTheme | undefined {
  return THEME_BY_ID.get(id.trim().toLowerCase());
}

export function resolveTheme(input?: string | CustomThemeInput): PptTheme {
  if (input === undefined) {
    return THEME_BY_ID.get(DEFAULT_THEME_ID)!;
  }

  if (typeof input === "string") {
    const found = getBuiltinTheme(input);
    if (!found) {
      throw new Error(
        `Unknown theme preset "${input}". Available presets: ${BUILTIN_THEMES.map((t) => t.id).join(", ")}.`,
      );
    }
    return found;
  }

  const base =
    input.basePreset !== undefined
      ? resolveTheme(input.basePreset)
      : THEME_BY_ID.get(DEFAULT_THEME_ID)!;

  const colors = { ...base.colors };
  for (const slot of THEME_COLOR_SLOTS) {
    const supplied = input.colors[slot];
    if (supplied !== undefined) {
      colors[slot] = normalizeHex6(supplied, `theme.colors.${slot}`);
    }
  }

  const name = input.name.trim();
  if (!name) {
    throw new Error("theme.name must not be empty.");
  }

  return {
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "custom",
    name,
    description: "Custom deck theme.",
    headFontFace: input.headFontFace?.trim() || base.headFontFace,
    bodyFontFace: input.bodyFontFace?.trim() || base.bodyFontFace,
    colors,
    surfaces: {
      darkBg: colors.dk2,
      lightBg: colors.lt1,
      cardBg: colors.lt2,
      cardBorder: base.surfaces.cardBorder,
      mutedText: base.surfaces.mutedText,
      darkMutedText: base.surfaces.darkMutedText,
    },
  };
}
