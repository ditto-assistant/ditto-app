import type { AgentArtifact } from "@/api/agentArtifacts"
import type { IconName } from "@/components/shell/Brand"
import type { FileCategory } from "@/components/files/filesState"
import {
  artifactExtension,
  isAudioArtifact,
  isCsvArtifact,
  isDocxArtifact,
  isImageArtifact,
  isPdfArtifact,
  isSpreadsheetArtifact,
} from "@/lib/artifactTypes"

/**
 * File-type glyphs for Ditto's own files. Kept free of component imports so
 * the Library model (and the directory provider) can use it without an import
 * cycle through the list component.
 */
const WRAPPED_FILE_EXTENSIONS = new Set([
  "7z",
  "c",
  "cpp",
  "css",
  "csv",
  "go",
  "h",
  "hpp",
  "htm",
  "html",
  "java",
  "js",
  "jpeg",
  "jpg",
  "json",
  "jsx",
  "kt",
  "log",
  "mjs",
  "pdf",
  "php",
  "png",
  "ppt",
  "pptx",
  "py",
  "rar",
  "rb",
  "rs",
  "scss",
  "sh",
  "sql",
  "svg",
  "swift",
  "tiff",
  "toml",
  "ts",
  "tsx",
  "txt",
  "xls",
  "xlsx",
  "xml",
  "yaml",
  "yml",
  "webp",
  "zip",
])

const VIDEO_EXTENSIONS = new Set([
  "avi",
  "m4v",
  "mkv",
  "mov",
  "mp4",
  "mpeg",
  "mpg",
  "webm",
])

const FILE_ICON_BY_EXTENSION: Partial<Record<string, IconName>> = {
  "7z": "file-zip",
  aac: "file-audio",
  avif: "file-image",
  bmp: "file-image",
  css: "file-css",
  csv: "file-csv",
  doc: "file-doc",
  docx: "file-doc",
  flac: "file-audio",
  gif: "file-image",
  gz: "file-zip",
  heic: "file-image",
  heif: "file-image",
  htm: "file-html",
  html: "file-html",
  jpeg: "file-image",
  jpg: "file-image",
  less: "file-css",
  m4a: "file-audio",
  markdown: "file-md",
  md: "file-md",
  mdx: "file-md",
  mp3: "file-audio",
  ods: "file-spreadsheet",
  oga: "file-audio",
  ogg: "file-audio",
  odp: "file-ppt",
  odt: "file-doc",
  opus: "file-audio",
  pdf: "file-pdf",
  pcm: "file-audio",
  png: "file-image",
  ppt: "file-ppt",
  pptx: "file-ppt",
  rar: "file-rar",
  rtf: "file-text",
  sass: "file-css",
  scss: "file-css",
  svg: "file-image",
  tar: "file-zip",
  tgz: "file-zip",
  tif: "file-image",
  tiff: "file-image",
  txt: "file-text",
  wav: "file-audio",
  weba: "file-audio",
  webp: "file-image",
  xls: "file-xls",
  xlsm: "file-xls",
  xlsx: "file-xls",
  xml: "file-xml",
  zip: "file-zip",
}

const CODE_EXTENSIONS = new Set([
  "bash",
  "c",
  "cjs",
  "cpp",
  "cs",
  "go",
  "h",
  "hpp",
  "java",
  "js",
  "json",
  "jsonl",
  "jsx",
  "kt",
  "kts",
  "mjs",
  "php",
  "py",
  "rb",
  "rs",
  "sh",
  "sql",
  "swift",
  "toml",
  "ts",
  "tsx",
  "vue",
  "yaml",
  "yml",
])

export function artifactIcon(
  artifact: AgentArtifact,
  category: FileCategory
): IconName {
  const source = (
    artifact.originalFilename ||
    artifact.path ||
    artifact.title
  ).toLowerCase()
  const storedExtension = artifactExtension(artifact)
  const fileType = artifact.fileType.toLowerCase()
  const contentType = artifact.contentType.toLowerCase().split(";")[0]?.trim()
  const wrappedExtension = source.match(/\.([a-z0-9]+)\.md(?:[?#].*)?$/)?.[1]
  const extension =
    wrappedExtension && WRAPPED_FILE_EXTENSIONS.has(wrappedExtension)
      ? wrappedExtension
      : storedExtension

  if (contentType.startsWith("video/") || VIDEO_EXTENSIONS.has(extension))
    return "file-video"
  if (isImageArtifact(artifact)) return "file-image"
  if (isAudioArtifact(artifact)) return "file-audio"
  if (isPdfArtifact(artifact)) return "file-pdf"
  if (isDocxArtifact(artifact)) return "file-doc"
  if (isCsvArtifact(artifact)) return "file-csv"
  // A Library spreadsheet is stored as a Markdown record.
  if (isSpreadsheetArtifact(artifact)) return "file-xls"

  const extensionIcon = FILE_ICON_BY_EXTENSION[extension]
  if (extensionIcon) return extensionIcon
  if (CODE_EXTENSIONS.has(extension)) return "file-code"
  const declaredTypeIcon = FILE_ICON_BY_EXTENSION[fileType]
  if (declaredTypeIcon) return declaredTypeIcon

  if (contentType === "text/html") return "file-html"
  if (contentType === "text/markdown") return "file-md"
  if (
    contentType === "text/css" ||
    contentType === "text/x-scss" ||
    contentType === "text/x-less"
  )
    return "file-css"
  if (contentType === "application/xml" || contentType === "text/xml")
    return "file-xml"
  if (
    contentType.includes("spreadsheet") ||
    contentType.includes("excel") ||
    contentType.includes("opendocument.spreadsheet")
  )
    return "file-spreadsheet"
  if (
    contentType.includes("presentation") ||
    contentType.includes("powerpoint") ||
    contentType.includes("opendocument.presentation")
  )
    return "file-ppt"
  if (contentType.includes("zip") || contentType.includes("compressed"))
    return "file-zip"
  if (contentType.includes("rar")) return "file-rar"

  if (
    contentType.includes("json") ||
    contentType.includes("javascript") ||
    contentType.startsWith("text/x-")
  )
    return "file-code"
  if (contentType.startsWith("text/")) return "file-text"

  if (category === "images") return "file-image"
  if (category === "audio") return "file-audio"
  return "file-unknown"
}
