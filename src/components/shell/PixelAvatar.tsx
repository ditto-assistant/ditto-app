import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import type { ChatEmoteMood } from "@/lib/chatEmote"
import { MemoryOrb, preloadMemoryOrbSprites } from "@/components/chat/MemoryOrb"
import { createOnScreen, type PaperLook } from "./PaperAvatar"
import "./PixelAvatar.css"

/**
 * Pixel as many Dittos (Alex handoff, 17–19 Nov 2026):
 * 8 holographic colours × 7 head shapes × 10 optional props/outfits.
 * Main Ditto is always tide · round · no prop. Other agents receive a stable,
 * immediately distinguishable Pixel look from stored metadata, semantic role
 * cues in their name/description, and a deterministic hash of their id.
 * Mouth is white by default (19 Nov decision).
 *
 * Size-adaptive rendering:
 * - Compact sizes (`size <= 44`, used in sidebars, rails, headers, launchers)
 *   render a clean, high-contrast silhouette with minimal FX: tight viewBox,
 *   luminous satin fill, crisp rim, bold 3-stroke Pixel face, and no micro-grid,
 *   glow blur, or sub-pixel props that turn muddy at small icon sizes.
 * - Larger sizes (`size > 44`) graduate to the fuller holographic treatment
 *   with subtle inner grid, eyebrows, and readable role props.
 */

export const PIXEL_COLORS = [
  "tide",
  "signal",
  "amber",
  "coral",
  "violet",
  "sky",
  "rose",
  "silver",
] as const

export type PixelColor = (typeof PIXEL_COLORS)[number]

export const PIXEL_SHAPES = [
  "round",
  "squircle",
  "tall",
  "wide",
  "drop",
  "ears",
  "bean",
] as const

export type PixelShape = (typeof PIXEL_SHAPES)[number]

export const PIXEL_PROPS = [
  "none",
  "headset",
  "readers",
  "beret",
  "cansmax",
  "bowtie",
  "scholar",
  "tie",
  "hoodie",
  "toque",
  "hardhat",
] as const

export type PixelProp = (typeof PIXEL_PROPS)[number]

export type PixelLook = {
  color: PixelColor
  shape: PixelShape
  prop: PixelProp
}

/** Explicit user-selected Pixel customization persisted on chat_agents.metadata.avatar. */
export type PixelAvatarCustomization = {
  color?: PixelColor
  shape?: PixelShape
}

export const PIXEL_COLOR_LABELS: Record<PixelColor, string> = {
  tide: "Tide",
  signal: "Signal",
  amber: "Amber",
  coral: "Coral",
  violet: "Violet",
  sky: "Sky",
  rose: "Rose",
  silver: "Silver",
}

export const PIXEL_SHAPE_LABELS: Record<PixelShape, string> = {
  round: "Round",
  squircle: "Squircle",
  tall: "Tall",
  wide: "Wide",
  drop: "Drop",
  ears: "Ears",
  bean: "Bean",
}

const PIXEL_COLOR_SET = new Set<string>(PIXEL_COLORS)
const PIXEL_SHAPE_SET = new Set<string>(PIXEL_SHAPES)

/** Read an explicit Pixel avatar customization from agent metadata, ignoring invalid values. */
export function storedPixelLook(
  value: unknown
): PixelAvatarCustomization | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined
  const record = value as Record<string, unknown>
  const color =
    typeof record.color === "string" && PIXEL_COLOR_SET.has(record.color)
      ? (record.color as PixelColor)
      : undefined
  const shape =
    typeof record.shape === "string" && PIXEL_SHAPE_SET.has(record.shape)
      ? (record.shape as PixelShape)
      : undefined
  if (!color && !shape) return undefined
  return { ...(color ? { color } : {}), ...(shape ? { shape } : {}) }
}

interface PaletteSpec {
  rim: string
  mid: string
  core: string
  /** Brighter satin top/bottom stops tuned for crisp small sidebar icons. */
  compactTop: string
  compactBottom: string
  grid: string
  glow: string
  accent: string
}

export const PIXEL_PALETTES: Record<PixelColor, PaletteSpec> = {
  tide: {
    rim: "#8CF7FA",
    mid: "#24AEB9",
    core: "#0B2236",
    compactTop: "#44D7DF",
    compactBottom: "#145D6D",
    grid: "rgba(123, 242, 245, 0.22)",
    glow: "rgba(92, 225, 230, 0.52)",
    accent: "#5CE1E6",
  },
  signal: {
    rim: "#86F7B8",
    mid: "#1FA661",
    core: "#0A2E1D",
    compactTop: "#41D484",
    compactBottom: "#135D38",
    grid: "rgba(115, 242, 172, 0.22)",
    glow: "rgba(90, 232, 154, 0.48)",
    accent: "#5AE89A",
  },
  amber: {
    rim: "#FDE08D",
    mid: "#C4841B",
    core: "#352408",
    compactTop: "#EEBA43",
    compactBottom: "#7E5110",
    grid: "rgba(250, 210, 112, 0.22)",
    glow: "rgba(245, 196, 81, 0.48)",
    accent: "#F5C451",
  },
  coral: {
    rim: "#FCB4A2",
    mid: "#C4553B",
    core: "#381813",
    compactTop: "#EB7B62",
    compactBottom: "#7E3022",
    grid: "rgba(248, 159, 135, 0.22)",
    glow: "rgba(242, 136, 110, 0.48)",
    accent: "#F2886E",
  },
  violet: {
    rim: "#D0BFFF",
    mid: "#7855D4",
    core: "#21163E",
    compactTop: "#9B7DF2",
    compactBottom: "#462E92",
    grid: "rgba(196, 171, 255, 0.24)",
    glow: "rgba(167, 139, 250, 0.48)",
    accent: "#A78BFA",
  },
  sky: {
    rim: "#A3D4FF",
    mid: "#347CDD",
    core: "#0E2240",
    compactTop: "#5AA8F5",
    compactBottom: "#1B4C94",
    grid: "rgba(142, 201, 255, 0.22)",
    glow: "rgba(107, 180, 255, 0.48)",
    accent: "#6BB4FF",
  },
  rose: {
    rim: "#FDB9D8",
    mid: "#C54982",
    core: "#381427",
    compactTop: "#EC78AE",
    compactBottom: "#7F2852",
    grid: "rgba(250, 168, 204, 0.22)",
    glow: "rgba(244, 137, 184, 0.48)",
    accent: "#F489B8",
  },
  silver: {
    rim: "#E5EEF8",
    mid: "#7A8BA1",
    core: "#1C232F",
    compactTop: "#A4B4C7",
    compactBottom: "#445164",
    grid: "rgba(223, 232, 244, 0.22)",
    glow: "rgba(200, 212, 226, 0.44)",
    accent: "#C8D4E2",
  },
}

const SHAPE_PATHS: Record<PixelShape, string> = {
  round: "M 50 9 A 41 41 0 1 1 50 91 A 41 41 0 1 1 50 9 Z",
  squircle:
    "M 50 10 C 78 10 90 19 90 50 C 90 81 78 90 50 90 C 22 90 10 81 10 50 C 10 19 22 10 50 10 Z",
  tall: "M 50 4 C 72 4 83 22 83 51 C 83 78 71 95 50 95 C 29 95 17 78 17 51 C 17 22 28 4 50 4 Z",
  wide: "M 50 17 C 78 17 94 29 94 52 C 94 75 78 87 50 87 C 22 87 6 75 6 52 C 6 29 22 17 50 17 Z",
  drop: "M 50 3 C 56 15 88 31 88 57 C 88 80 72 93 50 93 C 28 93 12 80 12 57 C 12 31 44 15 50 3 Z",
  ears: "M 24 23 L 16 5 L 38 15 C 44 13 56 13 62 15 L 84 5 L 76 23 C 86 32 90 43 90 55 C 90 79 74 92 50 92 C 26 92 10 79 10 55 C 10 43 14 32 24 23 Z",
  bean: "M 57 9 C 80 9 91 26 89 52 C 87 79 72 93 46 92 C 22 91 9 77 11 56 C 13 38 22 31 27 22 C 32 13 41 9 57 9 Z",
}

const COMPACT_SIZE_THRESHOLD = 44

// Legacy PaperLook tint index -> PixelColor mapping so existing stored looks
// stay recognisable when transitioning from PaperAvatar to PixelAvatar.
const PAPER_TINT_TO_PIXEL: readonly PixelColor[] = [
  "tide",
  "signal",
  "coral",
  "amber",
  "silver",
]

function fnv1a(input: string): number {
  let value = 2166136261
  for (let i = 0; i < input.length; i++) {
    value ^= input.charCodeAt(i)
    value = Math.imul(value, 16777619)
  }
  return value >>> 0
}

const ROLE_HINTS: readonly {
  pattern: RegExp
  prop: PixelProp
  color?: PixelColor
  shape?: PixelShape
}[] = [
  {
    pattern:
      /\b(code|coder|dev|developer|engineer|engineering|debug|repo|git|cli|terminal|swe)\b/i,
    prop: "hoodie",
    color: "signal",
    shape: "tall",
  },
  {
    pattern:
      /\b(write|writer|writing|editor|blog|draft|copy|docs?|notes?|journal|author)\b/i,
    prop: "readers",
    color: "amber",
    shape: "squircle",
  },
  {
    pattern:
      /\b(inbox|mail|email|support|triage|comms?|helpdesk|concierge|dispatch)\b/i,
    prop: "headset",
    color: "violet",
    shape: "wide",
  },
  {
    pattern:
      /\b(legal|law|lawyer|counsel|contract|tax|finance|accounting|cfo|compliance)\b/i,
    prop: "tie",
    color: "silver",
    shape: "round",
  },
  {
    pattern: /\b(music|audio|dj|song|playlist|spotify|sound|podcast|beat)\b/i,
    prop: "cansmax",
    color: "coral",
    shape: "ears",
  },
  {
    pattern:
      /\b(study|learn|research|tutor|school|science|scholar|academic|teacher|read)\b/i,
    prop: "scholar",
    color: "sky",
    shape: "drop",
  },
  {
    pattern:
      /\b(design|designer|art|brand|ui|ux|figma|creative|studio|visual|illustrator)\b/i,
    prop: "beret",
    color: "rose",
    shape: "bean",
  },
  {
    pattern: /\b(cook|cooking|chef|recipe|food|kitchen|meal|bake|nutrition)\b/i,
    prop: "toque",
    color: "coral",
    shape: "round",
  },
  {
    pattern:
      /\b(build|builder|ops|devops|infra|infrastructure|architect|site|deploy)\b/i,
    prop: "hardhat",
    color: "amber",
    shape: "squircle",
  },
  {
    pattern:
      /\b(exec|executive|formal|brief|chief|assistant|schedule|calendar)\b/i,
    prop: "bowtie",
    color: "sky",
    shape: "round",
  },
]

// Weighted props so untitled/generic agents keep a calm mix (roughly half
// unadorned, matching PaperAvatar's calm-list design).
const HASH_PROPS: readonly PixelProp[] = [
  "none",
  "none",
  "none",
  "none",
  "none",
  "readers",
  "headset",
  "hoodie",
  "cansmax",
  "beret",
  "scholar",
  "bowtie",
  "tie",
  "hardhat",
  "toque",
]

function mapLegacyPaperProp(paper?: Partial<PaperLook>): PixelProp | undefined {
  if (!paper) return undefined
  if (paper.extra === 1) return "cansmax"
  if (paper.headwear === 2 || paper.headwear === 3) return "hoodie"
  if (paper.headwear === 4) return "bowtie"
  if (paper.headwear === 6) return "scholar"
  if (paper.eyewear === 1 || paper.eyewear === 2) return "readers"
  return undefined
}

/** Deterministic Pixel identity for any agent (Main Ditto defaults to tide/round/none, with explicit overrides respected). */
export function pixelLookFor(opts: {
  id: string
  kind?: string
  name?: string
  description?: string
  paperLook?: Partial<PaperLook>
  pixelLook?: PixelAvatarCustomization
}): PixelLook {
  if (opts.kind === "main") {
    return {
      color: opts.pixelLook?.color ?? "tide",
      shape: opts.pixelLook?.shape ?? "round",
      prop: "none",
    }
  }
  const h = fnv1a(opts.id || "agent")
  const trimmedName = (opts.name ?? "").trim()
  const isCanonicalSingleWord =
    trimmedName.length > 0 && !/\s/.test(trimmedName)
  const text = `${trimmedName} ${opts.description ?? ""}`.trim()
  const hint = text
    ? ROLE_HINTS.find((entry) => entry.pattern.test(text))
    : undefined

  // Explicit Pixel customization takes top precedence; then stored PaperLook
  // for body/tint; then exact single-word canonical role names ("Code",
  // "Writer", "Music", ...); then deterministic id hash.
  const storedColor =
    opts.pixelLook?.color ??
    (opts.paperLook?.tint !== undefined
      ? PAPER_TINT_TO_PIXEL[opts.paperLook.tint % PAPER_TINT_TO_PIXEL.length]
      : undefined)
  const storedShape =
    opts.pixelLook?.shape ??
    (opts.paperLook?.body !== undefined
      ? PIXEL_SHAPES[opts.paperLook.body % PIXEL_SHAPES.length]
      : undefined)
  const storedProp = mapLegacyPaperProp(opts.paperLook)

  // Non-main default hash picks from all 8 colours with a slight bias toward
  // the 7 non-tide hues so teams look varied beside Main Ditto.
  const nonMainColors: readonly PixelColor[] = [
    "signal",
    "amber",
    "coral",
    "violet",
    "sky",
    "rose",
    "silver",
    "tide",
  ]

  const color: PixelColor =
    storedColor ??
    (isCanonicalSingleWord ? hint?.color : undefined) ??
    nonMainColors[(h >>> 3) % nonMainColors.length]
  const shape: PixelShape =
    storedShape ??
    (isCanonicalSingleWord ? hint?.shape : undefined) ??
    PIXEL_SHAPES[h % PIXEL_SHAPES.length]
  const prop: PixelProp =
    storedProp ?? hint?.prop ?? HASH_PROPS[(h >>> 7) % HASH_PROPS.length]

  return { color, shape, prop }
}

type FaceKind = "calm" | "thinking" | "joy" | "surprised" | "sleepy"

function faceKindFor(mood?: ChatEmoteMood, working?: boolean): FaceKind {
  if (mood) {
    switch (mood) {
      case "celebrate":
      case "excited":
      case "love":
      case "proud":
      case "smirk":
      case "dimples":
      case "wink":
      case "admire":
      case "chatty":
        return "joy"
      case "thinking":
      case "focused":
      case "curious":
      case "determined":
      case "workout":
      case "haul":
      case "rushed":
      case "sideeye":
      case "stern":
      case "peek":
        return "thinking"
      case "shocked":
      case "alarm":
      case "oops":
      case "nervous":
      case "pleading":
        return "surprised"
      case "sleepy":
      case "rest":
      case "sad":
      case "crying":
      case "flat":
        return "sleepy"
      default:
        return "calm"
    }
  }
  return working ? "thinking" : "calm"
}

function PixelPropBehind(props: { prop: PixelProp; palette: PaletteSpec }) {
  return (
    <Switch>
      <Match when={props.prop === "hoodie"}>
        <path
          d="M 10 64 C 6 36 16 1 50 1 C 84 1 94 36 90 64 C 87 82 76 96 50 97 C 24 96 13 82 10 64 Z"
          fill={props.palette.core}
          fill-opacity="0.72"
          stroke={props.palette.rim}
          stroke-width="2.2"
          stroke-opacity="0.7"
        />
      </Match>
    </Switch>
  )
}

function PixelPropFront(props: { prop: PixelProp; palette: PaletteSpec }) {
  return (
    <Switch>
      <Match when={props.prop === "headset"}>
        <g class="pixel-avatar__prop">
          <path
            d="M 11 50 C 11 10 89 10 89 50"
            fill="none"
            stroke="#F5C451"
            stroke-width="4.2"
            stroke-linecap="round"
          />
          <rect x="4" y="42" width="11" height="22" rx="5.5" fill="#F5C451" />
          <rect x="85" y="42" width="11" height="22" rx="5.5" fill="#F5C451" />
          <path
            d="M 10 61 Q 18 76 34 75"
            fill="none"
            stroke="#F5C451"
            stroke-width="3"
            stroke-linecap="round"
          />
          <circle cx="35" cy="75" r="3.4" fill="#FFF3C4" />
        </g>
      </Match>
      <Match when={props.prop === "readers"}>
        <g class="pixel-avatar__prop">
          <circle
            cx="36"
            cy="52"
            r="11.5"
            fill="none"
            stroke="#F5C451"
            stroke-width="2.8"
          />
          <circle
            cx="64"
            cy="52"
            r="11.5"
            fill="none"
            stroke="#F5C451"
            stroke-width="2.8"
          />
          <path
            d="M 47.5 52 Q 50 49.5 52.5 52"
            fill="none"
            stroke="#F5C451"
            stroke-width="2.6"
            stroke-linecap="round"
          />
          <g transform="translate(81 12) rotate(34)">
            <rect
              x="-3"
              y="-12"
              width="6"
              height="19"
              rx="1.5"
              fill="#F5C451"
            />
            <polygon points="-3,7 3,7 0,13" fill="#FFF3C4" />
            <rect x="-3" y="-15" width="6" height="4" rx="1.5" fill="#F489B8" />
          </g>
        </g>
      </Match>
      <Match when={props.prop === "beret"}>
        <g class="pixel-avatar__prop">
          <path
            d="M 17 20 C 16 4 46 -4 76 4 C 89 8 92 17 82 21 C 62 18 35 18 17 20 Z"
            fill="#6D4EC9"
            stroke="#C4ABFF"
            stroke-width="2"
          />
          <path
            d="M 49 2 L 52 -5"
            stroke="#C4ABFF"
            stroke-width="3"
            stroke-linecap="round"
          />
        </g>
      </Match>
      <Match when={props.prop === "cansmax"}>
        <g class="pixel-avatar__prop">
          <path
            d="M 10 50 C 10 6 90 6 90 50"
            fill="none"
            stroke="#F1F5F9"
            stroke-width="5"
            stroke-linecap="round"
          />
          <rect
            x="2"
            y="38"
            width="13"
            height="27"
            rx="6.5"
            fill="#F8FAFC"
            stroke="#CBD5E1"
            stroke-width="1.5"
          />
          <rect
            x="85"
            y="38"
            width="13"
            height="27"
            rx="6.5"
            fill="#F8FAFC"
            stroke="#CBD5E1"
            stroke-width="1.5"
          />
        </g>
      </Match>
      <Match when={props.prop === "bowtie"}>
        <g class="pixel-avatar__prop">
          <path
            d="M 35 89 L 48 95 L 35 101 Z M 65 89 L 52 95 L 65 101 Z"
            fill="#F489B8"
            stroke="#FFE4F1"
            stroke-width="1.5"
            stroke-linejoin="round"
          />
          <circle cx="50" cy="95" r="4" fill="#FFE4F1" />
        </g>
      </Match>
      <Match when={props.prop === "scholar"}>
        <g class="pixel-avatar__prop">
          <polygon
            points="50,-8 87,7 50,20 13,7"
            fill="#283552"
            stroke="#FAD270"
            stroke-width="2.2"
            stroke-linejoin="round"
          />
          <path
            d="M 79 11 L 79 25"
            stroke="#FAD270"
            stroke-width="2.4"
            stroke-linecap="round"
          />
          <circle cx="79" cy="26" r="3" fill="#FAD270" />
          <circle
            cx="36"
            cy="52"
            r="11"
            fill="none"
            stroke="#FAD270"
            stroke-width="2.6"
          />
          <circle
            cx="64"
            cy="52"
            r="11"
            fill="none"
            stroke="#FAD270"
            stroke-width="2.6"
          />
          <path
            d="M 47 52 L 53 52"
            stroke="#FAD270"
            stroke-width="2.4"
            stroke-linecap="round"
          />
        </g>
      </Match>
      <Match when={props.prop === "tie"}>
        <g class="pixel-avatar__prop">
          <path
            d="M 35 88 L 46 95 L 50 90 L 54 95 L 65 88"
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <polygon
            points="46,93 54,93 57,108 50,113 43,108"
            fill="#6D5CE7"
            stroke="#E2E8F0"
            stroke-width="1.6"
            stroke-linejoin="round"
          />
        </g>
      </Match>
      <Match when={props.prop === "hoodie"}>
        <g class="pixel-avatar__prop">
          <path
            d="M 37 91 L 34 108 M 63 91 L 66 108"
            stroke={props.palette.rim}
            stroke-width="2.8"
            stroke-linecap="round"
          />
          <circle cx="34" cy="109" r="2.2" fill="#FFFFFF" />
          <circle cx="66" cy="109" r="2.2" fill="#FFFFFF" />
        </g>
      </Match>
      <Match when={props.prop === "toque"}>
        <g class="pixel-avatar__prop">
          <path
            d="M 27 14 C 19 8 23 -6 36 -5 C 40 -14 60 -14 64 -5 C 77 -6 81 8 73 14 L 71 22 L 29 22 Z"
            fill="#F8FAFC"
            stroke="#CBD5E1"
            stroke-width="1.8"
            stroke-linejoin="round"
          />
          <path
            d="M 34 89 Q 50 100 66 89 L 50 104 Z"
            fill="#F26B5B"
            stroke="#FFD6D0"
            stroke-width="1.4"
            stroke-linejoin="round"
          />
        </g>
      </Match>
      <Match when={props.prop === "hardhat"}>
        <g class="pixel-avatar__prop">
          <path
            d="M 18 22 C 20 -2 80 -2 82 22 Z"
            fill="#F5C451"
            stroke="#FFE89E"
            stroke-width="2"
            stroke-linejoin="round"
          />
          <path
            d="M 11 22 L 89 22"
            stroke="#F5C451"
            stroke-width="5"
            stroke-linecap="round"
          />
          <path
            d="M 45 2 L 45 19 M 55 2 L 55 19"
            stroke="#C4841B"
            stroke-width="2"
            stroke-linecap="round"
          />
        </g>
      </Match>
    </Switch>
  )
}

/**
 * Cute, clean Pixel face tuned for 24–40px sidebar icons — matching the exact
 * facial proportions of the large Pixel companion (generous forehead, closer
 * delicate hollow eyes, soft arched eyebrows, subtle cheek blushes, and a
 * compact warm smile) without sub-pixel pupil dots or visual clutter.
 */
function PixelFaceCompact(props: { face: FaceKind; rimColor: string }) {
  const eyeShiftY = () => (props.face === "thinking" ? -2.4 : 0)
  const eyeShiftX = () => (props.face === "thinking" ? 2.2 : 0)

  return (
    <g class="pixel-avatar__face">
      {/* Soft arched eyebrows — turns hollow eyes from blank/staring into warm & expressive */}
      <Switch
        fallback={
          <g
            fill="none"
            stroke={props.rimColor}
            stroke-width="2.6"
            stroke-linecap="round"
            opacity="0.85"
          >
            <path d="M 32 39 Q 37.5 36.2 43 38.5" />
            <path d="M 57 38.5 Q 62.5 36.2 68 39" />
          </g>
        }
      >
        <Match when={props.face === "thinking"}>
          <g
            fill="none"
            stroke={props.rimColor}
            stroke-width="2.6"
            stroke-linecap="round"
            opacity="0.88"
          >
            <path d="M 32 38 Q 37.5 35.5 43 37.5" />
            <path d="M 57 36 Q 62.5 33 68 36" />
          </g>
        </Match>
        <Match when={props.face === "joy" || props.face === "surprised"}>
          <g
            fill="none"
            stroke={props.rimColor}
            stroke-width="2.6"
            stroke-linecap="round"
            opacity="0.9"
          >
            <path d="M 31 36.5 Q 37.5 33 43 36" />
            <path d="M 57 36 Q 62.5 33 69 36.5" />
          </g>
        </Match>
        <Match when={props.face === "sleepy"}>
          <g
            fill="none"
            stroke={props.rimColor}
            stroke-width="2.5"
            stroke-linecap="round"
            opacity="0.72"
          >
            <path d="M 32 42 Q 37.5 40.5 43 42" />
            <path d="M 57 42 Q 62.5 40.5 68 42" />
          </g>
        </Match>
      </Switch>

      {/* Eyes positioned slightly below center for Pixel's cute forehead ratio.
          Outer group applies SVG user-unit gaze offset so the CSS blink
          animation on `.pixel-avatar__eyes` does not override it. */}
      <g transform={`translate(${eyeShiftX()} ${eyeShiftY()})`}>
        <g class="pixel-avatar__eyes">
          <Switch
            fallback={
              <>
                <ellipse
                  cx="37.5"
                  cy="53"
                  rx="5.2"
                  ry="6.1"
                  fill="none"
                  stroke="#FFFFFF"
                  stroke-width="3.2"
                />
                <ellipse
                  cx="62.5"
                  cy="53"
                  rx="5.2"
                  ry="6.1"
                  fill="none"
                  stroke="#FFFFFF"
                  stroke-width="3.2"
                />
              </>
            }
          >
            <Match when={props.face === "joy"}>
              <path
                d="M 32 54 Q 37.5 46.5 43 54"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.5"
                stroke-linecap="round"
              />
              <path
                d="M 57 54 Q 62.5 46.5 68 54"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.5"
                stroke-linecap="round"
              />
            </Match>
            <Match when={props.face === "surprised"}>
              <ellipse
                cx="37.5"
                cy="52"
                rx="6"
                ry="7"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.2"
              />
              <ellipse
                cx="62.5"
                cy="52"
                rx="6"
                ry="7"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.2"
              />
            </Match>
            <Match when={props.face === "sleepy"}>
              <path
                d="M 32 54 Q 37.5 57.5 43 54"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.2"
                stroke-linecap="round"
              />
              <path
                d="M 57 54 Q 62.5 57.5 68 54"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.2"
                stroke-linecap="round"
              />
            </Match>
          </Switch>
        </g>
      </g>

      {/* Subtle soft cheek blushes matching PixelCompanion */}
      <ellipse
        cx="26.5"
        cy="63.5"
        rx="4.4"
        ry="2.5"
        fill="#FFFFFF"
        opacity="0.22"
      />
      <ellipse
        cx="73.5"
        cy="63.5"
        rx="4.4"
        ry="2.5"
        fill="#FFFFFF"
        opacity="0.22"
      />

      {/* Compact, sweet white smile (never overly wide) */}
      <Switch
        fallback={
          <path
            d="M 43 68 Q 50 74 57 68"
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3.2"
            stroke-linecap="round"
          />
        }
      >
        <Match when={props.face === "joy"}>
          <path
            d="M 41 66.5 Q 50 76 59 66.5"
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3.4"
            stroke-linecap="round"
          />
        </Match>
        <Match when={props.face === "thinking"}>
          <ellipse
            cx="51.5"
            cy="69.5"
            rx="3.6"
            ry="3"
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3"
          />
        </Match>
        <Match when={props.face === "surprised"}>
          <circle
            cx="50"
            cy="70"
            r="4.2"
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3.1"
          />
        </Match>
        <Match when={props.face === "sleepy"}>
          <path
            d="M 44 69 Q 50 71 56 69"
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3"
            stroke-linecap="round"
          />
        </Match>
      </Switch>
    </g>
  )
}

/** Detailed face reserved for larger cards/rosters (> 44px). */
function PixelFaceDetailed(props: { face: FaceKind }) {
  const eyeShiftY = () => (props.face === "thinking" ? -3 : 0)
  const eyeShiftX = () => (props.face === "thinking" ? 2.5 : 0)

  return (
    <g class="pixel-avatar__face">
      <Switch
        fallback={
          <g
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3.2"
            stroke-linecap="round"
            opacity="0.92"
          >
            <path d="M 29 36 Q 36 32 43 35" />
            <path d="M 57 35 Q 64 32 71 36" />
          </g>
        }
      >
        <Match when={props.face === "thinking"}>
          <g
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3.2"
            stroke-linecap="round"
            opacity="0.95"
          >
            <path d="M 29 35 Q 36 31 43 34" />
            <path d="M 57 32 Q 64 28 71 32" />
          </g>
        </Match>
        <Match when={props.face === "joy" || props.face === "surprised"}>
          <g
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3.2"
            stroke-linecap="round"
            opacity="0.95"
          >
            <path d="M 28 33 Q 36 28 43 32" />
            <path d="M 57 32 Q 64 28 72 33" />
          </g>
        </Match>
        <Match when={props.face === "sleepy"}>
          <g
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3"
            stroke-linecap="round"
            opacity="0.78"
          >
            <path d="M 29 39 Q 36 37 43 39" />
            <path d="M 57 39 Q 64 37 71 39" />
          </g>
        </Match>
      </Switch>

      <g transform={`translate(${eyeShiftX()} ${eyeShiftY()})`}>
        <g class="pixel-avatar__eyes">
          <Switch
            fallback={
              <>
                <circle
                  cx="36"
                  cy="51"
                  r="7.2"
                  fill="none"
                  stroke="#FFFFFF"
                  stroke-width="3.2"
                />
                <circle cx="37.8" cy="49.5" r="2.2" fill="#FFFFFF" />
                <circle
                  cx="64"
                  cy="51"
                  r="7.2"
                  fill="none"
                  stroke="#FFFFFF"
                  stroke-width="3.2"
                />
                <circle cx="65.8" cy="49.5" r="2.2" fill="#FFFFFF" />
              </>
            }
          >
            <Match when={props.face === "joy"}>
              <path
                d="M 28 53 Q 36 43 44 53"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.8"
                stroke-linecap="round"
              />
              <path
                d="M 56 53 Q 64 43 72 53"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.8"
                stroke-linecap="round"
              />
            </Match>
            <Match when={props.face === "surprised"}>
              <circle
                cx="36"
                cy="50"
                r="8.4"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.4"
              />
              <circle cx="36" cy="50" r="2.6" fill="#FFFFFF" />
              <circle
                cx="64"
                cy="50"
                r="8.4"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.4"
              />
              <circle cx="64" cy="50" r="2.6" fill="#FFFFFF" />
            </Match>
            <Match when={props.face === "sleepy"}>
              <path
                d="M 29 52 Q 36 56 43 52"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.4"
                stroke-linecap="round"
              />
              <path
                d="M 57 52 Q 64 56 71 52"
                fill="none"
                stroke="#FFFFFF"
                stroke-width="3.4"
                stroke-linecap="round"
              />
            </Match>
          </Switch>
        </g>
      </g>

      <ellipse
        cx="25"
        cy="61"
        rx="4.2"
        ry="2.4"
        fill="#FFFFFF"
        opacity="0.22"
      />
      <ellipse
        cx="75"
        cy="61"
        rx="4.2"
        ry="2.4"
        fill="#FFFFFF"
        opacity="0.22"
      />

      <Switch
        fallback={
          <path
            d="M 39 66 Q 50 75 61 66"
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3.4"
            stroke-linecap="round"
          />
        }
      >
        <Match when={props.face === "joy"}>
          <path
            d="M 37 64 Q 50 78 63 64"
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3.8"
            stroke-linecap="round"
          />
        </Match>
        <Match when={props.face === "thinking"}>
          <ellipse
            cx="52"
            cy="68"
            rx="4.2"
            ry="3.4"
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3.2"
          />
        </Match>
        <Match when={props.face === "surprised"}>
          <circle
            cx="50"
            cy="69"
            r="5"
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3.4"
          />
        </Match>
        <Match when={props.face === "sleepy"}>
          <path
            d="M 43 68 Q 50 70 57 68"
            fill="none"
            stroke="#FFFFFF"
            stroke-width="3.1"
            stroke-linecap="round"
          />
        </Match>
      </Switch>
    </g>
  )
}

export interface PixelAvatarProps {
  id: string
  size: number
  kind?: string
  name?: string
  description?: string
  paperLook?: Partial<PaperLook>
  /** Explicit user-selected Pixel color/shape override. */
  pixelLook?: PixelAvatarCustomization
  /** Suppress role props (used in the shape/color picker preview & swatches). */
  hideProp?: boolean
  /** A reply is in flight: Pixel switches to working motion. */
  working?: boolean
  /** Selected/current agent. */
  active?: boolean
  /**
   * This agent has burrowed down out of its sidebar slot to appear live in the
   * chat composer (Phase 1 "zup!" -> Phase 2 "zoot!"), leaving the animated
   * Memory Orb artifact in its sidebar slot while on stage.
   */
  departed?: boolean
  /** Incrementing pulse counter for memory recall highlights on the sidebar orb. */
  memoryPulse?: number
  /** Live emotive mood override (e.g. from Jev stream on Main Ditto). */
  mood?: ChatEmoteMood
}

/**
 * Size-adaptive Pixel avatar for sidebar lists, rails, chat headers, and
 * agent rosters. Compact sizes (`<= 44px`) stay minimal and razor-sharp without
 * sub-pixel noise; larger sizes show fuller holographic detail and props.
 */
export default function PixelAvatar(props: PixelAvatarProps) {
  const uid = `pxa-${createUniqueId()}`
  const [root, setRoot] = createSignal<HTMLSpanElement>()
  const visible = createOnScreen(root)
  createEffect(visible, (onScreen) => {
    if (onScreen) preloadMemoryOrbSprites()
  })

  const prefersReducedMotion = () =>
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

  // Track burrow transitions so an already-departed mount renders settled
  // while live clicks play the crisp "zup!" dive-down -> Memory Orb bloom or
  // orb fade -> "zoot!" surface-up.
  const [burrowAnim, setBurrowAnim] = createSignal<
    "idle" | "diving" | "rising"
  >("idle")
  let hadInitialDeparted = false
  let prevDeparted = false
  let burrowTimer: ReturnType<typeof setTimeout> | undefined

  createEffect(
    () => !!props.departed,
    (departed) => {
      if (!hadInitialDeparted) {
        hadInitialDeparted = true
        prevDeparted = departed
        return
      }
      if (departed === prevDeparted) return
      prevDeparted = departed
      if (burrowTimer !== undefined) clearTimeout(burrowTimer)
      if (prefersReducedMotion()) {
        setBurrowAnim("idle")
        return
      }
      setBurrowAnim(departed ? "diving" : "rising")
      // Keep diving active past the orb bloom (110ms delay + 260ms duration).
      burrowTimer = setTimeout(() => setBurrowAnim("idle"), 380)
    }
  )
  onCleanup(() => {
    if (burrowTimer !== undefined) clearTimeout(burrowTimer)
  })

  const showOrb = () => !!props.departed || burrowAnim() === "rising"
  const orbSize = () => Math.max(20, Math.round(props.size * 0.92))

  // Capture the pulse counter synchronously as the orb mounts so historical
  // recalls from earlier in the session do not replay when switching agents.
  let wasShowingOrb = false
  let orbPulseBaseline = 0
  createEffect(
    () => showOrb(),
    (showing) => {
      if (!showing) wasShowingOrb = false
    }
  )
  const orbPulseDelta = createMemo(() => {
    const showing = showOrb()
    const pulse = props.memoryPulse ?? 0
    if (!showing) {
      wasShowingOrb = false
      return 0
    }
    if (!wasShowingOrb || pulse < orbPulseBaseline) {
      wasShowingOrb = true
      orbPulseBaseline = pulse
      return 0
    }
    return pulse - orbPulseBaseline
  })

  const look = createMemo(() =>
    pixelLookFor({
      id: props.id,
      kind: props.kind,
      name: props.name,
      description: props.description,
      paperLook: props.paperLook,
      pixelLook: props.pixelLook,
    })
  )

  const compact = () => props.size <= COMPACT_SIZE_THRESHOLD
  const palette = () => PIXEL_PALETTES[look().color]
  const shapePath = () => SHAPE_PATHS[look().shape]
  const face = () => faceKindFor(props.mood, props.working)
  // Staggered blink offset per agent so a list of Pixels never blinks in unison.
  const blinkDelay = () =>
    `-${((fnv1a(props.id || "main") % 58) / 10).toFixed(1)}s`
  const viewBox = () => (compact() ? "-4 -4 108 108" : "-14 -20 128 136")

  return (
    <span
      ref={setRoot}
      class={[
        "pixel-avatar",
        {
          "pixel-avatar--compact": compact(),
          "pixel-avatar--working": !!props.working,
          "pixel-avatar--active": !!props.active,
          "pixel-avatar--departed": !!props.departed,
          "pixel-avatar--diving": burrowAnim() === "diving",
          "pixel-avatar--rising": burrowAnim() === "rising",
        },
      ]}
      data-pixel-color={look().color}
      data-pixel-shape={look().shape}
      data-pixel-prop={look().prop}
      data-pixel-face={face()}
      data-pixel-tier={compact() ? "compact" : "detailed"}
      data-departed={props.departed ? "true" : undefined}
      data-working={props.working ? "" : undefined}
      data-motion={visible() ? "running" : "paused"}
      style={{
        width: `${props.size}px`,
        height: `${props.size}px`,
        "--px-rim": palette().rim,
        "--px-glow": palette().glow,
        "--px-accent": palette().accent,
        "--px-blink-delay": blinkDelay(),
      }}
      aria-hidden="true"
    >
      <svg
        class="pixel-avatar__svg"
        viewBox={viewBox()}
        width={props.size}
        height={props.size}
        overflow="visible"
        aria-hidden="true"
      >
        <defs>
          <Show
            when={compact()}
            fallback={
              <radialGradient
                id={`${uid}-fill`}
                cx="36%"
                cy="30%"
                r="72%"
                fx="34%"
                fy="28%"
              >
                <stop
                  offset="0%"
                  stop-color={palette().mid}
                  stop-opacity="0.92"
                />
                <stop
                  offset="68%"
                  stop-color={palette().core}
                  stop-opacity="0.96"
                />
                <stop
                  offset="100%"
                  stop-color={palette().mid}
                  stop-opacity="0.72"
                />
              </radialGradient>
            }
          >
            {/* Soft holographic glass radial matching PixelCompanion without outer blur or grid noise */}
            <radialGradient id={`${uid}-fill`} cx="50%" cy="46%" r="64%">
              <stop
                offset="0%"
                stop-color={palette().accent}
                stop-opacity="0.62"
              />
              <stop
                offset="52%"
                stop-color={palette().mid}
                stop-opacity="0.72"
              />
              <stop
                offset="88%"
                stop-color={palette().core}
                stop-opacity="0.88"
              />
              <stop
                offset="100%"
                stop-color={palette().accent}
                stop-opacity="0.58"
              />
            </radialGradient>
          </Show>
          <radialGradient id={`${uid}-rim-glow`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color={palette().accent} stop-opacity="0" />
            <stop offset="72%" stop-color={palette().accent} stop-opacity="0" />
            <stop
              offset="92%"
              stop-color={palette().accent}
              stop-opacity="0.28"
            />
            <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.45" />
          </radialGradient>
          <clipPath id={`${uid}-clip`}>
            <path d={shapePath()} />
          </clipPath>
          {/* Horizon clip for the "zup!" burrow-down / "zoot!" surface-up animation */}
          <clipPath id={`${uid}-burrow-clip`}>
            <rect x="-24" y="-28" width="148" height="106" />
          </clipPath>
        </defs>

        {/* Transient portal ripple shown briefly as Pixel dives down into the slot */}
        <g class="pixel-avatar__burrow" aria-hidden="true">
          <ellipse
            class="pixel-avatar__burrow-ripple"
            cx="50"
            cy="72"
            rx="32"
            ry="10"
            fill="none"
            stroke={palette().rim}
            stroke-width="2.2"
          />
        </g>

        {/* Soft halo ring only for larger cards or while compact agent is working */}
        <Show
          when={
            !props.departed && (props.working || (!compact() && props.active))
          }
        >
          <circle
            class="pixel-avatar__halo"
            cx="50"
            cy="50"
            r={compact() ? "47" : "48"}
            fill="none"
            stroke={palette().rim}
            stroke-width={props.working ? "2.6" : "1.8"}
            opacity={props.working ? "0.52" : "0.26"}
          />
        </Show>

        {/* Clip at the burrow horizon only while departed/animating so idle/hover stays unclipped */}
        <g
          clip-path={
            props.departed || burrowAnim() !== "idle"
              ? `url(#${uid}-burrow-clip)`
              : undefined
          }
        >
          <g class="pixel-avatar__burrow-body">
            {/* Vector motion group — crisp on retina screens (DITTO-1901) */}
            <g data-sway="">
              <Show when={!compact() && !props.hideProp}>
                <PixelPropBehind prop={look().prop} palette={palette()} />
              </Show>

              {/* Head body + subtle holographic inner rim */}
              <path d={shapePath()} fill={`url(#${uid}-fill)`} />
              <Show when={compact()}>
                <path d={shapePath()} fill={`url(#${uid}-rim-glow)`} />
              </Show>

              {/* Subtle grid + gloss only at larger sizes (> 44px) */}
              <Show when={!compact()}>
                <g clip-path={`url(#${uid}-clip)`} opacity="0.9">
                  <path
                    d="M 24 0 V 100 M 41 0 V 100 M 59 0 V 100 M 76 0 V 100 M 0 26 H 100 M 0 43 H 100 M 0 60 H 100 M 0 77 H 100"
                    stroke={palette().grid}
                    stroke-width="1.35"
                    fill="none"
                  />
                  <ellipse
                    cx="36"
                    cy="25"
                    rx="22"
                    ry="10"
                    transform="rotate(-18 36 25)"
                    fill="#FFFFFF"
                    opacity="0.14"
                  />
                </g>
              </Show>

              {/* Crisp silhouette rim */}
              <path
                d={shapePath()}
                fill="none"
                stroke={palette().rim}
                stroke-width={compact() ? "3" : "3.6"}
                stroke-linejoin="round"
              />

              <Show
                when={compact()}
                fallback={<PixelFaceDetailed face={face()} />}
              >
                <PixelFaceCompact face={face()} rimColor={palette().rim} />
              </Show>

              <Show when={!compact() && !props.hideProp}>
                <PixelPropFront prop={look().prop} palette={palette()} />
              </Show>
            </g>
          </g>
        </g>

        {/* Ambient pixel sparkles only on larger avatars (> 44px) */}
        <Show when={!compact() && !props.departed}>
          <g class="pixel-avatar__bits">
            <rect
              class="pixel-avatar__bit pixel-avatar__bit--a"
              x="92"
              y="8"
              width="5"
              height="5"
              rx="1"
              fill={palette().rim}
            />
            <rect
              class="pixel-avatar__bit pixel-avatar__bit--b"
              x="2"
              y="14"
              width="4"
              height="4"
              rx="1"
              fill={palette().rim}
            />
            <Show when={props.working}>
              <rect
                class="pixel-avatar__bit pixel-avatar__bit--c"
                x="95"
                y="22"
                width="3.5"
                height="3.5"
                rx="0.8"
                fill="#FFFFFF"
              />
            </Show>
          </g>
        </Show>
      </svg>
      <Show when={showOrb()}>
        <span class="pixel-avatar__orb-stage" aria-hidden="true">
          <MemoryOrb
            size={orbSize()}
            loopIdle
            pulse={orbPulseDelta()}
            paused={!visible()}
            testId="sidebar-memory-orb"
            class="pixel-avatar__orb"
          />
        </span>
      </Show>
    </span>
  )
}
