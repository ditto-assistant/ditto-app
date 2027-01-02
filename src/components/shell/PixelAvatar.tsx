import { createMemo, createSignal, Match, Show, Switch } from "solid-js"
import { COMPANION_HEAD_SHAPES } from "@/components/chat/pixelEngine"
import { LISTED } from "@/components/pixel3d/listed"
import Pixel3D from "@/components/pixel3d/Pixel3D"
import type { PixelActivity } from "@/components/pixel3d/activityFor"
import { pixelIsFlat } from "@/components/pixel3d/pixelState"
import type { ChatEmoteMood } from "@/lib/chatEmote"
import type { PixelWish } from "@/components/pixel3d/studio"
import { createOnScreen } from "./avatarMark"
import {
  PIXEL_AUTO_SHAPES,
  type PixelAvatarCustomization,
  type PixelColor,
  type PixelProp,
  type PixelShape,
} from "./pixelAvatarCustomization"
import type { PaperLook } from "./storedPaperLook"
import "./PixelAvatar.css"

export {
  PIXEL_COLORS,
  PIXEL_PROPS,
  PIXEL_SHAPES,
  storedPixelLook,
  type PixelAvatarCustomization,
  type PixelColor,
  type PixelProp,
  type PixelShape,
} from "./pixelAvatarCustomization"

/**
 * Pixel as many Dittos (Alex handoff, 17–19 Nov 2026):
 * 8 matte colours × 7 head shapes × 10 optional props/outfits.
 * Main Ditto is always tide · round · no prop. Other agents receive a stable,
 * immediately distinguishable Pixel look from stored metadata, semantic role
 * cues in their name/description, and a deterministic hash of their id.
 * Both sizes share a flat silhouette and ink face. Large avatars add role props.
 */

export type PixelLook = {
  color: PixelColor
  shape: PixelShape
  prop: PixelProp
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
  alien: "Alien",
  robot: "Robot",
  bunny: "Bunny",
  bear: "Bear",
  dragon: "Dragon",
  mushroom: "Mushroom",
  sprout: "Sprout",
  axolotl: "Axolotl",
  unicorn: "Unicorn",
  deer: "Deer",
  sheep: "Sheep",
  pineapple: "Pineapple",
  fringe: "Fringe",
  curls: "Curls",
  mohawk: "Mohawk",
  ponytail: "Ponytail",
}

interface PaletteSpec {
  rim: string
  mid: string
  core: string
  /** Flat head colour, also used by the picker. */
  compactTop: string
  glow: string
  accent: string
}

export const PIXEL_PALETTES: Record<PixelColor, PaletteSpec> = {
  tide: {
    rim: "#8CF7FA",
    mid: "#24AEB9",
    core: "#0B2236",
    compactTop: "#44D7DF",
    glow: "rgba(92, 225, 230, 0.52)",
    accent: "#5CE1E6",
  },
  signal: {
    rim: "#86F7B8",
    mid: "#1FA661",
    core: "#0A2E1D",
    compactTop: "#41D484",
    glow: "rgba(90, 232, 154, 0.48)",
    accent: "#5AE89A",
  },
  amber: {
    rim: "#FDE08D",
    mid: "#C4841B",
    core: "#352408",
    compactTop: "#EEBA43",
    glow: "rgba(245, 196, 81, 0.48)",
    accent: "#F5C451",
  },
  coral: {
    rim: "#FCB4A2",
    mid: "#C4553B",
    core: "#381813",
    compactTop: "#EB7B62",
    glow: "rgba(242, 136, 110, 0.48)",
    accent: "#F2886E",
  },
  violet: {
    rim: "#D0BFFF",
    mid: "#7855D4",
    core: "#21163E",
    compactTop: "#9B7DF2",
    glow: "rgba(167, 139, 250, 0.48)",
    accent: "#A78BFA",
  },
  sky: {
    rim: "#A3D4FF",
    mid: "#347CDD",
    core: "#0E2240",
    compactTop: "#5AA8F5",
    glow: "rgba(107, 180, 255, 0.48)",
    accent: "#6BB4FF",
  },
  rose: {
    rim: "#FDB9D8",
    mid: "#C54982",
    core: "#381427",
    compactTop: "#EC78AE",
    glow: "rgba(244, 137, 184, 0.48)",
    accent: "#F489B8",
  },
  silver: {
    rim: "#E5EEF8",
    mid: "#7A8BA1",
    core: "#1C232F",
    compactTop: "#A4B4C7",
    glow: "rgba(200, 212, 226, 0.44)",
    accent: "#C8D4E2",
  },
}

/** The newer shapes are drawn from the companion artwork instead. */
const SHAPE_PATHS: Partial<Record<PixelShape, string>> = {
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
// stay recognisable when turned into a Pixel.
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
// unadorned). Costumes that name a job (chef, builder, graduate) are only for
// agents with that job, or a life coach turns up in a chef's hat. The list
// keeps its length, so everyone else keeps their clothes.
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
  "readers",
  "bowtie",
  "tie",
  "cansmax",
  "hoodie",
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
  /** Public template variant, projected from the original agent without sharing its ID. */
  variant?: number
  pixelLook?: PixelAvatarCustomization
  /** Before creation, use the draft defaults when no role predicts the body. */
  draftFallback?: Pick<PixelLook, "color" | "shape">
}): PixelLook {
  if (opts.kind === "main") {
    return {
      color: opts.pixelLook?.color ?? "tide",
      shape: opts.pixelLook?.shape ?? "round",
      prop: "none",
    }
  }
  const h = opts.variant ?? fnv1a(opts.id || "agent")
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
      ? PIXEL_AUTO_SHAPES[opts.paperLook.body % PIXEL_AUTO_SHAPES.length]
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
    opts.draftFallback?.color ??
    nonMainColors[(h >>> 3) % nonMainColors.length]
  const shape: PixelShape =
    storedShape ??
    (isCanonicalSingleWord ? hint?.shape : undefined) ??
    opts.draftFallback?.shape ??
    PIXEL_AUTO_SHAPES[h % PIXEL_AUTO_SHAPES.length]
  const prop: PixelProp =
    opts.pixelLook?.outfit ??
    storedProp ??
    hint?.prop ??
    HASH_PROPS[(h >>> 7) % HASH_PROPS.length]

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
          <rect
            x="24.5"
            y="41.5"
            width="22"
            height="20.5"
            rx="4.5"
            fill="none"
            stroke="#17171D"
            stroke-width="3"
          />
          <rect
            x="53.5"
            y="41.5"
            width="22"
            height="20.5"
            rx="4.5"
            fill="none"
            stroke="#17171D"
            stroke-width="3"
          />
          <rect
            x="46.6"
            y="45"
            width="6.8"
            height="6.6"
            rx="1.4"
            fill="#F8FAFC"
            transform="rotate(-6 50 48)"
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

// Move the features together so the head appears to turn. Keep the eyes
// inside the lenses when the agent wears reading glasses.
export function PixelFace(props: { face: FaceKind; readers: boolean }) {
  return (
    <g
      class="pixel-avatar__face"
      data-readers={props.readers ? "" : undefined}
      fill="#191827"
      stroke="#191827"
      stroke-linecap="round"
    >
      <g class="pixel-avatar__eyes">
        <Switch fallback={<path d="M38 46v9 M62 46v9" stroke-width="9" />}>
          <Match when={props.face === "joy"}>
            <path
              d="M32 53q6-11 12 0 M56 53q6-11 12 0"
              fill="none"
              stroke-width="5"
            />
          </Match>
          <Match when={props.face === "sleepy"}>
            <path
              d="M32 51q6 6 12 0 M56 51q6 6 12 0"
              fill="none"
              stroke-width="5"
            />
          </Match>
          <Match when={props.face === "surprised"}>
            <path d="M38 44v12 M62 44v12" stroke-width="11" />
          </Match>
        </Switch>
      </g>
      <Switch
        fallback={<path d="M44 65q6 6 12-1" fill="none" stroke-width="4" />}
      >
        <Match when={props.face === "surprised"}>
          <ellipse cx="50" cy="66" rx="4" ry="5" />
        </Match>
        <Match when={props.face === "thinking"}>
          <path d="M47 66l7-2" stroke-width="4" />
        </Match>
        <Match when={props.face === "joy"}>
          <path d="M41 62h18q-9 17-18 0" />
        </Match>
      </Switch>
    </g>
  )
}

function PixelHead(props: { shape: PixelShape; color: string }) {
  const art = () => COMPANION_HEAD_SHAPES[props.shape]
  return (
    <Show
      when={SHAPE_PATHS[props.shape]}
      fallback={
        // Artwork units, scaled so the eyes land where this face has them.
        <g transform="translate(-5.9 0.7) scale(0.932)" fill={props.color}>
          <path d={art().extras} />
          <path d={art().outer} />
        </g>
      }
    >
      {(path) => <path d={path()} fill={props.color} />}
    </Show>
  )
}

export interface PixelAvatarProps {
  id: string
  size: number
  kind?: string
  name?: string
  description?: string
  paperLook?: Partial<PaperLook>
  /** Explicit user-selected Pixel color/shape/outfit override. */
  /** Public template variant, projected from the original agent without sharing its ID. */
  variant?: number
  pixelLook?: PixelAvatarCustomization
  /** Suppress role props (used in the shape/color picker preview & swatches). */
  hideProp?: boolean
  /** A reply is in flight: Pixel switches to working motion. */
  working?: boolean
  /** What a working Pixel is seen doing. */
  activity?: PixelActivity
  /** Selected/current agent. */
  active?: boolean
  /** Picks how it stands, instead of `id`. */
  pose?: string
  /** Never moves by itself, as in a grid to choose from. */
  still?: boolean
  /** Live emotive mood override (e.g. from Jev stream on Main Ditto). */
  mood?: ChatEmoteMood
  /** One of a list of agents: a thin outline, equal faces, always dressed. */
  listed?: boolean
}

/** The 3D Pixel with this look, with nothing on and nothing to do. */
export function restingPixel(
  look: Pick<PixelLook, "color" | "shape">,
  /** Picks how it stands, usually the agent's id. */
  pose: string,
  size: number
): PixelWish {
  return {
    path: COMPANION_HEAD_SHAPES[look.shape].outer,
    color: PIXEL_PALETTES[look.color].compactTop,
    outfit: "none",
    width: size,
    height: size,
    mood: "happy",
    seed: (fnv1a(pose || "main") % 9973) / 10,
  }
}

/**
 * Size-adaptive Pixel avatar for sidebar lists, rails, chat headers, and
 * agent rosters. Compact sizes (`<= 44px`) stay minimal and razor-sharp without
 * sub-pixel noise. Larger sizes also show props.
 */
export default function PixelAvatar(props: PixelAvatarProps) {
  const [root, setRoot] = createSignal<HTMLSpanElement>()
  const visible = createOnScreen(root)

  const look = createMemo(() =>
    pixelLookFor({
      id: props.id,
      kind: props.kind,
      name: props.name,
      description: props.description,
      paperLook: props.paperLook,
      pixelLook: props.pixelLook,
      variant: props.variant,
    })
  )

  const compact = () => props.size <= COMPACT_SIZE_THRESHOLD
  const palette = () => PIXEL_PALETTES[look().color]
  const face = () => faceKindFor(props.mood, props.working)
  // Staggered blink offset per agent so a list of Pixels never blinks in unison.
  const blinkDelay = () =>
    `-${((fnv1a(props.id || "main") % 58) / 10).toFixed(1)}s`
  const outfits = () => !compact() && !props.hideProp
  const outfit = () => (outfits() ? look().prop : "none")
  // In 3D, clothes read well at every size that lists use.
  const outfit3D = () =>
    props.listed && !props.hideProp ? look().prop : outfit()
  const canvasSize = () => props.size * (props.listed ? LISTED.room : 1)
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
          "pixel-avatar--listed": !!props.listed,
        },
      ]}
      data-pixel-color={look().color}
      data-pixel-shape={look().shape}
      data-pixel-prop={look().prop}
      data-pixel-face={face()}
      data-pixel-tier={compact() ? "compact" : "detailed"}
      data-working={props.working ? "" : undefined}
      data-motion={visible() ? "running" : "paused"}
      style={{
        width: `${props.size}px`,
        height: `${props.size}px`,
        "--px-accent": palette().accent,
        "--px-side": `${(props.size * (1 - LISTED.room)) / 2}px`,
        "--px-below": `${-props.size * LISTED.below}px`,
        "--px-blink-delay": blinkDelay(),
      }}
      aria-hidden="true"
    >
      <Pixel3D
        class="pixel-avatar__3d"
        wish={{
          ...restingPixel(look(), props.pose || props.id, canvasSize()),
          listed: props.listed,
          outfit: outfit3D(),
          mood: props.mood ?? "happy",
          activity: props.working ? (props.activity ?? "thinking") : undefined,
          still: props.still,
        }}
        visible={visible()}
      />
      <Show when={pixelIsFlat()}>
        <svg
          class="pixel-avatar__svg"
          viewBox={viewBox()}
          width={props.size}
          height={props.size}
          overflow="visible"
          aria-hidden="true"
        >
          {/* Vector motion group — crisp on retina screens (DITTO-1901) */}
          <g data-sway="">
            <Show when={outfits()}>
              <PixelPropBehind prop={look().prop} palette={palette()} />
            </Show>

            <PixelHead shape={look().shape} color={palette().compactTop} />
            <PixelFace
              face={face()}
              readers={outfits() && look().prop === "readers"}
            />
            <Show when={outfits()}>
              <PixelPropFront prop={look().prop} palette={palette()} />
            </Show>
          </g>
        </svg>
      </Show>
    </span>
  )
}
