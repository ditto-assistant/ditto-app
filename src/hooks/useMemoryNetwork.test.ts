import { describe, expect, it } from "vitest"
import type { Memory } from "@/types/memory"
import { collectPairIds, MEMORY_NETWORK_KEYS } from "./useMemoryNetwork"

// ============================================================================
// Helper: Create minimal Memory objects for testing
// ============================================================================

function createMemory(id: string, children?: Memory[]): Memory {
  return {
    id,
    timestamp: new Date("2024-01-01"),
    ...(children ? { children } : {}),
  }
}

// ============================================================================
// MEMORY_NETWORK_KEYS
// ============================================================================

describe("MEMORY_NETWORK_KEYS", () => {
  describe("all", () => {
    it("should have a stable base key", () => {
      expect(MEMORY_NETWORK_KEYS.all).toEqual(["memoryNetwork"])
    })

    it("should return the same reference on repeated access", () => {
      expect(MEMORY_NETWORK_KEYS.all).toBe(MEMORY_NETWORK_KEYS.all)
    })
  })

  describe("memories", () => {
    it("should create a key with the memory ID appended", () => {
      expect(MEMORY_NETWORK_KEYS.memories("mem-1")).toEqual([
        "memoryNetwork",
        "memories",
        "mem-1",
      ])
    })

    it("should create unique keys for different memory IDs", () => {
      const key1 = MEMORY_NETWORK_KEYS.memories("mem-1")
      const key2 = MEMORY_NETWORK_KEYS.memories("mem-2")
      expect(key1).not.toEqual(key2)
    })

    it("should handle empty string memory ID", () => {
      expect(MEMORY_NETWORK_KEYS.memories("")).toEqual([
        "memoryNetwork",
        "memories",
        "",
      ])
    })

    it("should produce deterministic output for identical inputs", () => {
      expect(MEMORY_NETWORK_KEYS.memories("x")).toEqual(
        MEMORY_NETWORK_KEYS.memories("x")
      )
    })

    it("should extend the base key", () => {
      const key = MEMORY_NETWORK_KEYS.memories("id")
      expect(key.slice(0, MEMORY_NETWORK_KEYS.all.length)).toEqual(
        MEMORY_NETWORK_KEYS.all
      )
    })
  })

  describe("pairDetails", () => {
    it("should create a key with sorted pair IDs", () => {
      expect(MEMORY_NETWORK_KEYS.pairDetails(["c", "a", "b"])).toEqual([
        "memoryNetwork",
        "pairDetails",
        "a",
        "b",
        "c",
      ])
    })

    it("should produce identical keys regardless of input order", () => {
      const key1 = MEMORY_NETWORK_KEYS.pairDetails(["x", "y", "z"])
      const key2 = MEMORY_NETWORK_KEYS.pairDetails(["z", "x", "y"])
      const key3 = MEMORY_NETWORK_KEYS.pairDetails(["y", "z", "x"])
      expect(key1).toEqual(key2)
      expect(key2).toEqual(key3)
    })

    it("should handle empty pairIds array", () => {
      expect(MEMORY_NETWORK_KEYS.pairDetails([])).toEqual([
        "memoryNetwork",
        "pairDetails",
      ])
    })

    it("should handle single pairId", () => {
      expect(MEMORY_NETWORK_KEYS.pairDetails(["only-one"])).toEqual([
        "memoryNetwork",
        "pairDetails",
        "only-one",
      ])
    })

    it("should handle duplicate pairIds (sort preserves duplicates)", () => {
      const key = MEMORY_NETWORK_KEYS.pairDetails(["a", "a", "b"])
      expect(key).toEqual(["memoryNetwork", "pairDetails", "a", "a", "b"])
    })

    it("should extend the base key", () => {
      const key = MEMORY_NETWORK_KEYS.pairDetails(["id1"])
      expect(key.slice(0, MEMORY_NETWORK_KEYS.all.length)).toEqual(
        MEMORY_NETWORK_KEYS.all
      )
    })

    it("should sort the input array in-place (Array.sort mutates)", () => {
      // Note: Array.sort() mutates the original array. This is acceptable here
      // because TanStack Query creates new arrays on each render cycle anyway.
      const input = ["c", "b", "a"]
      MEMORY_NETWORK_KEYS.pairDetails(input)
      expect(input).toEqual(["a", "b", "c"])
    })
  })
})

// ============================================================================
// collectPairIds
// ============================================================================

describe("collectPairIds", () => {
  describe("basic collection", () => {
    it("should include the root memory ID", () => {
      const root = createMemory("root-1")
      const result = collectPairIds(root, [])
      expect(result).toContain("root-1")
    })

    it("should include IDs from flat children list", () => {
      const root = createMemory("root")
      const children = [createMemory("child-1"), createMemory("child-2")]
      const result = collectPairIds(root, children)
      expect(result).toContain("root")
      expect(result).toContain("child-1")
      expect(result).toContain("child-2")
    })

    it("should return only root ID when children is empty", () => {
      const root = createMemory("root")
      const result = collectPairIds(root, [])
      expect(result).toEqual(["root"])
    })
  })

  describe("nested children (DFS)", () => {
    it("should collect IDs from deeply nested children", () => {
      const root = createMemory("root")
      const grandchild = createMemory("grandchild")
      const child = createMemory("child", [grandchild])
      const result = collectPairIds(root, [child])

      expect(result).toContain("root")
      expect(result).toContain("child")
      expect(result).toContain("grandchild")
    })

    it("should collect IDs from multiple levels of nesting", () => {
      const root = createMemory("root")
      const level3 = createMemory("level-3")
      const level2 = createMemory("level-2", [level3])
      const level1 = createMemory("level-1", [level2])

      const result = collectPairIds(root, [level1])

      expect(result).toContain("root")
      expect(result).toContain("level-1")
      expect(result).toContain("level-2")
      expect(result).toContain("level-3")
      expect(result).toHaveLength(4)
    })

    it("should handle mixed flat and nested children", () => {
      const root = createMemory("root")
      const grandchild = createMemory("grandchild")
      const nestedChild = createMemory("nested", [grandchild])
      const flatChild = createMemory("flat")

      const result = collectPairIds(root, [nestedChild, flatChild])

      expect(result).toContain("root")
      expect(result).toContain("nested")
      expect(result).toContain("grandchild")
      expect(result).toContain("flat")
      expect(result).toHaveLength(4)
    })

    it("should handle wide trees (multiple children per node)", () => {
      const root = createMemory("root")
      const parent = createMemory("parent", [
        createMemory("sibling-1"),
        createMemory("sibling-2"),
        createMemory("sibling-3"),
      ])

      const result = collectPairIds(root, [parent])

      expect(result).toHaveLength(5) // root + parent + 3 siblings
      expect(result).toContain("sibling-1")
      expect(result).toContain("sibling-2")
      expect(result).toContain("sibling-3")
    })
  })

  describe("deduplication", () => {
    it("should deduplicate IDs when root ID appears in children", () => {
      const root = createMemory("shared-id")
      const child = createMemory("shared-id") // same ID as root
      const result = collectPairIds(root, [child])

      // Set-based deduplication: should only appear once
      const unique = new Set(result)
      expect(unique.size).toBe(result.length)
      expect(result).toContain("shared-id")
    })

    it("should deduplicate when same ID appears at multiple levels", () => {
      const root = createMemory("root")
      const dup = createMemory("dup-id")
      const parent = createMemory("parent", [createMemory("dup-id")])

      const result = collectPairIds(root, [dup, parent])

      const unique = new Set(result)
      expect(unique.size).toBe(result.length)
      expect(result).toContain("root")
      expect(result).toContain("dup-id")
      expect(result).toContain("parent")
    })
  })

  describe("edge cases", () => {
    it("should handle memories without children property", () => {
      const root: Memory = { id: "root", timestamp: new Date() }
      const child: Memory = { id: "child", timestamp: new Date() }
      const result = collectPairIds(root, [child])

      expect(result).toContain("root")
      expect(result).toContain("child")
    })

    it("should handle memories with empty children array", () => {
      const root = createMemory("root")
      const child = createMemory("child", [])
      const result = collectPairIds(root, [child])

      expect(result).toContain("root")
      expect(result).toContain("child")
      expect(result).toHaveLength(2)
    })

    it("should handle large flat lists efficiently", () => {
      const root = createMemory("root")
      const children = Array.from({ length: 100 }, (_, i) =>
        createMemory(`child-${i}`)
      )

      const result = collectPairIds(root, children)

      expect(result).toHaveLength(101) // root + 100 children
      expect(result).toContain("root")
      expect(result).toContain("child-0")
      expect(result).toContain("child-99")
    })

    it("should handle deeply nested tree (depth = 20)", () => {
      const root = createMemory("root")

      // Build a chain: level-19 -> level-18 -> ... -> level-0
      let current = createMemory("level-0")
      for (let i = 1; i < 20; i++) {
        current = createMemory(`level-${i}`, [current])
      }

      const result = collectPairIds(root, [current])

      expect(result).toHaveLength(21) // root + 20 levels
      expect(result).toContain("root")
      expect(result).toContain("level-0")
      expect(result).toContain("level-19")
    })
  })
})

// ============================================================================
// createMemoryNetwork (optional mode — no provider needed)
// ============================================================================

describe("createMemoryNetwork", () => {
  describe("optional mode (outside provider)", () => {
    // createMemoryNetwork({ optional: true }) returns a no-op stub
    // We can't easily test this without SolidJS rendering context,
    // but we can verify the module exports are correct
    it("should export MEMORY_NETWORK_KEYS", () => {
      expect(MEMORY_NETWORK_KEYS).toBeDefined()
      expect(MEMORY_NETWORK_KEYS.all).toBeDefined()
      expect(MEMORY_NETWORK_KEYS.memories).toBeTypeOf("function")
      expect(MEMORY_NETWORK_KEYS.pairDetails).toBeTypeOf("function")
    })

    it("should export collectPairIds as a function", () => {
      expect(collectPairIds).toBeTypeOf("function")
    })
  })
})
