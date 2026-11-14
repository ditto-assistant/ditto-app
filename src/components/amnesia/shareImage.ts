import type { AmnesiaResult } from "@/api/amnesiaAB"

/**
 * A 1200×675 card of the split, for sharing. It is REDACTED by construction:
 * every phrase of the remembered answer that came from a memory is drawn as a
 * solid bar, and memory titles never appear. The viewer sees that Ditto knew
 * something, not what it knew. The stranger's answer and the question are
 * shown as typed.
 */
export interface ShareCopy {
  without: string
  withDitto: string
  memoriesUsed: string
  footer: string
}

const W = 1200
const H = 675
const PAD = 56
const GAP = 28
const COL = (W - PAD * 2 - GAP) / 2
const LINE = 30
const FONT = "400 21px ui-sans-serif, system-ui, -apple-system, sans-serif"
const BOLD = "700 15px ui-sans-serif, system-ui, -apple-system, sans-serif"
const TITLE = "800 30px ui-sans-serif, system-ui, -apple-system, sans-serif"

// Fixed export palette (Carbon dark): an image leaves the app's theme behind.
const ink = "#ECEDEF"
const muted = "#9A9DA6"
const canvasBg = "#15161A"
const panel = "#1E1F24"
const panelRaised = "#26282E"
const rule = "#33353C"
const accent = "#8FB4FF"

interface Run {
  text: string
  redact: boolean
}

type Placed = { x: number; w: number; text: string; redact: boolean }

/**
 * Lay runs out word by word. A word keeps the run's own spacing (". Second"
 * stays attached to the phrase before it), and redacted words are measured
 * like text so the bars take the space the words would have.
 */
export function layoutRuns(
  measure: (text: string) => number,
  runs: Run[],
  width: number,
  maxLines: number
): Placed[][] {
  const space = measure(" ")
  const lines: Placed[][] = [[]]
  let x = 0
  // The previous run ended in whitespace, so its next word is a new word.
  let trailing = false
  for (const run of runs) {
    const tokens = run.text.match(/\s*\S+/g) ?? []
    for (const token of tokens) {
      const spaced = trailing || /^\s/.test(token)
      trailing = false
      const gap = x === 0 || !spaced ? 0 : space
      const word = token.trim()
      const w = measure(word)
      if (x > 0 && x + gap + w > width) {
        if (lines.length === maxLines) {
          const last = lines[lines.length - 1]
          if (last.length) last[last.length - 1].text += "…"
          return lines
        }
        lines.push([])
        x = 0
        lines[lines.length - 1].push({ x, w, text: word, redact: run.redact })
        x = w
        continue
      }
      lines[lines.length - 1].push({
        x: x + gap,
        w,
        text: word,
        redact: run.redact,
      })
      x += gap + w
    }
    trailing = /\s$/.test(run.text)
  }
  return lines
}

/** Adjacent redacted words on one line become one bar. */
export function redactionBars(line: Placed[]): Array<{ x: number; w: number }> {
  const bars: Array<{ x: number; w: number }> = []
  for (const word of line) {
    if (!word.redact) continue
    const last = bars[bars.length - 1]
    const prev = line[line.indexOf(word) - 1]
    if (last && prev?.redact) last.w = word.x + word.w - last.x
    else bars.push({ x: word.x, w: word.w })
  }
  return bars
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

export function drawShareCard(
  ctx: CanvasRenderingContext2D,
  result: AmnesiaResult,
  copy: ShareCopy
): void {
  ctx.fillStyle = canvasBg
  ctx.fillRect(0, 0, W, H)

  ctx.fillStyle = ink
  ctx.font = TITLE
  const question =
    result.question.length > 70
      ? `${result.question.slice(0, 69)}…`
      : result.question
  ctx.fillText(`“${question}”`, PAD, PAD + 26)

  const top = PAD + 64
  const bottom = H - PAD - 34
  const panels: Array<{
    x: number
    label: string
    runs: Run[]
    raised: boolean
  }> = [
    {
      x: PAD,
      label: copy.without,
      runs: [{ text: result.stranger, redact: false }],
      raised: false,
    },
    {
      x: PAD + COL + GAP,
      label: copy.withDitto,
      runs: result.segments.map((s) => ({
        text: s.text,
        redact: s.memoryIds.length > 0,
      })),
      raised: true,
    },
  ]
  for (const p of panels) {
    ctx.fillStyle = p.raised ? panelRaised : panel
    roundRect(ctx, p.x, top, COL, bottom - top, 22)
    ctx.fill()
    if (p.raised) {
      ctx.strokeStyle = rule
      ctx.lineWidth = 1
      ctx.stroke()
    }
    ctx.font = BOLD
    ctx.fillStyle = p.raised ? accent : muted
    ctx.fillText(p.label.toUpperCase(), p.x + 28, top + 40)

    const maxLines = Math.floor((bottom - top - (p.raised ? 140 : 100)) / LINE)
    ctx.font = FONT
    const lines = layoutRuns(
      (text) => ctx.measureText(text).width,
      p.runs,
      COL - 56,
      maxLines
    )
    lines.forEach((line, i) => {
      const y = top + 84 + i * LINE
      ctx.fillStyle = accent
      for (const bar of redactionBars(line)) {
        roundRect(ctx, p.x + 28 + bar.x, y - 15, bar.w, 18, 9)
        ctx.fill()
      }
      ctx.fillStyle = p.raised ? ink : muted
      for (const word of line)
        if (!word.redact) ctx.fillText(word.text, p.x + 28 + word.x, y)
    })
    if (p.raised) {
      ctx.font = BOLD
      ctx.fillStyle = muted
      ctx.fillText(copy.memoriesUsed, p.x + 28, bottom - 26)
    }
  }

  ctx.font = BOLD
  ctx.fillStyle = muted
  ctx.fillText(copy.footer, PAD, H - PAD + 8)
}

/** Render the card to a PNG blob. */
export async function shareCardBlob(
  result: AmnesiaResult,
  copy: ShareCopy
): Promise<Blob> {
  const canvas = document.createElement("canvas")
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("canvas unavailable")
  drawShareCard(ctx, result, copy)
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("no image"))),
      "image/png"
    )
  )
}

/** Share through the OS sheet when it takes files, else download. */
export async function shareOrDownload(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: "image/png" })
  if (
    typeof navigator !== "undefined" &&
    // The OS share sheet on touch devices; a desktop gets the file.
    typeof matchMedia === "function" &&
    matchMedia("(pointer: coarse)").matches &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({ files: [file] })
      return "shared" as const
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError")
        return "cancelled" as const
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return "downloaded" as const
}
