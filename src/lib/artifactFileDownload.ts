import { fetchAgentArtifactContent } from "@/api/agentArtifacts"
import { downloadBlob } from "@/lib/artifactDownloads"

/** The fields `downloadArtifactFile` needs; a full `AgentArtifact` satisfies it. */
export type ArtifactFileDownloadSource = {
  id: string
  agentId: string
  path?: string
  title?: string
  fileType?: string
  contentType?: string
  originalFilename?: string
  downloadURL?: string
  fileURL?: string
  previewURL?: string
}

export type ArtifactFileDownloadMethod = "api" | "remote" | "opened"

export type ArtifactFileDownloadResult = {
  method: ArtifactFileDownloadMethod
  filename: string
}

export type ArtifactFileDownloadDeps = {
  fetchContent: typeof fetchAgentArtifactContent
  fetchRemote: (url: string) => Promise<Response>
  save: (blob: Blob, filename: string) => void
  open: (url: string) => unknown
}

const extensionByFileType: Record<string, string> = {
  markdown: "md",
  html: "html",
  csv: "csv",
  pdf: "pdf",
  docx: "docx",
  bookmark: "json",
  jpeg: "jpg",
}

const extensionByContentType: Record<string, string> = {
  "text/markdown": "md",
  "text/html": "html",
  "text/csv": "csv",
  "application/pdf": "pdf",
  "application/json": "json",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "audio/flac": "flac",
  "audio/mp4": "m4a",
  "audio/webm": "webm",
}

const hasExtension = (value: string) => /\.[a-z0-9]{1,8}$/i.test(value)

// Path separators, Windows-reserved punctuation and ASCII control characters
// (built from escapes so no control byte lives in this source file).
const unsafeFilenameCharacters = new RegExp(
  String.raw`[\\/:*?"<>|\u0000-\u001f]+`,
  "g"
)

const sanitizeFilename = (value: string) =>
  value
    .replace(unsafeFilenameCharacters, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\-\s]+|[.\-\s]+$/g, "")
    .slice(0, 140)

/**
 * The name a browser should save an artifact under: the uploaded filename,
 * else the last path segment, else the title — with an extension implied by
 * the file/content type when the name has none.
 */
export const artifactFileDownloadName = (
  artifact: Pick<
    ArtifactFileDownloadSource,
    "path" | "title" | "fileType" | "contentType" | "originalFilename"
  >
) => {
  const candidates = [
    artifact.originalFilename,
    artifact.path?.split("/").pop(),
    artifact.title,
  ]
  let name = ""
  for (const candidate of candidates) {
    const cleaned = sanitizeFilename(candidate ?? "")
    if (cleaned) {
      name = cleaned
      break
    }
  }
  if (!name) name = "artifact"
  if (hasExtension(name)) return name
  const fileType = (artifact.fileType ?? "").trim().toLowerCase()
  const contentType = (artifact.contentType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase()
  const extension =
    extensionByFileType[fileType] ??
    extensionByContentType[contentType] ??
    (/^[a-z0-9]{1,5}$/.test(fileType) && fileType !== "unknown" ? fileType : "")
  return extension ? `${name}.${extension}` : name
}

const filenameFromDisposition = (response: Response) => {
  const header = response.headers.get("content-disposition") ?? ""
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header)
  if (!match) return ""
  try {
    return sanitizeFilename(decodeURIComponent(match[1]))
  } catch {
    return sanitizeFilename(match[1])
  }
}

const remoteURL = (artifact: ArtifactFileDownloadSource) =>
  artifact.downloadURL || artifact.fileURL || artifact.previewURL || ""

const defaultDeps = (): ArtifactFileDownloadDeps => ({
  fetchContent: fetchAgentArtifactContent,
  fetchRemote: (url) => fetch(url, { mode: "cors", credentials: "omit" }),
  save: downloadBlob,
  open: (url) => window.open(url, "_blank", "noopener,noreferrer"),
})

/**
 * Saves an artifact's bytes to the user's device.
 *
 * Order of attempts, each falling through on failure:
 * 1. the authenticated artifact content API (`?download=1`) — works for every
 *    artifact kind and does not depend on the presigned storage URL, which
 *    expires 24h after it was last presigned;
 * 2. fetching the presigned URL directly and saving the blob (older backends
 *    without the generalized content route);
 * 3. opening the presigned URL in a new tab, the pre-#2703 behaviour, so the
 *    user at least reaches the file when the page cannot read it.
 *
 * Resolves with the method that worked; rejects only when nothing did.
 */
export async function downloadArtifactFile(
  artifact: ArtifactFileDownloadSource,
  options: { kg?: string } = {},
  deps: Partial<ArtifactFileDownloadDeps> = {}
): Promise<ArtifactFileDownloadResult> {
  const io = { ...defaultDeps(), ...deps }
  const fallbackName = artifactFileDownloadName(artifact)
  const errors: unknown[] = []

  try {
    const response = await io.fetchContent(
      artifact.agentId || "main",
      artifact.id,
      { kg: options.kg, download: true }
    )
    const blob = await response.blob()
    const filename = filenameFromDisposition(response) || fallbackName
    io.save(blob, filename)
    return { method: "api", filename }
  } catch (error) {
    errors.push(error)
  }

  const url = remoteURL(artifact)
  if (!url) {
    throw errors[0] instanceof Error
      ? errors[0]
      : new Error("Artifact has no downloadable content")
  }

  try {
    const response = await io.fetchRemote(url)
    if (!response.ok) {
      throw new Error(`Storage request failed with ${response.status}`)
    }
    const blob = await response.blob()
    io.save(blob, fallbackName)
    return { method: "remote", filename: fallbackName }
  } catch (error) {
    errors.push(error)
  }

  io.open(url)
  return { method: "opened", filename: fallbackName }
}
