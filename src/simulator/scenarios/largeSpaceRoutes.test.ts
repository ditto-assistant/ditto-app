import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

afterEach(() => {
  window.sessionStorage.clear()
  window.history.replaceState({}, "", "/")
  vi.resetModules()
  vi.restoreAllMocks()
})

describe("DITTO-2802 graph-scoped offline routes", () => {
  it.each([
    ["large-space-20k", 20_000],
    ["large-space-50k", 50_000],
  ] as const)(
    "serves the corpus in %s, without replacing Main",
    async (scenario, count) => {
      window.sessionStorage.clear()
      window.history.replaceState(
        {},
        "",
        `/?scenario=${scenario}&graph=omniaura/ditto&simWire=1`
      )
      vi.resetModules()
      const largeSpace = await import("./largeSpace")
      const materialize = vi.spyOn(largeSpace, "largeSpaceSubjects")
      const { fetchDittoAPI } = await import("../mockFetchDittoAPI")
      const { fetchWithDittoHeaders } = await import("../mockFetch")
      const clone = vi
        .spyOn(Response.prototype, "clone")
        .mockImplementation(() => {
          throw new Error("Byte counting must not clone a response")
        })
      const base = "/api/v4/users/sim-user-001/kg/subjects/top"
      const bookmark = await fetchWithDittoHeaders(
        "/api/v5/agents/main/artifacts/sim-bookmark-1/content"
      )
      expect(bookmark.status).toBe(200)
      expect(await bookmark.json()).toMatchObject({
        conversationId: "sim-pair-1",
      })
      const missingArtifact = await fetchWithDittoHeaders(
        "/api/v5/agents/main/artifacts/missing-synthetic/content"
      )
      expect(missingArtifact.status).toBe(404)
      expect(await missingArtifact.json()).toEqual({
        error: "artifact not found",
      })
      const first = await (
        await fetchWithDittoHeaders(
          `${base}?kg=app_ditto_simulator&limit=15&offset=0`
        )
      ).json()
      const second = await (
        await fetchWithDittoHeaders(
          `${base}?kg=app_ditto_simulator&limit=15&offset=15`
        )
      ).json()
      expect(first.results).toHaveLength(15)
      expect(first.metadata.totalCount).toBe(count / 10)
      expect(second.results[0].id).not.toBe(first.results[0].id)
      expect(first.results[0].subjectText).toContain("Router latency")
      expect(first.results[0].isKeySubject).toBe(false)
      const main = await (
        await fetchWithDittoHeaders(`${base}?limit=15`)
      ).json()
      expect(main.metadata.totalCount).not.toBe(count / 10)
      const result = await fetchDittoAPI(
        "/api/v2/users/sim-user-001/conversation-count?kg=app_ditto_simulator",
        z.object({ count: z.number() })
      )
      expect(result).toEqual({ ok: { count } })
      const overview = await fetchDittoAPI(
        "/api/v4/users/sim-user-001/kg/graph?kg=app_ditto_simulator&mode=overview",
        z.object({ clusters: z.array(z.object({ size: z.number() })) })
      )
      const status = await fetchDittoAPI(
        "/api/v4/users/sim-user-001/kg/atlas/status?kg=app_ditto_simulator",
        z.object({ totalSubjects: z.number(), edgeCount: z.number() })
      )
      expect(status.ok).toEqual({
        totalSubjects: count / 10,
        edgeCount: 3 * (count / 10) - 130,
      })
      const prefix = await fetchDittoAPI(
        "/api/v4/users/sim-user-001/memories/top-subjects?kg=app_ditto_simulator&memoryLimit=2.5&limit=1",
        z.object({
          memories: z.array(z.unknown()),
          subjects: z.array(z.unknown()),
        })
      )
      expect(prefix.ok?.memories).toHaveLength(2)
      expect(prefix.ok?.subjects).toHaveLength(1)
      expect(materialize).not.toHaveBeenCalled()
      expect(overview.ok?.clusters).toHaveLength(32)
      expect(
        overview.ok?.clusters.reduce((sum, cluster) => sum + cluster.size, 0)
      ).toBe(count / 10)
      const subject = await fetchDittoAPI(
        `/api/v5/users/sim-user-001/kg/subjects/${first.results[0].id}?kg=app_ditto_simulator`,
        z.object({ memories: z.array(z.object({ pairId: z.string() })) })
      )
      expect(subject.ok?.memories).toHaveLength(10)
      const pairID = subject.ok!.memories[0].pairId
      const { findSimulatorMemory } = await import("../routes/memoryFixtures")
      const feedbackPath = `/api/v4/users/sim-user-001/pairs/${pairID}/feedback`
      const savedFeedback = await fetchWithDittoHeaders(feedbackPath, {
        method: "POST",
        body: JSON.stringify({
          feedbackType: "like",
          comment: "Synthetic feedback",
        }),
      })
      expect(savedFeedback.status).toBe(200)
      expect(findSimulatorMemory(pairID)).toMatchObject({
        feedbackType: "like",
        feedbackComment: "Synthetic feedback",
      })
      const original = findSimulatorMemory(pairID)
      expect(largeSpace.largeSpaceMemoryById(pairID)).not.toBe(original)
      expect(
        largeSpace.largeSpaceMemoryPage(scenario, 0, 1).items[0]
      ).toMatchObject({
        feedbackType: "like",
      })
      await fetchWithDittoHeaders(feedbackPath, { method: "DELETE" })
      expect(findSimulatorMemory(pairID)?.feedbackType).toBeUndefined()
      const {
        editSimulatorSubject,
        findSimulatorSubject,
        simulatorPairDetails,
      } = await import("../routes/memoryFixtures")
      const edit = {
        subjectText: "Edited synthetic workstream",
        description: "Updated synthetic description",
      }
      expect(editSimulatorSubject(first.results[0].id, edit)).toMatchObject(
        edit
      )
      expect(findSimulatorSubject(first.results[0].id)).toMatchObject(edit)
      expect(
        simulatorPairDetails(subject.ok!.memories[0].pairId)?.subjects
      ).toContainEqual(expect.objectContaining(edit))
      const reread = await (
        await fetchWithDittoHeaders(`${base}?kg=app_ditto_simulator&limit=1`)
      ).json()
      expect(reread.results[0]).toMatchObject(edit)
      expect(clone).not.toHaveBeenCalled()
    }
  )
})
