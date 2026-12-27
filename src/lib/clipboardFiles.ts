const isPicture = (file: File) => file.type.includes("image")

/**
 * Spreadsheets and word processors copy a picture of the selection next to its
 * text. The copied HTML tells that rendering from a picture that is part of
 * the selection: only the second has an image element.
 */
export function pictureRepeatsText(data: DataTransfer | null): boolean {
  if (!data?.getData?.("text/plain")?.trim()) return false
  const html = data.getData("text/html")
  if (!html?.trim() || /<(?:img|svg|v:imagedata)\b/i.test(html)) return false
  const files = allFiles(data)
  return files.length > 0 && files.every(isPicture)
}

/**
 * The files a paste should attach, whichever of the clipboard's two lists the
 * browser fills. A picture that only repeats the copied text is left out.
 */
export function clipboardFiles(data: DataTransfer | null): File[] {
  return pictureRepeatsText(data) ? [] : allFiles(data)
}

function allFiles(data: DataTransfer | null): File[] {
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
 * clipboard as plain text, which nobody means to paste. The same goes for the
 * address that some apps copy with a picture.
 */
export function textBesideFiles(
  data: DataTransfer | null,
  files: File[]
): string {
  const text = data?.getData?.("text/plain") ?? ""
  if (
    files.every(isPicture) &&
    /^\s*(?:https?|data|blob):\S+\s*$/i.test(text)
  ) {
    return ""
  }
  const lines = text.split(/[\r\n]+/).filter((line) => line.trim())
  const names = new Set(files.map((file) => baseName(file.name)))
  return lines.every((line) => names.has(baseName(line))) ? "" : text
}
