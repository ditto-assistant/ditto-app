import type { PixelColor } from "@/components/shell/PixelAvatar"

export interface ComposerAgentActionPalette {
  bg: string
  hoverBg: string
  ink: string
}

/**
 * Accessible primary action button colors keyed to each agent's Pixel palette.
 * Every ink-on-bg and ink-on-hoverBg pair clears WCAG AA (>= 4.5:1) while
 * staying unmistakably tied to the active agent's hue.
 */
export const COMPOSER_AGENT_ACTION_PALETTES: Record<
  PixelColor,
  ComposerAgentActionPalette
> = {
  tide: {
    bg: "#15828C",
    hoverBg: "#0F6D76",
    ink: "#FFFFFF",
  },
  signal: {
    bg: "#15844B",
    hoverBg: "#116E3E",
    ink: "#FFFFFF",
  },
  amber: {
    bg: "#E5A924",
    hoverBg: "#D19718",
    ink: "#1F1402",
  },
  coral: {
    bg: "#C44F35",
    hoverBg: "#AE432B",
    ink: "#FFFFFF",
  },
  violet: {
    bg: "#7855D4",
    hoverBg: "#6844C7",
    ink: "#FFFFFF",
  },
  sky: {
    bg: "#276FD4",
    hoverBg: "#1F5EBA",
    ink: "#FFFFFF",
  },
  rose: {
    bg: "#C54580",
    hoverBg: "#B03970",
    ink: "#FFFFFF",
  },
  silver: {
    bg: "#5B6D84",
    hoverBg: "#4D5D72",
    ink: "#FFFFFF",
  },
}

export function composerAgentActionColors(
  color: PixelColor
): ComposerAgentActionPalette {
  return (
    COMPOSER_AGENT_ACTION_PALETTES[color] ?? COMPOSER_AGENT_ACTION_PALETTES.tide
  )
}

/** Space kept between single-line text and the trailing buttons before morphing. */
export const COMPOSER_EXPAND_BUFFER_PX = 16
/** Extra hysteresis margin before collapsing back to the compact pill. */
export const COMPOSER_COLLAPSE_HYSTERESIS_PX = 20
/** Minimum meaningful inline slot width before falling back. */
export const COMPOSER_MIN_COMPACT_SLOT_PX = 72
/** Approximate character width fallback when canvas measurement is unavailable (jsdom). */
const FALLBACK_CHAR_WIDTH_PX = 8.5

export interface ResolveComposerExpandedInput {
  text: string
  measuredTextWidth: number
  compactSlotWidth: number
  wasExpanded: boolean
  forceExpanded: boolean
}

/**
 * Pure state transition for the adaptive SMS-pill <-> expanded-card composer.
 *
 * Uses a 20px hysteresis band around the compact inline text slot width so
 * typing or backspacing near the transition boundary never oscillates between
 * the single-line pill and the two-row expanded card.
 */
export function resolveComposerExpanded(
  input: ResolveComposerExpandedInput
): boolean {
  if (input.forceExpanded) return true
  if (input.text.length === 0) return false
  if (input.text.includes("\n")) return true

  const slotWidth = Math.max(
    COMPOSER_MIN_COMPACT_SLOT_PX,
    input.compactSlotWidth
  )
  const expandAt = Math.max(48, slotWidth - COMPOSER_EXPAND_BUFFER_PX)
  const collapseAt = Math.max(32, expandAt - COMPOSER_COLLAPSE_HYSTERESIS_PX)

  if (!input.wasExpanded) {
    return input.measuredTextWidth >= expandAt
  }
  return input.measuredTextWidth > collapseAt
}

let cachedMeasureContext: CanvasRenderingContext2D | null | undefined
let lastMeasureFont = ""

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (cachedMeasureContext !== undefined) return cachedMeasureContext
  if (typeof document === "undefined") {
    cachedMeasureContext = null
    return null
  }
  try {
    const canvas = document.createElement("canvas")
    cachedMeasureContext = canvas.getContext("2d")
  } catch {
    cachedMeasureContext = null
  }
  return cachedMeasureContext
}

export interface ComposerFontMetrics {
  font: string
  letterSpacing: number
}

/**
 * Snapshot a textarea's computed font and letter-spacing once (e.g. on mount
 * or resize) so per-keystroke width measurements avoid `getComputedStyle`.
 */
export function readComposerFontMetrics(
  textarea?: HTMLElement | null
): ComposerFontMetrics | null {
  if (!textarea || typeof getComputedStyle !== "function") return null
  const style = getComputedStyle(textarea)
  const font =
    style.font && style.font.trim().length > 0
      ? style.font
      : `${style.fontWeight || "400"} ${style.fontSize || "16px"} ${style.fontFamily || "sans-serif"}`
  const parsedSpacing = Number.parseFloat(style.letterSpacing)
  return {
    font,
    letterSpacing: Number.isFinite(parsedSpacing) ? parsedSpacing : 0,
  }
}

/**
 * Measures the rendered width of a single line of draft text without forcing
 * DOM layout/reflow. Falls back cleanly in non-canvas environments (jsdom).
 */
export function measureComposerTextWidth(
  text: string,
  textarea?: HTMLElement | null,
  fontMetrics?: ComposerFontMetrics | null
): number {
  if (!text) return 0
  const nl = text.indexOf("\n")
  const firstLine = nl === -1 ? text : text.slice(0, nl)
  const ctx = getMeasureContext()
  const resolved = fontMetrics ?? readComposerFontMetrics(textarea)
  if (ctx && resolved) {
    if (lastMeasureFont !== resolved.font) {
      ctx.font = resolved.font
      lastMeasureFont = resolved.font
    }
    const metrics = ctx.measureText(firstLine)
    const extraSpacing =
      resolved.letterSpacing !== 0 && firstLine.length > 1
        ? resolved.letterSpacing * (firstLine.length - 1)
        : 0
    return Math.max(0, metrics.width + extraSpacing)
  }
  return firstLine.length * FALLBACK_CHAR_WIDTH_PX
}

/**
 * Estimates the available inline text width inside the compact pill given the
 * composer card's outer width and whether the dedicated mic button is shown.
 */
export function estimateCompactInlineSlotWidth(
  composerOuterWidth: number,
  hasMicButton: boolean
): number {
  // 44px leading (+) + 44px primary action + optional 44px mic, plus compact
  // grid chrome (8px horizontal padding + 2px border + two 2px column gaps = 14px).
  const controlsWidth = hasMicButton ? 44 * 3 : 44 * 2
  const chromePadding = 14
  return Math.max(
    COMPOSER_MIN_COMPACT_SLOT_PX,
    composerOuterWidth - controlsWidth - chromePadding
  )
}

export interface ComposerMorphSnapshot {
  elements: Map<HTMLElement, DOMRect>
}

const MORPH_SELECTORS = [
  ".composer-plus-slot",
  ".composer-trailing-group",
  ".composer-message-box-row",
] as const

const MORPH_DURATION_MS = 220
const MORPH_EASING = "cubic-bezier(0.16, 1, 0.3, 1)"

const activeMorphAnimations = new WeakMap<HTMLElement, Animation>()

function prefersReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return true
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

/** Capture element rects immediately before toggling compact <-> expanded. */
export function captureComposerMorph(
  form: HTMLElement | null | undefined
): ComposerMorphSnapshot | null {
  if (!form || prefersReducedMotion()) return null
  const elements = new Map<HTMLElement, DOMRect>()
  for (const selector of MORPH_SELECTORS) {
    const el = form.querySelector<HTMLElement>(selector)
    if (!el) continue
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) continue
    elements.set(el, rect)
  }
  return elements.size > 0 ? { elements } : null
}

/**
 * Play GPU-composited FLIP transitions from the captured rects to the current
 * layout positions after toggling compact <-> expanded.
 */
export function playComposerMorph(
  snapshot: ComposerMorphSnapshot | null
): void {
  if (!snapshot || prefersReducedMotion()) return

  // 1. Cancel any active morph animations first (writes) before reading layout.
  const connected: Array<{ el: HTMLElement; before: DOMRect }> = []
  for (const [el, before] of snapshot.elements) {
    if (!el.isConnected || typeof el.animate !== "function") continue
    const prev = activeMorphAnimations.get(el)
    if (prev) {
      prev.cancel()
      activeMorphAnimations.delete(el)
    }
    connected.push({ el, before })
  }
  if (connected.length === 0) return

  // 2. Batch all layout reads into a single style/layout pass.
  const deltas: Array<{ el: HTMLElement; dx: number; dy: number }> = []
  for (const { el, before } of connected) {
    const after = el.getBoundingClientRect()
    if (after.width === 0 && after.height === 0) continue
    const dx = before.left - after.left
    const dy = before.top - after.top
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue
    deltas.push({ el, dx, dy })
  }

  // 3. Start all WAAPI animations together (writes) after reads complete.
  for (const { el, dx, dy } of deltas) {
    const animation = el.animate(
      [
        { transform: `translate3d(${dx}px, ${dy}px, 0)` },
        { transform: "translate3d(0, 0, 0)" },
      ],
      {
        duration: MORPH_DURATION_MS,
        easing: MORPH_EASING,
      }
    )
    activeMorphAnimations.set(el, animation)
    animation.onfinish = () => {
      if (activeMorphAnimations.get(el) === animation) {
        activeMorphAnimations.delete(el)
      }
    }
    animation.oncancel = () => {
      if (activeMorphAnimations.get(el) === animation) {
        activeMorphAnimations.delete(el)
      }
    }
  }
}
