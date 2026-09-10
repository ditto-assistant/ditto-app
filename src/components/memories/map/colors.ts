// Color utilities shared across the Memories map views (graph, region hulls,
// cluster bubbles, adjacency matrix). Kept framework-free so they can be used
// from Sigma reducers / canvas draws as well as Solid components.

// Convert HSL (h 0-360, s/l 0-100) to a hex string canvas/WebGL accept.
export function hslToHex(h: number, s: number, l: number): string {
  const ll = l / 100
  const a = (s * Math.min(ll, 1 - ll)) / 100
  const channel = (n: number) => {
    const k = (n + h / 30) % 12
    const c = ll - a * Math.max(Math.min(k - 3, 9 - k, 1), -1)
    return Math.round(255 * c)
      .toString(16)
      .padStart(2, "0")
  }
  return `#${channel(0)}${channel(8)}${channel(4)}`
}

// Parse a hex color back into HSL so we can re-tone it for the active theme.
export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  let h = 0
  let s = 0
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1))
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: s * 100, l: l * 100 }
}

// Is a probed `rgb(...)`/`rgba(...)` color dark? Drives label/contrast choices.
export function isDarkColor(rgb: string): boolean {
  const parts = rgb.match(/\d+(\.\d+)?/g)
  if (!parts || parts.length < 3) return true
  const [r, g, b] = parts.map(Number)
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5
}

// Re-tone a color into a label color with enough contrast against the canvas
// background, while keeping its hue so adjacent labels remain distinguishable.
export function legibleLabelColor(dotHex: string, darkBg: boolean): string {
  const { h, s } = hexToHsl(dotHex)
  return hslToHex(h, Math.min(s + 6, 92), darkBg ? 74 : 34)
}

// Deterministic, stable hue (0-360) per subject name.
export function hueForName(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  }
  return hash % 360
}

// Per-subject color (used as a fallback when a subject has no topic region).
export function colorForName(name: string): string {
  return hslToHex(hueForName(name), 62, 60)
}

// Okabe–Ito: the reference colorblind-safe qualitative palette (distinguishable
// under deuteranopia/protanopia/tritanopia). Ordered so consecutive ranks sit far
// apart in hue — no two near-duplicate blues or purples next to each other, the
// single biggest readability win over a Tailwind rainbow. The largest regions get
// these curated colors; smaller regions beyond the palette get synthesized hues
// (see clusterColor) so every cluster still gets its own distinct color + net.
const REGION_PALETTE = [
  "#0072b2", // blue
  "#e69f00", // orange
  "#009e73", // bluish green
  "#d55e00", // vermillion
  "#cc79a7", // reddish purple
  "#56b4e9", // sky blue
  "#f0e442", // yellow
  "#999999", // neutral gray (distinct from the muted out-of-region tone)
]

// Number of curated colorblind-safe colors — the top regions use these before we
// fall through to synthesized hues for the long tail.
export const REGION_PALETTE_SIZE = REGION_PALETTE.length

// Golden-angle hue step: successive synthesized regions land ~137.5° apart, the
// maximally-spread spacing, so even a long run of generated colors stays mutually
// distinct (no two adjacent ranks read as the same hue).
const GOLDEN_ANGLE_DEG = 137.50776

// Distinct, stable full-strength color per topic region (region label + hull,
// and the highlight color when a region/node is focused). The first
// REGION_PALETTE_SIZE ranks use the curated colorblind-safe palette; every rank
// beyond it gets a synthesized golden-angle hue so a graph with many clusters
// gives EACH cluster its own color and territory net — never cycling back into a
// palette color and never leaving the long tail uncolored.
export function clusterColor(rank: number): string {
  if (rank < REGION_PALETTE.length) return REGION_PALETTE[rank]
  // Offset the start so generated hues don't collide with the palette's, and
  // alternate lightness so neighbors in the generated run separate even further.
  const i = rank - REGION_PALETTE.length
  const hue = (24 + GOLDEN_ANGLE_DEG * (i + 1)) % 360
  return hslToHex(hue, 64, i % 2 === 0 ? 58 : 47)
}

// A calmer tone of a region color for the resting node fill, so the organic
// layout reads as a quiet landscape rather than a saturated rainbow — the full
// color is reserved for focus/hover (focus+context).
export function mutedRegionColor(hex: string, darkBg: boolean): string {
  const { h, s } = hexToHsl(hex)
  return hslToHex(h, s * 0.42, darkBg ? 58 : 62)
}

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v))

// Deterministic 0..1 hash of a string (FNV-1a), salted so independent draws
// (hue vs. saturation vs. lightness) don't correlate.
function unitHash(name: string, salt: string): number {
  let h = 2166136261
  const s = name + salt
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 100000) / 100000
}

// A per-node variant of a region color: same hue, lightly textured so nodes
// within one region read as individual dots without breaking the region's color
// identity. Hue is held almost fixed (a wide hue jitter is what made regions look
// multicolored and scattered); only lightness — and a touch of saturation — vary,
// so "color = region" stays legible at a glance. `muted` = the calm resting fill;
// otherwise the brighter focus/hover color.
export function variedRegionColor(
  hex: string,
  seed: string,
  darkBg: boolean,
  muted: boolean
): string {
  const { h, s } = hexToHsl(hex)
  const dh = (unitHash(seed, "h") - 0.5) * 8 // ±4° — barely perceptible, keeps hue
  const ds = (unitHash(seed, "s") - 0.5) * 14
  const dl = (unitHash(seed, "l") - 0.5) * 20
  const hue = (h + dh + 360) % 360
  if (muted) {
    return hslToHex(
      hue,
      clamp(s * 0.5 + ds, 12, 72),
      clamp((darkBg ? 52 : 60) + dl, 30, 82)
    )
  }
  return hslToHex(
    hue,
    clamp(s + ds, 38, 96),
    clamp((darkBg ? 60 : 50) + dl, 32, 80)
  )
}

// Muted neutral for subjects that fall outside the top displayed regions, so
// the named regions read as foreground against a quiet background.
export const NEUTRAL_NODE_COLOR = "#94a3b8"

// Sky-blue identity for the "pending ingestion" holding cluster — subjects whose
// graph edges haven't been built yet. Matches the pending node ring so the
// separate disc reads as one cohesive "still ingesting" group.
export const PENDING_REGION_COLOR = "#38bdf8"

// A `#rrggbb` color as a canvas-ready `rgba(...)` at the given alpha — used for
// the translucent territory fills.
export function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
