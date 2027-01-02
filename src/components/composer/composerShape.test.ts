import { describe, expect, it, vi } from "vitest"
import { PIXEL_COLORS } from "@/components/shell/PixelAvatar"
import {
  COMPOSER_AGENT_ACTION_PALETTES,
  composerAgentActionColors,
  estimateCompactInlineSlotWidth,
  measureComposerTextWidth,
  playComposerMorph,
  readComposerFontMetrics,
  resolveComposerExpanded,
} from "./composerShape"

function srgbChannelToLinear(value: number): number {
  const s = value / 255
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "")
  const r = Number.parseInt(clean.slice(0, 2), 16)
  const g = Number.parseInt(clean.slice(2, 4), 16)
  const b = Number.parseInt(clean.slice(4, 6), 16)
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  )
}

function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a)
  const l2 = relativeLuminance(b)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

describe("composerShape", () => {
  it("keeps empty and short single-line drafts in compact SMS-pill mode", () => {
    expect(
      resolveComposerExpanded({
        text: "",
        measuredTextWidth: 0,
        compactSlotWidth: 220,
        wasExpanded: false,
        forceExpanded: false,
      })
    ).toBe(false)

    expect(
      resolveComposerExpanded({
        text: "Short hello",
        measuredTextWidth: 96,
        compactSlotWidth: 220,
        wasExpanded: false,
        forceExpanded: false,
      })
    ).toBe(false)
  })

  it("expands when text approaches the compact slot edge or contains a newline", () => {
    expect(
      resolveComposerExpanded({
        text: "Longer text approaching inline buttons",
        measuredTextWidth: 204,
        compactSlotWidth: 220,
        wasExpanded: false,
        forceExpanded: false,
      })
    ).toBe(true)

    expect(
      resolveComposerExpanded({
        text: "Line 1\nLine 2",
        measuredTextWidth: 40,
        compactSlotWidth: 220,
        wasExpanded: false,
        forceExpanded: false,
      })
    ).toBe(true)
  })

  it("uses hysteresis so editing near the boundary does not oscillate", () => {
    // Expand threshold for 220px slot is 204px; collapse threshold is 184px.
    // Once expanded, staying at 195px stays expanded instead of flickering back.
    expect(
      resolveComposerExpanded({
        text: "Near boundary text",
        measuredTextWidth: 195,
        compactSlotWidth: 220,
        wasExpanded: true,
        forceExpanded: false,
      })
    ).toBe(true)

    // Deleting below the collapse threshold returns smoothly to compact mode.
    expect(
      resolveComposerExpanded({
        text: "Short again",
        measuredTextWidth: 180,
        compactSlotWidth: 220,
        wasExpanded: true,
        forceExpanded: false,
      })
    ).toBe(false)
  })

  it("always expands when forced (attachments, edits, open drawer) and collapses when cleared", () => {
    expect(
      resolveComposerExpanded({
        text: "",
        measuredTextWidth: 0,
        compactSlotWidth: 220,
        wasExpanded: false,
        forceExpanded: true,
      })
    ).toBe(true)

    expect(
      resolveComposerExpanded({
        text: "",
        measuredTextWidth: 0,
        compactSlotWidth: 220,
        wasExpanded: true,
        forceExpanded: false,
      })
    ).toBe(false)
  })

  it("estimates compact inline slot widths with and without a mic button", () => {
    const withMic = estimateCompactInlineSlotWidth(358, true)
    const withoutMic = estimateCompactInlineSlotWidth(358, false)
    expect(withMic).toBe(212)
    expect(withoutMic - withMic).toBe(44)
  })

  it("falls back cleanly when measuring text width without canvas", () => {
    expect(measureComposerTextWidth("")).toBe(0)
    expect(measureComposerTextWidth("hello")).toBeGreaterThan(0)
  })

  it("reuses pre-read font metrics without calling getComputedStyle per keystroke", () => {
    const textarea = document.createElement("textarea")
    const computedStyleSpy = vi.spyOn(window, "getComputedStyle")
    try {
      const metrics = readComposerFontMetrics(textarea)
      expect(metrics).not.toBeNull()
      const callsAfterRead = computedStyleSpy.mock.calls.length
      for (const sample of ["a", "ab", "abc", "abcd", "abcde"]) {
        expect(
          measureComposerTextWidth(sample, textarea, metrics)
        ).toBeGreaterThan(0)
      }
      expect(computedStyleSpy.mock.calls.length).toBe(callsAfterRead)
    } finally {
      computedStyleSpy.mockRestore()
    }
  })

  it("batches all getBoundingClientRect reads before animate writes in playComposerMorph", () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
    }) as unknown as typeof window.matchMedia

    const order: string[] = []
    const makeEl = (id: string, afterTop: number) => {
      const el = document.createElement("div")
      document.body.appendChild(el)
      el.getBoundingClientRect = () => {
        order.push(`read:${id}`)
        return {
          left: 0,
          top: afterTop,
          width: 100,
          height: 40,
          right: 100,
          bottom: afterTop + 40,
          x: 0,
          y: afterTop,
          toJSON: () => ({}),
        }
      }
      el.animate = (() => {
        order.push(`animate:${id}`)
        return {
          cancel: () => {
            order.push(`cancel:${id}`)
          },
          onfinish: null,
          oncancel: null,
        } as unknown as Animation
      }) as typeof el.animate
      return el
    }

    const a = makeEl("a", 40)
    const b = makeEl("b", 80)
    const beforeRect = {
      left: 0,
      top: 0,
      width: 100,
      height: 40,
      right: 100,
      bottom: 40,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect

    try {
      const snapshot = {
        elements: new Map<HTMLElement, DOMRect>([
          [a, beforeRect],
          [b, beforeRect],
        ]),
      }
      playComposerMorph(snapshot)
      expect(order).toEqual(["read:a", "read:b", "animate:a", "animate:b"])

      // Second morph cancels previous animations before any layout reads.
      order.length = 0
      playComposerMorph(snapshot)
      expect(order).toEqual([
        "cancel:a",
        "cancel:b",
        "read:a",
        "read:b",
        "animate:a",
        "animate:b",
      ])
    } finally {
      a.remove()
      b.remove()
      window.matchMedia = originalMatchMedia
    }
  })

  it("provides WCAG AA (>= 4.5:1) action colors for every agent Pixel palette", () => {
    for (const color of PIXEL_COLORS) {
      const palette = composerAgentActionColors(color)
      expect(palette).toEqual(COMPOSER_AGENT_ACTION_PALETTES[color])
      expect(
        contrastRatio(palette.bg, palette.ink),
        `${color} bg contrast`
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        contrastRatio(palette.hoverBg, palette.ink),
        `${color} hoverBg contrast`
      ).toBeGreaterThanOrEqual(4.5)
    }
  })
})
