import type { AgentJob, AgentJobEvent } from "@/api/agentJobs"
import type { CodeWorkspaceFileChange } from "@/lib/codeWorkspaceTree"

type CandidateStat = {
  additions?: number
  deletions?: number
}

const PATH_KEYS = new Set([
  "path",
  "file",
  "filePath",
  "filepath",
  "relativePath",
  "relative_path",
  "target",
])

const ARRAY_PATH_KEYS = new Set(["paths", "files", "changedFiles"])

const PATH_MENTION_RE =
  /(?:^|[\s"'`(])((?:[A-Za-z0-9_.-]+[\\/])+(?:[A-Za-z0-9_.-]+\.[A-Za-z0-9_+-]+|[A-Za-z0-9_.-]+))(?:$|[\s"'`),:;])/g

const TRUSTED_PREFIXES = new Set([
  ".github",
  "android",
  "app",
  "apps",
  "docs",
  "ios",
  "packages",
  "public",
  "scripts",
  "simulator",
  "src",
  "test",
  "tests",
])

const normalizePath = (value: string): string | null => {
  const trimmed = value
    .trim()
    .replace(/^["'`({[]+/, "")
    .replace(/["'`)}\],.;:]+$/, "")
    .replaceAll("\\", "/")

  if (!trimmed || trimmed.includes("://")) return null
  if (!trimmed.includes("/")) return null

  const segments = trimmed.split("/").filter(Boolean)
  if (segments.length < 2) return null

  const first = segments[0]
  const last = segments.at(-1) ?? ""
  const hasFileExtension = /\.[A-Za-z0-9_+-]+$/.test(last)
  if (!hasFileExtension && !TRUSTED_PREFIXES.has(first)) return null

  return segments.join("/")
}

const readNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined

const readStat = (value: Record<string, unknown>): CandidateStat => ({
  additions: readNumber(value.additions),
  deletions: readNumber(value.deletions),
})

const addCandidate = (
  changes: Map<string, CodeWorkspaceFileChange>,
  pathValue: string,
  stat: CandidateStat = {}
) => {
  const path = normalizePath(pathValue)
  if (!path) return

  const existing = changes.get(path)
  const hasStat =
    typeof stat.additions === "number" && typeof stat.deletions === "number"

  if (!existing) {
    changes.set(path, {
      path,
      ...(hasStat
        ? { additions: stat.additions, deletions: stat.deletions }
        : {}),
    })
    return
  }

  if (!hasStat) return

  changes.set(path, {
    path,
    additions: (existing.additions ?? 0) + stat.additions!,
    deletions: (existing.deletions ?? 0) + stat.deletions!,
  })
}

const collectFromText = (
  changes: Map<string, CodeWorkspaceFileChange>,
  text: string
) => {
  for (const match of text.matchAll(PATH_MENTION_RE)) {
    if (match[1]) addCandidate(changes, match[1])
  }
}

const collectFromValue = (
  changes: Map<string, CodeWorkspaceFileChange>,
  value: unknown
) => {
  if (typeof value === "string") {
    collectFromText(changes, value)
    return
  }

  if (Array.isArray(value)) {
    for (const item of value) collectFromValue(changes, item)
    return
  }

  if (!value || typeof value !== "object") return

  const record = value as Record<string, unknown>
  const stat = readStat(record)

  for (const [key, nested] of Object.entries(record)) {
    if (PATH_KEYS.has(key) && typeof nested === "string") {
      addCandidate(changes, nested, stat)
      continue
    }

    if (ARRAY_PATH_KEYS.has(key) && Array.isArray(nested)) {
      for (const item of nested) {
        if (typeof item === "string") {
          addCandidate(changes, item)
        } else {
          collectFromValue(changes, item)
        }
      }
      continue
    }

    collectFromValue(changes, nested)
  }
}

export function extractCodeWorkspaceFileChanges(input: {
  job?: AgentJob | null
  events?: readonly AgentJobEvent[]
}): CodeWorkspaceFileChange[] {
  const changes = new Map<string, CodeWorkspaceFileChange>()

  if (input.job?.output) collectFromText(changes, input.job.output)
  if (input.job?.errorMessage) collectFromText(changes, input.job.errorMessage)

  for (const event of input.events ?? []) {
    collectFromValue(changes, event.payload)
  }

  return Array.from(changes.values()).sort((a, b) =>
    a.path.localeCompare(b.path, undefined, {
      numeric: true,
      sensitivity: "base",
    })
  )
}
