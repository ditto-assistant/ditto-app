import {
  forgetPersonalPRThread,
  rememberPersonalPRThread,
} from "@/lib/codeThreads"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ErrorPaymentRequired,
  getModerationBlockedCategories,
  ModerationBlockedError,
} from "@/types/errors"
import type { PromptV2Content, ToolCallInfo } from "./LLM"
import {
  DEFAULT_TRAJECTORY_CONTROL,
  writeTrajectoryControl,
} from "@/lib/trajectoryControl"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPIOrThrow = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

const mockGetToken = vi.fn()
vi.mock("@/api/auth", () => ({
  getToken: () => mockGetToken(),
}))

const mockGetDeviceID = vi.fn(() => "test-device-id")
vi.mock("@/lib/deviceId", () => ({
  APP_VERSION: "1.0.0-test",
  getDeviceID: () => mockGetDeviceID(),
}))

const mockGetUserTimezoneOffset = vi.fn(() => -300)
vi.mock("@/lib/time", () => ({
  getUserTimezoneOffset: () => mockGetUserTimezoneOffset(),
}))

const mockGetPlatformString = vi.fn(() => "web")
vi.mock("@/lib/platform", () => ({
  getPlatformString: () => mockGetPlatformString(),
}))

const mockFetchEventSource = vi.fn()
vi.mock("@/lib/fetch-event-source", () => ({
  fetchEventSource: (...args: unknown[]) => mockFetchEventSource(...args),
}))

const mockGetNativeEventSourceFetch = vi.fn(
  (): typeof fetch | undefined => undefined
)
vi.mock("@/lib/nativeStreamingFetch", () => ({
  getNativeEventSourceFetch: () => mockGetNativeEventSourceFetch(),
}))

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: vi.fn(),
}))

vi.mock("@/lib/utils", () => ({
  devLog: vi.fn(),
}))

// ============================================================================
// Test Helpers
// ============================================================================

function tokenSuccess(
  overrides: { token?: string; userID?: string; email?: string | null } = {}
) {
  return {
    ok: {
      token: overrides.token ?? "test-token-123",
      userID: overrides.userID ?? "user-abc",
      email: overrides.email ?? "test@example.com",
    },
  }
}

function makeInput(overrides: Partial<PromptV2Content> = {}): PromptV2Content {
  return {
    type: "text",
    content: "Hello, world!",
    ...overrides,
  }
}

interface SSEMessage {
  event: string
  data: string
}

/**
 * Simulate fetchEventSource by invoking onopen and onmessage callbacks
 * with the given SSE messages.
 */
function simulateSSE(
  messages: SSEMessage[],
  openResponse?: {
    status: number
    ok: boolean
    statusText?: string
    text?: () => Promise<string>
  }
) {
  mockFetchEventSource.mockImplementation(async (_url: string, init: any) => {
    if (init.onopen) {
      const response = openResponse ?? {
        status: 200,
        ok: true,
        statusText: "OK",
      }
      await init.onopen(response)
    }
    if (init.onmessage) {
      for (const msg of messages) {
        init.onmessage(msg)
      }
    }
  })
}

/**
 * Simulate fetchEventSource that throws an error in onmessage.
 */
function simulateSSEError(error: Error) {
  mockFetchEventSource.mockImplementation(async (_url: string, init: any) => {
    if (init.onopen) {
      await init.onopen({ status: 200, ok: true, statusText: "OK" })
    }
    if (init.onerror) {
      init.onerror(error)
    }
  })
}

// ============================================================================
// Tests: cancelPrompt
// ============================================================================

describe("cancelPrompt", () => {
  let cancelPrompt: typeof import("./LLM").cancelPrompt

  beforeEach(async () => {
    vi.clearAllMocks()
    const mod = await import("./LLM")
    cancelPrompt = mod.cancelPrompt
  })

  it("returns true on successful cancellation", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)
    const result = await cancelPrompt()
    expect(result).toBe(true)
  })

  it("calls fetchDittoAPIOrThrow with correct URL builder and schema", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)
    await cancelPrompt()

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    const [urlBuilder, _schema, options] =
      mockFetchDittoAPIOrThrow.mock.calls[0]

    // URL is a function that takes userId
    expect(typeof urlBuilder).toBe("function")
    expect(urlBuilder("user123")).toBe("/api/v2/users/user123/prompt/stop")
    expect(options).toEqual({ method: "POST" })
  })

  it("returns false when fetchDittoAPIOrThrow throws (404)", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("HTTP 404: Not Found"))
    const result = await cancelPrompt()
    expect(result).toBe(false)
  })

  it("returns false when fetchDittoAPIOrThrow throws (network error)", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Network Error"))
    const result = await cancelPrompt()
    expect(result).toBe(false)
  })

  it("returns false for any error type", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue("string error")
    const result = await cancelPrompt()
    expect(result).toBe(false)
  })
})

// ============================================================================
// Tests: getStreamStatus
// ============================================================================

describe("getStreamStatus", () => {
  let getStreamStatus: typeof import("./LLM").getStreamStatus

  beforeEach(async () => {
    vi.clearAllMocks()
    const mod = await import("./LLM")
    getStreamStatus = mod.getStreamStatus
  })

  it("calls fetchDittoAPIOrThrow with interpolated user ID URL", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ isStreaming: true })
    await getStreamStatus("user-42")

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    const [url, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v2/users/user-42/prompt/status")

    // Validate the schema is the correct shape
    const valid = schema.safeParse({ isStreaming: true })
    expect(valid.success).toBe(true)
  })

  it("returns stream status data", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ isStreaming: false })
    const result = await getStreamStatus("user-42")
    expect(result).toEqual({ isStreaming: false })
  })

  it("propagates errors from fetchDittoAPIOrThrow", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Server error"))
    await expect(getStreamStatus("user-42")).rejects.toThrow("Server error")
  })
})

// ============================================================================
// Tests: StreamStatusSchema (internal schema validation)
// ============================================================================

describe("StreamStatusSchema", () => {
  // We validate the schema shape via getStreamStatus's mock calls
  let getStreamStatus: typeof import("./LLM").getStreamStatus

  beforeEach(async () => {
    vi.clearAllMocks()
    const mod = await import("./LLM")
    getStreamStatus = mod.getStreamStatus
  })

  it("accepts { isStreaming: true }", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ isStreaming: true })
    await getStreamStatus("user-1")
    const schema = mockFetchDittoAPIOrThrow.mock.calls[0][1]
    expect(schema.parse({ isStreaming: true })).toEqual({ isStreaming: true })
  })

  it("accepts { isStreaming: false }", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ isStreaming: false })
    await getStreamStatus("user-1")
    const schema = mockFetchDittoAPIOrThrow.mock.calls[0][1]
    expect(schema.parse({ isStreaming: false })).toEqual({ isStreaming: false })
  })

  it("rejects missing isStreaming field", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({})
    await getStreamStatus("user-1")
    const schema = mockFetchDittoAPIOrThrow.mock.calls[0][1]
    expect(() => schema.parse({})).toThrow()
  })

  it("rejects non-boolean isStreaming", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({})
    await getStreamStatus("user-1")
    const schema = mockFetchDittoAPIOrThrow.mock.calls[0][1]
    expect(() => schema.parse({ isStreaming: "yes" })).toThrow()
  })
})

// ============================================================================
// Tests: prompt — setup and body construction
// ============================================================================

describe("prompt", () => {
  let promptFn: typeof import("./LLM").prompt

  beforeEach(async () => {
    vi.clearAllMocks()
    mockGetNativeEventSourceFetch.mockReturnValue(undefined)
    mockGetToken.mockResolvedValue(tokenSuccess())
    simulateSSE([])
    const mod = await import("./LLM")
    promptFn = mod.prompt
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("gets auth token before making request", async () => {
    await promptFn({ input: [makeInput()] })
    expect(mockGetToken).toHaveBeenCalledTimes(1)
  })

  it("replays captured controls and explicit opt-out instead of the current setting", async () => {
    const captured = {
      ...DEFAULT_TRAJECTORY_CONTROL,
      maxCostNanoUsd: "250000000",
      maxMainCheckpoints: 0,
    }
    writeTrajectoryControl("user-abc", "", DEFAULT_TRAJECTORY_CONTROL)
    try {
      await promptFn({ input: [makeInput()], orchestration: captured })
      expect(
        JSON.parse(mockFetchEventSource.mock.calls.at(-1)![1].body)
          .orchestration
      ).toEqual(captured)
      await promptFn({ input: [makeInput()], orchestration: null })
      expect(
        JSON.parse(mockFetchEventSource.mock.calls.at(-1)![1].body)
      ).not.toHaveProperty("orchestration")
    } finally {
      writeTrajectoryControl("user-abc", "", undefined)
    }
  })

  it("sends Fast tools only for the opted-in account, workspace and ordinary text chat", async () => {
    writeTrajectoryControl(
      "user-abc",
      "workspace-a",
      DEFAULT_TRAJECTORY_CONTROL
    )
    try {
      await promptFn({ input: [makeInput()], kgID: "workspace-a" })
      expect(
        JSON.parse(mockFetchEventSource.mock.calls.at(-1)![1].body)
          .orchestration
      ).toEqual(DEFAULT_TRAJECTORY_CONTROL)
      await promptFn({ input: [makeInput()], kgID: "workspace-b" })
      expect(
        JSON.parse(mockFetchEventSource.mock.calls.at(-1)![1].body)
      ).not.toHaveProperty("orchestration")
      await promptFn({
        input: [makeInput()],
        kgID: "workspace-a",
        source: "artifact_edit",
      })
      expect(
        JSON.parse(mockFetchEventSource.mock.calls.at(-1)![1].body)
      ).not.toHaveProperty("orchestration")
    } finally {
      writeTrajectoryControl("user-abc", "workspace-a", undefined)
    }
  })

  it("throws when getToken returns an error", async () => {
    mockGetToken.mockResolvedValue({ err: new Error("Auth failed") })
    await expect(promptFn({ input: [makeInput()] })).rejects.toThrow()
  })

  it("throws when getToken returns no ok", async () => {
    mockGetToken.mockResolvedValue({})
    await expect(promptFn({ input: [makeInput()] })).rejects.toThrow(
      "Unable to get token"
    )
  })

  it("calls fetchEventSource with correct URL from routes", async () => {
    await promptFn({ input: [makeInput()] })

    expect(mockFetchEventSource).toHaveBeenCalledTimes(1)
    const [url] = mockFetchEventSource.mock.calls[0]
    // From the test-setup mock: routes.promptV2 = "http://localhost:3400/api/v2/prompt"
    expect(url).toBe("http://localhost:3400/api/v2/prompt")
  })

  it("sends correct request body with all fields", async () => {
    await promptFn({
      input: [makeInput()],
      personalitySummary: "friendly",
      memoryStats: "100 memories",
    })

    const [, init] = mockFetchEventSource.mock.calls[0]
    const body = JSON.parse(init.body)

    expect(body).toEqual({
      userID: "user-abc",
      input: [{ type: "text", content: "Hello, world!" }],
      personalitySummary: "friendly",
      timezoneOffset: -300,
      memoryStats: "100 memories",
    })
  })

  it("defaults personalitySummary and memoryStats to empty string", async () => {
    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    const body = JSON.parse(init.body)

    expect(body.personalitySummary).toBe("")
    expect(body.memoryStats).toBe("")
  })

  it("omits skipMemories when automatic recall uses the default behavior", async () => {
    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    const body = JSON.parse(init.body)

    expect(body).not.toHaveProperty("skipMemories")
  })

  it("serializes skipMemories only when automatic recall is disabled", async () => {
    await promptFn({ input: [makeInput()], skipMemories: true })

    const [, init] = mockFetchEventSource.mock.calls[0]
    const body = JSON.parse(init.body)

    expect(body.skipMemories).toBe(true)
  })

  it("omits cross-thread recall for a personal PR", async () => {
    rememberPersonalPRThread("user-abc", "pr-thread", {
      title: "test",
      repository: "acme/repo",
      number: 42,
    })
    try {
      await promptFn({
        input: [makeInput()],
        sessionId: "pr-thread",
        memorySourceProviders: ["slack"],
      })
      const body = JSON.parse(mockFetchEventSource.mock.calls[0][1].body)
      expect(body.skipMemories).toBe(true)
      expect(body).not.toHaveProperty("memorySourceProviders")
    } finally {
      forgetPersonalPRThread("user-abc", "pr-thread")
    }
  })

  it("serializes selected chat-app recall sources", async () => {
    await promptFn({
      input: [makeInput()],
      memorySourceProviders: ["telegram", "slack"],
    })

    const [, init] = mockFetchEventSource.mock.calls[0]
    const body = JSON.parse(init.body)

    expect(body.memorySourceProviders).toEqual(["telegram", "slack"])
  })

  it("serializes connected integration mentions for backend resolution", async () => {
    await promptFn({
      input: [{ type: "text", content: "Use @app:notion" }],
      contextMentions: [{ type: "app", id: "notion", token: "@app:notion" }],
    })

    const [, init] = mockFetchEventSource.mock.calls[0]
    const body = JSON.parse(init.body)

    expect(body.contextMentions).toEqual([
      { type: "app", id: "notion", token: "@app:notion" },
    ])
  })

  it("serializes the validated A2UI action without reshaping it", async () => {
    const a2uiAction = {
      version: "v0.9" as const,
      action: {
        name: "respond" as const,
        surfaceId: "ui_board",
        sourceComponentId: "action-0",
        timestamp: "2026-08-09T18:30:00.000Z",
        context: {
          actionId: "approve",
          response: "Approve the board-call brief.",
        },
      },
    }

    await promptFn({ input: [makeInput()], a2uiAction })

    const [, init] = mockFetchEventSource.mock.calls[0]
    const body = JSON.parse(init.body)
    expect(body.a2uiAction).toEqual(a2uiAction)
  })

  it("omits A2UI action metadata from ordinary messages", async () => {
    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    const body = JSON.parse(init.body)
    expect(body).not.toHaveProperty("a2uiAction")
  })

  it("serializes the typed temporary-chat surface context", async () => {
    await promptFn({
      input: [makeInput()],
      surfaceContext: { kind: "temporary_chat", version: 1 },
    })

    const [, init] = mockFetchEventSource.mock.calls[0]
    const body = JSON.parse(init.body)
    expect(body.surfaceContext).toEqual({
      kind: "temporary_chat",
      version: 1,
    })
  })

  it("omits surface context from ordinary messages", async () => {
    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    const body = JSON.parse(init.body)
    expect(body).not.toHaveProperty("surfaceContext")
  })

  it("sends correct headers with auth token", async () => {
    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer test-token-123",
      "X-Device-ID": "test-device-id",
      "X-App-Version": "1.0.0-test",
      "X-Platform": "web",
    })
  })

  it("sends native Android platform header when platform detection reports android", async () => {
    mockGetPlatformString.mockReturnValue("android")

    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    expect(init.headers["X-Platform"]).toBe("android")
  })

  it("sets openWhenHidden to true", async () => {
    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    expect(init.openWhenHidden).toBe(true)
  })

  it("uses the native streaming fetch adapter when available", async () => {
    const nativeFetch = vi.fn() as unknown as typeof fetch
    mockGetNativeEventSourceFetch.mockReturnValue(nativeFetch)

    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    expect(init.fetch).toBe(nativeFetch)
  })

  it("opts native Android streaming into backend-owned obfuscated moderation", async () => {
    const nativeFetch = vi.fn() as unknown as typeof fetch
    mockGetPlatformString.mockReturnValue("android")
    mockGetNativeEventSourceFetch.mockReturnValue(nativeFetch)

    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    expect(init.headers["X-Platform"]).toBe("android")
    expect(init.headers["X-Ditto-Android-Streaming-Moderation"]).toBe(
      "obfuscated-v1"
    )
    expect(init.headers["X-Ditto-Android-Moderation-Debug"]).toBeUndefined()
  })

  it("does not opt iOS native streaming into Android segmented moderation", async () => {
    const nativeFetch = vi.fn() as unknown as typeof fetch
    mockGetPlatformString.mockReturnValue("ios")
    mockGetNativeEventSourceFetch.mockReturnValue(nativeFetch)

    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    expect(init.headers["X-Platform"]).toBe("ios")
    expect(init.headers["X-Ditto-Android-Streaming-Moderation"]).toBeUndefined()
  })

  it("sends method POST", async () => {
    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    expect(init.method).toBe("POST")
  })

  it("uses device ID from getDeviceID() in headers", async () => {
    mockGetDeviceID.mockReturnValue("custom-device")
    await promptFn({ input: [makeInput()] })

    const [, init] = mockFetchEventSource.mock.calls[0]
    expect(init.headers["X-Device-ID"]).toBe("custom-device")
  })

  it("uses timezone offset from getUserTimezoneOffset()", async () => {
    mockGetUserTimezoneOffset.mockReturnValue(540)
    await promptFn({ input: [makeInput()] })

    const body = JSON.parse(mockFetchEventSource.mock.calls[0][1].body)
    expect(body.timezoneOffset).toBe(540)
  })
})

// ============================================================================
// Tests: prompt — SSE event handling
// ============================================================================

describe("prompt SSE events", () => {
  let promptFn: typeof import("./LLM").prompt

  beforeEach(async () => {
    vi.clearAllMocks()
    mockGetToken.mockResolvedValue(tokenSuccess())
    mockGetPlatformString.mockReturnValue("web")
    mockGetNativeEventSourceFetch.mockReturnValue(undefined)
    const mod = await import("./LLM")
    promptFn = mod.prompt
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // --- chat.content ---

  it("accumulates chat.content events and returns full text", async () => {
    simulateSSE([
      { event: "chat.content", data: JSON.stringify({ data: "Hello" }) },
      { event: "chat.content", data: JSON.stringify({ data: " world" }) },
      { event: "chat.content", data: JSON.stringify({ data: "!" }) },
    ])

    const result = await promptFn({ input: [makeInput()] })
    expect(result).toBe("Hello world!")
  })

  it("invokes textCallback for each chat.content chunk", async () => {
    const textCallback = vi.fn()
    simulateSSE([
      { event: "chat.content", data: JSON.stringify({ data: "chunk1" }) },
      { event: "chat.content", data: JSON.stringify({ data: "chunk2" }) },
    ])

    await promptFn({ input: [makeInput()], textCallback })
    expect(textCallback).toHaveBeenCalledTimes(2)
    expect(textCallback).toHaveBeenCalledWith("chunk1")
    expect(textCallback).toHaveBeenCalledWith("chunk2")
  })

  it("routes native Android obfuscated pending and approved chunks separately", async () => {
    const nativeFetch = vi.fn() as unknown as typeof fetch
    mockGetPlatformString.mockReturnValue("android")
    mockGetNativeEventSourceFetch.mockReturnValue(nativeFetch)

    const pendingTextCallback = vi.fn()
    const approvedTextCallback = vi.fn()
    simulateSSE([
      {
        event: "chat.content.pending",
        data: JSON.stringify({ data: "hidden " }),
      },
      {
        event: "chat.content.approved",
        data: JSON.stringify({ data: "hidden " }),
      },
      {
        event: "chat.content.pending",
        data: JSON.stringify({ data: "tail" }),
      },
      {
        event: "chat.content.approved",
        data: JSON.stringify({ data: "tail" }),
      },
    ])

    const result = await promptFn({
      input: [makeInput()],
      pendingTextCallback,
      approvedTextCallback,
    })

    expect(result).toBe("hidden tail")
    expect(pendingTextCallback.mock.calls.map(([chunk]) => chunk)).toEqual([
      "hidden ",
      "tail",
    ])
    expect(approvedTextCallback.mock.calls.map(([chunk]) => chunk)).toEqual([
      "hidden ",
      "tail",
    ])
  })

  it("reveals full native Android obfuscated content after final moderation passes", async () => {
    const nativeFetch = vi.fn() as unknown as typeof fetch
    mockGetPlatformString.mockReturnValue("android")
    mockGetNativeEventSourceFetch.mockReturnValue(nativeFetch)

    const pendingTextCallback = vi.fn()
    const approvedTextCallback = vi.fn()
    const revealTextCallback = vi.fn()
    simulateSSE([
      {
        event: "chat.content.pending",
        data: JSON.stringify({ data: "maybe " }),
      },
      {
        event: "chat.content.reveal_all",
        data: JSON.stringify({ data: "maybe safe" }),
      },
    ])

    const result = await promptFn({
      input: [makeInput()],
      pendingTextCallback,
      approvedTextCallback,
      revealTextCallback,
    })

    expect(result).toBe("maybe safe")
    expect(pendingTextCallback).toHaveBeenCalledWith("maybe ")
    expect(approvedTextCallback).not.toHaveBeenCalled()
    expect(revealTextCallback).toHaveBeenCalledWith("maybe safe")
  })

  it("surfaces prompt.moderation without failing the stream", async () => {
    const inputModerationCallback = vi.fn()
    simulateSSE([
      {
        event: "prompt.moderation",
        data: JSON.stringify({
          message: "Blocked by Android safety checks",
          data: {
            code: "moderation_blocked",
            blockedCategories: ["sexual"],
          },
        }),
      },
      { event: "chat.content", data: JSON.stringify({ data: "Safe answer" }) },
    ])

    const result = await promptFn({
      input: [makeInput()],
      inputModerationCallback,
    })

    expect(result).toBe("Safe answer")
    expect(inputModerationCallback).toHaveBeenCalledWith({
      code: "moderation_blocked",
      blockedCategories: ["sexual"],
    })
  })

  it("handles chat.content with empty data field", async () => {
    simulateSSE([{ event: "chat.content", data: JSON.stringify({ data: "" }) }])

    const textCallback = vi.fn()
    const result = await promptFn({ input: [makeInput()], textCallback })
    expect(result).toBe("")
    expect(textCallback).toHaveBeenCalledWith("")
  })

  it("handles chat.content with null data field", async () => {
    simulateSSE([
      { event: "chat.content", data: JSON.stringify({ data: null }) },
    ])

    const result = await promptFn({ input: [makeInput()] })
    expect(result).toBe("")
  })

  it("does not call textCallback when it is null", async () => {
    simulateSSE([
      { event: "chat.content", data: JSON.stringify({ data: "text" }) },
    ])

    // Should not throw
    const result = await promptFn({ input: [makeInput()], textCallback: null })
    expect(result).toBe("text")
  })

  // --- reasoning.content ---

  it("invokes onReasoningContent callback", async () => {
    const onReasoningContent = vi.fn()
    simulateSSE([
      {
        event: "reasoning.content",
        data: JSON.stringify({ data: "thinking..." }),
      },
    ])

    await promptFn({ input: [makeInput()], onReasoningContent })
    expect(onReasoningContent).toHaveBeenCalledWith("thinking...")
  })

  it("does not throw when onReasoningContent is not provided", async () => {
    simulateSSE([
      {
        event: "reasoning.content",
        data: JSON.stringify({ data: "thinking..." }),
      },
    ])

    await expect(promptFn({ input: [makeInput()] })).resolves.toBe("")
  })

  // --- reasoning.complete ---

  it("invokes onReasoningComplete callback", async () => {
    const onReasoningComplete = vi.fn()
    simulateSSE([{ event: "reasoning.complete", data: JSON.stringify({}) }])

    await promptFn({ input: [makeInput()], onReasoningComplete })
    expect(onReasoningComplete).toHaveBeenCalledTimes(1)
  })

  // --- pair.created ---

  it("invokes onPairID callback with pair ID", async () => {
    const onPairID = vi.fn()
    simulateSSE([
      { event: "pair.created", data: JSON.stringify({ id: "pair-xyz-123" }) },
    ])

    await promptFn({ input: [makeInput()], onPairID })
    expect(onPairID).toHaveBeenCalledWith("pair-xyz-123")
  })

  it("does not invoke onPairID when id is empty", async () => {
    const onPairID = vi.fn()
    simulateSSE([{ event: "pair.created", data: JSON.stringify({ id: "" }) }])

    await promptFn({ input: [makeInput()], onPairID })
    expect(onPairID).not.toHaveBeenCalled()
  })

  it("does not invoke onPairID when id is missing", async () => {
    const onPairID = vi.fn()
    simulateSSE([{ event: "pair.created", data: JSON.stringify({}) }])

    await promptFn({ input: [makeInput()], onPairID })
    expect(onPairID).not.toHaveBeenCalled()
  })

  // --- tool.call.progress ---

  it("invokes onToolCallProgress with tool call progress data", async () => {
    const onToolCallProgress = vi.fn()
    const progressData = {
      id: "tc-1",
      name: "web_search",
      arguments: '{"q":"test"}',
    }
    simulateSSE([
      {
        event: "tool.call.progress",
        data: JSON.stringify({ data: progressData }),
      },
    ])

    await promptFn({ input: [makeInput()], onToolCallProgress })
    expect(onToolCallProgress).toHaveBeenCalledWith(progressData)
  })

  it("does not invoke onToolCallProgress when data is null", async () => {
    const onToolCallProgress = vi.fn()
    simulateSSE([
      { event: "tool.call.progress", data: JSON.stringify({ data: null }) },
    ])

    await promptFn({ input: [makeInput()], onToolCallProgress })
    expect(onToolCallProgress).not.toHaveBeenCalled()
  })

  // --- tool.call.completed ---

  it("invokes onToolCallCompleted with id and name", async () => {
    const onToolCallCompleted = vi.fn()
    const completedData = { id: "tc-1", name: "web_search" }
    simulateSSE([
      {
        event: "tool.call.completed",
        data: JSON.stringify({ data: completedData }),
      },
    ])

    await promptFn({ input: [makeInput()], onToolCallCompleted })
    expect(onToolCallCompleted).toHaveBeenCalledWith("tc-1", "web_search")
  })

  it("does not invoke onToolCallCompleted when id is empty", async () => {
    const onToolCallCompleted = vi.fn()
    simulateSSE([
      {
        event: "tool.call.completed",
        data: JSON.stringify({ data: { id: "", name: "x" } }),
      },
    ])

    await promptFn({ input: [makeInput()], onToolCallCompleted })
    expect(onToolCallCompleted).not.toHaveBeenCalled()
  })

  it("does not invoke onToolCallCompleted when data is null", async () => {
    const onToolCallCompleted = vi.fn()
    simulateSSE([
      { event: "tool.call.completed", data: JSON.stringify({ data: null }) },
    ])

    await promptFn({ input: [makeInput()], onToolCallCompleted })
    expect(onToolCallCompleted).not.toHaveBeenCalled()
  })

  // --- tool.result ---

  it("invokes onToolResult with id and output", async () => {
    const onToolResult = vi.fn()
    const resultData = { id: "tc-1", output: "Result: success" }
    simulateSSE([
      { event: "tool.result", data: JSON.stringify({ data: resultData }) },
    ])

    await promptFn({ input: [makeInput()], onToolResult })
    expect(onToolResult).toHaveBeenCalledWith({
      id: "tc-1",
      output: "Result: success",
    })
  })

  it("preserves backend provenance for code-mode billing results", async () => {
    const onToolResult = vi.fn()
    const data = {
      id: "code:parent:1",
      originToolName: "manage_billing",
      output: '{"kind":"billing_control"}',
    }
    simulateSSE([{ event: "tool.result", data: JSON.stringify({ data }) }])
    await promptFn({ input: [makeInput()], onToolResult })
    expect(onToolResult).toHaveBeenCalledWith(data)
  })

  it("preserves Go-cased backend tool provenance", async () => {
    const onToolResult = vi.fn()
    simulateSSE([
      {
        event: "tool.result",
        data: JSON.stringify({
          data: {
            ID: "direct-billing",
            OriginToolName: "manage_billing",
            Output: '{"kind":"billing_control"}',
          },
        }),
      },
    ])
    await promptFn({ input: [makeInput()], onToolResult })
    expect(onToolResult).toHaveBeenCalledWith({
      id: "direct-billing",
      originToolName: "manage_billing",
      output: '{"kind":"billing_control"}',
    })
  })
  it("serializes object tool outputs before invoking onToolResult", async () => {
    const onToolResult = vi.fn()
    const resultData = {
      id: "tc-1",
      output: {
        type: "artifact.edit_plan",
        artifactId: "artifact-1",
        baseRevision: 1,
        operations: [{ type: "append", content: "Done" }],
      },
    }
    simulateSSE([
      { event: "tool.result", data: JSON.stringify({ data: resultData }) },
    ])

    await promptFn({ input: [makeInput()], onToolResult })
    expect(onToolResult).toHaveBeenCalledWith({
      id: "tc-1",
      output: JSON.stringify(resultData.output),
    })
  })

  it("does not invoke onToolResult when id is empty", async () => {
    const onToolResult = vi.fn()
    simulateSSE([
      {
        event: "tool.result",
        data: JSON.stringify({ data: { id: "", output: "x" } }),
      },
    ])

    await promptFn({ input: [makeInput()], onToolResult })
    expect(onToolResult).not.toHaveBeenCalled()
  })

  it("invokes onToolResult for empty outputs so the call still completes", async () => {
    const onToolResult = vi.fn()
    simulateSSE([
      {
        event: "tool.result",
        data: JSON.stringify({ data: { id: "tc-1", output: "" } }),
      },
    ])

    await promptFn({ input: [makeInput()], onToolResult })
    // An empty output is still a completion — dropping it left the tool call
    // spinning forever in the UI.
    expect(onToolResult).toHaveBeenCalledWith({ id: "tc-1", output: "" })
  })

  it("does not invoke onToolResult when data is null", async () => {
    const onToolResult = vi.fn()
    simulateSSE([
      { event: "tool.result", data: JSON.stringify({ data: null }) },
    ])

    await promptFn({ input: [makeInput()], onToolResult })
    expect(onToolResult).not.toHaveBeenCalled()
  })

  // --- image.partial ---

  it("invokes onImagePartial with id, index, and b64", async () => {
    const onImagePartial = vi.fn()
    const imgData = { id: "img-1", index: 0, b64: "base64data" }
    simulateSSE([
      { event: "image.partial", data: JSON.stringify({ data: imgData }) },
    ])

    await promptFn({ input: [makeInput()], onImagePartial })
    expect(onImagePartial).toHaveBeenCalledWith("img-1", 0, "base64data")
  })

  it("handles image.partial with non-zero index", async () => {
    const onImagePartial = vi.fn()
    simulateSSE([
      {
        event: "image.partial",
        data: JSON.stringify({
          data: { id: "img-1", index: 3, b64: "chunk3" },
        }),
      },
    ])

    await promptFn({ input: [makeInput()], onImagePartial })
    expect(onImagePartial).toHaveBeenCalledWith("img-1", 3, "chunk3")
  })

  it("does not invoke onImagePartial when b64 is empty", async () => {
    const onImagePartial = vi.fn()
    simulateSSE([
      {
        event: "image.partial",
        data: JSON.stringify({ data: { id: "img-1", index: 0, b64: "" } }),
      },
    ])

    await promptFn({ input: [makeInput()], onImagePartial })
    expect(onImagePartial).not.toHaveBeenCalled()
  })

  // --- image.completed ---

  it("invokes onImageCompleted with toolCallId, url, and title", async () => {
    const onImageCompleted = vi.fn()
    const imgData = {
      id: "tc-img-1",
      url: "https://example.com/img.png",
      alt: "A cat",
    }
    simulateSSE([
      { event: "image.completed", data: JSON.stringify({ data: imgData }) },
    ])

    await promptFn({ input: [makeInput()], onImageCompleted })
    expect(onImageCompleted).toHaveBeenCalledWith(
      "tc-img-1",
      "https://example.com/img.png",
      "A cat"
    )
  })

  it("accepts artifact-backed image.completed payloads", async () => {
    const onImageCompleted = vi.fn()
    simulateSSE([
      {
        event: "image.completed",
        data: JSON.stringify({
          data: {
            toolCallID: "tc-img-artifact",
            artifact: {
              title: "Generated cat",
              downloadURL: "https://cdn.example.com/generated-cat.png",
            },
          },
        }),
      },
    ])

    await promptFn({ input: [makeInput()], onImageCompleted })
    expect(onImageCompleted).toHaveBeenCalledWith(
      "tc-img-artifact",
      "https://cdn.example.com/generated-cat.png",
      "Generated cat"
    )
  })

  it("does not invoke onImageCompleted when url is empty", async () => {
    const onImageCompleted = vi.fn()
    simulateSSE([
      {
        event: "image.completed",
        data: JSON.stringify({ data: { id: "tc-1", url: "", alt: "test" } }),
      },
    ])

    await promptFn({ input: [makeInput()], onImageCompleted })
    expect(onImageCompleted).not.toHaveBeenCalled()
  })

  it("does not invoke onImageCompleted when toolCallId is empty", async () => {
    const onImageCompleted = vi.fn()
    simulateSSE([
      {
        event: "image.completed",
        data: JSON.stringify({
          data: { id: "", url: "https://x.com/img", alt: "test" },
        }),
      },
    ])

    await promptFn({ input: [makeInput()], onImageCompleted })
    expect(onImageCompleted).not.toHaveBeenCalled()
  })

  // --- seed.memories ---

  it("invokes onSeedMemories with seed memory data", async () => {
    const onSeedMemories = vi.fn()
    const seedData = {
      memories: [
        { pairID: "p1", parent: "parent1", preview: "Hello", cosineSim: 0.9 },
        { pairID: "p2", preview: "World" },
      ],
      retrieval: {
        w1Similarity: 0.5,
        w2Recency: 0.3,
        w3Frequency: 0.2,
        predictedIntent: "greeting",
      },
    }
    simulateSSE([
      { event: "seed.memories", data: JSON.stringify({ data: seedData }) },
    ])

    await promptFn({ input: [makeInput()], onSeedMemories })
    expect(onSeedMemories).toHaveBeenCalledWith(seedData)
  })

  it("does not invoke onSeedMemories when data is null", async () => {
    const onSeedMemories = vi.fn()
    simulateSSE([
      { event: "seed.memories", data: JSON.stringify({ data: null }) },
    ])

    await promptFn({ input: [makeInput()], onSeedMemories })
    expect(onSeedMemories).not.toHaveBeenCalled()
  })

  // --- workflow.suggestion ---

  // The suggestion is decided after the turn and arrives on the user stream
  // (ChatSocketContext); an older backend's SSE copy is ignored.
  it("ignores a workflow.suggestion event inside the turn", async () => {
    const onUsage = vi.fn()
    simulateSSE([
      {
        event: "workflow.suggestion",
        data: JSON.stringify({
          data: { pairId: "pair-1", suggestion: { status: "open" } },
        }),
      },
    ])

    await expect(
      promptFn({ input: [makeInput()], onUsage })
    ).resolves.not.toThrow()
    expect(onUsage).not.toHaveBeenCalled()
  })

  // --- tool.calls ---

  it("invokes onToolCalls with array of tool call info", async () => {
    const onToolCalls = vi.fn()
    const toolCalls: ToolCallInfo[] = [
      { id: "tc-1", name: "web_search", args: `{"query":"test"}` },
      { id: "tc-2", name: "code_run", args: `{"code":"console.log(1)"}` },
    ]
    simulateSSE([
      { event: "tool.calls", data: JSON.stringify({ data: toolCalls }) },
    ])

    await promptFn({ input: [makeInput()], onToolCalls })
    expect(onToolCalls).toHaveBeenCalledWith(toolCalls)
  })

  it("does not invoke onToolCalls when array is empty", async () => {
    const onToolCalls = vi.fn()
    simulateSSE([{ event: "tool.calls", data: JSON.stringify({ data: [] }) }])

    await promptFn({ input: [makeInput()], onToolCalls })
    expect(onToolCalls).not.toHaveBeenCalled()
  })

  it("does not invoke onToolCalls when data is null/undefined", async () => {
    const onToolCalls = vi.fn()
    simulateSSE([{ event: "tool.calls", data: JSON.stringify({ data: null }) }])

    await promptFn({ input: [makeInput()], onToolCalls })
    // null ?? [] = [], length 0, so not called
    expect(onToolCalls).not.toHaveBeenCalled()
  })

  // --- error event ---

  it("throws on error SSE event with message", async () => {
    simulateSSE([
      {
        event: "error",
        data: JSON.stringify({ message: "Internal server error" }),
      },
    ])

    await expect(promptFn({ input: [makeInput()] })).rejects.toThrow(
      "Internal server error"
    )
  })

  it("throws ModerationBlockedError on moderation-blocked SSE event", async () => {
    simulateSSE([
      {
        event: "error",
        data: JSON.stringify({
          code: "moderation_blocked",
          message: "Blocked by moderation",
          blockedCategories: ["self-harm/intent"],
        }),
      },
    ])

    await expect(promptFn({ input: [makeInput()] })).rejects.toBeInstanceOf(
      ModerationBlockedError
    )
  })

  it("throws on error SSE event using raw data as fallback", async () => {
    simulateSSE([
      { event: "error", data: JSON.stringify({ something: "else" }) },
    ])

    await expect(promptFn({ input: [makeInput()] })).rejects.toThrow()
  })

  // --- unknown event ---

  it("logs warning for unknown events but does not throw", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    simulateSSE([
      { event: "unknown.event", data: JSON.stringify({ data: "whatever" }) },
      { event: "chat.content", data: JSON.stringify({ data: "ok" }) },
    ])

    const result = await promptFn({ input: [makeInput()] })
    expect(result).toBe("ok")
    expect(warnSpy).toHaveBeenCalledWith("Unknown event: ", "unknown.event")
    warnSpy.mockRestore()
  })
})

// ============================================================================
// Tests: prompt — error handling
// ============================================================================

describe("prompt error handling", () => {
  let promptFn: typeof import("./LLM").prompt

  beforeEach(async () => {
    vi.clearAllMocks()
    mockGetToken.mockResolvedValue(tokenSuccess())
    const mod = await import("./LLM")
    promptFn = mod.prompt
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("throws ErrorPaymentRequired on 402 HTTP status in onopen", async () => {
    simulateSSE([], { status: 402, ok: false, statusText: "Payment Required" })

    await expect(promptFn({ input: [makeInput()] })).rejects.toBe(
      ErrorPaymentRequired
    )
  })

  it("throws on non-ok HTTP response in onopen", async () => {
    simulateSSE([], {
      status: 500,
      ok: false,
      statusText: "Internal Server Error",
    })

    await expect(promptFn({ input: [makeInput()] })).rejects.toThrow(
      "HTTP 500: Internal Server Error"
    )
  })

  it("throws ModerationBlockedError for structured moderation HTTP response", async () => {
    simulateSSE([], {
      status: 451,
      ok: false,
      statusText: "Unavailable For Legal Reasons",
      text: async () =>
        JSON.stringify({
          code: "moderation_blocked",
          message: "Blocked by Android safety checks",
          blockedCategories: ["self-harm", "violence"],
        }),
    })

    let caught: unknown
    try {
      await promptFn({ input: [makeInput()] })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(ModerationBlockedError)
    expect(getModerationBlockedCategories((caught as any).payload)).toEqual([
      "self-harm",
      "violence",
    ])
  })

  it("throws ErrorPaymentRequired when onerror receives 402 message", async () => {
    simulateSSEError(new Error("402 Payment Required"))

    await expect(promptFn({ input: [makeInput()] })).rejects.toBe(
      ErrorPaymentRequired
    )
  })

  it("throws ErrorPaymentRequired when onerror receives Payment Required message", async () => {
    simulateSSEError(new Error("Payment Required"))

    await expect(promptFn({ input: [makeInput()] })).rejects.toBe(
      ErrorPaymentRequired
    )
  })

  it("re-throws non-402 errors from onerror", async () => {
    const error = new Error("Connection reset")
    simulateSSEError(error)

    await expect(promptFn({ input: [makeInput()] })).rejects.toThrow(
      "Connection reset"
    )
  })

  it("handles JSON parse errors in onmessage gracefully for non-critical data", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    // SyntaxError from JSON.parse is considered critical and propagated
    mockFetchEventSource.mockImplementation(async (_url: string, init: any) => {
      if (init.onopen) await init.onopen({ status: 200, ok: true })
      if (init.onmessage) {
        // Invalid JSON that causes a SyntaxError — this IS propagated
        init.onmessage({ event: "chat.content", data: "not-json{{{" })
      }
    })

    await expect(promptFn({ input: [makeInput()] })).rejects.toThrow(
      "Failed to parse server response"
    )
    errorSpy.mockRestore()
  })

  it("propagates error SSE events even with catch block", async () => {
    simulateSSE([
      { event: "error", data: JSON.stringify({ message: "Backend exploded" }) },
    ])

    await expect(promptFn({ input: [makeInput()] })).rejects.toThrow(
      "Backend exploded"
    )
  })

  it("catches 402 in the outer try-catch and throws ErrorPaymentRequired", async () => {
    mockFetchEventSource.mockRejectedValue(new Error("402 Payment Required"))

    await expect(promptFn({ input: [makeInput()] })).rejects.toBe(
      ErrorPaymentRequired
    )
  })

  it("catches Payment Required in the outer try-catch and throws ErrorPaymentRequired", async () => {
    mockFetchEventSource.mockRejectedValue(new Error("Payment Required"))

    await expect(promptFn({ input: [makeInput()] })).rejects.toBe(
      ErrorPaymentRequired
    )
  })

  it("re-throws generic errors in the outer try-catch", async () => {
    const error = new Error("Network timeout")
    mockFetchEventSource.mockRejectedValue(error)

    await expect(promptFn({ input: [makeInput()] })).rejects.toThrow(
      "Network timeout"
    )
  })
})

// ============================================================================
// Tests: prompt — complex scenarios
// ============================================================================

describe("prompt complex scenarios", () => {
  let promptFn: typeof import("./LLM").prompt

  beforeEach(async () => {
    vi.clearAllMocks()
    mockGetToken.mockResolvedValue(tokenSuccess())
    const mod = await import("./LLM")
    promptFn = mod.prompt
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("handles a full conversation flow with multiple event types", async () => {
    const onPairID = vi.fn()
    const textCallback = vi.fn()
    const onReasoningContent = vi.fn()
    const onReasoningComplete = vi.fn()
    const onToolCalls = vi.fn()
    const onToolCallCompleted = vi.fn()
    const onToolResult = vi.fn()
    const onSeedMemories = vi.fn()

    simulateSSE([
      { event: "pair.created", data: JSON.stringify({ id: "pair-001" }) },
      {
        event: "seed.memories",
        data: JSON.stringify({ data: { memories: [{ pairID: "p1" }] } }),
      },
      {
        event: "reasoning.content",
        data: JSON.stringify({ data: "Let me think..." }),
      },
      { event: "reasoning.complete", data: JSON.stringify({}) },
      {
        event: "tool.calls",
        data: JSON.stringify({
          data: [{ id: "tc-1", name: "search", args: `{"q":"test"}` }],
        }),
      },
      {
        event: "tool.call.completed",
        data: JSON.stringify({ data: { id: "tc-1", name: "search" } }),
      },
      {
        event: "tool.result",
        data: JSON.stringify({ data: { id: "tc-1", output: "Found results" } }),
      },
      { event: "chat.content", data: JSON.stringify({ data: "Here are " }) },
      { event: "chat.content", data: JSON.stringify({ data: "the results." }) },
    ])

    const result = await promptFn({
      input: [makeInput()],
      textCallback,
      onPairID,
      onReasoningContent,
      onReasoningComplete,
      onToolCalls,
      onToolCallCompleted,
      onToolResult,
      onSeedMemories,
    })

    expect(result).toBe("Here are the results.")
    expect(onPairID).toHaveBeenCalledWith("pair-001")
    expect(onSeedMemories).toHaveBeenCalledTimes(1)
    expect(onReasoningContent).toHaveBeenCalledWith("Let me think...")
    expect(onReasoningComplete).toHaveBeenCalledTimes(1)
    expect(onToolCalls).toHaveBeenCalledTimes(1)
    expect(onToolCallCompleted).toHaveBeenCalledWith("tc-1", "search")
    expect(onToolResult).toHaveBeenCalledWith({
      id: "tc-1",
      output: "Found results",
    })
    expect(textCallback).toHaveBeenCalledTimes(2)
  })

  it("handles multiple image events", async () => {
    const onImagePartial = vi.fn()
    const onImageCompleted = vi.fn()

    simulateSSE([
      {
        event: "image.partial",
        data: JSON.stringify({ data: { id: "img-1", index: 0, b64: "part1" } }),
      },
      {
        event: "image.partial",
        data: JSON.stringify({ data: { id: "img-1", index: 1, b64: "part2" } }),
      },
      {
        event: "image.completed",
        data: JSON.stringify({
          data: {
            id: "img-1",
            url: "https://cdn.example.com/img.png",
            alt: "Generated image",
          },
        }),
      },
    ])

    await promptFn({ input: [makeInput()], onImagePartial, onImageCompleted })

    expect(onImagePartial).toHaveBeenCalledTimes(2)
    expect(onImagePartial).toHaveBeenCalledWith("img-1", 0, "part1")
    expect(onImagePartial).toHaveBeenCalledWith("img-1", 1, "part2")
    expect(onImageCompleted).toHaveBeenCalledWith(
      "img-1",
      "https://cdn.example.com/img.png",
      "Generated image"
    )
  })

  it("returns empty string when no chat.content events received", async () => {
    simulateSSE([
      { event: "pair.created", data: JSON.stringify({ id: "pair-001" }) },
      { event: "reasoning.complete", data: JSON.stringify({}) },
    ])

    const result = await promptFn({ input: [makeInput()] })
    expect(result).toBe("")
  })

  it("sends multiple input content types", async () => {
    simulateSSE([])

    await promptFn({
      input: [
        makeInput({ type: "text", content: "What is this?" }),
        makeInput({ type: "image", content: "data:image/png;base64,abc123" }),
      ],
    })

    const body = JSON.parse(mockFetchEventSource.mock.calls[0][1].body)
    expect(body.input).toHaveLength(2)
    expect(body.input[0].type).toBe("text")
    expect(body.input[1].type).toBe("image")
  })
})

describe("prompt concurrent-send refusal (HTTP 208)", () => {
  let promptFn: typeof import("./LLM").prompt

  beforeEach(async () => {
    vi.clearAllMocks()
    mockGetNativeEventSourceFetch.mockReturnValue(undefined)
    mockGetToken.mockResolvedValue(tokenSuccess())
    const mod = await import("./LLM")
    promptFn = mod.prompt
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // The backend's single-prompt lock answers 208 Already Reported — a
  // success-class status. response.ok is TRUE for it, so without an explicit
  // check the refusal looked like an opened stream with zero events and the
  // send resolved as an EMPTY SUCCESS (Search rendered "no answer" while the
  // first, superseded request streamed the real card). Observed on staging-7:
  // "request aborted: already streaming" answered three of four rapid sends.
  it("rejects with a human message instead of resolving empty", async () => {
    simulateSSE([], { status: 208, ok: true, statusText: "Already Reported" })
    await expect(promptFn({ input: [makeInput()] })).rejects.toThrow(
      /already answering/i
    )
  })
})

describe("prompt in a chat another person shares", () => {
  let promptFn: typeof import("./LLM").prompt
  let shares: typeof import("./agentShares")
  const share = () =>
    shares.setSharedAgentsRegistry([
      shares.SharedAgentSummarySchema.parse({
        id: "shared-agent",
        ownerUid: "owner",
        name: "Trip planner",
        mainThreadId: "shared-thread",
        shareId: "share",
      }),
    ])
  const sent = () => JSON.parse(mockFetchEventSource.mock.calls.at(-1)![1].body)

  beforeEach(async () => {
    vi.clearAllMocks()
    mockGetNativeEventSourceFetch.mockReturnValue(undefined)
    mockGetToken.mockResolvedValue(tokenSuccess())
    simulateSSE([])
    promptFn = (await import("./LLM")).prompt
    shares = await import("./agentShares")
    share()
  })
  afterEach(() => {
    shares.setSharedAgentsRegistry([])
    shares.forgetOwnThreads()
    vi.restoreAllMocks()
  })

  it("goes to the agent's owner, attachments included, and streams the answer", async () => {
    simulateSSE([
      { event: "chat.content", data: JSON.stringify({ data: "Pack light." }) },
    ])
    const chunks: string[] = []
    const image = makeInput({
      type: "image",
      content: "https://files.example/photo.png",
    })
    await promptFn({
      input: [makeInput(), image],
      sessionId: "shared-thread",
      textCallback: (chunk) => chunks.push(chunk),
    })
    expect(sent()).toMatchObject({
      sessionID: "shared-thread",
      threadOwnerUID: "owner",
      input: [makeInput(), image],
    })
    expect(chunks.join("")).toBe("Pack light.")
  })

  it("names nobody in an own chat, in Main or in a Space", async () => {
    for (const opts of [
      { sessionId: "my-thread" },
      { sessionId: "main" },
      {},
      { sessionId: "shared-thread", kgID: "space-1" },
    ]) {
      await promptFn({ input: [makeInput()], ...opts })
      expect(sent()).not.toHaveProperty("threadOwnerUID")
    }
  })

  it("still names the owner after the share has ended, so the server refuses it", async () => {
    shares.setSharedAgentsRegistry([])
    simulateSSE([], { status: 403, ok: false, statusText: "Forbidden" })
    const onOpen = vi.fn()
    await expect(
      promptFn({ input: [makeInput()], sessionId: "shared-thread", onOpen })
    ).rejects.toThrow()
    expect(sent().threadOwnerUID).toBe("owner")
    expect(onOpen).not.toHaveBeenCalled()
  })

  it("follows an agent that changes hands", async () => {
    const owner = async () => {
      await promptFn({ input: [makeInput()], sessionId: "shared-thread" })
      return sent().threadOwnerUID
    }
    // It became this account's own, was given away and shared back.
    shares.confirmOwnThread("shared-thread")
    expect(await owner()).toBeUndefined()
    share()
    expect(await owner()).toBe("owner")
    // The share ended: the server refuses it, nobody else answers.
    shares.setSharedAgentsRegistry([])
    expect(await owner()).toBe("owner")
    // This account's own again.
    shares.confirmOwnThread("shared-thread")
    expect(await owner()).toBeUndefined()
  })

  it("forgets the owner when the account changes", async () => {
    shares.setSharedAgentsRegistry([])
    shares.forgetOwnThreads()
    await promptFn({ input: [makeInput()], sessionId: "shared-thread" })
    expect(sent()).not.toHaveProperty("threadOwnerUID")
  })
})
