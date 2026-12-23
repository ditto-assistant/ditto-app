import { describe, expect, it } from "vitest"
import {
  assertEncryptedPreviewTarget,
  confirmEncryptedSeed,
  PREVIEW_SPECIALISTS,
  provisionEncryptedScenario,
} from "../../scripts/preview-encrypted-scenario"

const identity = {
  api: "https://pr-3624-api.heyditto.ai",
  scope: "pr3624",
  uid: "preview-pr3624-encrypted",
  email: "pr3624-encrypted@preview-test.heyditto.ai",
  password: "synthetic-test-password",
  idToken: "synthetic-test-token",
}

describe("encrypted preview scenario boundaries", () => {
  it("rejects production, another lane, real users and redirect-shaped URLs before sending a bearer", async () => {
    for (const bad of [
      { api: "https://api.heyditto.ai" },
      { api: "https://pr-3625-api.heyditto.ai" },
      { api: "https://pr-3624-api.heyditto.ai.evil.test" },
      { uid: "production-user" },
      { email: "owner@omniaura.ai" },
      { api: "https://x@pr-3624-api.heyditto.ai" },
      { api: "https://pr-3624-api.heyditto.ai/?next=prod" },
    ]) {
      let called = false
      await expect(
        provisionEncryptedScenario({
          ...identity,
          ...bad,
          fetchImpl: async () => {
            called = true
            throw new Error("unexpected")
          },
        })
      ).rejects.toThrow("requires its own")
      expect(called).toBe(false)
    }
    expect(() =>
      assertEncryptedPreviewTarget(
        identity.api,
        identity.scope,
        identity.uid,
        identity.email
      )
    ).not.toThrow()
  })

  it.each(["prod", undefined])(
    "refuses a foreign or unverified vault (%s) instead of changing its keys",
    async (envTag) => {
      const paths: string[] = []
      await expect(
        provisionEncryptedScenario({
          ...identity,
          fetchImpl: async (url) => {
            paths.push(String(url))
            return Response.json({ configured: true, envTag })
          },
        })
      ).rejects.toThrow("foreign-environment")
      expect(paths).toHaveLength(1)
    }
  )

  it("does not advertise agents if encryption enablement silently fails", async () => {
    const paths: string[] = []
    await expect(
      provisionEncryptedScenario({
        ...identity,
        fetchImpl: async (url) => {
          paths.push(String(url))
          return Response.json(
            String(url).endsWith("/keyring")
              ? {
                  configured: true,
                  envTag: "staging",
                  unattendedAvailable: true,
                }
              : { enrolled: false }
          )
        },
      })
    ).rejects.toThrow("did not confirm")
    expect(paths.some((path) => path.includes("/sessions"))).toBe(false)
  })

  it("reuses agents only after checking their saved context, without reseeding duplicates", async () => {
    const writes: string[] = []
    const agents = PREVIEW_SPECIALISTS.map((item, index) => ({
      id: String(index + 1),
      name: item.name,
      status: "active",
    }))
    const result = await provisionEncryptedScenario({
      ...identity,
      fetchImpl: async (url, init) => {
        const path = new URL(String(url)).pathname
        if (init?.method !== "GET") writes.push(path)
        if (path.endsWith("/keyring"))
          return Response.json({
            configured: true,
            envTag: "staging",
            unattendedAvailable: true,
          })
        if (path.endsWith("/encryption"))
          return Response.json({
            enrolled: true,
            tier: "standard",
            subjectTextMode: "encrypted",
            embeddingMode: "encrypted",
          })
        if (path.endsWith("/chat-agents")) return Response.json({ agents })
        if (path.endsWith("/thought-trains"))
          return Response.json({
            thought_trains: PREVIEW_SPECIALISTS.map((item, index) => ({
              id: index + 1,
              items: [{ content: item.context }],
            })),
          })
        const index = Number(path.split("/").at(-1)) - 1
        return Response.json({
          title: PREVIEW_SPECIALISTS[index].name,
          metadata: { thought_train_id: index + 1 },
        })
      },
    })
    expect(writes).toEqual([])
    expect(Object.keys(result.agents)).toHaveLength(4)
  })
})

it("requires protection even when the backend explicitly declines seeding", () => {
  const empty = { memoriesInserted: 0, memoriesSkipped: 0 }
  const declined = {
    ...empty,
    memoriesUnavailable:
      "Reviewed memory and embedding cost profiles are unavailable; no provider work was dispatched.",
  }
  const safe = { enrolled: true, unencryptedMemories: 0, memoryCount: 0 }
  confirmEncryptedSeed(declined, safe, 6)
  confirmEncryptedSeed(
    { ...empty, memoriesSkipped: 6 },
    { ...safe, memoryCount: 6 },
    6
  )
  for (const bad of [
    empty,
    { ...declined, memoriesInserted: 1 },
    { ...empty, memoriesUnavailable: "unknown" },
  ])
    expect(() => confirmEncryptedSeed(bad, safe, 6)).toThrow()
  for (const bad of [
    { enrolled: false },
    { unencryptedMemories: 1 },
    { memoryCount: undefined },
  ])
    expect(() =>
      confirmEncryptedSeed(declined, { ...safe, ...bad }, 6)
    ).toThrow()
})
