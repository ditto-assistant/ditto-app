/**
 * Per-card share images for Rewind. Each image is drawn from the card's own
 * palette, but it is REDACTED by construction: the spec carries only what a
 * card is allowed to say in public (a number, a topic, a week), quotes become
 * bars of their own length, and people become initials. Nothing private is
 * passed in, so nothing private can be drawn.
 */
export interface ShareSpec {
  eyebrow: string
  headline: string
  /** The big typographic element: a number, a word, a date. */
  hero: string
  /** Short public lines under the hero (topics, counts). */
  lines: string[]
  /** One bar per withheld quote, sized to the quote's length. */
  redacted: number[]
  footer: string
}

export interface SharePalette {
  canvas: string
  ink: string
  muted: string
  action: string
  paper: string
}

const W = 1080
const H = 1350

/** Reads the kit roles off a themed card element. */
export function paletteFrom(el: Element): SharePalette {
  const css = getComputedStyle(el)
  const v = (name: string, fallback: string) =>
    css.getPropertyValue(name).trim() || fallback
  return {
    canvas: v("--ditto-canvas", "#111"),
    ink: v("--ditto-ink", "#f4f4f4"),
    muted: v("--ditto-muted", "#bbb"),
    action: v("--ditto-action", "#f06a4f"),
    paper: v("--ditto-paper", "#f7efe2"),
  }
}

function fontFamily(): string {
  const brand = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-brand")
    .trim()
  return brand || "system-ui, sans-serif"
}

/** Wraps text to maxWidth, at most maxLines lines. */
function wrap(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ""
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line)
      line = word
      if (lines.length === maxLines) break
    } else line = next
  }
  if (lines.length < maxLines && line) lines.push(line)
  return lines
}

function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  family: string,
  maxWidth: number,
  start: number,
  min: number
): number {
  let size = start
  while (size > min) {
    ctx.font = `800 ${size}px ${family}`
    if (ctx.measureText(text).width <= maxWidth) break
    size -= 8
  }
  return size
}

export function drawShareImage(
  spec: ShareSpec,
  palette: SharePalette
): HTMLCanvasElement {
  const canvas = document.createElement("canvas")
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext("2d")
  if (!ctx) return canvas
  const family = fontFamily()
  const x = 96

  ctx.fillStyle = palette.canvas
  ctx.fillRect(0, 0, W, H)
  // A single oversized ring in the action colour: the card's signature.
  ctx.strokeStyle = palette.action
  ctx.globalAlpha = 0.22
  ctx.lineWidth = 90
  ctx.beginPath()
  ctx.arc(W - 120, 200, 300, 0, Math.PI * 2)
  ctx.stroke()
  ctx.globalAlpha = 1

  // Lay the block out once without painting to measure it, then paint it
  // centred between the top edge and the footer.
  const layout = (top: number, paint: boolean): number => {
    const text = (value: string, at: number) => {
      if (paint) ctx.fillText(value, x, at)
    }
    let y = top
    ctx.fillStyle = palette.action
    ctx.font = `600 34px ${family}`
    text(spec.eyebrow.toUpperCase(), y)
    y += 110
    ctx.fillStyle = palette.ink
    ctx.font = `800 64px ${family}`
    for (const line of wrap(ctx, spec.headline, W - x * 2, 3)) {
      text(line, y)
      y += 76
    }
    const heroSize = fitFont(ctx, spec.hero, family, W - x * 2, 260, 96)
    ctx.font = `800 ${heroSize}px ${family}`
    ctx.fillStyle = palette.action
    y += heroSize * 0.95
    text(spec.hero, y)
    y += 70
    ctx.fillStyle = palette.ink
    ctx.font = `600 40px ${family}`
    for (const line of spec.lines.slice(0, 5)) {
      for (const wrapped of wrap(ctx, line, W - x * 2, 2)) {
        text(wrapped, y)
        y += 54
      }
      y += 6
    }
    ctx.fillStyle = palette.muted
    for (const len of spec.redacted.slice(0, 3)) {
      const width = Math.min(W - x * 2, 180 + len * 6)
      if (paint) {
        ctx.globalAlpha = 0.45
        ctx.beginPath()
        ctx.roundRect(x, y - 26, width, 34, 17)
        ctx.fill()
        ctx.globalAlpha = 1
      }
      y += 56
    }
    return y - top
  }
  const height = layout(0, false)
  layout(Math.max(150, (H - 140 - height) / 2), true)

  ctx.fillStyle = palette.muted
  ctx.font = `600 30px ${family}`
  ctx.fillText(spec.footer, x, H - 96)
  return canvas
}

/**
 * Shares the PNG through the system sheet where files can be shared, and
 * otherwise saves it. The person starts both by pressing Share.
 */
export async function shareImage(
  canvas: HTMLCanvasElement,
  fileName: string,
  title: string
): Promise<"shared" | "saved" | "cancelled"> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png")
  )
  if (!blob) return "cancelled"
  const file = new File([blob], fileName, { type: "image/png" })
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean
  }
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title })
      return "shared"
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") return "cancelled"
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return "saved"
}
