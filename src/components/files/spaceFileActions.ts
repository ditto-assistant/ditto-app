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

export function copyPath(path: string) {
  // "notes.txt" is stored as "notes.txt.md", and a spreadsheet as ".xlsx.md":
  // "copy" goes before both extensions.
  const inner =
    importedTextExtension(path) || /(\.xlsx)\.md$/i.exec(path)?.[1] || ""
  const dot = path.lastIndexOf(".") - inner.length
  return dot > path.lastIndexOf("/") + 1
    ? path.slice(0, dot) + " copy" + path.slice(dot)
    : path + " copy"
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

/** The same for the copy field. A copy in the same Space gets "copy". */
export function copyFieldValue(file: AgentArtifact, sameSpace: boolean) {
  const value = moveFieldValue(file)
  if (!sameSpace) return value
  const end = renameSelection(value)[1]
  return `${value.slice(0, end)} copy${value.slice(end)}`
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

/** The path and title a typed copy name stands for. */
export function copiedFile(file: AgentArtifact, value: string) {
  // The suggested name says "copy" in the stored file name too.
  return value === copyFieldValue(file, true)
    ? { path: copyPath(file.path), title: splitPath(value)[1] }
    : namedFile(file, value)
}

export function fileFolderPath(path: string) {
  return splitPath(path)[0]
}

export function validFilePath(path: string, original: string) {
  const suffix = (value: string) =>
    value
      .split("/")
      .pop()
      ?.match(/\.[^.]+$/)?.[0]
      ?.toLowerCase()
  return (
    path === path.trim() &&
    !/[\\\r\n]/.test(path) &&
    path
      .split("/")
      .every((part) => part.trim() && part !== "." && part !== "..") &&
    suffix(path) === suffix(original)
  )
}
