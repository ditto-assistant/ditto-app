import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  ARTIFACT_WORKSPACE_STATE_STORAGE_KEY,
  ARTIFACT_WORKSPACE_STATE_VERSION,
  artifactWorkspaceGraphScope,
  artifactWorkspaceStateEquals,
  artifactWorkspaceStateKey,
  canPersistArtifactWorkspaceState,
  defaultArtifactWorkspaceState,
  normalizeArtifactWorkspaceState,
  readArtifactWorkspaceStates,
  writeArtifactWorkspaceStates,
} from "@/lib/artifactWorkspaceState"

describe("artifactWorkspaceState", () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal("localStorage", {
      clear: vi.fn(() => store.clear()),
      getItem: vi.fn((key: string) => store.get(key) ?? null),
      removeItem: vi.fn((key: string) => store.delete(key)),
      setItem: vi.fn((key: string, value: string) => {
        store.set(key, value)
      }),
    })
  })

  it("keys state by user, knowledge graph, and agent", () => {
    expect(artifactWorkspaceStateKey("user-1", "kg-shared", "agent-1")).toBe(
      "user-1::kg-shared::agent-1"
    )
    expect(artifactWorkspaceStateKey("user-1", "", null)).toBe(
      "user-1::main::main"
    )
  })

  it("isolates selected artifacts across graph and account switches", () => {
    const sharedKey = artifactWorkspaceStateKey(
      "user-1",
      "app_feedback-triager_owner",
      null
    )
    const mainKey = artifactWorkspaceStateKey("user-1", "", null)
    const otherAccountKey = artifactWorkspaceStateKey(
      "user-2",
      "app_feedback-triager_owner",
      null
    )

    writeArtifactWorkspaceStates({
      [sharedKey]: {
        ...defaultArtifactWorkspaceState(),
        selectedArtifactId: "shared-docx",
        selectedArtifactAgentId: "job-shared",
        workspaceScreen: "viewer",
      },
    })

    const states = readArtifactWorkspaceStates()
    expect(states[sharedKey]?.selectedArtifactId).toBe("shared-docx")
    expect(states[mainKey]).toBeUndefined()
    expect(states[otherAccountKey]).toBeUndefined()
  })

  it("does not alias a loading non-main graph to main before resolution", () => {
    const loadingGraph = {
      alias: "omniaura/feedback-triager-51e1d2",
      kgID: "",
      ready: false,
    }
    const resolvedGraph = {
      ...loadingGraph,
      kgID: "app_feedback-triager-51e1d2_owner",
      ready: true,
    }
    const loadingKey = artifactWorkspaceStateKey(
      "user-1",
      artifactWorkspaceGraphScope(loadingGraph),
      null
    )
    const resolvedKey = artifactWorkspaceStateKey(
      "user-1",
      artifactWorkspaceGraphScope(resolvedGraph),
      null
    )

    expect(loadingKey).toBe(
      "user-1::unresolved:omniaura%2Ffeedback-triager-51e1d2::main"
    )
    expect(loadingKey).not.toBe(artifactWorkspaceStateKey("user-1", "", null))
    expect(canPersistArtifactWorkspaceState(loadingGraph)).toBe(false)
    expect(resolvedKey).toBe("user-1::app_feedback-triager-51e1d2_owner::main")
    expect(canPersistArtifactWorkspaceState(resolvedGraph)).toBe(true)
  })

  it("round-trips versioned workspace state", () => {
    writeArtifactWorkspaceStates({
      "user-1::agent-1": {
        selectedArtifactId: "artifact-1",
        selectedArtifactAgentId: "agent-1",
        workspaceScreen: "viewer",
        filter: "audio",
        viewMode: "preview",
      },
      "user-1::agent-2": defaultArtifactWorkspaceState(),
    })

    expect(readArtifactWorkspaceStates()).toEqual({
      "user-1::agent-1": {
        selectedArtifactId: "artifact-1",
        selectedArtifactAgentId: "agent-1",
        workspaceScreen: "viewer",
        filter: "audio",
        viewMode: "preview",
      },
      "user-1::agent-2": defaultArtifactWorkspaceState(),
    })
  })

  it("drops cached state when the stored schema version changes", () => {
    localStorage.setItem(
      ARTIFACT_WORKSPACE_STATE_STORAGE_KEY,
      JSON.stringify({
        version: ARTIFACT_WORKSPACE_STATE_VERSION + 1,
        workspaces: {
          "user-1::agent-1": {
            selectedArtifactId: "artifact-1",
            workspaceScreen: "viewer",
            filter: "all",
            viewMode: "preview",
          },
        },
      })
    )

    expect(readArtifactWorkspaceStates()).toEqual({})
    expect(
      localStorage.getItem(ARTIFACT_WORKSPACE_STATE_STORAGE_KEY)
    ).toBeNull()
  })

  it("normalizes invalid workspace fields back to the default state shape", () => {
    expect(
      normalizeArtifactWorkspaceState({
        selectedArtifactId: "  artifact-1  ",
        selectedArtifactAgentId: "  agent-1  ",
        workspaceScreen: "missing",
        filter: "unknown",
        viewMode: "source",
      })
    ).toEqual({
      selectedArtifactId: "artifact-1",
      selectedArtifactAgentId: "agent-1",
      workspaceScreen: "browser",
      filter: "markdown",
      viewMode: "preview",
    })
  })

  it("normalizes legacy all and compactions filter states to docs", () => {
    expect(
      normalizeArtifactWorkspaceState({
        filter: "all",
      })
    ).toMatchObject({
      filter: "markdown",
    })
    expect(
      normalizeArtifactWorkspaceState({
        filter: "compactions",
      })
    ).toMatchObject({
      filter: "markdown",
    })
  })

  it("compares workspace state by fields instead of object identity", () => {
    const current = defaultArtifactWorkspaceState()
    const equivalent = defaultArtifactWorkspaceState()
    const changed = {
      ...current,
      selectedArtifactId: "artifact-1",
      selectedArtifactAgentId: "agent-1",
    }

    expect(artifactWorkspaceStateEquals(current, equivalent)).toBe(true)
    expect(artifactWorkspaceStateEquals(current, changed)).toBe(false)
  })
})
