import type { AgentArtifact } from "@/api/agentArtifacts"
import { shareableAppOrigin } from "@/lib/spaceLink"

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
  const dot = path.lastIndexOf(".")
  return dot > path.lastIndexOf("/") + 1
    ? path.slice(0, dot) + " copy" + path.slice(dot)
    : path + " copy"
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
