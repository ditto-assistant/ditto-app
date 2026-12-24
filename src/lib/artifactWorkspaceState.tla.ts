/**
 * Formal TLA-ts spec for `src/lib/artifactWorkspaceState.ts`.
 *
 * Imports the real production workspace state helpers directly and verifies:
 * - `normalizeArtifactWorkspaceState` always produces valid screen, filter,
 *   and viewMode values, migrates legacy filters ("all", "compactions") to
 *   "markdown", and clears `selectedArtifactAgentId` whenever
 *   `selectedArtifactId` is null/empty.
 * - `artifactWorkspaceGraphScope` and `canPersistArtifactWorkspaceState` keep
 *   unresolved graphs isolated from resolved knowledge graph scopes and never
 *   allow persistence while `ready` is false.
 * - `artifactWorkspaceStateKey` always normalizes empty user/kg/agent scopes
 *   to non-empty defaults ("anonymous", "main", "main").
 */

import {
  artifactWorkspaceGraphScope,
  type ArtifactWorkspaceGraphState,
  type ArtifactWorkspaceState,
  artifactWorkspaceStateEquals,
  artifactWorkspaceStateKey,
  canPersistArtifactWorkspaceState,
  defaultArtifactWorkspaceState,
  normalizeArtifactWorkspaceState,
} from "./artifactWorkspaceState.ts"

const VALID_FILTERS = new Set([
  "markdown",
  "image_generation",
  "audio",
  "bookmark",
  "projects",
])
const VALID_SCREENS = new Set(["browser", "viewer"])
const VALID_MODES = new Set(["preview", "edit"])

let state: ArtifactWorkspaceState = defaultArtifactWorkspaceState()
let graph: ArtifactWorkspaceGraphState = {
  alias: "team",
  kgID: "",
  ready: false,
}
let scopeKey = artifactWorkspaceStateKey("", "", "")
let persisted: ArtifactWorkspaceState | null = null
let persistedWhileUnready = false
let ops = 0
const MAX_OPS = 4

export function selectArtifact(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  state = normalizeArtifactWorkspaceState({
    ...state,
    selectedArtifactId: " art-1 ",
    selectedArtifactAgentId: " agent-2 ",
    workspaceScreen: "viewer",
    viewMode: "edit",
  })
}

export function clearSelectionWithStaleAgent(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  state = normalizeArtifactWorkspaceState({
    ...state,
    selectedArtifactId: "   ",
    selectedArtifactAgentId: "agent-2",
  })
}

export function applyLegacyFilter(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  state = normalizeArtifactWorkspaceState({
    ...state,
    filter: "compactions" as ArtifactWorkspaceState["filter"],
    workspaceScreen: "invalid" as ArtifactWorkspaceState["workspaceScreen"],
    viewMode: "invalid" as ArtifactWorkspaceState["viewMode"],
  })
}

export function switchFilterToProjects(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  state = normalizeArtifactWorkspaceState({
    ...state,
    filter: "projects",
    workspaceScreen: "browser",
    viewMode: "preview",
  })
}

export function resolveGraph(): void {
  if (ops >= MAX_OPS || graph.ready) return
  ops = ops + 1
  graph = { alias: "team", kgID: "kg-42", ready: true }
  scopeKey = artifactWorkspaceStateKey("u1", graph.kgID, "agent-2")
}

export function unresolveGraph(): void {
  if (ops >= MAX_OPS || !graph.ready) return
  ops = ops + 1
  graph = { alias: "team", kgID: "", ready: false }
  scopeKey = artifactWorkspaceStateKey("u1", "", "")
}

export function persistIfAllowed(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  if (canPersistArtifactWorkspaceState(graph)) {
    if (!graph.ready) {
      persistedWhileUnready = true
    }
    persisted = state
  }
}

export function invNormalizedEnumsValid(): boolean {
  return (
    VALID_FILTERS.has(state.filter) &&
    VALID_SCREENS.has(state.workspaceScreen) &&
    VALID_MODES.has(state.viewMode)
  )
}

export function invAgentIdRequiresArtifactId(): boolean {
  return (
    state.selectedArtifactId !== null || state.selectedArtifactAgentId === null
  )
}

export function invNormalizationIdempotent(): boolean {
  return artifactWorkspaceStateEquals(
    state,
    normalizeArtifactWorkspaceState(state)
  )
}

export function invGraphScopeMatchesReadiness(): boolean {
  const scope = artifactWorkspaceGraphScope(graph)
  if (graph.ready) {
    return !scope.startsWith("unresolved:") && scope.length > 0
  }
  return scope.startsWith("unresolved:")
}

export function invNeverPersistsWhileUnready(): boolean {
  return !persistedWhileUnready
}

export function invScopeKeyHasThreeNonEmptySegments(): boolean {
  const parts = scopeKey.split("::")
  return parts.length === 3 && parts.every((part) => part.length > 0)
}

export function invPersistedStateValid(): boolean {
  return (
    persisted === null ||
    (VALID_FILTERS.has(persisted.filter) &&
      (persisted.selectedArtifactId !== null ||
        persisted.selectedArtifactAgentId === null))
  )
}
