import { portrait } from "./portraits.mjs";
/**
 * emblems.mjs — Original geometric vector SVG emblems for dev-wrapped hero personas.
 * Pure Node.js ESM (Node 18.19+), zero external dependencies, zero copyrighted bitmap assets.
 *
 * Each emblem renders cleanly in a 96x96 viewBox in two variants:
 * - "color": rich theme-matched emblem for RPG Hero Card & Cyber Terminal
 * - "mono": crisp ink-line vector mark for Thermal Receipt
 */

function wrapSvg(body, { size = 72, x = null, y = null, className = "" } = {}) {
  const pos = x !== null && y !== null ? ` x="${x}" y="${y}"` : "";
  const cls = className ? ` class="${className}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg"${pos}${cls} width="${size}" height="${size}" viewBox="0 0 96 96">${body}</svg>`;
}

/**
 * Returns inner SVG markup (96x96 coordinate space) for a given emblem ID.
 * All <defs> IDs are uniquely prefixed per emblem + variant so embedding inside larger SVGs never collides.
 */
export function getEmblemInnerSvg(emblemId, variant = "color") {
  const mono = variant === "mono";
  const bust = portrait(emblemId, mono);
  if (bust) return bust;
  const ink = "#1c1f23";
  const paper = "#fdfbf6";

  switch (emblemId) {
    case "arc-reactor": {
      if (mono) {
        return `
          <circle cx="48" cy="48" r="40" fill="none" stroke="${ink}" stroke-width="3" />
          <circle cx="48" cy="48" r="30" fill="none" stroke="${ink}" stroke-width="2" stroke-dasharray="6 4" />
          <polygon points="48,24 69,61 27,61" fill="none" stroke="${ink}" stroke-width="3" stroke-linejoin="round" />
          <polygon points="48,33 61,56 35,56" fill="${ink}" />
          <circle cx="48" cy="48" r="5" fill="${paper}" />
        `;
      }
      return `
        <defs>
          <radialGradient id="emb-arc-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#e0f2fe" />
            <stop offset="45%" stop-color="#38bdf8" />
            <stop offset="100%" stop-color="#e11d48" stop-opacity="0.15" />
          </radialGradient>
        </defs>
        <circle cx="48" cy="48" r="43" fill="#2a0d16" stroke="#f59e0b" stroke-width="2.5" />
        <circle cx="48" cy="48" r="36" fill="url(#emb-arc-glow)" opacity="0.55" />
        <circle cx="48" cy="48" r="32" fill="none" stroke="#fbbf24" stroke-width="4" stroke-dasharray="7 5" />
        <polygon points="48,22 71,62 25,62" fill="#0f172a" stroke="#7dd3fc" stroke-width="3" stroke-linejoin="round" />
        <polygon points="48,31 63,57 33,57" fill="#38bdf8" stroke="#e0f2fe" stroke-width="1.5" stroke-linejoin="round" />
        <circle cx="48" cy="48" r="5.5" fill="#ffffff" />
      `;
    }

    case "time-mandala": {
      if (mono) {
        return `
          <circle cx="48" cy="48" r="40" fill="none" stroke="${ink}" stroke-width="2.5" />
          <rect x="24" y="24" width="48" height="48" fill="none" stroke="${ink}" stroke-width="2.2" />
          <rect x="24" y="24" width="48" height="48" fill="none" stroke="${ink}" stroke-width="2.2" transform="rotate(45 48 48)" />
          <path d="M26 48 Q48 31 70 48 Q48 65 26 48 Z" fill="none" stroke="${ink}" stroke-width="2.5" />
          <circle cx="48" cy="48" r="7" fill="${ink}" />
        `;
      }
      return `
        <defs>
          <radialGradient id="emb-time-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#6ee7b7" />
            <stop offset="60%" stop-color="#10b981" stop-opacity="0.45" />
            <stop offset="100%" stop-color="#312e81" stop-opacity="0" />
          </radialGradient>
        </defs>
        <circle cx="48" cy="48" r="43" fill="#181636" stroke="#10b981" stroke-width="2.5" />
        <circle cx="48" cy="48" r="38" fill="url(#emb-time-glow)" />
        <rect x="24" y="24" width="48" height="48" fill="none" stroke="#34d399" stroke-width="2" />
        <rect x="24" y="24" width="48" height="48" fill="none" stroke="#fbbf24" stroke-width="2" transform="rotate(45 48 48)" />
        <path d="M24 48 Q48 29 72 48 Q48 67 24 48 Z" fill="#064e3b" stroke="#6ee7b7" stroke-width="2.2" />
        <circle cx="48" cy="48" r="8" fill="#34d399" stroke="#ecfdf5" stroke-width="1.8" />
        <circle cx="48" cy="48" r="3" fill="#ffffff" />
      `;
    }

    case "star-shield": {
      if (mono) {
        return `
          <circle cx="48" cy="48" r="40" fill="none" stroke="${ink}" stroke-width="3" />
          <circle cx="48" cy="48" r="30" fill="none" stroke="${ink}" stroke-width="2.5" />
          <circle cx="48" cy="48" r="20" fill="${ink}" />
          <polygon points="48,31 52.5,42.5 65,43 55,50.5 58.5,62.5 48,55.5 37.5,62.5 41,50.5 31,43 43.5,42.5" fill="${paper}" />
        `;
      }
      return `
        <circle cx="48" cy="48" r="43" fill="#dc2626" stroke="#fca5a5" stroke-width="2" />
        <circle cx="48" cy="48" r="34" fill="#f8fafc" />
        <circle cx="48" cy="48" r="26" fill="#dc2626" />
        <circle cx="48" cy="48" r="18" fill="#1d4ed8" />
        <polygon points="48,32 52.2,42.8 63.8,43.2 54.6,50.2 57.8,61.2 48,54.8 38.2,61.2 41.4,50.2 32.2,43.2 43.8,42.8" fill="#ffffff" />
      `;
    }

    case "smash-fist": {
      if (mono) {
        return `
          <polygon points="48,8 82,28 82,68 48,88 14,68 14,28" fill="none" stroke="${ink}" stroke-width="3" />
          <path d="M22 30 L34 40 M74 30 L62 40 M22 68 L34 58 M74 68 L62 58" stroke="${ink}" stroke-width="2" />
          <rect x="30" y="34" width="36" height="28" rx="6" fill="${ink}" />
          <line x1="39" y1="34" x2="39" y2="50" stroke="${paper}" stroke-width="2.2" />
          <line x1="48" y1="34" x2="48" y2="50" stroke="${paper}" stroke-width="2.2" />
          <line x1="57" y1="34" x2="57" y2="50" stroke="${paper}" stroke-width="2.2" />
          <rect x="37" y="61" width="22" height="10" rx="3" fill="${ink}" />
        `;
      }
      return `
        <polygon points="48,6 84,27 84,69 48,90 12,69 12,27" fill="#132517" stroke="#84cc16" stroke-width="2.5" />
        <path d="M18 32 L32 42 M78 32 L64 42 M18 66 L32 56 M78 66 L64 56" stroke="#a855f7" stroke-width="2.5" stroke-linecap="round" />
        <rect x="29" y="33" width="38" height="29" rx="7" fill="#22c55e" stroke="#dcfce7" stroke-width="1.8" />
        <line x1="38.5" y1="34" x2="38.5" y2="50" stroke="#14532d" stroke-width="2.4" />
        <line x1="48" y1="34" x2="48" y2="50" stroke="#14532d" stroke-width="2.4" />
        <line x1="57.5" y1="34" x2="57.5" y2="50" stroke="#14532d" stroke-width="2.4" />
        <path d="M29 50 H67" stroke="#14532d" stroke-width="2" />
        <rect x="37" y="62" width="22" height="11" rx="3" fill="#16a34a" stroke="#bbf7d0" stroke-width="1.5" />
      `;
    }

    case "web-mask": {
      if (mono) {
        return `
          <circle cx="48" cy="48" r="40" fill="none" stroke="${ink}" stroke-width="3" />
          <path d="M48 8 V88 M8 48 H88 M20 20 L76 76 M76 20 L20 76" stroke="${ink}" stroke-width="1.4" opacity="0.55" />
          <circle cx="48" cy="48" r="24" fill="none" stroke="${ink}" stroke-width="1.4" opacity="0.55" />
          <path d="M22 44 Q33 32 44 48 Q32 58 22 44 Z" fill="${ink}" />
          <path d="M74 44 Q63 32 52 48 Q64 58 74 44 Z" fill="${ink}" />
        `;
      }
      return `
        <circle cx="48" cy="48" r="43" fill="#b91c1c" stroke="#3b82f6" stroke-width="3" />
        <path d="M48 6 V90 M6 48 H90 M18 18 L78 78 M78 18 L18 78" stroke="#450a0a" stroke-width="1.5" />
        <circle cx="48" cy="48" r="28" fill="none" stroke="#450a0a" stroke-width="1.4" />
        <circle cx="48" cy="48" r="15" fill="none" stroke="#450a0a" stroke-width="1.4" />
        <path d="M20 43 Q32 30 44 48 Q31 60 20 43 Z" fill="#ffffff" stroke="#0f172a" stroke-width="3.5" stroke-linejoin="round" />
        <path d="M76 43 Q64 30 52 48 Q65 60 76 43 Z" fill="#ffffff" stroke="#0f172a" stroke-width="3.5" stroke-linejoin="round" />
      `;
    }

    case "crimson-hourglass": {
      if (mono) {
        return `
          <circle cx="48" cy="48" r="40" fill="none" stroke="${ink}" stroke-width="3" />
          <circle cx="48" cy="48" r="32" fill="none" stroke="${ink}" stroke-width="1.5" stroke-dasharray="4 4" />
          <polygon points="31,23 65,23 48,48 65,73 31,73 48,48" fill="${ink}" />
        `;
      }
      return `
        <circle cx="48" cy="48" r="43" fill="#111318" stroke="#f43f5e" stroke-width="2.5" />
        <circle cx="48" cy="48" r="34" fill="none" stroke="rgba(244,63,94,0.45)" stroke-width="1.5" stroke-dasharray="5 4" />
        <polygon points="30,22 66,22 48,48 66,74 30,74 48,48" fill="#e11d48" stroke="#fda4af" stroke-width="1.8" stroke-linejoin="round" />
      `;
    }

    case "storm-hammer": {
      if (mono) {
        return `
          <circle cx="48" cy="48" r="40" fill="none" stroke="${ink}" stroke-width="3" />
          <polyline points="23,24 31,38 25,38 32,52" fill="none" stroke="${ink}" stroke-width="2.2" />
          <polyline points="73,24 65,38 71,38 64,52" fill="none" stroke="${ink}" stroke-width="2.2" />
          <rect x="28" y="25" width="40" height="24" rx="4" fill="${ink}" />
          <rect x="43" y="49" width="10" height="27" rx="3" fill="${ink}" />
        `;
      }
      return `
        <circle cx="48" cy="48" r="43" fill="#0c1c2c" stroke="#38bdf8" stroke-width="2.5" />
        <polyline points="20,20 30,36 23,36 32,54" fill="none" stroke="#7dd3fc" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
        <polyline points="76,20 66,36 73,36 64,54" fill="none" stroke="#7dd3fc" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
        <rect x="27" y="24" width="42" height="25" rx="4" fill="#cbd5e1" stroke="#38bdf8" stroke-width="2" />
        <line x1="33" y1="30" x2="63" y2="30" stroke="#64748b" stroke-width="1.5" />
        <line x1="33" y1="43" x2="63" y2="43" stroke="#64748b" stroke-width="1.5" />
        <rect x="43" y="49" width="10" height="27" rx="3" fill="#92400e" stroke="#fbbf24" stroke-width="1.6" />
      `;
    }

    case "tactical-radar": {
      if (mono) {
        return `
          <circle cx="48" cy="48" r="40" fill="none" stroke="${ink}" stroke-width="3" />
          <circle cx="48" cy="48" r="26" fill="none" stroke="${ink}" stroke-width="1.8" stroke-dasharray="5 3" />
          <line x1="48" y1="12" x2="48" y2="84" stroke="${ink}" stroke-width="1.6" />
          <line x1="12" y1="48" x2="84" y2="48" stroke="${ink}" stroke-width="1.6" />
          <path d="M48 48 L74 26 A34 34 0 0 1 82 48 Z" fill="${ink}" opacity="0.25" />
          <circle cx="48" cy="48" r="6" fill="${ink}" />
        `;
      }
      return `
        <circle cx="48" cy="48" r="43" fill="#131922" stroke="#fbbf24" stroke-width="2.5" />
        <circle cx="48" cy="48" r="29" fill="none" stroke="rgba(251,191,36,0.45)" stroke-width="1.8" stroke-dasharray="6 4" />
        <circle cx="48" cy="48" r="15" fill="none" stroke="rgba(148,163,184,0.45)" stroke-width="1.4" />
        <line x1="48" y1="10" x2="48" y2="86" stroke="rgba(148,163,184,0.4)" stroke-width="1.4" />
        <line x1="10" y1="48" x2="86" y2="48" stroke="rgba(148,163,184,0.4)" stroke-width="1.4" />
        <path d="M48 48 L74 24 A35 35 0 0 1 83 48 Z" fill="rgba(251,191,36,0.34)" />
        <circle cx="64" cy="36" r="3.5" fill="#fbbf24" />
        <circle cx="48" cy="48" r="6" fill="#f8fafc" stroke="#fbbf24" stroke-width="2" />
      `;
    }

    default: {
      if (mono) {
        return `
          <circle cx="48" cy="48" r="40" fill="none" stroke="${ink}" stroke-width="3" />
          <polygon points="48,20 55,39 75,39 59,51 65,70 48,58 31,70 37,51 21,39 41,39" fill="${ink}" />
        `;
      }
      return `
        <circle cx="48" cy="48" r="43" fill="#1e1b4b" stroke="#fbbf24" stroke-width="2.5" />
        <polygon points="48,20 55,39 75,39 59,51 65,70 48,58 31,70 37,51 21,39 41,39" fill="#fbbf24" />
      `;
    }
  }
}

export function renderEmblemSvg(emblemId, variant = "color", options = {}) {
  return wrapSvg(getEmblemInnerSvg(emblemId, variant), options);
}

/**
 * Exports all built-in emblem strings (both color and mono) for offline HTML embedding.
 */
export function getAllEmblemsMap(selectedId) {
  const ids = [
    "arc-reactor",
    "time-mandala",
    "star-shield",
    "smash-fist",
    "web-mask",
    "crimson-hourglass",
    "storm-hammer",
    "tactical-radar",
    "custom-star",
  ];
  if (portrait(selectedId, false)) ids.push(selectedId);
  const map = {};
  for (const id of ids) {
    map[id] = {
      color: getEmblemInnerSvg(id, "color"),
      mono: getEmblemInnerSvg(id, "mono"),
    };
  }
  return map;
}
