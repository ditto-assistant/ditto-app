import type { AgentArtifact } from "@/api/agentArtifacts"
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
 * What the copy field starts with: the folder and the name people see, which
 * can differ from the stored file name. A copy in the same Space gets "copy".
 */
export function copyFieldValue(file: AgentArtifact, sameSpace: boolean) {
  const [folder, base] = splitPath(file.path)
  const shown = renameValue({ ...file, path: base })
  const end = renameSelection(shown)[1]
  return (
    folder +
    (sameSpace ? `${shown.slice(0, end)} copy${shown.slice(end)}` : shown)
  )
}

/** The path and title a typed copy name stands for. */
export function copiedFile(file: AgentArtifact, value: string) {
  const [folder, name] = splitPath(value)
  const [sourceFolder, base] = splitPath(file.path)
  const shown = splitPath(copyFieldValue(file, false))[1]
  // Suggested names keep the stored file name (it can carry a generated ID),
  // so a title only reaches the path when someone types it.
  if (folder === sourceFolder && value === copyFieldValue(file, true))
    return { path: copyPath(file.path), title: name }
  if (name === shown) return { path: folder + base, title: name }
  const renamed = renamedFile({ ...file, path: base }, name)
  return renamed
    ? { path: folder + renamed.path, title: renamed.title }
    : { path: value, title: name }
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
