import { describe, expect, it } from "vitest"
import { queryKeys } from "./queryKeys"

describe("queryKeys", () => {
  // ============================================================================
  // User keys
  // ============================================================================
  describe("user", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.user.all).toEqual(["user"])
    })

    it("should create detail key with uid appended", () => {
      expect(queryKeys.user.detail("user-123")).toEqual(["user", "user-123"])
    })

    it("should create unique detail keys for different uids", () => {
      const key1 = queryKeys.user.detail("alice")
      const key2 = queryKeys.user.detail("bob")
      expect(key1).not.toEqual(key2)
      expect(key1).toEqual(["user", "alice"])
      expect(key2).toEqual(["user", "bob"])
    })

    it("should create avatar key with photoURL", () => {
      const url = "https://example.com/photo.jpg"
      expect(queryKeys.user.avatar(url)).toEqual(["avatar", url])
    })

    it("should handle empty string uid in detail", () => {
      expect(queryKeys.user.detail("")).toEqual(["user", ""])
    })

    it("should handle special characters in photoURL", () => {
      const url = "https://example.com/photo?size=200&format=webp"
      expect(queryKeys.user.avatar(url)).toEqual(["avatar", url])
    })

    it("should produce detail keys that extend the base key", () => {
      const detail = queryKeys.user.detail("uid-1")
      expect(detail.slice(0, queryKeys.user.all.length)).toEqual(
        queryKeys.user.all
      )
    })
  })

  // ============================================================================
  // Model preferences keys
  // ============================================================================
  describe("modelPreferences", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.modelPreferences.all).toEqual(["modelPreferences"])
    })

    it("should create byUser key with uid appended", () => {
      expect(queryKeys.modelPreferences.byUser("user-456")).toEqual([
        "modelPreferences",
        "user-456",
      ])
    })

    it("should produce byUser keys that extend the base key", () => {
      const byUser = queryKeys.modelPreferences.byUser("uid")
      expect(byUser.slice(0, queryKeys.modelPreferences.all.length)).toEqual(
        queryKeys.modelPreferences.all
      )
    })
  })

  // ============================================================================
  // Memory count keys
  // ============================================================================
  describe("memoryCount", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.memoryCount.all).toEqual(["memory-count"])
    })

    it("should create byUser key with uid appended", () => {
      expect(queryKeys.memoryCount.byUser("user-789")).toEqual([
        "memory-count",
        "user-789",
      ])
    })

    it("should produce byUser keys that extend the base key", () => {
      const byUser = queryKeys.memoryCount.byUser("uid")
      expect(byUser.slice(0, queryKeys.memoryCount.all.length)).toEqual(
        queryKeys.memoryCount.all
      )
    })
  })

  // ============================================================================
  // Prompt storage keys
  // ============================================================================
  describe("promptStorage", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.promptStorage.all).toEqual(["promptStorage"])
    })

    it("should create byUser key with uid appended", () => {
      expect(queryKeys.promptStorage.byUser("user-abc")).toEqual([
        "promptStorage",
        "user-abc",
      ])
    })

    it("should produce byUser keys that extend the base key", () => {
      const byUser = queryKeys.promptStorage.byUser("uid")
      expect(byUser.slice(0, queryKeys.promptStorage.all.length)).toEqual(
        queryKeys.promptStorage.all
      )
    })
  })

  // ============================================================================
  // Top subjects keys
  // ============================================================================
  describe("topSubjects", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.topSubjects.all).toEqual(["top-subjects"])
    })

    it("should create byUser key with uid appended", () => {
      expect(queryKeys.topSubjects.byUser("user-def")).toEqual([
        "top-subjects",
        "user-def",
      ])
    })

    it("should produce byUser keys that extend the base key", () => {
      const byUser = queryKeys.topSubjects.byUser("uid")
      expect(byUser.slice(0, queryKeys.topSubjects.all.length)).toEqual(
        queryKeys.topSubjects.all
      )
    })
  })

  // ============================================================================
  // Personality sync keys
  // ============================================================================
  describe("personalitySync", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.personalitySync.all).toEqual(["personality-sync"])
    })

    it("should create jobStatus key with uid", () => {
      expect(queryKeys.personalitySync.jobStatus("user-1")).toEqual([
        "personality-sync",
        "job",
        "user-1",
      ])
    })

    it("should create lastSync key with uid", () => {
      expect(queryKeys.personalitySync.lastSync("user-1")).toEqual([
        "personality-sync",
        "lastSync",
        "user-1",
      ])
    })

    it("should produce different keys for jobStatus vs lastSync", () => {
      const job = queryKeys.personalitySync.jobStatus("same-user")
      const sync = queryKeys.personalitySync.lastSync("same-user")
      expect(job).not.toEqual(sync)
      // Both should share the base prefix
      expect(job[0]).toBe(sync[0])
      // But differ in discriminator segment
      expect(job[1]).toBe("job")
      expect(sync[1]).toBe("lastSync")
    })

    it("should produce keys that extend the base key", () => {
      const jobKey = queryKeys.personalitySync.jobStatus("uid")
      const syncKey = queryKeys.personalitySync.lastSync("uid")
      expect(jobKey.slice(0, queryKeys.personalitySync.all.length)).toEqual(
        queryKeys.personalitySync.all
      )
      expect(syncKey.slice(0, queryKeys.personalitySync.all.length)).toEqual(
        queryKeys.personalitySync.all
      )
    })
  })

  // ============================================================================
  // LLM models keys
  // ============================================================================
  describe("llmModels", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.llmModels.all).toEqual(["llmModel"])
    })

    it("should create detail key with modelId and uid", () => {
      expect(queryKeys.llmModels.detail("gpt-4", "user-1")).toEqual([
        "llmModel",
        "gpt-4",
        "user-1",
      ])
    })

    it("should create unique keys for different model/user combinations", () => {
      const key1 = queryKeys.llmModels.detail("gpt-4", "alice")
      const key2 = queryKeys.llmModels.detail("gpt-4", "bob")
      const key3 = queryKeys.llmModels.detail("claude-3", "alice")
      expect(key1).not.toEqual(key2)
      expect(key1).not.toEqual(key3)
      expect(key2).not.toEqual(key3)
    })

    it("should produce detail keys that extend the base key", () => {
      const detail = queryKeys.llmModels.detail("model", "uid")
      expect(detail.slice(0, queryKeys.llmModels.all.length)).toEqual(
        queryKeys.llmModels.all
      )
    })
  })

  // ============================================================================
  // Services keys
  // ============================================================================
  describe("services", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.services.all).toEqual(["services"])
    })

    it("should create promptModels key with uid", () => {
      expect(queryKeys.services.promptModels("user-1")).toEqual([
        "services",
        "prompt",
        "user-1",
      ])
    })

    it("should produce promptModels keys that extend the base key", () => {
      const key = queryKeys.services.promptModels("uid")
      expect(key.slice(0, queryKeys.services.all.length)).toEqual(
        queryKeys.services.all
      )
    })
  })

  // ============================================================================
  // Subscription keys
  // ============================================================================
  describe("subscription", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.subscription.all).toEqual(["subscription"])
    })

    it("should create tiers key", () => {
      expect(queryKeys.subscription.tiers()).toEqual(["subscription", "tiers"])
    })

    it("should produce tiers keys that extend the base key", () => {
      const tiers = queryKeys.subscription.tiers()
      expect(tiers.slice(0, queryKeys.subscription.all.length)).toEqual(
        queryKeys.subscription.all
      )
    })
  })

  // ============================================================================
  // Terms of service keys
  // ============================================================================
  describe("termsOfService", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.termsOfService.all).toEqual(["termsOfService"])
    })

    it("should create document key with version", () => {
      expect(queryKeys.termsOfService.document("2.0")).toEqual([
        "termsOfService",
        "2.0",
      ])
    })

    it("should create status key with uid", () => {
      expect(queryKeys.termsOfService.status("user-1")).toEqual([
        "termsOfService",
        "status",
        "user-1",
      ])
    })

    it("should produce different keys for document vs status", () => {
      const doc = queryKeys.termsOfService.document("1.0")
      const status = queryKeys.termsOfService.status("1.0")
      expect(doc).not.toEqual(status)
      // document key: ["termsOfService", "1.0"]
      // status key: ["termsOfService", "status", "1.0"]
      expect(doc).toHaveLength(2)
      expect(status).toHaveLength(3)
    })

    it("should produce keys that extend the base key", () => {
      const doc = queryKeys.termsOfService.document("v1")
      const status = queryKeys.termsOfService.status("uid")
      expect(doc.slice(0, queryKeys.termsOfService.all.length)).toEqual(
        queryKeys.termsOfService.all
      )
      expect(status.slice(0, queryKeys.termsOfService.all.length)).toEqual(
        queryKeys.termsOfService.all
      )
    })
  })

  // ============================================================================
  // What's new keys
  // ============================================================================
  describe("whatsNew", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.whatsNew.all).toEqual(["whatsNew"])
    })

    it("should create dismissedVersions key with uid", () => {
      expect(queryKeys.whatsNew.dismissedVersions("user-1")).toEqual([
        "whatsNew",
        "dismissed",
        "user-1",
      ])
    })

    it("should produce dismissedVersions keys that extend the base key", () => {
      const key = queryKeys.whatsNew.dismissedVersions("uid")
      expect(key.slice(0, queryKeys.whatsNew.all.length)).toEqual(
        queryKeys.whatsNew.all
      )
    })
  })

  // ============================================================================
  // Memory network keys
  // ============================================================================
  describe("memoryNetwork", () => {
    it("should have a stable base key", () => {
      expect(queryKeys.memoryNetwork.all).toEqual(["memoryNetwork"])
    })

    it("should create memories key with memoryId", () => {
      expect(queryKeys.memoryNetwork.memories("mem-1")).toEqual([
        "memoryNetwork",
        "memories",
        "mem-1",
      ])
    })

    it("should create pairDetails key with sorted pairIds", () => {
      // The implementation sorts pairIds for cache consistency
      expect(queryKeys.memoryNetwork.pairDetails(["c", "a", "b"])).toEqual([
        "memoryNetwork",
        "pairDetails",
        "a",
        "b",
        "c",
      ])
    })

    it("should produce identical pairDetails keys regardless of input order", () => {
      const key1 = queryKeys.memoryNetwork.pairDetails(["x", "y", "z"])
      const key2 = queryKeys.memoryNetwork.pairDetails(["z", "x", "y"])
      const key3 = queryKeys.memoryNetwork.pairDetails(["y", "z", "x"])
      expect(key1).toEqual(key2)
      expect(key2).toEqual(key3)
    })

    it("should handle empty pairIds array", () => {
      expect(queryKeys.memoryNetwork.pairDetails([])).toEqual([
        "memoryNetwork",
        "pairDetails",
      ])
    })

    it("should handle single pairId", () => {
      expect(queryKeys.memoryNetwork.pairDetails(["only-one"])).toEqual([
        "memoryNetwork",
        "pairDetails",
        "only-one",
      ])
    })

    it("should handle duplicate pairIds", () => {
      const key = queryKeys.memoryNetwork.pairDetails(["a", "a", "b"])
      expect(key).toEqual(["memoryNetwork", "pairDetails", "a", "a", "b"])
    })

    it("should produce keys that extend the base key", () => {
      const memories = queryKeys.memoryNetwork.memories("id")
      const pairs = queryKeys.memoryNetwork.pairDetails(["id1"])
      expect(memories.slice(0, queryKeys.memoryNetwork.all.length)).toEqual(
        queryKeys.memoryNetwork.all
      )
      expect(pairs.slice(0, queryKeys.memoryNetwork.all.length)).toEqual(
        queryKeys.memoryNetwork.all
      )
    })
  })

  // ============================================================================
  // Cross-cutting concerns
  // ============================================================================
  describe("cross-cutting", () => {
    it("should have unique base keys across all domains", () => {
      const baseKeys = [
        queryKeys.user.all,
        queryKeys.modelPreferences.all,
        queryKeys.memoryCount.all,
        queryKeys.promptStorage.all,
        queryKeys.topSubjects.all,
        queryKeys.personalitySync.all,
        queryKeys.llmModels.all,
        queryKeys.services.all,
        queryKeys.subscription.all,
        queryKeys.termsOfService.all,
        queryKeys.whatsNew.all,
        queryKeys.memoryNetwork.all,
      ]
      const serialized = baseKeys.map((k) => JSON.stringify(k))
      const unique = new Set(serialized)
      expect(unique.size).toBe(baseKeys.length)
    })

    it("should return readonly arrays (as const)", () => {
      // Verify the keys are readonly tuples by checking they are arrays
      // TypeScript enforces readonly at compile time, but we can verify structure
      expect(Array.isArray(queryKeys.user.all)).toBe(true)
      expect(Array.isArray(queryKeys.user.detail("uid"))).toBe(true)
      expect(Array.isArray(queryKeys.memoryNetwork.pairDetails([]))).toBe(true)
    })

    it("should not mutate base keys when creating derived keys", () => {
      // Snapshot the base keys
      const userAllBefore = [...queryKeys.user.all]
      const memoryAllBefore = [...queryKeys.memoryNetwork.all]

      // Generate derived keys
      queryKeys.user.detail("test")
      queryKeys.user.avatar("https://example.com")
      queryKeys.memoryNetwork.memories("mem-1")
      queryKeys.memoryNetwork.pairDetails(["a", "b"])

      // Base keys should be unchanged
      expect(queryKeys.user.all).toEqual(userAllBefore)
      expect(queryKeys.memoryNetwork.all).toEqual(memoryAllBefore)
    })

    it("should produce stable output for identical inputs (deterministic)", () => {
      // Call each factory twice with same args and verify equality
      expect(queryKeys.user.detail("x")).toEqual(queryKeys.user.detail("x"))
      expect(queryKeys.llmModels.detail("m", "u")).toEqual(
        queryKeys.llmModels.detail("m", "u")
      )
      expect(queryKeys.memoryNetwork.pairDetails(["a", "b"])).toEqual(
        queryKeys.memoryNetwork.pairDetails(["a", "b"])
      )
      expect(queryKeys.personalitySync.jobStatus("u")).toEqual(
        queryKeys.personalitySync.jobStatus("u")
      )
    })
  })
})
