import { type ClassValue, clsx } from "clsx"
import { toast } from "sonner-solid"
import { twMerge } from "tailwind-merge"

const MIME_BY_EXTENSION: Record<string, string> = {
  aac: "audio/aac",
  avif: "image/avif",
  bmp: "image/bmp",
  flac: "audio/flac",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  m4a: "audio/m4a",
  markdown: "text/markdown",
  md: "text/markdown",
  mdown: "text/markdown",
  mp3: "audio/mpeg",
  oga: "audio/ogg",
  ogg: "audio/ogg",
  opus: "audio/opus",
  pdf: "application/pdf",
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

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function inferMimeTypeFromFilename(name: string): string | null {
  const match = /\.([^.]+)$/.exec(name)
  if (!match) return null

  return MIME_BY_EXTENSION[match[1].toLowerCase()] ?? null
}

export function getEffectiveFileType(file: File): string {
  const normalizedType = normalizeMimeType(file.type)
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

export function isMarkdownFile(file: File): boolean {
  const type = getEffectiveFileType(file)
  return type === "text/markdown" || type === "text/x-markdown"
}

export function isAudioFile(file: File): boolean {
  return getEffectiveFileType(file).startsWith("audio/")
}

// File size limits
export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024 // 25MB
export const MAX_FILE_SIZE_MB = 25
export const MAX_TOTAL_UPLOAD_BYTES = 100 * 1024 * 1024 // 100MB total

// Allowed MIME types by category
export const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "image/bmp",
  "image/tiff",
] as const

export const ALLOWED_DOCUMENT_TYPES = ["application/pdf"] as const

export const ALLOWED_AUDIO_TYPES = [
  "audio/wav",
  "audio/x-wav",
  "audio/mp3",
  "audio/mpeg",
  "audio/mpga",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/ogg",
  "audio/flac",
  "audio/aac",
  "audio/x-aac",
  "audio/pcm",
  "audio/webm",
] as const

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

// Categories safe for broad MIME prefix matching (e.g., image/heic, audio/opus)
// "application/" is intentionally excluded — it's too broad (covers PDFs, ZIPs, executables, etc.)
const BROAD_MATCH_PREFIXES = new Set(["image", "audio", "video"])

/**
 * Validates file MIME type against allowed types for its category.
 * Uses startsWith for broad category matching (e.g., "image/") as fallback,
 * but only for media types — not "application/" which is too broad.
 */
export function validateFileType(
  file: File,
  allowedTypes: readonly string[],
  categoryName: string,
  showToast: boolean = true
): boolean {
  // Use the effective type so files with generic/empty MIME
  // (application/octet-stream, "") but a known extension aren't falsely
  // rejected — matches the inference already used by the predicate helpers.
  const effectiveType = getEffectiveFileType(file)

  // Check exact match first
  if (allowedTypes.includes(effectiveType)) return true

  // Fallback: broad category match for safe prefixes only (image/*, audio/*)
  const broadCategory = allowedTypes[0]?.split("/")[0]
  if (
    broadCategory &&
    BROAD_MATCH_PREFIXES.has(broadCategory) &&
    effectiveType.startsWith(`${broadCategory}/`)
  ) {
    return true
  }

  if (showToast) {
    toast.error(
      `File "${file.name}" has unsupported type "${effectiveType || "unknown"}". Expected: ${categoryName}.`
    )
  }
  return false
}

/**
 * Validates both file size and MIME type in one pass.
 * Returns true if the file passes both checks.
 */
export function validateFile(
  file: File,
  allowedTypes: readonly string[],
  categoryName: string,
  showToast: boolean = true
): boolean {
  return (
    validateFileSize(file, showToast) &&
    validateFileType(file, allowedTypes, categoryName, showToast)
  )
}

/**
 * Checks if the total size of files exceeds the aggregate upload limit.
 */
export function validateTotalUploadSize(
  files: File[],
  showToast: boolean = true
): boolean {
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0)
  if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
    const totalMB = Math.round(totalBytes / (1024 * 1024))
    const maxMB = Math.round(MAX_TOTAL_UPLOAD_BYTES / (1024 * 1024))
    if (showToast) {
      toast.error(
        `Total upload size (${totalMB}MB) exceeds the ${maxMB}MB limit. Remove some files and try again.`
      )
    }
    return false
  }
  return true
}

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
