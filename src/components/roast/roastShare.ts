import { isRtlRoastLanguage, type RoastResult } from "@/api/roast"

/**
 * The share card is drawn on the device from the roast already on screen.
 * Nothing is uploaded: the PNG leaves only through the person's own download
 * or the system share sheet. Receipt snippets are redacted unless the person
 * turns them on, so the default card shows the jabs, receipt dates and sources
 * but none of the words from their memories.
 */
export interface ShareCardLabels {
  title: string
  intensity: string
  receipt: string
  redacted: string
  footer: string
  sourceName: (kind: string) => string
  formatDate: (iso: string) => string
}

export interface ShareCardModel {
  rtl: boolean
  title: string
  intensity: string
  footer: string
  jabs: Array<{
    n: number
    text: string
    receipts: Array<{ label: string; snippet: string | null }>
  }>
}

/** What the card will show. `snippet` is null when it is redacted. */
export function shareCardModel(
  result: RoastResult,
  labels: ShareCardLabels,
  showSnippets: boolean
): ShareCardModel {
  return {
    rtl: isRtlRoastLanguage(result.language),
    title: labels.title,
    intensity: labels.intensity,
    footer: labels.footer,
    jabs: result.jabs.map((jab) => ({
      n: jab.n,
      text: jab.text,
      receipts: jab.receipts.map((r) => ({
        label: `${labels.receipt} · ${labels.formatDate(r.date)} · ${labels.sourceName(r.source)}`,
        snippet: showSnippets ? r.snippet : null,
      })),
    })),
  }
}

// The card is a fixed brand artifact, not a themed surface: it has to read
// the same in whatever app it is pasted into.
const INK = "#0c1a2b"
const PANEL = "#13263b"
const PAPER = "#eef3f6"
const MUTED = "#9db0c0"
const ACCENT = "#6fe3ea"
const W = 1080
const PAD = 72
const FONT =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Noto Sans", "Noto Sans CJK KR", "Noto Sans JP", "Noto Sans Arabic", sans-serif'

/** Break text into lines that fit, by word, or by character for CJK runs. */
export function wrapText(
  measure: (s: string) => number,
  text: string,
  maxWidth: number
): string[] {
  const lines: string[] = []
  let line = ""
  const push = (token: string, sep: string) => {
    const next = line ? line + sep + token : token
    if (measure(next) <= maxWidth) {
      line = next
      return
    }
    if (line) lines.push(line)
    if (measure(token) <= maxWidth) {
      line = token
      return
    }
    // A token wider than the line (a CJK sentence, a long URL) breaks by char.
    line = ""
    for (const ch of token) {
      if (line && measure(line + ch) > maxWidth) {
        lines.push(line)
        line = ch
      } else line += ch
    }
  }
  for (const word of text.split(/\s+/).filter(Boolean)) push(word, " ")
  if (line) lines.push(line)
  return lines
}

interface Op {
  kind: "text" | "bar" | "rule"
  y: number
  h: number
  text?: string
  font?: string
  color?: string
  width?: number
  indent?: number
}

function layout(ctx: CanvasRenderingContext2D, m: ShareCardModel) {
  const ops: Op[] = []
  let y = PAD
  const text = (
    s: string,
    size: number,
    weight: number,
    color: string,
    indent = 0,
    lh = 1.32
  ) => {
    const font = `${weight} ${size}px ${FONT}`
    ctx.font = font
    const lines = wrapText(
      (t) => ctx.measureText(t).width,
      s,
      W - PAD * 2 - indent
    )
    for (const l of lines) {
      ops.push({ kind: "text", y, h: size, text: l, font, color, indent })
      y += Math.round(size * lh)
    }
  }
  text(m.title, 30, 600, ACCENT)
  y += 6
  text(m.intensity, 24, 500, MUTED)
  y += 30
  for (const jab of m.jabs) {
    ops.push({ kind: "rule", y, h: 1 })
    y += 28
    text(`${String(jab.n).padStart(2, "0")}`, 22, 700, ACCENT)
    y -= 6
    text(jab.text, 34, 600, PAPER)
    y += 6
    for (const r of jab.receipts) {
      text(r.label, 20, 500, MUTED, 0, 1.4)
      if (r.snippet) text(r.snippet, 22, 400, PAPER, 0, 1.36)
      else {
        // Redaction bars stand in for the snippet: two lines, ragged end.
        ops.push({ kind: "bar", y: y + 2, h: 16, width: W - PAD * 2 })
        y += 26
        ops.push({ kind: "bar", y: y + 2, h: 16, width: (W - PAD * 2) * 0.62 })
        y += 30
      }
    }
    y += 22
  }
  ops.push({ kind: "rule", y, h: 1 })
  y += 34
  text(m.footer, 22, 500, MUTED)
  return { ops, height: y + PAD - 10 }
}

/** Draws the card and returns it as a PNG blob. Browser only. */
export async function renderShareCard(m: ShareCardModel): Promise<Blob> {
  const canvas = document.createElement("canvas")
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("canvas unavailable")
  const { ops, height } = layout(ctx, m)
  const scale = 1
  canvas.width = W * scale
  canvas.height = Math.max(1080, height) * scale
  ctx.scale(scale, scale)
  ctx.fillStyle = INK
  ctx.fillRect(0, 0, W, canvas.height)
  // A quiet panel and a cyan edge: the receipt slip the surface uses.
  ctx.fillStyle = PANEL
  ctx.fillRect(PAD / 2, PAD / 2, W - PAD, canvas.height - PAD)
  ctx.fillStyle = ACCENT
  ctx.fillRect(PAD / 2, PAD / 2, 6, canvas.height - PAD)
  ctx.textBaseline = "top"
  ctx.direction = m.rtl ? "rtl" : "ltr"
  ctx.textAlign = m.rtl ? "right" : "left"
  for (const op of ops) {
    const x0 = PAD + (op.indent ?? 0)
    if (op.kind === "rule") {
      ctx.fillStyle = "rgba(157,176,192,0.25)"
      ctx.fillRect(PAD, op.y, W - PAD * 2, 1)
    } else if (op.kind === "bar") {
      ctx.fillStyle = "rgba(157,176,192,0.38)"
      const w = op.width ?? 0
      const x = m.rtl ? W - PAD - w : PAD
      ctx.beginPath()
      ctx.roundRect(x, op.y, w, op.h, 8)
      ctx.fill()
    } else {
      ctx.font = op.font!
      ctx.fillStyle = op.color!
      ctx.fillText(op.text!, m.rtl ? W - x0 : x0, op.y)
    }
  }
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("png export failed"))),
      "image/png"
    )
  )
}
