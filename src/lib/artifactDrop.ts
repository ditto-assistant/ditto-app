export interface DroppedArtifactFile {
  file: File
  path: string
}

interface FileEntryLike {
  isFile: true
  isDirectory: false
  name: string
  file: (
    success: (file: File) => void,
    error?: (cause: DOMException) => void
  ) => void
}

interface DirectoryReaderLike {
  readEntries: (
    success: (entries: EntryLike[]) => void,
    error?: (cause: DOMException) => void
  ) => void
}

interface DirectoryEntryLike {
  isFile: false
  isDirectory: true
  name: string
  createReader: () => DirectoryReaderLike
}

type EntryLike = FileEntryLike | DirectoryEntryLike

const normalizePath = (value: string) =>
  value
    .replaceAll("\\", "/")
    .split("/")
    .filter((segment) => segment && segment !== "." && segment !== "..")
    .join("/")

const readFileEntry = (entry: FileEntryLike) =>
  new Promise<File>((resolve, reject) => entry.file(resolve, reject))

const readDirectoryEntries = async (entry: DirectoryEntryLike) => {
  const reader = entry.createReader()
  const entries: EntryLike[] = []
  // Chromium returns directory contents in batches (usually 100). Keep reading
  // until an empty batch so large folders are never silently truncated.
  for (;;) {
    const batch = await new Promise<EntryLike[]>((resolve, reject) =>
      reader.readEntries(resolve, reject)
    )
    if (batch.length === 0) return entries
    entries.push(...batch)
  }
}

const walkEntry = async (
  entry: EntryLike,
  parentPath: string
): Promise<DroppedArtifactFile[]> => {
  const path = normalizePath(
    parentPath ? `${parentPath}/${entry.name}` : entry.name
  )
  if (entry.isFile) {
    return [{ file: await readFileEntry(entry), path }]
  }
  const children = await readDirectoryEntries(entry)
  const nested = await Promise.all(
    children.map((child) => walkEntry(child, path))
  )
  return nested.flat()
}

/** Resolve browser file/folder drops while preserving directory-relative paths. */
export async function collectDroppedArtifactFiles(
  transfer: Pick<DataTransfer, "items" | "files">
): Promise<DroppedArtifactFile[]> {
  const items = Array.from(transfer.items ?? [])
  const entries = items
    .filter((item) => item.kind === "file")
    .map(
      (item) =>
        (
          item as unknown as {
            webkitGetAsEntry?: () => EntryLike | null
          }
        ).webkitGetAsEntry?.() ?? null
    )
    .filter((entry): entry is EntryLike => entry !== null)

  if (entries.length > 0) {
    return (await Promise.all(entries.map((entry) => walkEntry(entry, ""))))
      .flat()
      .filter((item) => item.path)
  }

  return Array.from(transfer.files ?? [])
    .map((file) => ({
      file,
      path: normalizePath(
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
          file.name
      ),
    }))
    .filter((item) => item.path)
}

export const artifactFileType = (file: File, artifactPath: string) => {
  const extension = artifactPath.split(".").at(-1)?.toLowerCase() ?? ""
  const aliases: Record<string, string> = {
    jpg: "jpeg",
    jpeg: "jpeg",
    md: "markdown",
    markdown: "markdown",
    htm: "html",
    html: "html",
    csv: "csv",
    pdf: "pdf",
    docx: "docx",
    png: "png",
    webp: "webp",
    gif: "gif",
    wav: "wav",
    mp3: "mp3",
    mp4: "mp4",
    m4a: "m4a",
    flac: "flac",
    ogg: "ogg",
    aac: "aac",
    webm: "webm",
    txt: "txt",
    json: "json",
    tex: "tex",
    doc: "doc",
    ppt: "ppt",
    pptx: "pptx",
    xls: "xls",
    xlsx: "xlsx",
    zip: "zip",
  }
  if (aliases[extension]) return aliases[extension]
  if (file.type.startsWith("image/")) return file.type.slice("image/".length)
  if (file.type.startsWith("audio/")) return file.type.slice("audio/".length)
  return "unknown"
}

export const fileToBase64 = (file: File, signal?: AbortSignal) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => reader.abort()
    const cleanup = () => signal?.removeEventListener("abort", abort)
    signal?.addEventListener("abort", abort, { once: true })
    reader.onerror = () => {
      cleanup()
      reject(reader.error ?? new Error("File read failed"))
    }
    reader.onabort = () => {
      cleanup()
      reject(new DOMException("Upload cancelled", "AbortError"))
    }
    reader.onload = () => {
      cleanup()
      const result = String(reader.result ?? "")
      resolve(result.slice(result.indexOf(",") + 1))
    }
    reader.readAsDataURL(file)
  })
