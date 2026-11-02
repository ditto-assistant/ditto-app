import { beforeEach, describe, expect, it, vi } from "vitest"
import { enableGraphEncryption } from "./memoryEncryption"
const fetchAPI = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: fetchAPI }))
beforeEach(() => fetchAPI.mockReset())
describe("atomic Memory encryption request", () => {
  it("encodes the graph and sends one explicit passphrase-only consent", async () => {
    fetchAPI.mockResolvedValue({ ok: { enrolled: true } })
    await enableGraphEncryption("graph/a", "synthetic passphrase")
    expect(fetchAPI).toHaveBeenCalledOnce()
    expect(fetchAPI.mock.calls[0][0]).toBe(
      "/api/v5/graphs/graph%2Fa/encryption/enable"
    )
    expect(fetchAPI.mock.calls[0][2]).toEqual({
      method: "POST",
      body: { passphrase: "synthetic passphrase" },
    })
  })
  it("never falls back to sequential writes when the backend refuses", async () => {
    const failure = new Error("backend unavailable")
    fetchAPI.mockResolvedValue({ err: failure })
    expect((await enableGraphEncryption("a", "synthetic passphrase")).err).toBe(
      failure
    )
    expect(fetchAPI).toHaveBeenCalledOnce()
  })
})
