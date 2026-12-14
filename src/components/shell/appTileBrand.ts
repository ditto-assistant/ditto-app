/**
 * How the inner icon renders on a solid brand-color app tile:
 * - "white": recolor the SVG glyph to crisp white over the brand tile fill
 * - "original": keep the glyph's native colors (e.g. Telegram's white plane on
 *   blue circle, Slack's 4-color mark on aubergine)
 * - "full-bleed": raster icon already fills a squircle (GroupMe)
 */
export type AppTileGlyphMode = "white" | "original" | "full-bleed"

export interface AppTileBrand {
  /** Solid tile background color. */
  solidBg: string
  /** How the icon renders over solidBg. */
  solidGlyph: AppTileGlyphMode
  /** Optional mark-to-tile size ratio override. */
  solidScale?: number
}

const DEFAULT_APP_TILE_BRAND: AppTileBrand = {
  solidBg: "#334155",
  solidGlyph: "white",
}

const APP_TILE_BRANDS: Readonly<Record<string, AppTileBrand>> = {
  telegram: { solidBg: "#26a5e4", solidGlyph: "original", solidScale: 0.78 },
  slack: { solidBg: "#4a154b", solidGlyph: "original", solidScale: 0.56 },
  discord: { solidBg: "#5865f2", solidGlyph: "white", solidScale: 0.6 },
  whatsapp: { solidBg: "#25d366", solidGlyph: "white", solidScale: 0.6 },
  googlemessages: { solidBg: "#1a73e8", solidGlyph: "white", solidScale: 0.6 },
  groupme: { solidBg: "#0091ff", solidGlyph: "full-bleed", solidScale: 1 },
  signal: { solidBg: "#3a76f0", solidGlyph: "white", solidScale: 0.6 },
  messenger: { solidBg: "#0084ff", solidGlyph: "white", solidScale: 0.6 },
  claude: { solidBg: "#d97757", solidGlyph: "white", solidScale: 0.6 },
  "claude-code": { solidBg: "#d97757", solidGlyph: "white", solidScale: 0.6 },
  codex: { solidBg: "#10a37f", solidGlyph: "white", solidScale: 0.6 },
  openai: { solidBg: "#10a37f", solidGlyph: "white", solidScale: 0.6 },
  chatgpt: { solidBg: "#10a37f", solidGlyph: "white", solidScale: 0.6 },
  grok: { solidBg: "#16161a", solidGlyph: "white", solidScale: 0.58 },
  grokbot: { solidBg: "#0b0b0d", solidGlyph: "original", solidScale: 0.68 },
  cursor: { solidBg: "#18181d", solidGlyph: "white", solidScale: 0.6 },
  gemini: { solidBg: "#1a73e8", solidGlyph: "white", solidScale: 0.6 },
  github: { solidBg: "#1b1f23", solidGlyph: "white", solidScale: 0.6 },
  opencode: { solidBg: "#1c1c22", solidGlyph: "white", solidScale: 0.58 },
  antigravity: { solidBg: "#2563eb", solidGlyph: "white", solidScale: 0.6 },
  // The heyditto CLI container (DITTO-3930): brand-kit ink.
  ditto: { solidBg: "#121316", solidGlyph: "white", solidScale: 0.6 },
  "heyditto-cli": { solidBg: "#121316", solidGlyph: "white", solidScale: 0.6 },
}

export function appTileBrandFor(provider: string | undefined): AppTileBrand {
  const key = provider?.trim().toLowerCase()
  if (key && Object.hasOwn(APP_TILE_BRANDS, key)) {
    return APP_TILE_BRANDS[key]!
  }
  return DEFAULT_APP_TILE_BRAND
}
