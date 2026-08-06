import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { agentDraftPath, deleteAgentDraft, saveAgentDraft } from "./userDrafts"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

// ============================================================================
// agentDraftPath
// ============================================================================

describe("agentDraftPath", () => {
  it("builds the agent-scoped draft path", () => {
    expect(agentDraftPath("main", "")).toBe("/api/v5/agents/main/draft?kg=")
    expect(agentDraftPath("agent-123", "app_company_owner")).toBe(
      "/api/v5/agents/agent-123/draft?kg=app_company_owner"
    )
  })

  it("url-encodes the agent id", () => {
    expect(agentDraftPath("a/b c", "app/a b")).toBe(
      "/api/v5/agents/a%2Fb%20c/draft?kg=app%2Fa%20b"
    )
  })
})

// ============================================================================
// saveAgentDraft
// ============================================================================

describe("saveAgentDraft", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns the result from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    const result = await saveAgentDraft("main", "", "Hello, world!")
    expect(result).toEqual({ ok: undefined })
  })

  it("calls fetchDittoAPI with the agent-scoped draft URL", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await saveAgentDraft("main", "app_company_owner", "test prompt")

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const [url] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/agents/main/draft?kg=app_company_owner")
  })

  it("scopes the URL to different agents", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await saveAgentDraft("alice-agent", "", "test")
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
      "/api/v5/agents/alice-agent/draft?kg="
    )

    await saveAgentDraft("bob-agent", "app_b_owner", "test")
    expect(mockFetchDittoAPI.mock.calls[1][0]).toBe(
      "/api/v5/agents/bob-agent/draft?kg=app_b_owner"
    )
  })

  it("accepts the saved draft object returned by the backend", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { prompt: "test" } })

    await saveAgentDraft("main", "", "test")

    const [, schema] = mockFetchDittoAPI.mock.calls[0]
    expect(
      schema.parse({
        agentID: "main",
        prompt: "test",
        metadata: {},
        updatedAt: "2026-07-22T21:38:44Z",
      })
      // The schema carries the agent + graph scope the backend echoes back,
      // with defaults for older responses that omit them.
    ).toEqual({ agentID: "main", kgID: "", prompt: "test" })
  })

  it("uses PATCH method", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await saveAgentDraft("main", "", "test prompt")

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.method).toBe("PATCH")
  })

  it("sends prompt in body", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await saveAgentDraft("main", "", "Hello, how are you?")

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ prompt: "Hello, how are you?" })
  })

  it("sends prompt with special characters", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    const prompt = "Hello! How's the weather? 🌤️ <script>alert('test')</script>"

    await saveAgentDraft("main", "", prompt)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ prompt })
  })

  it("sends very long prompt", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    const prompt = "a".repeat(10000)

    await saveAgentDraft("main", "", prompt)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ prompt })
  })

  it("returns error result from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

    const result = await saveAgentDraft("main", "", "test")
    expect(result).toEqual({ err: "Network error" })
  })
})

// ============================================================================
// deleteAgentDraft
// ============================================================================

describe("deleteAgentDraft", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("calls fetchDittoAPI with the agent-scoped draft URL and DELETE", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await deleteAgentDraft("main", "app_company_owner")

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/agents/main/draft?kg=app_company_owner")
    expect(options.method).toBe("DELETE")
    expect(options.body).toBeUndefined()
  })

  it("returns the result from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    const result = await deleteAgentDraft("agent-9", "")
    expect(result).toEqual({ ok: undefined })
  })
})
