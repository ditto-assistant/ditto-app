import type { User } from "firebase/auth"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { vaultHasEncryptedMemories } from "./vaultDestruction"

const fetchAPI = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: fetchAPI }))
const user = { uid: "vault-owner" } as User
const main = {
  alias: "main",
  kgID: "user_memories_vault-owner",
  mode: "personal",
  role: "owner",
  isMain: true,
}
const other = {
  alias: "project",
  kgID: "graph/project",
  mode: "personal",
  role: "owner",
}
beforeEach(() => fetchAPI.mockReset())

describe("vault destruction Memory dependency check", () => {
  it("blocks when a different owned Memory is enrolled, regardless of the active Memory", async () => {
    fetchAPI
      .mockResolvedValueOnce({ ok: { knowledgeGraphs: [other, main] } })
      .mockResolvedValueOnce({ ok: { enrolled: false } })
      .mockResolvedValueOnce({ ok: { enrolled: true } })
    expect(await vaultHasEncryptedMemories(user)).toEqual({ ok: true })
    expect(fetchAPI.mock.calls.map((call) => call[0])).toEqual([
      "/api/v5/knowledge-graphs",
      "/api/v5/graphs/user_memories_vault-owner/encryption",
      "/api/v5/graphs/graph%2Fproject/encryption",
    ])
    for (const call of fetchAPI.mock.calls)
      expect(call[2]).toMatchObject({ user, cache: "no-store" })
  })

  it("does not count someone else's shared encrypted Memory against this vault", async () => {
    fetchAPI
      .mockResolvedValueOnce({
        ok: {
          knowledgeGraphs: [main, { ...other, role: "viewer", mode: "shared" }],
        },
      })
      .mockResolvedValueOnce({ ok: { enrolled: false } })
    expect(await vaultHasEncryptedMemories(user)).toEqual({ ok: false })
    expect(fetchAPI).toHaveBeenCalledTimes(2)
  })

  it("fails closed when the graph list, main graph or an owned graph cannot be checked", async () => {
    const error = new Error("unavailable")
    fetchAPI.mockResolvedValueOnce({ err: error })
    expect((await vaultHasEncryptedMemories(user)).err).toBe(error)
    fetchAPI.mockResolvedValueOnce({ ok: { knowledgeGraphs: [] } })
    expect((await vaultHasEncryptedMemories(user)).err).toBeInstanceOf(Error)
    fetchAPI
      .mockResolvedValueOnce({ ok: { knowledgeGraphs: [main] } })
      .mockResolvedValueOnce({ err: error })
    expect((await vaultHasEncryptedMemories(user)).err).toBe(error)
  })
})
