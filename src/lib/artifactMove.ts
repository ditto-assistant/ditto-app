export const ARTIFACT_MOVE_MIME = "application/x-ditto-artifact-move"

export type ArtifactMovePayload =
  | {
      kind: "file"
      artifactId: string
      agentId: string
      path: string
    }
  | {
      kind: "folder"
      agentId: string
      path: string
    }

const normalizePath = (path: string) =>
  path
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean)
    .join("/")

export const artifactPathBasename = (path: string) => {
  const normalized = normalizePath(path)
  return normalized.slice(normalized.lastIndexOf("/") + 1)
}

export const artifactMoveDestinationPath = (
  sourcePath: string,
  targetFolderPath: string
) => {
  const basename = artifactPathBasename(sourcePath)
  const target = normalizePath(targetFolderPath)
  return target ? `${target}/${basename}` : basename
}

export const artifactPathAfterFolderMove = (
  artifactPath: string,
  sourceFolderPath: string,
  targetFolderPath: string
) => {
  const source = normalizePath(sourceFolderPath)
  const destination = artifactMoveDestinationPath(source, targetFolderPath)
  return destination + normalizePath(artifactPath).slice(source.length)
}

export const invalidFolderMoveReason = (
  sourceFolderPath: string,
  targetFolderPath: string
): "same" | "descendant" | null => {
  const source = normalizePath(sourceFolderPath).toLowerCase()
  const target = normalizePath(targetFolderPath).toLowerCase()
  if (source === target) return "same"
  if (target.startsWith(`${source}/`)) return "descendant"
  return null
}

export const encodeArtifactMovePayload = (payload: ArtifactMovePayload) =>
  JSON.stringify(payload)

export const decodeArtifactMovePayload = (
  value: string
): ArtifactMovePayload | null => {
  try {
    const parsed = JSON.parse(value) as Partial<ArtifactMovePayload>
    if (
      (parsed.kind !== "file" && parsed.kind !== "folder") ||
      typeof parsed.agentId !== "string" ||
      !parsed.agentId.trim() ||
      typeof parsed.path !== "string" ||
      !normalizePath(parsed.path)
    ) {
      return null
    }
    if (
      parsed.kind === "file" &&
      (typeof parsed.artifactId !== "string" || !parsed.artifactId.trim())
    ) {
      return null
    }
    return parsed as ArtifactMovePayload
  } catch {
    return null
  }
}
