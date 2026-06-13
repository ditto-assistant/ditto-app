import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import { savePromptDraft } from "./userDrafts"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

// ============================================================================
// API Function Tests
// ============================================================================

describe("savePromptDraft", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns the result from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    const result = await savePromptDraft("Hello, world!")
    expect(result).toEqual({ ok: undefined })
  })

  it("calls fetchDittoAPI with correct URL builder", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await savePromptDraft("test prompt")

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const [urlBuilder] = mockFetchDittoAPI.mock.calls[0]
    expect(typeof urlBuilder).toBe("function")
    expect(urlBuilder("user123")).toBe("/api/v3/users/user123/drafts")
  })

  it("builds URL with different user IDs", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await savePromptDraft("test")

    const [urlBuilder] = mockFetchDittoAPI.mock.calls[0]
    expect(urlBuilder("alice")).toBe("/api/v3/users/alice/drafts")
    expect(urlBuilder("bob")).toBe("/api/v3/users/bob/drafts")
  })

  it("passes z.void() as the validation schema", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await savePromptDraft("test")

    const [, schema] = mockFetchDittoAPI.mock.calls[0]
    expect(schema).toBeDefined()
    expect(schema.parse(undefined)).toBeUndefined()
  })

  it("uses PATCH method", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await savePromptDraft("test prompt")

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.method).toBe("PATCH")
  })

  it("sends prompt in body", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await savePromptDraft("Hello, how are you?")

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ prompt: "Hello, how are you?" })
  })

  it("sends different prompt values", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await savePromptDraft("Write me a poem about cats")

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ prompt: "Write me a poem about cats" })
  })

  it("sends empty string prompt", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await savePromptDraft("")

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ prompt: "" })
  })

  it("sends prompt with special characters", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    const prompt = "Hello! How's the weather? 🌤️ <script>alert('test')</script>"

    await savePromptDraft(prompt)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ prompt })
  })

  it("sends very long prompt", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    const prompt = "a".repeat(10000)

    await savePromptDraft(prompt)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ prompt })
  })

  it("returns error result from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

    const result = await savePromptDraft("test")
    expect(result).toEqual({ err: "Network error" })
  })

  it("returns 401 error from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "User not logged in" })

    const result = await savePromptDraft("test")
    expect(result).toEqual({ err: "User not logged in" })
  })

  it("uses the v5 agent draft endpoint for non-main agents", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { agentID: "agent-b", prompt: "test", metadata: {}, updatedAt: "" },
    })

    await savePromptDraft("test", "agent-b", { source: "test" })

    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      "/api/v5/agents/agent-b/draft",
      expect.anything(),
      {
        method: "PATCH",
        body: { prompt: "test", metadata: { source: "test" } },
      }
    )
  })

  it("treats HTML agent draft fallbacks as a quiet no-op", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      err: new DittoHTTPError(
        200,
        "Expected JSON response but received text/html; charset=utf-8",
        { bodyText: "<!doctype html>" }
      ),
    })

    const result = await savePromptDraft("test", "agent-c")

    expect(result).toEqual({ ok: undefined })
  })
})
