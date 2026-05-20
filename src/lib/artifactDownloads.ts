const PAGE_WIDTH = 612
const PAGE_HEIGHT = 792
const PAGE_MARGIN = 54
const CONTENT_WIDTH = PAGE_WIDTH - PAGE_MARGIN * 2
const BASE_FONT_SIZE = 11
const LINE_HEIGHT = 16

type PdfTextLine = {
  text: string
  font: "regular" | "bold" | "mono"
  size: number
  indent: number
  gapBefore?: number
  rule?: boolean
}

const normalizeFilename = (value: string, fallback: string) => {
  const trimmed = value.trim() || fallback
  return trimmed
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 140)
}

export const filenameWithExtension = (
  value: string,
  extension: "md" | "pdf"
) => {
  const filename = normalizeFilename(value, `artifact.${extension}`)
  const withoutMarkdownExtension = filename.replace(
    /\.(md|markdown|mdown|pdf)$/i,
    ""
  )
  return `${withoutMarkdownExtension}.${extension}`
}

export const downloadBlob = (blob: Blob, filename: string) => {
  if (typeof document === "undefined" || typeof URL === "undefined") return

  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.rel = "noopener"
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const decodeMarkdownEntities = (value: string) =>
  value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")

const markdownLineToText = (line: string) =>
  decodeMarkdownEntities(line)
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/<[^>]+>/g, "")
    .trim()

const wrapText = (text: string, maxChars: number) => {
  if (!text) return [""]
  const words = text.split(/\s+/)
  const lines: string[] = []
  let current = ""

  for (const word of words) {
    if (!current) {
      current = word
      continue
    }

    if (`${current} ${word}`.length <= maxChars) {
      current = `${current} ${word}`
      continue
    }

    lines.push(current)
    current = word
  }

  if (current) lines.push(current)
  return lines
}

const isThematicBreak = (line: string) =>
  /^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)

const markdownToPdfLines = (markdown: string) => {
  const lines: PdfTextLine[] = []

  let inCodeBlock = false
  for (const rawLine of markdown.replace(/\r\n/g, "\n").split("\n")) {
    if (rawLine.trim().startsWith("```")) {
      inCodeBlock = !inCodeBlock
      continue
    }

    if (inCodeBlock) {
      lines.push({
        text: rawLine || " ",
        font: "mono",
        size: 9,
        indent: 12,
        gapBefore: lines.length ? 2 : 0,
      })
      continue
    }

    const heading = rawLine.match(/^(#{1,6})\s+(.+)$/)
    if (heading) {
      const level = heading[1].length
      const size = Math.max(12, 19 - level * 1.5)
      lines.push({
        text: markdownLineToText(heading[2]),
        font: "bold",
        size,
        indent: 0,
        gapBefore: lines.length ? 10 : 0,
      })
      continue
    }

    if (isThematicBreak(rawLine)) {
      lines.push({
        text: "",
        font: "regular",
        size: BASE_FONT_SIZE,
        indent: 0,
        gapBefore: lines.length ? 10 : 0,
        rule: true,
      })
      continue
    }

    const listItem = rawLine.match(/^\s*(?:[-*+]|\d+\.)\s+(.+)$/)
    if (listItem) {
      lines.push({
        text: `• ${markdownLineToText(listItem[1])}`,
        font: "regular",
        size: BASE_FONT_SIZE,
        indent: 12,
        gapBefore: 1,
      })
      continue
    }

    const quote = rawLine.match(/^\s*>\s?(.+)$/)
    if (quote) {
      lines.push({
        text: markdownLineToText(quote[1]),
        font: "regular",
        size: BASE_FONT_SIZE,
        indent: 18,
        gapBefore: 3,
      })
      continue
    }

    if (!rawLine.trim()) {
      lines.push({
        text: "",
        font: "regular",
        size: BASE_FONT_SIZE,
        indent: 0,
        gapBefore: 6,
      })
      continue
    }

    lines.push({
      text: markdownLineToText(rawLine),
      font: "regular",
      size: BASE_FONT_SIZE,
      indent: 0,
      gapBefore: 2,
    })
  }

  return lines
}

const escapePdfText = (value: string) =>
  value
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/•/g, "-")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")

const fontResource = (font: PdfTextLine["font"]) => {
  if (font === "bold") return "F2"
  if (font === "mono") return "F3"
  return "F1"
}

const buildPdf = (markdown: string) => {
  const pages: string[] = []
  let currentCommands: string[] = []
  let y = PAGE_HEIGHT - PAGE_MARGIN

  const startNewPage = () => {
    if (currentCommands.length) pages.push(currentCommands.join("\n"))
    currentCommands = []
    y = PAGE_HEIGHT - PAGE_MARGIN
  }

  const addLine = (line: PdfTextLine, text: string, continued = false) => {
    const size = line.size
    const lineHeight = Math.max(LINE_HEIGHT, size + 5)
    const gap = continued ? 0 : (line.gapBefore ?? 0)
    if (y - gap - lineHeight < PAGE_MARGIN) startNewPage()
    y -= gap
    currentCommands.push(
      `BT /${fontResource(line.font)} ${size.toFixed(1)} Tf ${(
        PAGE_MARGIN + line.indent
      ).toFixed(1)} ${y.toFixed(1)} Td (${escapePdfText(text)}) Tj ET`
    )
    y -= lineHeight
  }

  const addRule = (line: PdfTextLine) => {
    const gap = line.gapBefore ?? 0
    const ruleHeight = 10
    if (y - gap - ruleHeight < PAGE_MARGIN) startNewPage()
    y -= gap
    const ruleY = y - 4
    currentCommands.push(
      `q 0.6 w 0.55 G ${PAGE_MARGIN.toFixed(1)} ${ruleY.toFixed(
        1
      )} m ${(PAGE_WIDTH - PAGE_MARGIN).toFixed(1)} ${ruleY.toFixed(1)} l S Q`
    )
    y -= ruleHeight
  }

  for (const line of markdownToPdfLines(markdown)) {
    if (line.rule) {
      addRule(line)
      continue
    }

    const maxChars = Math.max(
      20,
      Math.floor((CONTENT_WIDTH - line.indent) / (line.size * 0.52))
    )
    const wrapped = wrapText(line.text, maxChars)
    wrapped.forEach((text, index) => addLine(line, text, index > 0))
  }
  if (currentCommands.length || pages.length === 0) {
    pages.push(currentCommands.join("\n"))
  }

  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
  ]

  const pageObjectNumbers: number[] = []
  pages.forEach((pageContent) => {
    const pageObjectNumber = objects.length + 1
    const contentObjectNumber = pageObjectNumber + 1
    pageObjectNumbers.push(pageObjectNumber)
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentObjectNumber} 0 R >>`
    )
    objects.push(
      `<< /Length ${pageContent.length} >>\nstream\n${pageContent}\nendstream`
    )
  })

  objects[1] = `<< /Type /Pages /Kids [${pageObjectNumbers
    .map((objectNumber) => `${objectNumber} 0 R`)
    .join(" ")}] /Count ${pageObjectNumbers.length} >>`

  let pdf = "%PDF-1.4\n"
  const offsets = [0]
  objects.forEach((object, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  })

  const xrefOffset = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n`
  pdf += "0000000000 65535 f \n"
  offsets.slice(1).forEach((offset) => {
    pdf += `${offset.toString().padStart(10, "0")} 00000 n \n`
  })
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`
  return pdf
}

export const markdownToPdfBlob = (markdown: string, _title?: string) =>
  new Blob([buildPdf(markdown)], { type: "application/pdf" })
