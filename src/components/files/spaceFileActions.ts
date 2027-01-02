import type { AgentArtifact } from "@/api/agentArtifacts"
import { previewTitle } from "@/components/files/filePreviewChrome"
import { importedTextExtension } from "@/lib/artifactFileDownload"
import { shareableAppOrigin } from "@/lib/spaceLink"
import { renamedFile, renameSelection, renameValue } from "./fileRename"

export function spaceFileLink(
  alias: string,
  file: Pick<AgentArtifact, "id" | "agentId">
) {
  const url = new URL("/files/all", shareableAppOrigin())
  if (alias && alias !== "main") url.searchParams.set("graph", alias)
  url.searchParams.set("owner", file.agentId)
  url.searchParams.set("artifact", file.id)
  return url.toString()
}

export function canCopyFile(file: AgentArtifact) {
  return (
    file.revision > 0 &&
    file.sizeBytes <= 25 * 1024 * 1024 &&
    ["markdown", "csv", "html", "attachment", "image_generation"].includes(
      file.artifactType
    )
  )
}

/** "notes.txt" is stored as "notes.txt.md", and a spreadsheet as ".xlsx.md". */
const innerExtension = (path: string): string =>
  importedTextExtension(path) || /(\.xlsx)\.md$/i.exec(path)?.[1] || ""

/**
 * What the nth copy adds to a name: nothing for 0 (the name itself is free in
 * another Space), then " copy", " copy 2", " copy 3".
 */
const copySuffix = (number: number): string =>
  number === 0 ? "" : number === 1 ? " copy" : ` copy ${number}`

export function copyPath(path: string, number = 1) {
  // "copy" goes before both extensions.
  const inner = innerExtension(path)
  const dot = path.lastIndexOf(".") - inner.length
  return dot > path.lastIndexOf("/") + 1
    ? path.slice(0, dot) + copySuffix(number) + path.slice(dot)
    : path + copySuffix(number)
}

const splitPath = (path: string): [folder: string, name: string] => {
  const start = path.lastIndexOf("/") + 1
  return [path.slice(0, start), path.slice(start)]
}

/**
 * What the move field starts with: the folder and the name people see, which
 * can differ from the stored file name.
 */
export function moveFieldValue(file: AgentArtifact) {
  const [folder, base] = splitPath(file.path)
  const shown = renameValue({ ...file, path: base })
  // A title can hold what a file name can't, such as a slash.
  const usable = !shown.includes("/") && validFilePath(shown, shown)
  return folder + (usable ? shown : base)
}

/** The same for the copy field, named as the nth copy (see copySuffix). */
export function copyFieldValue(file: AgentArtifact, number: number) {
  const value = moveFieldValue(file)
  const end = renameSelection(value)[1]
  return value.slice(0, end) + copySuffix(number) + value.slice(end)
}

/** How many names to try before leaving a taken one for the person to change. */
const MAX_COPY_NUMBER = 50

/** The first copy, counting from `first`, whose stored path is free. */
export async function freeCopyNumber(
  file: AgentArtifact,
  first: number,
  isTaken: (path: string) => Promise<boolean>
): Promise<number> {
  for (let number = first; number <= MAX_COPY_NUMBER; number += 1) {
    const { path } = copiedFile(file, copyFieldValue(file, number), number)
    if (!(await isTaken(path))) return number
  }
  return first
}

/** The path and title a typed folder and name stand for. */
function namedFile(file: AgentArtifact, value: string) {
  const [folder, name] = splitPath(value)
  const base = splitPath(file.path)[1]
  // The stored file name can carry a generated ID, so it only changes when
  // someone types a different name.
  if (name === splitPath(moveFieldValue(file))[1])
    return { path: folder + base, title: previewTitle(file) }
  const renamed = renamedFile({ ...file, path: base }, name)
  return renamed
    ? { path: folder + renamed.path, title: renamed.title }
    : { path: value, title: name }
}

/** The path and title a moved file gets. A name left alone keeps its title. */
export function movedFile(file: AgentArtifact, value: string) {
  const { path, title } = namedFile(file, value)
  const kept = splitPath(value)[1] === splitPath(moveFieldValue(file))[1]
  return { path, title: kept ? file.title : title }
}

/**
 * The path and title a typed copy name stands for. `suggested` is the number
 * of the copy the field offered.
 */
export function copiedFile(file: AgentArtifact, value: string, suggested = 1) {
  // The suggested name says "copy" in the stored file name too.
  return suggested > 0 && value === copyFieldValue(file, suggested)
    ? { path: copyPath(file.path, suggested), title: splitPath(value)[1] }
    : namedFile(file, value)
}

export function fileFolderPath(path: string) {
  return splitPath(path)[0]
}

const suffix = (path: string): string | undefined =>
  splitPath(path)[1]
    .match(/\.[^.]+$/)?.[0]
    ?.toLowerCase()

export type FilePathProblem =
  | "empty"
  | "ends-with-slash"
  | "starts-with-slash"
  | "empty-folder"
  | "dots"
  | "backslash"
  | "outer-space"
  | "extension"

/** The first thing wrong with a typed folder and file name, or null. */
export function filePathProblem(
  path: string,
  original: string
): FilePathProblem | null {
  if (!path.trim()) return "empty"
  if (/[\\\r\n]/.test(path)) return "backslash"
  const parts = path.split("/").map((part) => part.trim())
  if (!parts.at(-1)) return "ends-with-slash"
  if (!parts[0]) return "starts-with-slash"
  if (parts.includes("")) return "empty-folder"
  if (path !== path.trim()) return "outer-space"
  if (path.split("/").some((part) => part === "." || part === ".."))
    return "dots"
  return suffix(path) === suffix(original) ? null : "extension"
}

export function validFilePath(path: string, original: string) {
  return filePathProblem(path, original) === null
}

/** The extension a name for this stored file can end with, or "". */
export function nameExtension(path: string): string {
  return innerExtension(path) || suffix(path) || ""
}
