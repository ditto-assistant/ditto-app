import {
  type AgentArtifact,
  fetchAgentArtifactContent,
  readAgentArtifact,
} from "@/api/agentArtifacts"
import { downloadBlob } from "@/lib/artifactDownloads"
import { isDocxArtifact } from "@/lib/artifactTypes"

/**
 * Dependency-free ZIP writer + helpers for exporting an entire code/app project
 * (all of its artifacts) as a single .zip the user can continue locally.
 *
 * Files are stored without compression (STORE method). Project artifacts are
 * small text/code files plus the occasional image, so the simplicity and
 * zero-dependency footprint is worth more than the bytes compression would save.
 */

// --- CRC32 ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i += 1) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ data[i]) & 0xff]
  }
  return (crc ^ 0xffffffff) >>> 0
}

// --- ZIP archive builder ---

export interface ZipEntry {
  name: string
  data: Uint8Array
}

const textEncoder = new TextEncoder()

const writeUint16 = (view: DataView, offset: number, value: number) =>
  view.setUint16(offset, value & 0xffff, true)

const writeUint32 = (view: DataView, offset: number, value: number) =>
  view.setUint32(offset, value >>> 0, true)

/**
 * Build a ZIP archive (STORE method) from the given entries.
 * Entry names use forward slashes and may include folders (e.g. "app/index.html").
 */
export function createZip(entries: ZipEntry[]): Uint8Array {
  const LOCAL_HEADER_SIZE = 30
  const CENTRAL_HEADER_SIZE = 46
  const EOCD_SIZE = 22

  const prepared = entries.map((entry) => {
    const nameBytes = textEncoder.encode(entry.name.replace(/\\/g, "/"))
    return {
      nameBytes,
      data: entry.data,
      crc: crc32(entry.data),
    }
  })

  let localPartSize = 0
  let centralPartSize = 0
  for (const entry of prepared) {
    localPartSize +=
      LOCAL_HEADER_SIZE + entry.nameBytes.length + entry.data.length
    centralPartSize += CENTRAL_HEADER_SIZE + entry.nameBytes.length
  }

  const total = localPartSize + centralPartSize + EOCD_SIZE
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)

  // UTF-8 filename flag (bit 11) so non-ASCII paths decode correctly.
  const GENERAL_FLAGS = 0x0800

  const offsets: number[] = []
  let cursor = 0

  // Local file headers + data
  for (const entry of prepared) {
    offsets.push(cursor)
    writeUint32(view, cursor, 0x04034b50)
    writeUint16(view, cursor + 4, 20) // version needed
    writeUint16(view, cursor + 6, GENERAL_FLAGS)
    writeUint16(view, cursor + 8, 0) // compression: store
    writeUint16(view, cursor + 10, 0) // mod time (fixed for determinism)
    writeUint16(view, cursor + 12, 0) // mod date
    writeUint32(view, cursor + 14, entry.crc)
    writeUint32(view, cursor + 18, entry.data.length) // compressed size
    writeUint32(view, cursor + 22, entry.data.length) // uncompressed size
    writeUint16(view, cursor + 26, entry.nameBytes.length)
    writeUint16(view, cursor + 28, 0) // extra length
    cursor += LOCAL_HEADER_SIZE
    out.set(entry.nameBytes, cursor)
    cursor += entry.nameBytes.length
    out.set(entry.data, cursor)
    cursor += entry.data.length
  }

  // Central directory
  const centralStart = cursor
  prepared.forEach((entry, index) => {
    writeUint32(view, cursor, 0x02014b50)
    writeUint16(view, cursor + 4, 20) // version made by
    writeUint16(view, cursor + 6, 20) // version needed
    writeUint16(view, cursor + 8, GENERAL_FLAGS)
    writeUint16(view, cursor + 10, 0) // compression: store
    writeUint16(view, cursor + 12, 0) // mod time
    writeUint16(view, cursor + 14, 0) // mod date
    writeUint32(view, cursor + 16, entry.crc)
    writeUint32(view, cursor + 20, entry.data.length)
    writeUint32(view, cursor + 24, entry.data.length)
    writeUint16(view, cursor + 28, entry.nameBytes.length)
    writeUint16(view, cursor + 30, 0) // extra length
    writeUint16(view, cursor + 32, 0) // comment length
    writeUint16(view, cursor + 34, 0) // disk number start
    writeUint16(view, cursor + 36, 0) // internal attrs
    writeUint32(view, cursor + 38, 0) // external attrs
    writeUint32(view, cursor + 42, offsets[index]) // local header offset
    cursor += CENTRAL_HEADER_SIZE
    out.set(entry.nameBytes, cursor)
    cursor += entry.nameBytes.length
  })

  // End of central directory record
  writeUint32(view, cursor, 0x06054b50)
  writeUint16(view, cursor + 4, 0) // disk number
  writeUint16(view, cursor + 6, 0) // disk with central directory
  writeUint16(view, cursor + 8, prepared.length)
  writeUint16(view, cursor + 10, prepared.length)
  writeUint32(view, cursor + 12, centralPartSize)
  writeUint32(view, cursor + 16, centralStart)
  writeUint16(view, cursor + 20, 0) // comment length

  return out
}

// --- Project-file helpers ---

/**
 * Code/app project files are stored with a trailing `.md` wrapper on a double
 * extension (e.g. `app/index.html.md`, `app/main.py.md`). Strip that wrapper to
 * recover the real filename. Genuine single-extension markdown docs (`notes.md`)
 * are left untouched.
 */
export const stripProjectFileWrapper = (name: string): string =>
  /\.\w+\.md$/i.test(name) ? name.replace(/\.md$/i, "") : name

/** True when an artifact is a `.md`-wrapped code file (double extension + non-markdown content type). */
const isWrappedCodeFile = (artifact: AgentArtifact): boolean =>
  artifact.contentType.toLowerCase() !== "text/markdown" &&
  /\.\w+\.md$/i.test(artifact.path)

/**
 * Wrapped code files store their contents inside a single fenced code block.
 * When the whole document is one fence, return the inner contents; otherwise
 * return the original text unchanged.
 */
export const unwrapFencedContent = (content: string): string => {
  const match = content.match(/^```[\w-]*\s*\r?\n([\s\S]*?)\r?\n?```\s*$/)
  return match ? match[1] : content
}

const BINARY_CONTENT_TYPE = /^(image|audio|video|font)\//i
export const isBinaryContentType = (contentType: string): boolean =>
  BINARY_CONTENT_TYPE.test(contentType) ||
  contentType === "application/pdf" ||
  contentType === "application/octet-stream" ||
  contentType === "application/zip" ||
  contentType ===
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

const fetchBinaryArtifact = async (
  artifact: AgentArtifact,
  agentId: string,
  kg?: string
): Promise<Uint8Array | null> => {
  try {
    const response = await fetchAgentArtifactContent(agentId, artifact.id, {
      kg,
      download: true,
    })
    if (!response.ok) return null
    return new Uint8Array(await response.arrayBuffer())
  } catch {
    return null
  }
}

/** Resolve the raw bytes for a single project artifact. */
export const resolveArtifactBytes = async (
  artifact: AgentArtifact,
  agentId: string,
  kg?: string
): Promise<Uint8Array> => {
  if (isBinaryContentType(artifact.contentType) || isDocxArtifact(artifact)) {
    const bytes = await fetchBinaryArtifact(artifact, agentId, kg)
    if (bytes) return bytes
    throw new Error(`Could not fetch binary artifact: ${artifact.path}`)
  }
  // Text / code: read authoritative full content, then unwrap the fence wrapper.
  const result = await readAgentArtifact(agentId, artifact.id, kg)
  const content = isWrappedCodeFile(artifact)
    ? unwrapFencedContent(result.content)
    : result.content
  return textEncoder.encode(content)
}

const sanitizeZipEntryPath = (name: string): string => {
  const normalized = stripProjectFileWrapper(name)
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")

  if (
    !normalized ||
    /^[A-Za-z]:\//.test(normalized) ||
    normalized.split("/").some((segment) => segment === "..")
  ) {
    throw new Error(`Unsafe project file path: ${name}`)
  }

  return normalized
}

const sanitizeZipFilename = (name: string): string =>
  name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 120) || "project"

const normalizeAgentId = (agentId?: string | null): string =>
  agentId?.trim() || "main"

export interface DownloadProjectAsZipInput {
  projectName: string
  projectDir: string
  /** All artifacts whose path begins with `${projectDir}/`. */
  artifacts: AgentArtifact[]
  /**
   * The active knowledge graph ("" / omitted = main). Threaded into each
   * artifact read so a subscribed/shared graph's files resolve against the
   * OWNER's scope (read-only) rather than the viewer's main workspace.
   */
  kg?: string
}

export interface DownloadProjectAsZipResult {
  fileCount: number
  skipped: number
}

/**
 * Fetch every file in a project, package them into a ZIP preserving the folder
 * structure (and real filenames), and trigger a browser download.
 */
export const downloadProjectAsZip = async (
  input: DownloadProjectAsZipInput
): Promise<DownloadProjectAsZipResult> => {
  const { projectDir, artifacts, kg } = input
  if (artifacts.length === 0) {
    throw new Error("This project has no files to download.")
  }

  let skipped = 0
  const entries = await Promise.all(
    artifacts.map(async (artifact): Promise<ZipEntry | null> => {
      try {
        const data = await resolveArtifactBytes(
          artifact,
          normalizeAgentId(artifact.agentId),
          kg
        )
        return { name: sanitizeZipEntryPath(artifact.path), data }
      } catch (error) {
        console.error(`Failed to read project file ${artifact.path}:`, error)
        skipped += 1
        return null
      }
    })
  )

  const usable = entries.filter((entry): entry is ZipEntry => entry !== null)
  if (usable.length === 0) {
    throw new Error("Could not read any of this project's files.")
  }

  const zip = createZip(usable)
  // Copy into a fresh ArrayBuffer so the Blob gets a tight, correctly typed buffer.
  const blob = new Blob([zip.slice()], { type: "application/zip" })
  downloadBlob(blob, `${sanitizeZipFilename(projectDir)}.zip`)

  return { fileCount: usable.length, skipped }
}
