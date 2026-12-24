/** Every file on the clipboard, whichever of its two lists the browser fills. */
export function clipboardFiles(data: DataTransfer | null): File[] {
  const files = Array.from(data?.files ?? [])
  if (files.length) return files
  return Array.from(data?.items ?? []).flatMap((item) => {
    if (item.kind === "string") return []
    const file = item.getAsFile()
    return file ? [file] : []
  })
}

/** The last segment of a file name, path or `file://` URL. */
function baseName(line: string): string {
  let path = line.trim()
  if (/^file:/i.test(path)) {
    try {
      path = decodeURIComponent(path)
    } catch {
      // A stray "%" is part of the name.
    }
  }
  // macOS decomposes accents in file names but not always in the text.
  return (path.split(/[\\/]/).pop() ?? "").normalize("NFC")
}

/**
 * The text copied alongside `files`, or "" when it only names them. Copying a
 * file in Finder or a Linux file manager also puts its name or path on the
 * clipboard as plain text, which nobody means to paste.
 */
export function textBesideFiles(
  data: DataTransfer | null,
  files: File[]
): string {
  const text = data?.getData?.("text/plain") ?? ""
  const lines = text.split(/[\r\n]+/).filter((line) => line.trim())
  const names = new Set(files.map((file) => baseName(file.name)))
  return lines.every((line) => names.has(baseName(line))) ? "" : text
}
