import { toast } from "@/lib/toast"

export { cn } from "./cn"

const MIME_BY_EXTENSION: Record<string, string> = {
  aac: "audio/aac",
  avif: "image/avif",
  bmp: "image/bmp",
  csv: "text/csv",
  json: "application/json",
  srt: "application/x-subrip",
  vtt: "text/vtt",
  flac: "audio/flac",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  m4a: "audio/m4a",
  txt: "text/plain",
  text: "text/plain",
  log: "text/plain",
  markdown: "text/markdown",
  md: "text/markdown",
  mdown: "text/markdown",
  mp3: "audio/mpeg",
  oga: "audio/ogg",
  ogg: "audio/ogg",
  opus: "audio/opus",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  tif: "image/tiff",
  tiff: "image/tiff",
  wav: "audio/wav",
  webm: "audio/webm",
  webp: "image/webp",
}

function normalizeMimeType(type: string): string {
  return type.trim().toLowerCase().split(";")[0] ?? ""
}

function isGenericMimeType(type: string): boolean {
  const normalizedType = normalizeMimeType(type)
  return (
    normalizedType === "" ||
    normalizedType === "application/octet-stream" ||
    normalizedType.endsWith("/*")
  )
}

// Preferred extension where several map to one MIME type.
const PREFERRED_EXTENSION_BY_MIME: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "image/jpeg": "jpg",
  "image/tiff": "tiff",
  "text/markdown": "md",
}

/** The conventional file extension for a MIME type, or null when unknown. */
export function extensionForMimeType(type: string): string | null {
  const normalized = normalizeMimeType(type)
  if (!normalized) return null
  if (PREFERRED_EXTENSION_BY_MIME[normalized]) {
    return PREFERRED_EXTENSION_BY_MIME[normalized]
  }
  for (const [extension, mime] of Object.entries(MIME_BY_EXTENSION)) {
    if (mime === normalized) return extension
  }
  return null
}

export function inferMimeTypeFromFilename(name: string): string | null {
  const match = /\.([^.]+)$/.exec(name)
  if (!match) return null

  return MIME_BY_EXTENSION[match[1].toLowerCase()] ?? null
}

export function getEffectiveFileType(file: File): string {
  const normalizedType = normalizeMimeType(file.type)
  if (normalizedType === "text/plain" && /\.(srt|vtt)$/i.test(file.name)) {
    return inferMimeTypeFromFilename(file.name) ?? normalizedType
  }
  if (!isGenericMimeType(normalizedType)) {
    return normalizedType
  }

  return inferMimeTypeFromFilename(file.name) ?? normalizedType
}

export function isImageFile(file: File): boolean {
  return getEffectiveFileType(file).startsWith("image/")
}

export function isPDFFile(file: File): boolean {
  return getEffectiveFileType(file) === "application/pdf"
}

export function isDocxFile(file: File): boolean {
  return (
    getEffectiveFileType(file) ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    file.name.toLowerCase().endsWith(".docx")
  )
}

export function isMarkdownFile(file: File): boolean {
  const type = getEffectiveFileType(file)
  return type === "text/markdown" || type === "text/x-markdown"
}

export function isPlainTextFile(file: File): boolean {
  return getEffectiveFileType(file) === "text/plain"
}

export function isCsvFile(file: File): boolean {
  return getEffectiveFileType(file) === "text/csv"
}

export function isAudioFile(file: File): boolean {
  return getEffectiveFileType(file).startsWith("audio/")
}

// File size limits
export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024 // 25MB
export const MAX_FILE_SIZE_MB = 25

/**
 * Validates if a file size is within the allowed limit
 * @param file - The file to validate
 * @param showToast - Whether to show a toast notification on error (default: true)
 * @returns true if file size is valid, false otherwise
 */
export function validateFileSize(
  file: File,
  showToast: boolean = true
): boolean {
  if (file.size > MAX_FILE_SIZE_BYTES) {
    if (showToast) {
      toast.error(
        `File "${file.name}" is too large. Maximum file size is ${MAX_FILE_SIZE_MB}MB.`
      )
    }
    return false
  }
  return true
}

/**
 * Filter callback version of validateFileSize for Array.filter()
 */
export const validateFileSizeCallback = (file: File): boolean =>
  validateFileSize(file)

/**
 * Logs a message only in development mode
 * @param message - The message to log
 * @param args - Additional arguments to pass to console.log
 */
export function devLog(message: string, ...args: unknown[]): void {
  if (import.meta.env.DEV) {
    console.log(message, ...args)
  }
}
