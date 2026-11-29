import { strFromU8, strToU8, unzip, unzipSync, zipSync } from "fflate"

export const DOCX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
export const DOCX_MAX_COMPRESSED_BYTES = 25 * 1024 * 1024
export const DOCX_MAX_EDIT_BYTES = 5 * 1024 * 1024
export const DOCX_MAX_EDIT_EXPANDED_BYTES = 10 * 1024 * 1024
export const DOCX_MAX_EXPANDED_BYTES = 100 * 1024 * 1024
export const DOCX_MAX_ENTRY_BYTES = 20 * 1024 * 1024
export const DOCX_MAX_XML_ENTRY_BYTES = 5 * 1024 * 1024
export const DOCX_MAX_ENTRIES = 2_048
export const DOCX_MAX_PARAGRAPHS = 10_000
export const DOCX_MAX_XML_NESTING = 512
export const DOCX_WORKER_TIMEOUT_MS = 10_000

export type DocxRun = {
  text: string
  bold: boolean
  italic: boolean
  underline: boolean
  href?: string
}

export type DocxParagraph = {
  id: string
  text: string
  runs: DocxRun[]
  editable: boolean
  headingLevel?: number
  listLevel?: number
  ordered?: boolean
  pageBreakBefore?: boolean
  image?: { dataUrl: string; alt: string }
}

export type DocxTable = {
  id: string
  rows: Array<Array<DocxParagraph[]>>
}

export type DocxBlock =
  | { type: "paragraph"; paragraph: DocxParagraph }
  | { type: "table"; table: DocxTable }
  | { type: "pageBreak"; id: string }

export type DocxDocument = {
  blocks: DocxBlock[]
  headers: DocxParagraph[]
  footers: DocxParagraph[]
  editable: boolean
  editLimitation?: string
  warnings: string[]
  plainText: string
  expandedBytes: number
}

export class DocxValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "DocxValidationError"
  }
}

type DocxPackage = {
  entries: Record<string, Uint8Array>
  document: XMLDocument
  relationships: Map<
    string,
    { target: string; external: boolean; type: string }
  >
  model: DocxDocument
}

const xmlDecoder = new TextDecoder("utf-8", { fatal: true })
const XML_MIME = "application/xml"

const localName = (node: Node) =>
  (node as Element).localName || node.nodeName.split(":").pop() || ""
const elements = (root: ParentNode, name: string) =>
  Array.from(root.querySelectorAll("*")).filter(
    (node) => localName(node) === name
  )
const children = (root: ParentNode, name: string) =>
  Array.from(root.children).filter((node) => localName(node) === name)
const child = (root: ParentNode, name: string) => children(root, name)[0]
const selectedInlineChildren = (node: Element): Element[] => {
  if (localName(node) !== "AlternateContent") return Array.from(node.children)
  // Ditto does not interpret extension namespaces in mc:Choice. Only the
  // compatibility fallback can be rendered without misrepresenting the file.
  const fallback = child(node, "Fallback")
  return fallback ? Array.from(fallback.children) : []
}
const selectedInlineElements = (root: Element, name: string) => {
  const found: Element[] = []
  const pending = selectedInlineChildren(root).reverse()
  while (pending.length) {
    const node = pending.pop()!
    if (localName(node) === name) found.push(node)
    pending.push(...selectedInlineChildren(node).reverse())
  }
  return found
}
const attr = (node: Element | undefined, name: string) =>
  node
    ? Array.from(node.attributes).find(
        (candidate) => localName(candidate) === name
      )?.value
    : undefined

const decodeXmlText = (bytes: Uint8Array, path: string) => {
  let value = ""
  try {
    value = xmlDecoder.decode(bytes)
  } catch {
    throw new DocxValidationError(`${path} is not valid UTF-8 XML.`)
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(value)) {
    throw new DocxValidationError(
      `${path} contains a DTD or entity declaration, which is not allowed.`
    )
  }
  if (/<\/?script\b/i.test(value)) {
    throw new DocxValidationError(`${path} contains script markup.`)
  }
  return value
}

const decodeXml = (bytes: Uint8Array, path: string) => {
  const value = decodeXmlText(bytes, path)
  let parsed: XMLDocument
  try {
    parsed = new DOMParser().parseFromString(value, XML_MIME)
  } catch {
    throw new DocxValidationError(
      `${path} contains XML that could not be parsed safely.`
    )
  }
  const pending: Array<{ element: Element; depth: number }> = [
    { element: parsed.documentElement, depth: 1 },
  ]
  while (pending.length) {
    const { element, depth } = pending.pop()!
    if (depth > DOCX_MAX_XML_NESTING)
      throw new DocxValidationError(
        `${path} has excessively nested XML elements.`
      )
    for (const nested of Array.from(element.children))
      pending.push({ element: nested, depth: depth + 1 })
  }
  if (parsed.querySelector("parsererror")) {
    throw new DocxValidationError(`${path} contains malformed XML.`)
  }
  return parsed
}

const isDirectoryEntry = (rawPath: string, size: number) =>
  size === 0 && /[\\/]$/.test(rawPath)

const normalizeDirectoryPath = (rawPath: string) =>
  normalizeEntryPath(rawPath.replace(/[\\/]+$/, ""))

const DOCX_MAX_ZIP_RATIO = 100

const isAllowedEmbeddingPath = (path: string) =>
  /^word\/embeddings\/[^/]+\.(?:xlsx|csv)$/i.test(path)

const hasZipMagic = (bytes: Uint8Array) =>
  bytes.length >= 4 &&
  bytes[0] === 0x50 &&
  bytes[1] === 0x4b &&
  ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
    (bytes[2] === 0x05 && bytes[3] === 0x06))

const validateEmbeddedWorkbook = (path: string, bytes: Uint8Array) => {
  if (bytes.length < 22 || !hasZipMagic(bytes)) {
    throw new DocxValidationError(
      `Embedded workbook ${path} is not a valid OOXML ZIP package.`
    )
  }
  const preflight = preflightDocxZip(bytes)
  for (const nestedPath of preflight.paths) {
    if (/vbaproject|activex|embeddings/i.test(nestedPath)) {
      throw new DocxValidationError(
        "Macro-enabled and embedded executable Word content is not supported. Save a clean .docx file and try again."
      )
    }
  }
  let manifestEntries: Record<string, Uint8Array>
  try {
    manifestEntries = unzipSync(bytes, {
      filter: (file) => {
        const lower = file.name
          .replace(/\\/g, "/")
          .replace(/^\/+/, "")
          .toLowerCase()
        return lower === "[content_types].xml" || lower.endsWith(".rels")
      },
    })
  } catch {
    throw new DocxValidationError(
      `Embedded workbook ${path} could not be unpacked safely.`
    )
  }
  for (const [rawNestedPath, nestedBytes] of Object.entries(manifestEntries)) {
    if (isDirectoryEntry(rawNestedPath, nestedBytes.length)) {
      normalizeDirectoryPath(rawNestedPath)
      continue
    }
    const nestedPath = normalizeEntryPath(rawNestedPath)
    const xmlText = decodeXmlText(nestedBytes, `${path}!${nestedPath}`)
    if (
      nestedPath.toLowerCase() === "[content_types].xml" &&
      /macroEnabled|vbaProject/i.test(xmlText)
    ) {
      throw new DocxValidationError(
        "Macro-enabled embedded workbooks are not supported. Save a clean .docx file and try again."
      )
    }
    if (
      nestedPath.toLowerCase().endsWith(".rels") &&
      /Type="[^"]*(?:vbaProject|activeX|macroEnabled)[^"]*"/i.test(xmlText)
    ) {
      throw new DocxValidationError(
        "Macro-enabled embedded workbooks are not supported. Save a clean .docx file and try again."
      )
    }
  }
}

const normalizeEntryPath = (path: string) => {
  const normalized = path.replace(/\\/g, "/").replace(/^\/+/, "")
  if (
    !normalized ||
    normalized.includes("\0") ||
    /^[A-Za-z]:\//.test(normalized) ||
    normalized.split("/").some((part) => part === ".." || part === "")
  ) {
    throw new DocxValidationError(`Unsafe DOCX package path: ${path}`)
  }
  return normalized
}

const findEndOfCentralDirectory = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const minimum = Math.max(0, bytes.length - 65_557)
  for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) return offset
  }
  return -1
}

/** Reads ZIP metadata without inflating any entry, rejecting bombs and unsafe paths first. */
export const preflightDocxZip = (bytes: Uint8Array) => {
  const eocd = findEndOfCentralDirectory(bytes)
  if (eocd < 0)
    throw new DocxValidationError("This Word file has no valid ZIP directory.")
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const diskEntries = view.getUint16(eocd + 8, true)
  const totalEntries = view.getUint16(eocd + 10, true)
  const centralSize = view.getUint32(eocd + 12, true)
  const centralOffset = view.getUint32(eocd + 16, true)
  if (diskEntries !== totalEntries || totalEntries > DOCX_MAX_ENTRIES) {
    throw new DocxValidationError(
      "This Word file contains too many package parts or uses a split archive."
    )
  }
  if (centralOffset + centralSize > eocd || centralOffset > bytes.length) {
    throw new DocxValidationError(
      "This Word file has an invalid ZIP directory."
    )
  }
  const decoder = new TextDecoder()
  const seen = new Set<string>()
  let offset = centralOffset
  let expandedBytes = 0
  let compressedBytes = 0
  for (let index = 0; index < totalEntries; index += 1) {
    if (
      offset + 46 > bytes.length ||
      view.getUint32(offset, true) !== 0x02014b50
    ) {
      throw new DocxValidationError(
        "This Word file has a malformed ZIP directory."
      )
    }
    const flags = view.getUint16(offset + 8, true)
    const method = view.getUint16(offset + 10, true)
    const compressed = view.getUint32(offset + 20, true)
    const expanded = view.getUint32(offset + 24, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const nextOffset = offset + 46 + nameLength + extraLength + commentLength
    if (nextOffset > bytes.length || flags & 0x1 || ![0, 8].includes(method)) {
      throw new DocxValidationError(
        "This Word file uses an unsafe or unsupported ZIP entry."
      )
    }
    const rawName = decoder.decode(
      bytes.subarray(offset + 46, offset + 46 + nameLength)
    )
    if (isDirectoryEntry(rawName, expanded)) {
      normalizeDirectoryPath(rawName)
      offset = nextOffset
      continue
    }
    const path = normalizeEntryPath(rawName)
    if (seen.has(path))
      throw new DocxValidationError(`Duplicate package part: ${path}`)
    seen.add(path)
    if (expanded > DOCX_MAX_ENTRY_BYTES) {
      throw new DocxValidationError(
        `${path} is larger than the per-part limit.`
      )
    }
    if (/\.xml$|\.rels$/i.test(path) && expanded > DOCX_MAX_XML_ENTRY_BYTES) {
      throw new DocxValidationError(
        `${path} is too large to parse safely in the browser.`
      )
    }
    expandedBytes += expanded
    compressedBytes += compressed
    if (
      expandedBytes > DOCX_MAX_EXPANDED_BYTES ||
      (compressedBytes > 0 &&
        expandedBytes / compressedBytes > DOCX_MAX_ZIP_RATIO)
    ) {
      throw new DocxValidationError(
        "This Word file expands beyond the safe ZIP limit."
      )
    }
    offset = nextOffset
  }
  return { totalEntries, compressedBytes, expandedBytes, paths: [...seen] }
}

const safeHref = (value: string) => {
  try {
    const url = new URL(value)
    return ["https:", "http:", "mailto:"].includes(url.protocol)
      ? url.toString()
      : undefined
  } catch {
    return undefined
  }
}

const mimeForImagePath = (path: string) => {
  const extension = path.split(".").pop()?.toLowerCase()
  return (
    {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
    }[extension ?? ""] ?? "application/octet-stream"
  )
}

const bytesToDataUrl = (bytes: Uint8Array, mime: string) => {
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return `data:${mime};base64,${btoa(binary)}`
}

const relationshipTargetPath = (target: string) => {
  const cleaned = target.replace(/\\/g, "/").trim()
  if (!cleaned || cleaned.includes("\0") || /^[A-Za-z]:\//.test(cleaned)) {
    throw new DocxValidationError(`Unsafe DOCX package path: ${target}`)
  }
  const rooted = cleaned.startsWith("/")
  const rawSegments = cleaned.replace(/^\/+/, "").split("/")
  const hasParentSegment = rawSegments.includes("..")
  const baseSegments =
    (rooted && hasParentSegment) ||
    cleaned.startsWith("word/") ||
    cleaned.startsWith("/word/")
      ? []
      : ["word"]
  const resolved: string[] = [...baseSegments]
  for (const segment of rawSegments) {
    if (!segment || segment === ".") continue
    if (segment === "..") {
      if (resolved.length === 0) {
        throw new DocxValidationError(`Unsafe DOCX package path: ${target}`)
      }
      resolved.pop()
      continue
    }
    resolved.push(segment)
  }
  return normalizeEntryPath(resolved.join("/"))
}

const parseRelationships = (entries: Record<string, Uint8Array>) => {
  const relationships = new Map<
    string,
    { target: string; external: boolean; type: string }
  >()
  const bytes = entries["word/_rels/document.xml.rels"]
  if (!bytes) return relationships
  const xml = decodeXml(bytes, "word/_rels/document.xml.rels")
  for (const rel of elements(xml, "Relationship")) {
    const id = attr(rel, "Id")
    const target = attr(rel, "Target")
    if (!id || !target) continue
    relationships.set(id, {
      target,
      external: attr(rel, "TargetMode")?.toLowerCase() === "external",
      type: attr(rel, "Type") ?? "",
    })
  }
  return relationships
}

const parseNumbering = (entries: Record<string, Uint8Array>) => {
  const result = new Map<string, boolean>()
  const bytes = entries["word/numbering.xml"]
  if (!bytes) return result
  const xml = decodeXml(bytes, "word/numbering.xml")
  const abstract = new Map<string, Map<string, boolean>>()
  for (const definition of elements(xml, "abstractNum")) {
    const levels = new Map<string, boolean>()
    for (const level of children(definition, "lvl")) {
      const format = attr(child(level, "numFmt"), "val")?.toLowerCase()
      levels.set(attr(level, "ilvl") ?? "0", format !== "bullet")
    }
    abstract.set(attr(definition, "abstractNumId") ?? "", levels)
  }
  for (const numbering of elements(xml, "num")) {
    const numId = attr(numbering, "numId")
    const abstractId = attr(child(numbering, "abstractNumId"), "val")
    if (!numId || !abstractId) continue
    for (const [level, ordered] of abstract.get(abstractId) ?? []) {
      result.set(`${numId}:${level}`, ordered)
    }
  }
  return result
}

const paragraphText = (paragraph: Element) =>
  selectedInlineElements(paragraph, "t")
    .map((node) => node.textContent ?? "")
    .join("")

const parseParagraph = (
  paragraph: Element,
  index: number,
  relationships: DocxPackage["relationships"],
  entries: Record<string, Uint8Array>,
  numberingFormats: Map<string, boolean>
): DocxParagraph => {
  const properties = child(paragraph, "pPr")
  const style = properties
    ? attr(child(properties, "pStyle"), "val")
    : undefined
  const headingMatch = /heading\s*([1-6])/i.exec(style ?? "")
  const numberingProperties = properties
    ? child(properties, "numPr")
    : undefined
  const listLevelValue = numberingProperties
    ? Number(attr(child(numberingProperties, "ilvl"), "val") ?? 0)
    : undefined
  const numId = numberingProperties
    ? attr(child(numberingProperties, "numId"), "val")
    : undefined
  const runs: DocxRun[] = []
  const appendRuns = (root: Element, href?: string) => {
    const runProperties = child(root, "rPr")
    const text = selectedInlineElements(root, "t")
      .map((node) => node.textContent ?? "")
      .join("")
    if (!text) return
    runs.push({
      text,
      bold: !!(runProperties && child(runProperties, "b")),
      italic: !!(runProperties && child(runProperties, "i")),
      underline: !!(runProperties && child(runProperties, "u")),
      ...(href ? { href } : {}),
    })
  }
  const pending = Array.from(paragraph.children)
    .reverse()
    .map((element) => ({ element, href: undefined as string | undefined }))
  while (pending.length) {
    const { element, href } = pending.pop()!
    const tag = localName(element)
    if (tag === "pPr") continue
    if (tag === "r") {
      appendRuns(element, href)
      continue
    }
    let nestedHref = href
    if (tag === "hyperlink") {
      const rel = relationships.get(attr(element, "id") ?? "")
      nestedHref = rel?.external ? safeHref(rel.target) : undefined
    }
    for (const nested of selectedInlineChildren(element).reverse()) {
      pending.push({ element: nested, href: nestedHref })
    }
  }

  let image: DocxParagraph["image"]
  const blip = selectedInlineElements(paragraph, "blip")[0]
  const vmlImage = blip
    ? undefined
    : selectedInlineElements(paragraph, "imagedata")[0]
  const relationshipId = blip
    ? (attr(blip, "embed") ?? attr(blip, "link"))
    : attr(vmlImage, "id")
  const relationship = relationships.get(relationshipId ?? "")
  if (relationship && !relationship.external) {
    const imagePath = relationshipTargetPath(relationship.target)
    const imageBytes = entries[imagePath]
    const imageMime = mimeForImagePath(imagePath)
    if (
      imageBytes &&
      imageBytes.length <= DOCX_MAX_ENTRY_BYTES &&
      imageMime !== "application/octet-stream"
    ) {
      const description = blip
        ? selectedInlineElements(paragraph, "docPr")[0]
        : undefined
      image = {
        dataUrl: bytesToDataUrl(imageBytes, imageMime),
        alt:
          attr(description, "descr") ||
          attr(description, "title") ||
          attr(vmlImage?.parentElement ?? undefined, "alt") ||
          attr(vmlImage, "title") ||
          "Document image",
      }
    }
  }

  return {
    id: `p-${index}`,
    text: runs.map((run) => run.text).join("") || paragraphText(paragraph),
    runs,
    editable:
      !image &&
      runs.length <= 1 &&
      runs.every((run) => !run.href) &&
      !elements(paragraph, "AlternateContent").length &&
      !selectedInlineElements(paragraph, "br").length &&
      !selectedInlineElements(paragraph, "tab").length &&
      !selectedInlineElements(paragraph, "sdt").length &&
      !selectedInlineElements(paragraph, "fldSimple").length &&
      !selectedInlineElements(paragraph, "instrText").length,
    ...(headingMatch ? { headingLevel: Number(headingMatch[1]) } : {}),
    ...(numberingProperties
      ? {
          listLevel: listLevelValue ?? 0,
          ordered:
            numberingFormats.get(`${numId}:${listLevelValue ?? 0}`) ?? true,
        }
      : {}),
    ...(selectedInlineElements(paragraph, "br").some(
      (breakNode) => attr(breakNode, "type") === "page"
    )
      ? { pageBreakBefore: true }
      : {}),
    ...(image ? { image } : {}),
  }
}

const parseParagraphs = (
  root: ParentNode,
  relationships: DocxPackage["relationships"],
  entries: Record<string, Uint8Array>,
  numberingFormats: Map<string, boolean>,
  start = 0
) =>
  elements(root, "p").map((paragraph, index) =>
    parseParagraph(
      paragraph,
      start + index,
      relationships,
      entries,
      numberingFormats
    )
  )

const parseModel = (
  document: XMLDocument,
  relationships: DocxPackage["relationships"],
  entries: Record<string, Uint8Array>,
  numberingFormats: Map<string, boolean>
): DocxDocument => {
  const body = elements(document, "body")[0]
  if (!body)
    throw new DocxValidationError("word/document.xml has no document body.")
  const allParagraphs = elements(body, "p")
  if (allParagraphs.length > DOCX_MAX_PARAGRAPHS) {
    throw new DocxValidationError(
      `This document has more than ${DOCX_MAX_PARAGRAPHS.toLocaleString()} paragraphs.`
    )
  }
  let paragraphIndex = 0
  let tableIndex = 0
  const blocks: DocxBlock[] = []
  for (const node of Array.from(body.children)) {
    if (localName(node) === "p") {
      const paragraph = parseParagraph(
        node,
        paragraphIndex++,
        relationships,
        entries,
        numberingFormats
      )
      if (paragraph.pageBreakBefore) {
        blocks.push({ type: "pageBreak", id: `break-${paragraph.id}` })
      }
      blocks.push({ type: "paragraph", paragraph })
      continue
    }
    if (localName(node) === "tbl") {
      const rows = children(node, "tr").map((row) =>
        children(row, "tc").map((cell) =>
          children(cell, "p").map((paragraph) =>
            parseParagraph(
              paragraph,
              paragraphIndex++,
              relationships,
              entries,
              numberingFormats
            )
          )
        )
      )
      blocks.push({
        type: "table",
        table: { id: `table-${tableIndex++}`, rows },
      })
    }
  }

  const headers: DocxParagraph[] = []
  const footers: DocxParagraph[] = []
  for (const [path, bytes] of Object.entries(entries)) {
    if (!/^word\/(header|footer)\d*\.xml$/i.test(path)) continue
    const xml = decodeXml(bytes, path)
    const target = path.includes("/header") ? headers : footers
    target.push(
      ...parseParagraphs(
        xml,
        relationships,
        entries,
        numberingFormats,
        paragraphIndex + target.length
      )
    )
  }

  const settings = entries["word/settings.xml"]
  let invalidSettings = false
  let writeProtected = false
  const protectedDocument = settings
    ? (() => {
        try {
          const settingsXml = decodeXml(settings, "word/settings.xml")
          const writeProtection = elements(settingsXml, "writeProtection")[0]
          if (writeProtection) {
            // A recommendation alone permits editing; every other form requires
            // a password to leave write-protected mode, which we cannot prompt for.
            const attributes = Array.from(writeProtection.attributes)
            writeProtected =
              attributes.length !== 1 ||
              localName(attributes[0]) !== "recommended"
          }
          return (
            elements(settingsXml, "documentProtection").some((protection) =>
              /^(1|true|on)$/i.test(attr(protection, "enforcement") ?? "")
            ) || writeProtected
          )
        } catch {
          // Unreadable protection metadata must never grant edit permission.
          invalidSettings = true
          return true
        }
      })()
    : false
  const documentXml = new XMLSerializer().serializeToString(document)
  const unsupported = [
    [/<w:(?:ins|del)\b/i, "tracked changes"],
    [/<w:(?:fldSimple|instrText)\b/i, "dynamic fields"],
    [/<w:(?:object|pict|altChunk)\b/i, "embedded or legacy objects"],
    [/<w:sdt\b/i, "content controls"],
  ].find(([pattern]) => (pattern as RegExp).test(documentXml))
  const warnings: string[] = []
  if (invalidSettings)
    warnings.push(
      "The Word settings could not be read. This document remains view-only."
    )
  const externalNonHyperlink = [...relationships.values()].some(
    (relationship) =>
      relationship.external &&
      !relationship.type.toLowerCase().endsWith("/hyperlink")
  )
  if (externalNonHyperlink) {
    warnings.push("External linked content was blocked and was not loaded.")
  }
  if (
    blocks.some(
      (block) => block.type === "paragraph" && !block.paragraph.editable
    )
  ) {
    warnings.push(
      "Paragraphs with mixed formatting, links, or images stay read-only; ordinary paragraphs can still be edited safely."
    )
  }
  if (blocks.some((block) => block.type === "table")) {
    warnings.push(
      "Tables remain read-only in the browser; Ditto preserves their structure and content when saving other text."
    )
  }
  const plainText = [
    ...headers.map((paragraph) => paragraph.text),
    ...blocks.flatMap((block) =>
      block.type === "paragraph"
        ? [block.paragraph.text]
        : block.type === "table"
          ? block.table.rows.flat(2).map((paragraph) => paragraph.text)
          : []
    ),
    ...footers.map((paragraph) => paragraph.text),
  ]
    .filter(Boolean)
    .join("\n")

  return {
    blocks,
    headers,
    footers,
    editable: !unsupported && !protectedDocument,
    ...(protectedDocument
      ? {
          editLimitation: invalidSettings
            ? "This Word document has unreadable editing protection settings. It remains view-only; download the original file to inspect it."
            : writeProtected
              ? "This Word document has write protection. Ditto keeps it view-only and preserves its protection settings. You can still download the original file."
              : "This Word document enforces editing protection. Ditto keeps it view-only and preserves its protection settings. You can still download the original file.",
        }
      : unsupported
        ? {
            editLimitation: `This file contains ${unsupported[1]}. Ditto keeps it view-only so the original package is not damaged. You can still download it or ask Ditto for a document-aware edit.`,
          }
        : {}),
    warnings,
    plainText,
    expandedBytes: 0,
  }
}

export const validateDocxContainer = (bytes: Uint8Array) => {
  if (bytes.length > DOCX_MAX_COMPRESSED_BYTES) {
    throw new DocxValidationError(
      "This Word file is larger than the 25 MB limit."
    )
  }
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new DocxValidationError("This file is not a valid OOXML ZIP package.")
  }
  preflightDocxZip(bytes)
}

export const validateDocxArchive = (
  bytes: Uint8Array,
  rawEntries: Record<string, Uint8Array>
) => {
  const entryPairs = Object.entries(rawEntries)
  if (entryPairs.length > DOCX_MAX_ENTRIES) {
    throw new DocxValidationError(
      "This Word file contains too many package parts."
    )
  }
  const entries: Record<string, Uint8Array> = {}
  let expandedBytes = 0
  for (const [rawPath, value] of entryPairs) {
    if (isDirectoryEntry(rawPath, value.length)) {
      normalizeDirectoryPath(rawPath)
      continue
    }
    const path = normalizeEntryPath(rawPath)
    if (entries[path])
      throw new DocxValidationError(`Duplicate package part: ${path}`)
    if (value.length > DOCX_MAX_ENTRY_BYTES) {
      throw new DocxValidationError(
        `${path} is larger than the per-part limit.`
      )
    }
    if (
      /\.xml$|\.rels$/i.test(path) &&
      value.length > DOCX_MAX_XML_ENTRY_BYTES
    ) {
      throw new DocxValidationError(
        `${path} is too large to parse safely in the browser. Download it or use Edit with Ditto instead.`
      )
    }
    expandedBytes += value.length
    if (
      expandedBytes > DOCX_MAX_EXPANDED_BYTES ||
      (bytes.length > 0 && expandedBytes / bytes.length > DOCX_MAX_ZIP_RATIO)
    ) {
      throw new DocxValidationError(
        "This Word file expands beyond the safe ZIP limit."
      )
    }
    entries[path] = value
    if (/\.xml$|\.rels$/i.test(path)) decodeXmlText(value, path)
  }
  if (
    entries["word/vbaProject.bin"] ||
    Object.keys(entries).some(
      (path) =>
        /activex/i.test(path) ||
        (/embeddings/i.test(path) && !isAllowedEmbeddingPath(path))
    )
  ) {
    throw new DocxValidationError(
      "Macro-enabled and embedded executable Word content is not supported. Save a clean .docx file and try again."
    )
  }
  for (const [path, value] of Object.entries(entries)) {
    if (/^word\/embeddings\/[^/]+\.xlsx$/i.test(path)) {
      validateEmbeddedWorkbook(path, value)
    } else if (
      /^word\/embeddings\/[^/]+\.csv$/i.test(path) &&
      hasZipMagic(value)
    ) {
      throw new DocxValidationError(
        "Macro-enabled and embedded executable Word content is not supported. Save a clean .docx file and try again."
      )
    }
  }
  const contentTypes = entries["[Content_Types].xml"]
  const documentBytes = entries["word/document.xml"]
  if (!contentTypes || !documentBytes) {
    throw new DocxValidationError(
      "This package is missing required Word document parts."
    )
  }
  const contentTypesText = strFromU8(contentTypes)
  if (/macroEnabled|vbaProject/i.test(contentTypesText)) {
    throw new DocxValidationError(
      "Macro-enabled .docm files are not supported."
    )
  }
  if (!/wordprocessingml\.document\.main\+xml/i.test(contentTypesText)) {
    throw new DocxValidationError(
      "This package is not a standard .docx document."
    )
  }
  return { entries, expandedBytes }
}

const parseUnzippedDocx = (
  bytes: Uint8Array,
  rawEntries: Record<string, Uint8Array>
): DocxPackage => {
  const { entries, expandedBytes } = validateDocxArchive(bytes, rawEntries)
  for (const [path, value] of Object.entries(entries)) {
    // Optional settings are parsed conservatively by parseModel: malformed
    // protection metadata permits viewing, never editing. Other parts stay strict.
    if (path !== "word/settings.xml" && /\.xml$|\.rels$/i.test(path))
      decodeXml(value, path)
  }
  const documentBytes = entries["word/document.xml"]
  const document = decodeXml(documentBytes, "word/document.xml")
  const relationships = parseRelationships(entries)
  const numberingFormats = parseNumbering(entries)
  const model = parseModel(document, relationships, entries, numberingFormats)
  model.expandedBytes = expandedBytes
  return {
    entries,
    document,
    relationships,
    model,
  }
}

export function parseDocxPackage(bytes: Uint8Array): DocxPackage {
  validateDocxContainer(bytes)
  let rawEntries: Record<string, Uint8Array>
  try {
    rawEntries = unzipSync(bytes)
  } catch {
    throw new DocxValidationError(
      "This Word file is malformed or uses an unsupported ZIP format."
    )
  }
  return parseUnzippedDocx(bytes, rawEntries)
}

/** Uses fflate's worker-backed async inflater so large packages never inflate on chat's UI thread. */
export function parseDocxAsync(
  bytes: Uint8Array,
  signal?: AbortSignal
): Promise<DocxDocument> {
  validateDocxContainer(bytes)
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(
        new DOMException("The Word document load was cancelled.", "AbortError")
      )
      return
    }
    let settled = false
    let terminate: () => void = () => undefined
    const abort = () => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      terminate()
      reject(
        new DOMException("The Word document load was cancelled.", "AbortError")
      )
    }
    const timeout = setTimeout(() => {
      if (settled) return
      settled = true
      terminate()
      signal?.removeEventListener("abort", abort)
      reject(new DocxValidationError("Word document validation timed out."))
    }, DOCX_WORKER_TIMEOUT_MS)
    terminate = unzip(bytes, (error, rawEntries) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      signal?.removeEventListener("abort", abort)
      if (error) {
        reject(
          new DocxValidationError(
            "This Word file is malformed or uses an unsupported ZIP format."
          )
        )
        return
      }
      try {
        resolve(parseUnzippedDocx(bytes, rawEntries).model)
      } catch (cause) {
        reject(cause)
      }
    })
    signal?.addEventListener("abort", abort, { once: true })
  })
}

/** Shared async upload gate for chat and artifact-assistant file surfaces. */
export async function validateDocxFileAsync(
  file: File,
  signal?: AbortSignal
): Promise<void> {
  const filenameError = validateDocxFilename(file)
  if (filenameError) throw new DocxValidationError(filenameError)
  const mime = (file.type || "").trim().toLowerCase().split(";")[0]?.trim()
  if (
    !file.name.toLowerCase().endsWith(".docx") &&
    mime !== DOCX_CONTENT_TYPE
  ) {
    return
  }
  await parseDocxAsync(new Uint8Array(await file.arrayBuffer()), signal)
}

export const parseDocx = (bytes: Uint8Array) => parseDocxPackage(bytes).model

export type DocxParagraphEdit = { paragraphId: string; text: string }

export function editDocxParagraphs(
  bytes: Uint8Array,
  edits: DocxParagraphEdit[]
): Uint8Array {
  const pkg = parseDocxPackage(bytes)
  if (!pkg.model.editable) {
    throw new DocxValidationError(
      pkg.model.editLimitation ?? "This document is view-only."
    )
  }
  const editableParagraphIds = new Set(
    pkg.model.blocks.flatMap((block) =>
      block.type === "paragraph" && block.paragraph.editable
        ? [block.paragraph.id]
        : []
    )
  )
  const byIndex = new Map<number, string>()
  for (const edit of edits) {
    const match = /^p-(\d+)$/.exec(edit.paragraphId)
    if (!match)
      throw new DocxValidationError("An edit referenced an unknown paragraph.")
    if (!editableParagraphIds.has(edit.paragraphId)) {
      throw new DocxValidationError(
        "That paragraph contains formatting or embedded content outside the safe editor subset."
      )
    }
    if (edit.text.length > 100_000) {
      throw new DocxValidationError("A paragraph edit is too large.")
    }
    byIndex.set(Number(match[1]), edit.text)
  }
  const paragraphs = elements(pkg.document, "body")[0]
    ? elements(elements(pkg.document, "body")[0], "p")
    : []
  for (const [index, nextText] of byIndex) {
    const paragraph = paragraphs[index]
    if (!paragraph)
      throw new DocxValidationError(
        "The document changed before this edit was applied."
      )
    const texts = elements(paragraph, "t")
    if (texts.length === 0) {
      const run = pkg.document.createElementNS(
        "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
        "w:r"
      )
      const text = pkg.document.createElementNS(
        "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
        "w:t"
      )
      text.setAttribute("xml:space", "preserve")
      text.textContent = nextText
      run.append(text)
      paragraph.append(run)
    } else {
      texts[0].setAttribute("xml:space", "preserve")
      texts[0].textContent = nextText
      for (const text of texts.slice(1)) text.textContent = ""
    }
  }
  const nextEntries = { ...pkg.entries }
  nextEntries["word/document.xml"] = strToU8(
    new XMLSerializer().serializeToString(pkg.document)
  )
  return zipSync(nextEntries, { level: 6 })
}

export const uint8ToBase64 = (bytes: Uint8Array) => {
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

export const validateDocxFilename = (file: Pick<File, "name" | "type">) => {
  const name = file.name.toLowerCase()
  if (name.endsWith(".docm")) {
    return "Macro-enabled .docm files are not supported. Save a clean .docx copy first."
  }
  if (name.endsWith(".doc")) {
    return "Legacy .doc files are not supported. Save the document as .docx first."
  }
  if (!name.endsWith(".docx")) return null
  return ""
}

type DocxSession = {
  revision: number
  plainText: string
  paragraphs: Array<{ id: string; text: string }>
}
const sessions = new Map<string, DocxSession>()
export const registerDocxSession = (
  artifactId: string,
  session: DocxSession
) => {
  sessions.set(artifactId, session)
  return () => {
    if (sessions.get(artifactId) === session) sessions.delete(artifactId)
  }
}
export const getDocxSession = (artifactId: string) => sessions.get(artifactId)
