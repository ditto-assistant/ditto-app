import type { AgentArtifact } from "@/api/agentArtifacts"
import { artifactDisplayPath } from "./paths"

export type SavedItem = {
  id: string
  artifact: AgentArtifact
  timestamp: number
}

export type ArtifactTreeNode =
  | {
      type: "folder"
      id: string
      name: string
      path: string
      canonicalPath: string
      agentId?: string
      count: number
      children: ArtifactTreeNode[]
    }
  | { type: "file"; id: string; item: SavedItem }

// --- Project grouping ---
export interface ProjectGroup {
  key: string
  name: string
  description: string
  entrypoint: string
  projectType: string // "app" or "code"
  repos: string[] // GitHub repos for code projects
  projectDir: string
  agentId?: string
  folderKey: string
  fileCount: number
  created: string
  serviceUrl: string
  entrypointArtifact: AgentArtifact | undefined
}

export const normalizeArtifactAgentId = (agentId?: string | null) =>
  agentId?.trim() || "main"

export const artifactBelongsToAgent = (
  artifact: AgentArtifact,
  targetAgentId: string
) => normalizeArtifactAgentId(artifact.agentId) === targetAgentId

export const artifactPathExistsForAgent = (
  artifacts: AgentArtifact[],
  path: string,
  targetAgentId: string
) =>
  artifacts.some(
    (artifact) =>
      artifactBelongsToAgent(artifact, targetAgentId) &&
      artifact.path.toLowerCase() === path.toLowerCase()
  )

export const scopedArtifactGroupKey = (
  agentId: string | undefined,
  value: string
) => `${normalizeArtifactAgentId(agentId)}::${value}`

export const artifactFolderId = (path: string, agentId?: string) =>
  `folder:${agentId ? scopedArtifactGroupKey(agentId, path) : path}`

export function groupArtifactsByProject(
  artifacts: AgentArtifact[],
  options: { namespaceByAgent?: boolean } = {}
): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>()
  for (const artifact of artifacts) {
    const meta = artifact.metadata as Record<string, unknown> | undefined

    // Detect project dir from metadata OR from path hierarchy
    let dir: string | undefined
    let projectName: string | undefined
    let projectDesc = ""
    let entrypointFile = "index.html"
    let projectCreated = ""

    let projectType = "app"
    let projectRepos: string[] = []

    if (meta?.projectDir) {
      dir = meta.projectDir as string
      projectName = (meta.project as string) || dir
      projectDesc = (meta.projectDescription as string) || ""
      entrypointFile = (meta.entrypoint as string) || "index.html"
      projectCreated = (meta.projectCreated as string) || ""
      projectType = (meta.projectType as string) || "app"
      if (Array.isArray(meta.repos)) {
        projectRepos = meta.repos as string[]
      }
    } else {
      // Fallback: detect from path — if path has a folder (e.g. "my-project/file.md")
      // Exclude system folders that aren't real projects
      const systemFolders = new Set([
        "messages",
        "bookmarks",
        "notes",
        "memories",
        "docs",
        "workspace",
        "generated-images",
      ])
      const parts = artifact.path.split("/")
      if (parts.length >= 2 && !systemFolders.has(parts[0].toLowerCase())) {
        dir = parts[0]
        projectName = dir
      }
    }

    if (!dir) continue

    const groupAgentId = options.namespaceByAgent
      ? normalizeArtifactAgentId(artifact.agentId)
      : undefined
    const groupKey = groupAgentId
      ? scopedArtifactGroupKey(groupAgentId, dir)
      : dir
    let group = groups.get(groupKey)
    if (!group) {
      group = {
        key: groupKey,
        name: projectName || dir,
        description: projectDesc,
        entrypoint: entrypointFile,
        projectType,
        repos: projectRepos,
        projectDir: dir,
        agentId: groupAgentId,
        folderKey: artifactFolderId(dir, groupAgentId),
        fileCount: 0,
        created: projectCreated || artifact.createdAt || "",
        serviceUrl: "",
        entrypointArtifact: undefined,
      }
      groups.set(groupKey, group)
    }
    group.fileCount++
    if (!group.serviceUrl && meta?.serviceUrl) {
      group.serviceUrl = meta.serviceUrl as string
    }

    // Match entrypoint artifact
    const entrypointPath = `${dir}/${group.entrypoint}`
    if (
      artifact.path === entrypointPath ||
      artifact.path === `${entrypointPath}.md`
    ) {
      group.entrypointArtifact = artifact
    }
    // Fallback entrypoint: README.md or first .md file
    if (!group.entrypointArtifact) {
      const fname = artifact.path.split("/").pop() || ""
      if (
        fname.toLowerCase() === "readme.md" ||
        fname.toLowerCase() === "index.html.md"
      ) {
        group.entrypointArtifact = artifact
      }
    }
  }

  // Filter out single-file "folders" like "notes/" — only show 2+ file projects
  const result = Array.from(groups.values()).filter((g) => g.fileCount >= 2)
  return result.sort((a, b) => b.created.localeCompare(a.created))
}

export const buildArtifactTree = (
  items: SavedItem[],
  hiddenRootSegment = "",
  options: { namespaceByAgent?: boolean } = {}
): ArtifactTreeNode[] => {
  const normalizedHiddenRootSegment = hiddenRootSegment.toLowerCase()
  const root: ArtifactTreeNode & { type: "folder" } = {
    type: "folder",
    id: "root",
    name: "",
    path: "",
    canonicalPath: "",
    count: 0,
    children: [],
  }

  const folders = new Map<string, ArtifactTreeNode & { type: "folder" }>([
    ["", root],
  ])

  const ensureFolder = (
    parent: ArtifactTreeNode & { type: "folder" },
    name: string,
    canonicalPath: string,
    agentId?: string
  ) => {
    const path = parent.path ? `${parent.path}/${name}` : name
    const folderId = artifactFolderId(path, agentId)
    const folderKey = options.namespaceByAgent
      ? scopedArtifactGroupKey(agentId, path)
      : path
    const existing = folders.get(folderKey)
    if (existing) return existing

    const folder: ArtifactTreeNode & { type: "folder" } = {
      type: "folder",
      id: folderId,
      name,
      path,
      canonicalPath,
      ...(agentId ? { agentId } : {}),
      count: 0,
      children: [],
    }
    folders.set(folderKey, folder)
    parent.children.push(folder)
    return folder
  }

  for (const item of items) {
    const ownerAgentId = options.namespaceByAgent
      ? normalizeArtifactAgentId(item.artifact.agentId)
      : undefined
    const rawParts = artifactDisplayPath(item.artifact)
      .split("/")
      .map((part) => part.trim())
      .filter(Boolean)
    const hiddenRootOffset =
      normalizedHiddenRootSegment &&
      rawParts[0]?.toLowerCase() === normalizedHiddenRootSegment
        ? 1
        : 0
    const parts = rawParts.slice(hiddenRootOffset)
    let parent = root
    for (const [index, folderName] of parts.slice(0, -1).entries()) {
      const canonicalPath = rawParts
        .slice(0, hiddenRootOffset + index + 1)
        .join("/")
      parent = ensureFolder(parent, folderName, canonicalPath, ownerAgentId)
      parent.count += 1
    }
    root.count += 1
    parent.children.push({ type: "file", id: item.id, item })
  }

  const sortChildren = (nodes: ArtifactTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1
      if (a.type === "folder" && b.type === "folder") {
        return a.name.localeCompare(b.name)
      }
      if (a.type === "file" && b.type === "file") {
        return b.item.timestamp - a.item.timestamp
      }
      return 0
    })

    for (const node of nodes) {
      if (node.type === "folder") sortChildren(node.children)
    }
  }

  sortChildren(root.children)
  return root.children
}
