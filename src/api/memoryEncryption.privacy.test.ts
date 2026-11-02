import { beforeEach, describe, expect, it, vi } from "vitest"
import { hideGraphSearchData } from "./memoryEncryption"
import { memoryEncryptionErrorMessage } from "./memoryEncryptionErrors"
const fetchAPI = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: fetchAPI }))
const state = (overrides = {}) => ({
  canManage: true,
  memoryCount: 12,
  exhaustiveRescoreCap: 10000,
  subjectTextMode: "plaintext",
  embeddingMode: "plaintext",
  ...overrides,
})
beforeEach(() => fetchAPI.mockReset())
describe("search privacy preset", () => {
  it("checks live state then encrypts both kinds of search data", async () => {
    fetchAPI
      .mockResolvedValueOnce({ ok: state() })
      .mockResolvedValueOnce({ ok: state({ subjectTextMode: "encrypted" }) })
      .mockResolvedValueOnce({
        ok: state({ subjectTextMode: "encrypted", embeddingMode: "encrypted" }),
      })
    expect((await hideGraphSearchData("graph/a")).ok?.embeddingMode).toBe(
      "encrypted"
    )
    expect(fetchAPI.mock.calls.map((call) => call[0])).toEqual([
      "/api/v5/graphs/graph%2Fa/encryption",
      "/api/v5/graphs/graph%2Fa/encryption/subject-text",
      "/api/v5/graphs/graph%2Fa/encryption/embeddings",
    ])
  })
  it("reports a partial failure and resumes only the unfinished step on retry", async () => {
    const failure = new Error("unavailable")
    fetchAPI
      .mockResolvedValueOnce({ ok: state() })
      .mockResolvedValueOnce({ ok: state({ subjectTextMode: "encrypted" }) })
      .mockResolvedValueOnce({ err: failure })
    expect((await hideGraphSearchData("a")).err).toBe(failure)
    fetchAPI.mockReset()
    fetchAPI
      .mockResolvedValueOnce({ ok: state({ subjectTextMode: "encrypted" }) })
      .mockResolvedValueOnce({
        ok: state({ subjectTextMode: "encrypted", embeddingMode: "encrypted" }),
      })
    expect((await hideGraphSearchData("a")).err).toBeUndefined()
    expect(fetchAPI).toHaveBeenCalledTimes(2)
    expect(fetchAPI.mock.calls[1][0]).toMatch(/\/embeddings$/)
  })
  it.each([{ canManage: false }, { memoryCount: 10001 }])(
    "does not partially write when blocked: %j",
    async (overrides) => {
      fetchAPI.mockResolvedValueOnce({ ok: state(overrides) })
      expect((await hideGraphSearchData("a")).err).toBeInstanceOf(Error)
      expect(fetchAPI).toHaveBeenCalledTimes(1)
    }
  )
  it.each([
    [{ canManage: false }, /Only this Memory's owner/],
    [{ memoryCount: 10001 }, /needs private search indexes/],
  ])(
    "explains a local refusal without suggesting a retry: %j",
    async (overrides, copy) => {
      fetchAPI.mockResolvedValueOnce({ ok: state(overrides) })
      const result = await hideGraphSearchData("a")
      const message = memoryEncryptionErrorMessage(result.err, (key) => key)
      expect(message).toMatch(copy)
      expect(message).not.toMatch(/try again/i)
      expect(fetchAPI).toHaveBeenCalledTimes(1)
    }
  )
  it("does nothing when both modes are already selected", async () => {
    fetchAPI.mockResolvedValueOnce({
      ok: state({ subjectTextMode: "encrypted", embeddingMode: "encrypted" }),
    })
    expect((await hideGraphSearchData("a")).err).toBeUndefined()
    expect(fetchAPI).toHaveBeenCalledTimes(1)
  })
  it("allows a large graph only when the live backend offers private indexes", async () => {
    fetchAPI
      .mockResolvedValueOnce({
        ok: state({ memoryCount: 10453, privateSearchIndexAvailable: true }),
      })
      .mockResolvedValueOnce({ ok: state({ subjectTextMode: "encrypted" }) })
      .mockResolvedValueOnce({
        ok: state({ subjectTextMode: "encrypted", embeddingMode: "encrypted" }),
      })
    expect((await hideGraphSearchData("large")).err).toBeUndefined()
    expect(fetchAPI).toHaveBeenCalledTimes(3)
  })
})
