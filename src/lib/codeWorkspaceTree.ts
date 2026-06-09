export interface CodeWorkspaceFileChange {
  path: string
  additions?: number
  deletions?: number
}

export interface CodeWorkspaceDiffStat {
  additions: number
  deletions: number
}

export interface CodeWorkspaceTreeDirectoryNode {
  kind: "directory"
  name: string
  path: string
  stat: CodeWorkspaceDiffStat
  children: CodeWorkspaceTreeNode[]
}

export interface CodeWorkspaceTreeFileNode {
  kind: "file"
  name: string
  path: string
  stat: CodeWorkspaceDiffStat | null
}

export type CodeWorkspaceTreeNode =
  | CodeWorkspaceTreeDirectoryNode
  | CodeWorkspaceTreeFileNode

interface MutableDirectoryNode {
  name: string
  path: string
  stat: CodeWorkspaceDiffStat
  directories: Map<string, MutableDirectoryNode>
  files: CodeWorkspaceTreeFileNode[]
}

const SORT_LOCALE_OPTIONS: Intl.CollatorOptions = {
  numeric: true,
  sensitivity: "base",
}

const normalizePathSegments = (pathValue: string): string[] =>
  pathValue
    .replaceAll("\\", "/")
    .split("/")
    .filter((segment) => segment.length > 0)

const compareByName = (a: { name: string }, b: { name: string }): number =>
  a.name.localeCompare(b.name, undefined, SORT_LOCALE_OPTIONS)

const readStat = (
  file: CodeWorkspaceFileChange
): CodeWorkspaceDiffStat | null => {
  if (
    typeof file.additions !== "number" ||
    typeof file.deletions !== "number"
  ) {
    return null
  }

  return {
    additions: file.additions,
    deletions: file.deletions,
  }
}

const compactDirectoryNode = (
  node: CodeWorkspaceTreeDirectoryNode
): CodeWorkspaceTreeDirectoryNode => {
  const compactedChildren = node.children.map((child) =>
    child.kind === "directory" ? compactDirectoryNode(child) : child
  )

  let compactedNode: CodeWorkspaceTreeDirectoryNode = {
    ...node,
    children: compactedChildren,
  }

  while (
    compactedNode.children.length === 1 &&
    compactedNode.children[0]?.kind === "directory"
  ) {
    const onlyChild = compactedNode.children[0]
    compactedNode = {
      kind: "directory",
      name: `${compactedNode.name}/${onlyChild.name}`,
      path: onlyChild.path,
      stat: onlyChild.stat,
      children: onlyChild.children,
    }
  }

  return compactedNode
}

const toTreeNodes = (
  directory: MutableDirectoryNode
): CodeWorkspaceTreeNode[] => {
  const subdirectories = Array.from(directory.directories.values())
    .slice()
    .sort(compareByName)
    .map<CodeWorkspaceTreeDirectoryNode>((subdirectory) => ({
      kind: "directory",
      name: subdirectory.name,
      path: subdirectory.path,
      stat: {
        additions: subdirectory.stat.additions,
        deletions: subdirectory.stat.deletions,
      },
      children: toTreeNodes(subdirectory),
    }))
    .map((subdirectory) => compactDirectoryNode(subdirectory))

  const files = directory.files.slice().sort(compareByName)
  return [...subdirectories, ...files]
}

export const summarizeCodeWorkspaceDiffStats = (
  files: readonly CodeWorkspaceFileChange[]
): CodeWorkspaceDiffStat =>
  files.reduce(
    (acc, file) => {
      const stat = readStat(file)
      if (!stat) return acc
      return {
        additions: acc.additions + stat.additions,
        deletions: acc.deletions + stat.deletions,
      }
    },
    { additions: 0, deletions: 0 }
  )

export const buildCodeWorkspaceTree = (
  files: readonly CodeWorkspaceFileChange[]
): CodeWorkspaceTreeNode[] => {
  const root: MutableDirectoryNode = {
    name: "",
    path: "",
    stat: { additions: 0, deletions: 0 },
    directories: new Map(),
    files: [],
  }

  for (const file of files) {
    const segments = normalizePathSegments(file.path)
    if (segments.length === 0) continue

    const filePath = segments.join("/")
    const fileName = segments.at(-1)
    if (!fileName) continue

    const stat = readStat(file)
    const ancestors: MutableDirectoryNode[] = [root]
    let currentDirectory = root

    for (const segment of segments.slice(0, -1)) {
      const nextPath = currentDirectory.path
        ? `${currentDirectory.path}/${segment}`
        : segment
      const existing = currentDirectory.directories.get(segment)

      if (existing) {
        currentDirectory = existing
      } else {
        const created: MutableDirectoryNode = {
          name: segment,
          path: nextPath,
          stat: { additions: 0, deletions: 0 },
          directories: new Map(),
          files: [],
        }
        currentDirectory.directories.set(segment, created)
        currentDirectory = created
      }

      ancestors.push(currentDirectory)
    }

    currentDirectory.files.push({
      kind: "file",
      name: fileName,
      path: filePath,
      stat,
    })

    if (stat) {
      for (const ancestor of ancestors) {
        ancestor.stat.additions += stat.additions
        ancestor.stat.deletions += stat.deletions
      }
    }
  }

  return toTreeNodes(root)
}
