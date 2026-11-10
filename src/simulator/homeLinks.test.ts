import { afterEach, describe, expect, it } from "vitest"
import { z } from "zod"
import { HomeLinksSchema } from "@/api/homeLinks"
import { fetchDittoAPI, resetSimulatorHomeLinks } from "./mockFetchDittoAPI"

afterEach(() => {
  resetSimulatorHomeLinks()
})

const home = async () => {
  const res = await fetchDittoAPI("/api/v5/links/home", HomeLinksSchema)
  if (res.err) throw new Error(String(res.err))
  return res.ok
}

const post = (id: string, action: "opened" | "dismiss") =>
  fetchDittoAPI(
    `/api/v5/links/${encodeURIComponent(id)}/${action}`,
    z.unknown(),
    {
      method: "POST",
    }
  )

describe("simulator Home links", () => {
  it("keeps a dismissed link hidden and an opened link out of missed on the next GET", async () => {
    const first = await home()
    const missed = first.missed.find((l) => l.unread)
    const recent = first.recent[0]
    expect(missed && recent).toBeTruthy()

    await post(recent!.id, "dismiss")
    await post(missed!.id, "opened")
    const after = await home()

    const ids = (links: { id: string }[]) => links.map((l) => l.id)
    expect(ids(after.recent)).not.toContain(recent!.id)
    expect(ids(after.missed)).not.toContain(recent!.id)
    expect(ids(after.missed)).not.toContain(missed!.id)
  })

  it("starts each run from the fixtures again after a reset", async () => {
    const first = await home()
    await post(first.recent[0]!.id, "dismiss")
    resetSimulatorHomeLinks()
    expect((await home()).recent.map((l) => l.id)).toEqual(
      first.recent.map((l) => l.id)
    )
  })
})
