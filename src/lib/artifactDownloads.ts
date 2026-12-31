import { parseDittoLink } from "@/lib/ditto-links"
import { isNativePlatform } from "@/lib/platform"
import { toast } from "@/lib/toast"
import {
  extractExternalImageHost,
  isFirstPartyAutoLoadImageSrc,
} from "@/lib/trustedImageUrl"

const PAGE_WIDTH = 612
const PAGE_HEIGHT = 792
const PAGE_MARGIN = 54
const CONTENT_WIDTH = PAGE_WIDTH - PAGE_MARGIN * 2
const BASE_FONT_SIZE = 11
const LINE_HEIGHT = 16

type PdfTextLine = {
  type: "text"
  text: string
  font: "regular" | "bold" | "mono"
  size: number
  indent: number
  gapBefore?: number
  rule?: boolean
}

type PdfImageLine = {
  type: "image"
  alt: string
  src: string
  title?: string
  gapBefore?: number
  image?: PdfImageAsset
}

type PdfTableLine = {
  type: "table"
  headers: string[]
  rows: string[][]
  gapBefore?: number
}

type PdfLine = PdfTextLine | PdfImageLine | PdfTableLine

export type PdfImageAsset = {
  dataHex: string
  width: number
  height: number
}

type MarkdownToPdfOptions = {
  loadImage?: (src: string) => Promise<PdfImageAsset | null | undefined>
  resolveImageURL?: (
    src: string
  ) => Promise<string | undefined> | string | undefined
  /** The person agreed to load images from other websites. */
  includeExternalImages?: boolean
}

// Path separators, Windows-reserved punctuation and ASCII control characters
// (built from escapes so no control byte lives in this source file).
const unsafeFilenameCharacters = new RegExp(
  String.raw`[\\/:*?"<>|\u0000-\u001f]+`,
  "g"
)

/**
 * Makes a user-supplied name safe to hand to the browser's save dialog. Every
 * download path (Markdown/CSV/PDF exports, file downloads, project ZIPs)
 * shares this so the same artifact saves under the same name everywhere.
 */
export const normalizeFilename = (value: string, fallback: string) => {
  const trimmed = value.trim() || fallback
  return trimmed
    .replace(unsafeFilenameCharacters, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\-\s]+|[.\-\s]+$/g, "")
    .slice(0, 140)
}

export const filenameWithExtension = (
  value: string,
  extension: "md" | "pdf" | "csv" | "tsv"
) => {
  const filename = normalizeFilename(value, `artifact.${extension}`)
  // Strip chained document extensions (e.g. "report.csv.md" -> "report") so
  // wrapped artifact names never download as "report.csv.csv".
  const withoutMarkdownExtension = filename.replace(
    /(\.(md|markdown|mdown|pdf|csv|tsv))+$/i,
    ""
  )
  return `${withoutMarkdownExtension}.${extension}`
}

/**
 * Saves a file to the person's device. The iOS and Android apps ignore
 * `<a download>`, so they hand the file to the system instead.
 */
export const downloadBlob = (blob: Blob, filename: string) => {
  if (typeof document === "undefined" || typeof URL === "undefined") return
  if (isNativePlatform()) {
    void import("@/lib/nativeFileSave")
      .then(({ saveBlobNatively }) => saveBlobNatively(blob, filename))
      .catch((error: unknown) => {
        console.error("Failed to save file:", error)
        toast.error("Couldn't save the file. Try again.")
      })
    return
  }

  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.rel = "noopener"
  document.body.append(link)
  link.click()
  link.remove()
  // The browser reads the object URL after the click returns; give large
  // bodies (audio, PDFs) time proportional to their size before revoking.
  const revokeDelayMs = Math.min(
    60_000,
    1_000 + Math.ceil(blob.size / 1_000_000) * 250
  )
  window.setTimeout(() => URL.revokeObjectURL(url), revokeDelayMs)
}

const decodeMarkdownEntities = (value: string) =>
  value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    // Last, so "&amp;lt;" reads "&lt;" and is not decoded a second time.
    .replace(/&amp;/g, "&")

// Tags are removed before entities are decoded: "&lt;b&gt;" is text the author
// escaped, not a tag. The result is drawn as PDF text and never parsed as HTML.
const markdownLineToText = (line: string) =>
  decodeMarkdownEntities(
    line
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/(\*\*|__)(.*?)\1/g, "$2")
      .replace(/(\*|_)(.*?)\1/g, "$2")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/~~(.*?)~~/g, "$1")
      .replace(/<[^>]+>/g, "")
  ).trim()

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

const splitMarkdownTableRow = (line: string) => {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "")
  const cells: string[] = []
  let cell = ""
  let escaped = false

  for (const character of trimmed) {
    if (escaped) {
      cell += character
      escaped = false
      continue
    }

    if (character === "\\") {
      escaped = true
      continue
    }

    if (character === "|") {
      cells.push(cell.trim())
      cell = ""
      continue
    }

    cell += character
  }

  cells.push(cell.trim())
  return cells
}

const isMarkdownTableSeparator = (line: string) => {
  const cells = splitMarkdownTableRow(line)
  return (
    cells.length > 1 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()))
  )
}

const isMarkdownTableStart = (lines: string[], index: number) =>
  index + 1 < lines.length &&
  lines[index].includes("|") &&
  isMarkdownTableSeparator(lines[index + 1])

const parseMarkdownImageLine = (line: string) => {
  const trimmed = line.trim()
  const image =
    /^!\[([^\]]*)\]\((\S+?)(?:\s+"([^"]+)")?\)$/.exec(trimmed) ||
    /^!\[([^\]]*)\]\((\S+?)(?:\s+"([^"]+)")?$/.exec(trimmed)
  if (!image) return null
  return {
    alt: decodeMarkdownEntities(image[1] ?? ""),
    src: decodeMarkdownEntities(image[2] ?? ""),
    title: image[3] ? decodeMarkdownEntities(image[3]) : undefined,
  }
}

const markdownToPdfLines = (markdown: string) => {
  const lines: PdfLine[] = []

  let inCodeBlock = false
  const markdownLines = markdown.replace(/\r\n/g, "\n").split("\n")
  for (let index = 0; index < markdownLines.length; index += 1) {
    const rawLine = markdownLines[index]
    if (rawLine.trim().startsWith("```")) {
      inCodeBlock = !inCodeBlock
      continue
    }

    if (inCodeBlock) {
      lines.push({
        type: "text",
        text: rawLine || " ",
        font: "mono",
        size: 9,
        indent: 12,
        gapBefore: lines.length ? 2 : 0,
      })
      continue
    }

    if (isMarkdownTableStart(markdownLines, index)) {
      const tableRows = [rawLine, markdownLines[index + 1]]
      index += 2
      while (
        index < markdownLines.length &&
        markdownLines[index].includes("|")
      ) {
        tableRows.push(markdownLines[index])
        index += 1
      }
      index -= 1

      const headers = splitMarkdownTableRow(tableRows[0]).map(
        markdownLineToText
      )
      const rows = tableRows
        .slice(2)
        .map((row) => splitMarkdownTableRow(row).map(markdownLineToText))

      lines.push({
        type: "table",
        headers,
        rows,
        gapBefore: lines.length ? 8 : 0,
      })
      continue
    }

    const heading = rawLine.match(/^(#{1,6})\s+(.+)$/)
    if (heading) {
      const level = heading[1].length
      const size = Math.max(12, 19 - level * 1.5)
      lines.push({
        type: "text",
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
        type: "text",
        text: "",
        font: "regular",
        size: BASE_FONT_SIZE,
        indent: 0,
        gapBefore: lines.length ? 10 : 0,
        rule: true,
      })
      continue
    }

    const image = parseMarkdownImageLine(rawLine)
    if (image) {
      lines.push({
        type: "image",
        alt: image.alt,
        src: image.src,
        title: image.title,
        gapBefore: lines.length ? 8 : 0,
      })
      continue
    }

    const listItem = rawLine.match(/^\s*(?:[-*+]|\d+\.)\s+(.+)$/)
    if (listItem) {
      lines.push({
        type: "text",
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
        type: "text",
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
        type: "text",
        text: "",
        font: "regular",
        size: BASE_FONT_SIZE,
        indent: 0,
        gapBefore: 6,
      })
      continue
    }

    lines.push({
      type: "text",
      text: markdownLineToText(rawLine),
      font: "regular",
      size: BASE_FONT_SIZE,
      indent: 0,
      gapBefore: 2,
    })
  }

  return lines
}

// Unicode code points that occupy the 0x80–0x9F range in WinAnsiEncoding
// (CP1252). These differ from Latin-1, so they need an explicit mapping; the
// 0xA0–0xFF range (which covers accented letters like é, à, ç, ê) maps
// directly because Unicode and WinAnsi agree there.
const WIN_ANSI_OVERRIDES: Record<number, number> = {
  0x20ac: 0x80, // €
  0x201a: 0x82, // ‚
  0x0192: 0x83, // ƒ
  0x201e: 0x84, // „
  0x2026: 0x85, // …
  0x2020: 0x86, // †
  0x2021: 0x87, // ‡
  0x02c6: 0x88, // ˆ
  0x2030: 0x89, // ‰
  0x0160: 0x8a, // Š
  0x2039: 0x8b, // ‹
  0x0152: 0x8c, // Œ
  0x017d: 0x8e, // Ž
  0x2018: 0x91, // ‘
  0x2019: 0x92, // ’
  0x201c: 0x93, // “
  0x201d: 0x94, // ”
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x02dc: 0x98, // ˜
  0x2122: 0x99, // ™
  0x0161: 0x9a, // š
  0x203a: 0x9b, // ›
  0x0153: 0x9c, // œ
  0x017e: 0x9e, // ž
  0x0178: 0x9f, // Ÿ
}

// Characters outside WinAnsi whose closest printable form Unicode does not
// decompose to.
const WIN_ANSI_FALLBACKS: Record<string, string> = {
  "\u2010": "-", // hyphen
  "\u2011": "-", // non-breaking hyphen
  "\u2212": "-", // minus sign
  ł: "l",
  Ł: "L",
  đ: "d",
  Đ: "D",
  ı: "i",
}

const winAnsiByte = (character: string) => {
  const code = character.codePointAt(0) ?? 0
  if (code >= 0x20 && code <= 0x7e) return code
  // 0xAD is an invisible soft hyphen in Unicode but a visible one in WinAnsi.
  if (code >= 0xa0 && code <= 0xff && code !== 0xad) return code
  return WIN_ANSI_OVERRIDES[code]
}

// Encode text into a WinAnsiEncoding byte string (one byte per character,
// stored as a JS string of char codes 0–255), with PDF literal-string
// delimiters escaped. The built-in PDF fonts have no other glyphs, so a
// character outside WinAnsi becomes its closest printable form (č -> c), then
// "?" for a letter or number, so missing text is visible; anything else, such
// as an emoji, is dropped.
const escapePdfText = (value: string) => {
  let result = ""
  const append = (byte: number) => {
    if (byte === 0x5c || byte === 0x28 || byte === 0x29) result += "\\"
    result += String.fromCharCode(byte)
  }
  // NFC joins a letter and its combining accent into the one WinAnsi character.
  for (const character of value.normalize("NFC")) {
    const byte = winAnsiByte(character)
    if (byte !== undefined) {
      append(byte)
      continue
    }
    const fallback =
      WIN_ANSI_FALLBACKS[character] ?? character.normalize("NFKD")
    const bytes = [...fallback]
      .map(winAnsiByte)
      .filter((candidate) => candidate !== undefined)
    if (bytes.length) bytes.forEach(append)
    else if (/[\p{L}\p{N}]/u.test(character)) append(0x3f)
  }
  return result
}

const fontResource = (font: PdfTextLine["font"]) => {
  if (font === "bold") return "F2"
  if (font === "mono") return "F3"
  return "F1"
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")

const toJpegImageAsset = async (
  source: Blob | string
): Promise<PdfImageAsset | null> => {
  if (
    typeof document === "undefined" ||
    typeof Image === "undefined" ||
    typeof URL === "undefined"
  ) {
    return null
  }

  const objectURL =
    typeof source === "string" ? source : URL.createObjectURL(source)
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => reject(new Error("Image failed to load"))
      element.src = objectURL
    })

    const maxImagePixels = 1800
    const scale = Math.min(
      1,
      maxImagePixels /
        Math.max(
          image.naturalWidth || image.width,
          image.naturalHeight || image.height
        )
    )
    const width = Math.max(
      1,
      Math.round((image.naturalWidth || image.width) * scale)
    )
    const height = Math.max(
      1,
      Math.round((image.naturalHeight || image.height) * scale)
    )
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) return null
    context.drawImage(image, 0, 0, width, height)
    const jpegBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.88)
    )
    if (!jpegBlob) return null
    return {
      dataHex: toHex(new Uint8Array(await jpegBlob.arrayBuffer())),
      width,
      height,
    }
  } catch {
    return null
  } finally {
    if (typeof source !== "string") URL.revokeObjectURL(objectURL)
  }
}

const defaultLoadImage = async (src: string): Promise<PdfImageAsset | null> => {
  // Desktop permits inline images through img-src, while fetching data URLs
  // is blocked by connect-src. Use the image decoder for those local bytes.
  if (/^data:image\//i.test(src)) return toJpegImageAsset(src)
  if (typeof fetch === "undefined") return null
  try {
    const response = await fetch(src, { referrerPolicy: "no-referrer" })
    if (!response.ok) return null
    return toJpegImageAsset(await response.blob())
  } catch {
    return null
  }
}

// An image written into the document itself (data:) loads nothing.
const isExternalImage = (src: string) =>
  !/^data:image\//i.test(src) &&
  !parseDittoLink(src) &&
  !isFirstPartyAutoLoadImageSrc(src)

const resolveImageLines = async (
  lines: PdfLine[],
  options: MarkdownToPdfOptions
) => {
  await Promise.all(
    lines.map(async (line) => {
      if (line.type !== "image") return
      if (!options.includeExternalImages && isExternalImage(line.src)) return
      const resolvedSrc =
        (await options.resolveImageURL?.(line.src)) ?? line.src
      const image = await (options.loadImage ?? defaultLoadImage)(resolvedSrc)
      if (image) line.image = image
    })
  )
}

const buildPdf = (lines: PdfLine[]) => {
  const pages: string[] = []
  let currentCommands: string[] = []
  let y = PAGE_HEIGHT - PAGE_MARGIN
  const images: PdfImageAsset[] = []
  const imageResourceNames = new Map<PdfImageAsset, string>()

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

  const addImage = (line: PdfImageLine) => {
    const gap = line.gapBefore ?? 0
    const image = line.image
    if (!image) {
      addLine(
        {
          type: "text",
          text: line.alt || line.title || "Image could not be included",
          font: "regular",
          size: BASE_FONT_SIZE,
          indent: 0,
          gapBefore: gap,
        },
        line.alt || line.title || "Image could not be included"
      )
      return
    }

    const maxWidth = CONTENT_WIDTH
    const maxHeight = PAGE_HEIGHT - PAGE_MARGIN * 2
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1)
    const width = image.width * scale
    const height = image.height * scale
    let effectiveGap = gap
    if (y - gap - height < PAGE_MARGIN) {
      startNewPage()
      effectiveGap = 0
    }
    y -= effectiveGap

    let resourceName = imageResourceNames.get(image)
    if (!resourceName) {
      resourceName = `Im${images.length + 1}`
      images.push(image)
      imageResourceNames.set(image, resourceName)
    }

    const x = PAGE_MARGIN + Math.max(0, (CONTENT_WIDTH - width) / 2)
    const imageY = y - height
    currentCommands.push(
      `q ${width.toFixed(1)} 0 0 ${height.toFixed(1)} ${x.toFixed(
        1
      )} ${imageY.toFixed(1)} cm /${resourceName} Do Q`
    )
    y -= height + 6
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

  const addTable = (line: PdfTableLine) => {
    const columnCount = Math.max(
      1,
      line.headers.length,
      ...line.rows.map((row) => row.length)
    )
    const tableWidth = CONTENT_WIDTH
    const columnWidth = tableWidth / columnCount
    const cellPadding = 5
    const cellLineHeight = 12
    const tableFontSize = 9
    const maxCellChars = Math.max(
      6,
      Math.floor((columnWidth - cellPadding * 2) / (tableFontSize * 0.52))
    )
    const rows = [line.headers, ...line.rows]
    let effectiveGap = line.gapBefore ?? 0

    const addTableRow = (row: string[], rowIndex: number) => {
      const isHeader = rowIndex === 0
      const wrappedCells = Array.from({ length: columnCount }, (_, index) =>
        wrapText(row[index] ?? "", maxCellChars)
      )
      const contentLineCount = Math.max(
        1,
        ...wrappedCells.map((cell) => cell.length)
      )
      const rowHeight = contentLineCount * cellLineHeight + cellPadding * 2

      if (y - effectiveGap - rowHeight < PAGE_MARGIN) {
        startNewPage()
        effectiveGap = 0
      }
      y -= effectiveGap
      effectiveGap = 0

      const rowTop = y
      const rowBottom = rowTop - rowHeight
      for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
        const cellX = PAGE_MARGIN + columnIndex * columnWidth
        if (isHeader) {
          currentCommands.push(
            `q 0.94 g ${cellX.toFixed(1)} ${rowBottom.toFixed(
              1
            )} ${columnWidth.toFixed(1)} ${rowHeight.toFixed(1)} re f Q`
          )
        }
        currentCommands.push(
          `q 0.65 G ${cellX.toFixed(1)} ${rowBottom.toFixed(
            1
          )} ${columnWidth.toFixed(1)} ${rowHeight.toFixed(1)} re S Q`
        )

        wrappedCells[columnIndex].forEach((text, textIndex) => {
          const textX = cellX + cellPadding
          const textY =
            rowTop - cellPadding - tableFontSize - textIndex * cellLineHeight
          currentCommands.push(
            `BT /${isHeader ? "F2" : "F1"} ${tableFontSize.toFixed(
              1
            )} Tf ${textX.toFixed(1)} ${textY.toFixed(1)} Td (${escapePdfText(
              text
            )}) Tj ET`
          )
        })
      }

      y -= rowHeight
    }

    rows.forEach(addTableRow)
    y -= 6
  }

  for (const line of lines) {
    if (line.type === "image") {
      addImage(line)
      continue
    }

    if (line.type === "table") {
      addTable(line)
      continue
    }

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
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>",
  ]

  const imageObjectNumbers = new Map<PdfImageAsset, number>()
  images.forEach((image) => {
    const objectNumber = objects.length + 1
    imageObjectNumbers.set(image, objectNumber)
    const imageStream = `${image.dataHex}>`
    objects.push(
      `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length ${imageStream.length} >>\nstream\n${imageStream}\nendstream`
    )
  })
  const xObjectResources =
    images.length > 0
      ? ` /XObject << ${images
          .map((image) => {
            const name = imageResourceNames.get(image)
            const objectNumber = imageObjectNumbers.get(image)
            return `/${name} ${objectNumber} 0 R`
          })
          .join(" ")} >>`
      : ""

  const pageObjectNumbers: number[] = []
  pages.forEach((pageContent) => {
    const pageObjectNumber = objects.length + 1
    const contentObjectNumber = pageObjectNumber + 1
    pageObjectNumbers.push(pageObjectNumber)
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >>${xObjectResources} >> /Contents ${contentObjectNumber} 0 R >>`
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

// Serialize the PDF string to raw bytes, one byte per code unit. The PDF body
// only ever contains code units in 0x00–0xFF (ASCII structure plus
// WinAnsi-encoded text), so this preserves the byte offsets that the xref
// table encodes — using UTF-8 here would re-expand bytes like 0xE9 (é) into
// two bytes and corrupt those offsets.
const pdfStringToBytes = (pdf: string) => {
  const bytes = new Uint8Array(pdf.length)
  for (let index = 0; index < pdf.length; index += 1) {
    bytes[index] = pdf.charCodeAt(index) & 0xff
  }
  return bytes
}

/** Other websites that a PDF of this document would load images from. */
export const externalImageHosts = (markdown: string): string[] => [
  ...new Set(
    markdownToPdfLines(markdown).flatMap((line) =>
      line.type === "image" && isExternalImage(line.src)
        ? [extractExternalImageHost(line.src)]
        : []
    )
  ),
]

/** Images from other websites are left out unless the person agreed to them. */
export const markdownToPdfBlob = async (
  markdown: string,
  _title?: string,
  options: MarkdownToPdfOptions = {}
) => {
  const lines = markdownToPdfLines(markdown)
  await resolveImageLines(lines, options)
  return new Blob([pdfStringToBytes(buildPdf(lines))], {
    type: "application/pdf",
  })
}
