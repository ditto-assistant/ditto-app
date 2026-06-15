import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  ARTIFACT_WORKSPACE_STATE_STORAGE_KEY,
  ARTIFACT_WORKSPACE_STATE_VERSION,
  artifactWorkspaceStateEquals,
  artifactWorkspaceStateKey,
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

  it("keys state by user and agent, defaulting missing agent ids to main", () => {
    expect(artifactWorkspaceStateKey("user-1", "agent-1")).toBe(
      "user-1::agent-1"
    )
    expect(artifactWorkspaceStateKey("user-1", null)).toBe("user-1::main")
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
            filter: "markdown",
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

  it("normalizes legacy all filter state to docs", () => {
    expect(
      normalizeArtifactWorkspaceState({
        filter: "all",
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
