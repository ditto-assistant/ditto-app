import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  forgetRecentFile,
  readRecentFiles,
  RECENT_FILES_LIMIT,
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

  it("forgets a deleted file and leaves the others alone", () => {
    const storage = memoryStorage()
    recordRecentFile("user-1", "", artifact("alpha"), 100, storage)
    recordRecentFile("user-1", "", artifact("bravo"), 200, storage)
    recordRecentFile("user-1", "graph-a", artifact("alpha"), 100, storage)

    forgetRecentFile("user-1", "", artifact("alpha", ""), storage)

    expect(readRecentFiles("user-1", "", storage)).toEqual([
      { agentId: "main", artifactId: "bravo", accessedAt: 200 },
    ])
    expect(readRecentFiles("user-1", "graph-a", storage)).toHaveLength(1)
  })

  describe("when the list is full", () => {
    // "kept" is the oldest entry; the rest were opened later, then deleted.
    const fullStorage = () => {
      const storage = memoryStorage()
      recordRecentFile("user-1", "", artifact("kept"), 1, storage)
      for (let index = 2; index <= RECENT_FILES_LIMIT; index += 1)
        recordRecentFile(
          "user-1",
          "",
          artifact(`gone-${index}`),
          index,
          storage
        )
      return storage
    }
    const ids = (storage: ReturnType<typeof memoryStorage>) =>
      readRecentFiles("user-1", "", storage).map((entry) => entry.artifactId)

    it("makes room with the oldest file the Library no longer lists", () => {
      const storage = fullStorage()

      // "new" isn't listed yet, and still keeps its place.
      recordRecentFile(
        "user-1",
        "",
        artifact("new"),
        100,
        storage,
        new Set(["main:kept"])
      )

      expect(ids(storage)).toHaveLength(RECENT_FILES_LIMIT)
      expect(ids(storage)[0]).toBe("new")
      expect(ids(storage)).toContain("kept")
      expect(ids(storage)).not.toContain("gone-2")
      expect(ids(storage)).toContain("gone-3")
    })

    it("drops the oldest file when the Library's files aren't known", () => {
      const storage = fullStorage()

      recordRecentFile("user-1", "", artifact("new"), 100, storage)

      expect(ids(storage)).not.toContain("kept")
      expect(ids(storage)).toContain("gone-2")
    })
  })

  it("keeps an unlisted file while there is room", () => {
    const storage = memoryStorage()
    recordRecentFile("user-1", "", artifact("archived"), 100, storage)
    recordRecentFile("user-1", "", artifact("new"), 200, storage, new Set())

    expect(readRecentFiles("user-1", "", storage)).toHaveLength(2)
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
