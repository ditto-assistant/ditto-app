import { zip, type Zippable } from "fflate"

/**
 * Client-side folder zipping for Memory Passport imports.
 *
 * Obsidian vaults and Joplin "Markdown + Front Matter" exports are *folders* of
 * notes, but the passport import endpoint takes a single multipart file. Rather
 * than add a multi-file upload API, the browser zips the picked folder here and
 * uploads the resulting ZIP through the existing single-file path — the backend
 * adapters already unzip.
 *
 * File reads are async, but fflate's callback `zip()` deflates on the main
 * thread, so very large vaults are guarded by a size cap before zipping.
 */

export interface ZipProgress {
  /** Files read into memory so far. */
  filesRead: number
  /** Total files being zipped. */
  totalFiles: number
}

/** Extensions worth including from a notes folder. Everything else (images,
 * app config, attachments) is skipped so the upload stays small and the
 * server-side note parsers don't waste time on binaries. */
export const NOTE_EXTENSIONS = [
  ".md",
  ".markdown",
  ".mdx",
  ".txt",
  ".text",
] as const

/** Returns the file's path relative to the picked folder, falling back to its
 * name. `webkitRelativePath` is populated for folder-input and drag-dropped
 * directory selections. */
function relativePath(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string })
    .webkitRelativePath
  return rel && rel.length > 0 ? rel : file.name
}

/** Extensions worth including from a folder of agent session transcripts
 * (Claude Code writes one `.jsonl` per session). */
export const TRANSCRIPT_EXTENSIONS = [".jsonl"] as const

export interface FolderFilter {
  /** Extensions to keep. Everything else in the folder is skipped. */
  extensions: readonly string[]
  /**
   * Whether to keep files under dot-directories.
   *
   * Note vaults want these skipped — `.obsidian/`, `.git/`, and `.trash/` are
   * app state, not content. But agent transcripts live in a dot-directory by
   * design (`~/.claude/projects/…`), so skipping them there would silently
   * discard the entire selection.
   */
  allowHidden?: boolean
}

function hasExtension(name: string, extensions: readonly string[]): boolean {
  const lower = name.toLowerCase()
  return extensions.some((ext) => lower.endsWith(ext))
}

/**
 * Filters a folder selection down to the files a vendor's adapter can read,
 * preserving nesting — `webkitRelativePath` keeps the full relative path, so a
 * pick of `~/.claude/projects` yields every session across every project folder
 * and the zip mirrors that structure.
 */
export function filterFolderFiles(
  files: File[],
  filter: FolderFilter
): File[] {
  return files.filter((f) => {
    const path = relativePath(f)
    if (!filter.allowHidden && path.split("/").some((s) => s.startsWith(".")))
      return false
    // A macOS resource fork (`._name`) shadows a real file's extension; drop it
    // regardless, or a Finder-made selection doubles every entry.
    if (path.split("/").some((s) => s.startsWith("._"))) return false
    return hasExtension(path, filter.extensions)
  })
}

/** Filters a folder selection down to note files, skipping hidden paths
 * (`.obsidian/`, `.git/`, `.trash/`) and non-note files. */
export function filterNoteFiles(files: File[]): File[] {
  return filterFolderFiles(files, { extensions: NOTE_EXTENSIONS })
}

/**
 * Zips the given files into a single ZIP File, preserving folder structure via
 * each file's relative path. Reports progress as files are read.
 */
export async function zipFilesToFile(
  files: File[],
  outName: string,
  onProgress?: (progress: ZipProgress) => void
): Promise<File> {
  const dict: Zippable = {}
  let filesRead = 0
  for (const file of files) {
    const path = relativePath(file)
    if (dict[path]) {
      throw new Error(`Duplicate file path detected: ${path}`)
    }
    dict[path] = new Uint8Array(await file.arrayBuffer())
    filesRead++
    onProgress?.({ filesRead, totalFiles: files.length })
  }
  const zipped = await new Promise<Uint8Array>((resolve, reject) => {
    // level 6: a good balance of ratio and speed for text notes. Note the
    // callback form of zip() deflates on the main thread (only zipAsync/worker
    // APIs offload), so callers cap total input size before zipping.
    zip(dict, { level: 6 }, (err, data) => {
      if (err) reject(err)
      else resolve(data)
    })
  })
  // .slice() copies into a fresh ArrayBuffer-backed view so the value satisfies
  // BlobPart (fflate types its output as Uint8Array<ArrayBufferLike>); mirrors
  // the same handling in projectZip.ts.
  return new File([zipped.slice()], outName, { type: "application/zip" })
}

/**
 * Collects all files from a drag-and-drop DataTransfer, recursing into dropped
 * directories. MUST be called synchronously from the drop handler so the
 * `webkitGetAsEntry()` calls run before the DataTransfer is invalidated (the
 * returned FileSystemEntry objects stay valid for the later async reads).
 */
export async function filesFromDataTransfer(dt: DataTransfer): Promise<File[]> {
  const items = dt.items
  if (!items || items.length === 0) {
    return Array.from(dt.files ?? [])
  }
  const entries: FileSystemEntry[] = []
  for (let i = 0; i < items.length; i++) {
    const entry = items[i].webkitGetAsEntry?.()
    if (entry) {
      entries.push(entry)
    } else {
      // No filesystem-entry support — fall back to the flat file list.
      return Array.from(dt.files ?? [])
    }
  }
  const out: File[] = []
  for (const entry of entries) {
    await walkEntry(entry, out)
  }
  return out
}

async function walkEntry(entry: FileSystemEntry, out: File[]): Promise<void> {
  if (entry.isFile) {
    const file = await fileFromEntry(entry as FileSystemFileEntry)
    if (file) out.push(file)
    return
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    // readEntries returns at most ~100 entries per call, so loop until empty.
    for (;;) {
      const batch = await readEntries(reader)
      if (batch.length === 0) break
      for (const child of batch) await walkEntry(child, out)
    }
  }
}

function fileFromEntry(entry: FileSystemFileEntry): Promise<File | null> {
  return new Promise((resolve) => {
    entry.file(
      (file) => {
        // Preserve the folder-relative path so the zip mirrors the vault.
        const rel = entry.fullPath.replace(/^\//, "")
        try {
          Object.defineProperty(file, "webkitRelativePath", {
            value: rel,
            configurable: true,
          })
        } catch {
          // Some browsers disallow redefining it; the name fallback is fine.
        }
        resolve(file)
      },
      () => resolve(null)
    )
  })
}

function readEntries(
  reader: FileSystemDirectoryReader
): Promise<FileSystemEntry[]> {
  return new Promise((resolve) => {
    reader.readEntries(
      (entries) => resolve(entries),
      () => resolve([])
    )
  })
}
