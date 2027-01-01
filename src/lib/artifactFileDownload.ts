import { fetchAgentArtifactContent } from "@/api/agentArtifacts"
import { downloadBlob, normalizeFilename } from "@/lib/artifactDownloads"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { dittoAPIRequestURL, isDittoAPIURL } from "@/lib/pdfPreview"
import { isDesktopApp } from "@/lib/platform"
import { TEXT_FILE_EXTENSIONS } from "@/lib/textFileTypes"
import { extensionForMimeType } from "@/lib/utils"
import { mayBeWorkbookRecord } from "@/lib/workbookArtifact"

/** The fields `downloadArtifactFile` needs; a full `AgentArtifact` satisfies it. */
export type ArtifactFileDownloadSource = {
  id: string
  agentId: string
  path?: string
  title?: string
  fileType?: string
  contentType?: string
  originalFilename?: string
  metadata?: Record<string, unknown>
}

export type ArtifactFileDownloadDeps = {
  readWorkbook: typeof import("@/components/workbook/workbookFile").readWorkbookFile
  fetchContent: typeof fetchAgentArtifactContent
  save: (blob: Blob, filename: string) => void
}

// File types whose conventional extension differs from the fileType token.
// Every other simple token (png, pdf, wav, ...) is its own extension.
const extensionAliases: Record<string, string> = {
  markdown: "md",
  jpeg: "jpg",
  bookmark: "json",
}

// Synthetic fileType tokens the Hippius browser assigns to extensionless
// objects; they describe a kind, not a suffix.
const kindTokens = new Set([
  "unknown",
  "file",
  "image",
  "audio",
  "video",
  "text",
])

const hasExtension = (value: string): boolean => /\.[a-z0-9]{1,8}$/i.test(value)

const extensionForArtifact = (
  artifact: Pick<ArtifactFileDownloadSource, "fileType" | "contentType">
): string => {
  const fileType = (artifact.fileType ?? "").trim().toLowerCase()
  if (extensionAliases[fileType]) return extensionAliases[fileType]
  if (/^[a-z0-9]{1,5}$/.test(fileType) && !kindTokens.has(fileType)) {
    return fileType
  }
  return extensionForMimeType(artifact.contentType ?? "") ?? ""
}

// Plain-text files become editable documents when they are uploaded, and a
// document's path must end in its own type: "notes.txt" is stored as
// "notes.txt.md". CSV and HTML are left out, because ".csv.md" and ".html.md"
// are documents that wrap that content rather than the file itself.
const unwrappedExtensions = new Set(["csv", "htm", "html", "md"])
const importedExtensions = [...TEXT_FILE_EXTENSIONS, "srt", "vtt"].filter(
  (extension) => !unwrappedExtensions.has(extension)
)
const importedTextName = new RegExp(
  `^(.+(\\.(?:${importedExtensions.join("|")})))\\.md$`,
  "i"
)

// Imported files that read as prose and open in the document editor.
const proseExtensions = new Set([".markdown", ".txt"])

/** The extension an imported text file had (".txt"), or "" for other names. */
export const importedTextExtension = (storedName: string): string =>
  importedTextName.exec(storedName)?.[2] ?? ""

/**
 * True for an imported file whose line breaks and indentation carry meaning,
 * such as "data.json.md": a rich-text editor would run its lines together and
 * rewrite it on save. ".txt" and ".markdown" files stay documents. A file that Ditto
 * stored as one fenced code block already reads as code there.
 */
export const isImportedCodeFile = (
  storedName: string,
  content: string
): boolean => {
  const extension = importedTextExtension(storedName).toLowerCase()
  return (
    !!extension &&
    !proseExtensions.has(extension) &&
    !content.trimStart().startsWith("```")
  )
}

// A new document's path carries a random ID, so that two of them don't collide
// ("Untitled document 5641c4ac-….md"). It isn't part of the name people see.
const generatedPathID =
  / (?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{32})(?= |\.|$)/i

/**
 * The name a browser should save an artifact under: the uploaded filename,
 * else the last path segment (without the suffix an imported text file is
 * stored with, or a new document's random ID), else the title — with the
 * extension implied by the file/content type when the name has none. Empty when the artifact
 * carries no usable name at all, so callers can fall back to the server's.
 */
export const artifactFileDownloadName = (
  artifact: Pick<
    ArtifactFileDownloadSource,
    "path" | "title" | "fileType" | "contentType" | "originalFilename"
  >
): string => {
  const candidates = [
    artifact.originalFilename,
    artifact.path
      ?.split("/")
      .pop()
      ?.replace(importedTextName, "$1")
      .replace(generatedPathID, ""),
    artifact.title,
  ]
  let name = ""
  for (const candidate of candidates) {
    const cleaned = normalizeFilename(candidate ?? "", "")
    if (cleaned) {
      name = cleaned
      break
    }
  }
  if (!name) return ""
  if (hasExtension(name)) return name
  const extension = extensionForArtifact(artifact)
  return extension ? `${name}.${extension}` : name
}

/** The `filename` (or RFC 5987 `filename*`) parameter of a Content-Disposition header. */
export const filenameFromDisposition = (header: string): string => {
  const encoded = /filename\*=(?:utf-8|UTF-8)''([^;]+)/.exec(header)
  if (encoded) {
    try {
      return normalizeFilename(decodeURIComponent(encoded[1].trim()), "")
    } catch {
      // Fall through to the plain parameter.
    }
  }
  const quoted = /filename="((?:[^"\\]|\\.)*)"/.exec(header)
  if (quoted) return normalizeFilename(quoted[1].replace(/\\(.)/g, "$1"), "")
  const bare = /filename=([^;\s]+)/.exec(header)
  return bare ? normalizeFilename(bare[1], "") : ""
}

const defaultDeps = (): ArtifactFileDownloadDeps => ({
  // Loaded only for a spreadsheet: it brings the whole Excel library.
  readWorkbook: async (artifact, kg) =>
    (await import("@/components/workbook/workbookFile")).readWorkbookFile(
      artifact,
      kg
    ),
  fetchContent: fetchAgentArtifactContent,
  save: downloadBlob,
})

/**
 * Saves an artifact's bytes to the user's device through the authenticated
 * content API (`?download=1`). The API serves every artifact kind and does not
 * depend on the presigned storage URL persisted on the row, which expires 24h
 * after it was last presigned — the failure users hit before backend#2703.
 *
 * There is deliberately no fallback to that presigned URL: a frontend only
 * ships after the backend it needs is live, so a failure here is a real error
 * (expired session, gated feature, object missing from storage) that the
 * caller should show rather than paper over with a new tab. Rejects with the
 * API error; resolves with the filename the file was saved under.
 */
export async function downloadArtifactFile(
  artifact: ArtifactFileDownloadSource,
  options: { kg?: string } = {},
  deps: Partial<ArtifactFileDownloadDeps> = {}
): Promise<string> {
  const io = { ...defaultDeps(), ...deps }
  if (mayBeWorkbookRecord(artifact)) {
    const workbook = await io.readWorkbook(artifact, options.kg)
    if (workbook) {
      const name = normalizeFilename(workbook.filename, "Untitled.xlsx")
      io.save(workbook.blob, name)
      return name
    }
  }
  const response = await io.fetchContent(
    artifact.agentId || "main",
    artifact.id,
    { kg: options.kg, download: true }
  )
  const blob = await response.blob()
  // The client name keeps Unicode titles intact; the API's ASCII-only header
  // name is the fallback for rows that carry no name at all.
  const filename =
    artifactFileDownloadName(artifact) ||
    filenameFromDisposition(
      response.headers.get("content-disposition") ?? ""
    ) ||
    "artifact"
  io.save(blob, filename)
  return filename
}

export class RemoteFileHTTPError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`Media request failed with ${status}`)
    this.name = "RemoteFileHTTPError"
    this.status = status
  }
}

export const isExpiredStorageDownloadError = (error: unknown): boolean =>
  error instanceof RemoteFileHTTPError &&
  (error.status === 401 || error.status === 403 || error.status === 410)

/**
 * Saves a media URL the page can read (a presigned storage URL with CORS, an
 * API-origin URL, a `data:` or `blob:` URL) as a file. Used by viewers that
 * only know a URL, not an artifact. Rejects when the bytes cannot be read.
 */
export async function saveRemoteFile(
  url: string,
  filename: string,
  deps: { save?: (blob: Blob, filename: string) => void } = {}
): Promise<void> {
  const save = deps.save ?? downloadBlob
  const downloadName = normalizeFilename(filename, "") || "file"
  // Electron can display inline images through img-src. Decode their bytes
  // locally to save them under the existing connect-src policy.
  const inlineImage = isDesktopApp()
    ? /^data:(image\/[\w.+-]+);base64,/i.exec(url)
    : null
  if (inlineImage) {
    const [prefix, type] = inlineImage
    const payload = decodeURIComponent(url.slice(prefix.length))
    const bytes = Uint8Array.from(atob(payload), (char) => char.charCodeAt(0))
    save(new Blob([bytes], { type }), downloadName)
    return
  }

  const response = isDittoAPIURL(url)
    ? await fetchWithDittoHeaders(dittoAPIRequestURL(url))
    : await fetch(url, { mode: "cors", credentials: "omit" })
  if (!response.ok) {
    throw new RemoteFileHTTPError(response.status)
  }
  save(await response.blob(), downloadName)
}
