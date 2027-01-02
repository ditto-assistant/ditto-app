import { accountKeyPart, onAccountStorageForgotten } from "@/lib/accountStorage"

export type ArtifactWorkspaceFilter =
  | "markdown"
  | "image_generation"
  | "audio"
  | "bookmark"
  | "projects"

export type ArtifactWorkspaceViewMode = "preview" | "edit"
export type ArtifactWorkspaceScreen = "browser" | "viewer"

export type ArtifactWorkspaceGraphState = {
  alias: string
  kgID: string
  ready: boolean
}

export type ArtifactWorkspaceState = {
  selectedArtifactId: string | null
  selectedArtifactAgentId: string | null
  workspaceScreen: ArtifactWorkspaceScreen
  filter: ArtifactWorkspaceFilter
  viewMode: ArtifactWorkspaceViewMode
}

type ArtifactWorkspaceStatePayload = {
  version: number
  workspaces: Record<string, ArtifactWorkspaceState>
}

export const ARTIFACT_WORKSPACE_STATE_VERSION = 2

export const ARTIFACT_WORKSPACE_STATE_STORAGE_KEY =
  "ditto-artifact-workspace-state"

const artifactWorkspaceFilters = new Set<ArtifactWorkspaceFilter>([
  "markdown",
  "image_generation",
  "audio",
  "bookmark",
  "projects",
])

const legacyArtifactWorkspaceFilters = new Set(["all", "compactions"])

const workspaceScreens = new Set<ArtifactWorkspaceScreen>(["browser", "viewer"])

const viewModes = new Set<ArtifactWorkspaceViewMode>(["preview", "edit"])

export const defaultArtifactWorkspaceState = (): ArtifactWorkspaceState => ({
  selectedArtifactId: null,
  selectedArtifactAgentId: null,
  workspaceScreen: "browser",
  filter: "markdown",
  viewMode: "preview",
})

export const artifactWorkspaceStateEquals = (
  left: ArtifactWorkspaceState,
  right: ArtifactWorkspaceState
) =>
  left.selectedArtifactId === right.selectedArtifactId &&
  left.selectedArtifactAgentId === right.selectedArtifactAgentId &&
  left.workspaceScreen === right.workspaceScreen &&
  left.filter === right.filter &&
  left.viewMode === right.viewMode

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const normalizeAgentId = (agentId: string | null | undefined) =>
  agentId?.trim() || "main"

const normalizeUserScope = (userId: string | null | undefined) =>
  userId?.trim() || "anonymous"

const normalizeKnowledgeGraphScope = (kgID: string | null | undefined) =>
  kgID?.trim() || "main"

export const artifactWorkspaceGraphScope = (
  graph: ArtifactWorkspaceGraphState
) =>
  graph.ready
    ? normalizeKnowledgeGraphScope(graph.kgID)
    : `unresolved:${encodeURIComponent(graph.alias.trim() || "unknown")}`

export const canPersistArtifactWorkspaceState = (
  graph: ArtifactWorkspaceGraphState
) => graph.ready

export const artifactWorkspaceStateKey = (
  userId: string | null | undefined,
  kgID: string | null | undefined,
  agentId: string | null | undefined
) =>
  `${accountKeyPart(normalizeUserScope(userId))}::${normalizeKnowledgeGraphScope(kgID)}::${normalizeAgentId(agentId)}`

export const normalizeArtifactWorkspaceState = (
  value: Partial<ArtifactWorkspaceState> | unknown
): ArtifactWorkspaceState => {
  const fallback = defaultArtifactWorkspaceState()
  if (!isRecord(value)) return fallback

  const selectedArtifactId =
    typeof value.selectedArtifactId === "string"
      ? value.selectedArtifactId.trim() || null
      : null
  const selectedArtifactAgentId =
    selectedArtifactId && typeof value.selectedArtifactAgentId === "string"
      ? value.selectedArtifactAgentId.trim() || null
      : null
  const workspaceScreen = workspaceScreens.has(
    value.workspaceScreen as ArtifactWorkspaceScreen
  )
    ? (value.workspaceScreen as ArtifactWorkspaceScreen)
    : fallback.workspaceScreen
  const filter =
    typeof value.filter === "string" &&
    legacyArtifactWorkspaceFilters.has(value.filter)
      ? fallback.filter
      : artifactWorkspaceFilters.has(value.filter as ArtifactWorkspaceFilter)
        ? (value.filter as ArtifactWorkspaceFilter)
        : fallback.filter
  const viewMode = viewModes.has(value.viewMode as ArtifactWorkspaceViewMode)
    ? (value.viewMode as ArtifactWorkspaceViewMode)
    : fallback.viewMode

  return {
    selectedArtifactId,
    selectedArtifactAgentId,
    workspaceScreen,
    filter,
    viewMode,
  }
}

export function readArtifactWorkspaceStates(): Record<
  string,
  ArtifactWorkspaceState
> {
  if (typeof localStorage === "undefined") return {}

  try {
    const raw = localStorage.getItem(ARTIFACT_WORKSPACE_STATE_STORAGE_KEY)
    if (!raw) return {}

    const parsed: unknown = JSON.parse(raw)
    if (
      !isRecord(parsed) ||
      parsed.version !== ARTIFACT_WORKSPACE_STATE_VERSION
    ) {
      localStorage.removeItem(ARTIFACT_WORKSPACE_STATE_STORAGE_KEY)
      return {}
    }

    if (!isRecord(parsed.workspaces)) return {}

    const workspaces: Record<string, ArtifactWorkspaceState> = {}
    for (const [key, value] of Object.entries(parsed.workspaces)) {
      if (!key.trim()) continue
      workspaces[key] = normalizeArtifactWorkspaceState(value)
    }
    return workspaces
  } catch (error) {
    console.warn("Failed to read artifact workspace state:", error)
    return {}
  }
}

export function writeArtifactWorkspaceStates(
  workspaces: Record<string, ArtifactWorkspaceState>
) {
  if (typeof localStorage === "undefined") return

  try {
    const payload: ArtifactWorkspaceStatePayload = {
      version: ARTIFACT_WORKSPACE_STATE_VERSION,
      workspaces,
    }
    localStorage.setItem(
      ARTIFACT_WORKSPACE_STATE_STORAGE_KEY,
      JSON.stringify(payload)
    )
  } catch (error) {
    console.warn("Failed to write artifact workspace state:", error)
  }
}

// One key holds every account's places, so the one that left is taken out.
onAccountStorageForgotten((uid, unsavedWork) => {
  if (unsavedWork === "keep") return
  const states = readArtifactWorkspaceStates()
  const own = `${accountKeyPart(uid)}::`
  const kept = Object.entries(states).filter(([key]) => !key.startsWith(own))
  if (kept.length !== Object.keys(states).length)
    writeArtifactWorkspaceStates(Object.fromEntries(kept))
})
