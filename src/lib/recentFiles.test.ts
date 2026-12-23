import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  readRecentFiles,
  recentFileAccessedAt,
  recentFilesStorageKey,
  recordRecentFile,
  sortRecentArtifacts,
} from "./recentFiles"

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  }
}

function artifact(id: string, agentId = "main"): AgentArtifact {
  return { id, agentId } as AgentArtifact
}

describe("V2 recent files", () => {
  it("moves the most recently opened real file to the front", () => {
    const storage = memoryStorage()
    recordRecentFile("user-1", "", artifact("alpha"), 100, storage)
    recordRecentFile("user-1", "", artifact("bravo"), 200, storage)
    recordRecentFile("user-1", "", artifact("alpha"), 300, storage)

    expect(readRecentFiles("user-1", "", storage)).toEqual([
      { agentId: "main", artifactId: "alpha", accessedAt: 300 },
      { agentId: "main", artifactId: "bravo", accessedAt: 200 },
    ])
  })

  it("isolates activity by user and knowledge graph", () => {
    const storage = memoryStorage()
    recordRecentFile("user-1", "graph-a", artifact("alpha"), 100, storage)

    expect(readRecentFiles("user-2", "graph-a", storage)).toEqual([])
    expect(readRecentFiles("user-1", "graph-b", storage)).toEqual([])
    expect(recentFilesStorageKey("user-1", "graph-a")).not.toBe(
      recentFilesStorageKey("user-1", "graph-b")
    )
  })

  it("orders only files present in the current real directory", () => {
    const entries = [
      { agentId: "main", artifactId: "bravo", accessedAt: 200 },
      { agentId: "agent-9", artifactId: "alpha", accessedAt: 100 },
    ]
    const alpha = artifact("alpha", "agent-9")
    const bravo = artifact("bravo")

    expect(sortRecentArtifacts([alpha, bravo], entries)).toEqual([bravo, alpha])
    expect(recentFileAccessedAt(alpha, entries)).toBe(100)
  })

  it("drops corrupt and duplicate stored entries", () => {
    const storage = memoryStorage()
    storage.setItem(
      recentFilesStorageKey("user-1", ""),
      JSON.stringify([
        { agentId: "main", artifactId: "alpha", accessedAt: 200 },
        { agentId: "main", artifactId: "alpha", accessedAt: 100 },
        { artifactId: "broken" },
      ])
    )

    expect(readRecentFiles("user-1", "", storage)).toEqual([
      { agentId: "main", artifactId: "alpha", accessedAt: 200 },
    ])
  })
})
