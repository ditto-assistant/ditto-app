import { describe, expect, it } from "vitest"
import { z } from "zod"
import {
  fetchDittoAPI,
  simulatorArtifactsSnapshot,
  updateSimulatorArtifacts,
} from "./mockFetchDittoAPI"

const PageSchema = z.looseObject({
  items: z.array(z.unknown()),
  total: z.number(),
})

const titleOf = (artifact: unknown): string =>
  String((artifact as { title?: unknown })?.title ?? "")

const list = async (query: string) => {
  const result = await fetchDittoAPI(
    `/api/v5/agents/main/artifacts?page=1&pageSize=100${query}`,
    PageSchema
  )
  const data = "ok" in result ? result.ok : undefined
  if (!data) throw new Error("simulator did not handle the request")
  return data
}

// Mirrors backend#2320: `q` filters title/path/original filename server-side,
// on the page AND the total. Search leans on this instead of downloading the
// corpus and matching in the browser, so if the mock stops honoring q the
// Files group in Search silently shows everything (or nothing) again.
describe("simulator artifacts list q filter", () => {
  it("keeps video in All while Audio and Docs retain only their MP4 kinds", async () => {
    const original = simulatorArtifactsSnapshot()
    const mimes = ["video/mp4", "audio/mp4", "application/octet-stream"]
    updateSimulatorArtifacts(() => [
      ...original,
      ...mimes.map((contentType, index) => ({
        ...original[0],
        id: `qa-video-kind-${index}`,
        title: `qa-video-kind-${index}`,
        path: `qa-video-kind-${index}.mp4`,
        artifactType: "attachment",
        fileType: "mp4",
        contentType,
      })),
    ])
    try {
      const idsFor = async (kind: string) => {
        const response = await fetchDittoAPI(
          `/api/v5/artifacts/recent?limit=100&q=qa-video-kind&kind=${kind}`,
          z.object({ items: z.array(z.object({ id: z.string() })) })
        )
        const data = "ok" in response ? response.ok : undefined
        if (!data) throw new Error("simulator list failed")
        return data.items.map((row) => row.id).sort()
      }
      expect(await idsFor("")).toEqual([
        "qa-video-kind-0",
        "qa-video-kind-1",
        "qa-video-kind-2",
      ])
      expect(await idsFor("audio")).toEqual([
        "qa-video-kind-1",
        "qa-video-kind-2",
      ])
      expect(await idsFor("doc")).toEqual([])
    } finally {
      updateSimulatorArtifacts(() => [...original])
    }
  })

  it("filters the page and the total by the term", async () => {
    const all = await list("")
    const filtered = await list("&q=rollout")
    expect(all.total).toBeGreaterThan(filtered.total)
    expect(filtered.items.length).toBeGreaterThan(0)
    for (const artifact of filtered.items) {
      expect(titleOf(artifact).toLowerCase()).toContain("rollout")
    }
    expect(filtered.total).toBe(filtered.items.length)
  })

  it("matches case-insensitively and returns empty for a miss", async () => {
    const upper = await list("&q=ROLLOUT")
    expect(upper.items.length).toBeGreaterThan(0)
    const miss = await list("&q=zzz-no-such-artifact")
    expect(miss.items).toHaveLength(0)
    expect(miss.total).toBe(0)
  })
})
