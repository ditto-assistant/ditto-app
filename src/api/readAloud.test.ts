import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { requestReadAloud, requestReadAloudStreaming } from "./readAloud"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchWithDittoHeaders = vi.fn()
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (...args: unknown[]) =>
    mockFetchWithDittoHeaders(...args),
}))

// ============================================================================
// Helpers
// ============================================================================

function makeResponse(
  status: number,
  body?: unknown,
  headers?: Record<string, string>
): Response {
  const responseHeaders = new Headers(headers)
  if (body !== undefined && !responseHeaders.has("content-type")) {
    responseHeaders.set("content-type", "application/json")
  }
  return new Response(body !== undefined ? JSON.stringify(body) : null, {
    status,
    headers: responseHeaders,
  })
}

/** Default OK response for requestReadAloud (JSON with presigned URL). */
function makeOkResponse(): Response {
  return makeResponse(200, {
    url: "https://b2.example.com/audio.mp3",
    transcript: "Hello world",
  })
}

function makeStreamingResponse(chunks: Uint8Array[]): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(chunk)
        }
        controller.close()
      },
    }),
    {
      status: 200,
      headers: {
        "content-type": "audio/mpeg",
        "x-transcript": encodeURIComponent("Hello stream"),
      },
    }
  )
}

// ============================================================================
// Tests: requestReadAloud
// ============================================================================

describe("requestReadAloud", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal(
      "URL",
      Object.assign({}, globalThis.URL, {
        createObjectURL: vi.fn(() => "blob:http://localhost/fake-id"),
        revokeObjectURL: vi.fn(),
      })
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  // --------------------------------------------------------------------------
  // URL construction
  // --------------------------------------------------------------------------

  describe("URL construction", () => {
    it("passes a URL builder function to fetchWithDittoHeaders", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())

      await requestReadAloud("pair-123")

      expect(mockFetchWithDittoHeaders).toHaveBeenCalledOnce()
      const [urlBuilder] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(typeof urlBuilder).toBe("function")
    })

    it("builds URL with pairID and default target 'response'", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())

      await requestReadAloud("pair-abc")

      const [urlBuilder] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(urlBuilder("user-1")).toBe(
        "/api/v3/users/user-1/conversations/pair-abc/response/readaloud?stream=false"
      )
    })

    it("builds URL with explicit target 'response'", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())

      await requestReadAloud("pair-xyz", "response")

      const [urlBuilder] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(urlBuilder("uid-42")).toBe(
        "/api/v3/users/uid-42/conversations/pair-xyz/response/readaloud?stream=false"
      )
    })

    it("builds URL with target 'prompt'", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())

      await requestReadAloud("pair-456", "prompt")

      const [urlBuilder] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(urlBuilder("user-2")).toBe(
        "/api/v3/users/user-2/conversations/pair-456/prompt/readaloud?stream=false"
      )
    })

    it("encodes special characters in userID", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())

      await requestReadAloud("pair-1")

      const [urlBuilder] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(urlBuilder("user/with spaces")).toBe(
        "/api/v3/users/user%2Fwith%20spaces/conversations/pair-1/response/readaloud?stream=false"
      )
    })

    it("encodes special characters in pairID", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())

      await requestReadAloud("pair/with spaces")

      const [urlBuilder] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(urlBuilder("user-1")).toBe(
        "/api/v3/users/user-1/conversations/pair%2Fwith%20spaces/response/readaloud?stream=false"
      )
    })

    it("builds URL with different user IDs", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())

      await requestReadAloud("pair-abc")

      const [urlBuilder] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(urlBuilder("alice")).toBe(
        "/api/v3/users/alice/conversations/pair-abc/response/readaloud?stream=false"
      )
      expect(urlBuilder("bob")).toBe(
        "/api/v3/users/bob/conversations/pair-abc/response/readaloud?stream=false"
      )
    })
  })

  // --------------------------------------------------------------------------
  // Request options
  // --------------------------------------------------------------------------

  describe("request options", () => {
    it("uses GET method", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())

      await requestReadAloud("pair-1")

      const [, options] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(options.method).toBe("GET")
    })

    it("sets Accept header to */*", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())

      await requestReadAloud("pair-1")

      const [, options] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(options.headers.Accept).toBe("*/*")
    })

    it("passes signal when provided", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())
      const controller = new AbortController()

      await requestReadAloud("pair-1", "response", controller.signal)

      const [, options] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(options.signal).toBe(controller.signal)
    })

    it("passes undefined signal when not provided", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())

      await requestReadAloud("pair-1")

      const [, options] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(options.signal).toBeUndefined()
    })
  })

  // --------------------------------------------------------------------------
  // Successful response
  // --------------------------------------------------------------------------

  describe("successful response", () => {
    it("returns audioUrl and transcript from JSON response", async () => {
      const response = makeResponse(200, {
        url: "https://example.com/audio.mp3",
        transcript: "Hello world",
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      const result = await requestReadAloud("pair-1")
      expect(result.audioUrl).toBe("https://example.com/audio.mp3")
      expect(result.transcript).toBe("Hello world")
    })

    it("returns empty audioUrl when JSON has no url", async () => {
      const response = makeResponse(200, { transcript: "text only" })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      const result = await requestReadAloud("pair-1")
      expect(result.audioUrl).toBe("")
      expect(result.transcript).toBe("text only")
    })

    it("returns null transcript when JSON has no transcript", async () => {
      const response = makeResponse(200, {
        url: "https://example.com/audio.mp3",
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      const result = await requestReadAloud("pair-1")
      expect(result.audioUrl).toBe("https://example.com/audio.mp3")
      expect(result.transcript).toBeNull()
    })
  })

  // --------------------------------------------------------------------------
  // 401 authentication error
  // --------------------------------------------------------------------------

  describe("401 authentication error", () => {
    it("throws 'User not authenticated' for 401 status", async () => {
      const response = makeResponse(401, { error: "Unauthorized" })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "User not authenticated"
      )
    })

    it("throws 'User not authenticated' for 401 regardless of body", async () => {
      const response = new Response(null, { status: 401 })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "User not authenticated"
      )
    })

    it("throws Error instance for 401", async () => {
      const response = makeResponse(401)
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toBeInstanceOf(Error)
    })
  })

  // --------------------------------------------------------------------------
  // Non-ok response with JSON error body
  // --------------------------------------------------------------------------

  describe("non-ok response with JSON body", () => {
    it("throws with error field from JSON body", async () => {
      const response = makeResponse(500, {
        error: "Internal server error",
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "ReadAloud failed: Internal server error"
      )
    })

    it("throws with message field from JSON body when no error field", async () => {
      const response = makeResponse(400, {
        message: "Invalid pair ID",
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "ReadAloud failed: Invalid pair ID"
      )
    })

    it("prefers error field over message field", async () => {
      const response = makeResponse(500, {
        error: "Primary error",
        message: "Secondary message",
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "ReadAloud failed: Primary error"
      )
    })

    it("falls back to HTTP status when JSON has no error or message", async () => {
      const response = makeResponse(503, { something: "else" })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "ReadAloud failed: HTTP 503"
      )
    })

    it("falls back to HTTP status when JSON parse fails", async () => {
      const response = new Response("not-json", {
        status: 502,
        headers: { "content-type": "application/json" },
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "ReadAloud failed: HTTP 502"
      )
    })

    it("handles application/json with charset in content-type", async () => {
      const response = new Response(JSON.stringify({ error: "Bad request" }), {
        status: 400,
        headers: {
          "content-type": "application/json; charset=utf-8",
        },
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "ReadAloud failed: Bad request"
      )
    })

    it("throws Error instances for non-ok JSON responses", async () => {
      const response = makeResponse(500, { error: "Server error" })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toBeInstanceOf(Error)
    })
  })

  // --------------------------------------------------------------------------
  // Non-ok response with non-JSON body
  // --------------------------------------------------------------------------

  describe("non-ok response with non-JSON body", () => {
    it("throws with HTTP status for text/plain response", async () => {
      const response = new Response("Something went wrong", {
        status: 500,
        headers: { "content-type": "text/plain" },
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "ReadAloud failed: HTTP 500"
      )
    })

    it("throws with HTTP status for response with no content-type", async () => {
      const response = new Response(null, { status: 404 })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "ReadAloud failed: HTTP 404"
      )
    })

    it("throws with HTTP status for text/html response", async () => {
      const response = new Response("<html>Error</html>", {
        status: 502,
        headers: { "content-type": "text/html" },
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "ReadAloud failed: HTTP 502"
      )
    })

    it("throws Error instances for non-ok non-JSON responses", async () => {
      const response = new Response("error", {
        status: 503,
        headers: { "content-type": "text/plain" },
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toBeInstanceOf(Error)
    })
  })

  // --------------------------------------------------------------------------
  // Error propagation from fetchWithDittoHeaders
  // --------------------------------------------------------------------------

  describe("error propagation", () => {
    it("propagates network errors from fetchWithDittoHeaders", async () => {
      mockFetchWithDittoHeaders.mockRejectedValue(
        new TypeError("Failed to fetch")
      )

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "Failed to fetch"
      )
    })

    it("propagates abort errors", async () => {
      const abortError = new DOMException(
        "The operation was aborted",
        "AbortError"
      )
      mockFetchWithDittoHeaders.mockRejectedValue(abortError)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "The operation was aborted"
      )
    })
  })

  // --------------------------------------------------------------------------
  // Edge cases
  // --------------------------------------------------------------------------

  describe("edge cases", () => {
    it("handles empty pairID", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())

      await requestReadAloud("")

      const [urlBuilder] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(urlBuilder("user-1")).toBe(
        "/api/v3/users/user-1/conversations//response/readaloud?stream=false"
      )
    })

    it("handles 403 status (not 401) as generic error", async () => {
      const response = new Response(null, { status: 403 })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "ReadAloud failed: HTTP 403"
      )
    })

    it("handles 429 rate limit response with JSON body", async () => {
      const response = makeResponse(429, {
        error: "Rate limit exceeded",
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(requestReadAloud("pair-1")).rejects.toThrow(
        "ReadAloud failed: Rate limit exceeded"
      )
    })

    it("works with prompt target and signal combined", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(makeOkResponse())
      const controller = new AbortController()

      await requestReadAloud("pair-1", "prompt", controller.signal)

      const [urlBuilder, options] = mockFetchWithDittoHeaders.mock.calls[0]
      expect(urlBuilder("u1")).toContain("/prompt/readaloud?stream=false")
      expect(options.signal).toBe(controller.signal)
      expect(options.method).toBe("GET")
    })
  })
})

// ============================================================================
// Tests: requestReadAloudStreaming
// ============================================================================

describe("requestReadAloudStreaming", () => {
  let mockAudio: {
    src: string
    paused: boolean
    play: ReturnType<typeof vi.fn>
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal(
      "URL",
      Object.assign({}, globalThis.URL, {
        createObjectURL: vi.fn(() => "blob:http://localhost/ms-id"),
        revokeObjectURL: vi.fn(),
      })
    )
    mockAudio = {
      src: "",
      paused: true,
      play: vi.fn().mockResolvedValue(undefined),
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function installMediaSourceMock(
    bufferedEndForAppend: number,
    options: { exposeAudioBuffered?: boolean } = {}
  ) {
    let bufferedEnd = 0
    const mediaSources: MockMediaSource[] = []
    const exposeAudioBuffered = options.exposeAudioBuffered ?? true

    Object.defineProperty(mockAudio, "buffered", {
      configurable: true,
      get: () => ({
        length: exposeAudioBuffered && bufferedEnd > 0 ? 1 : 0,
        end: vi.fn(() => bufferedEnd),
      }),
    })

    type ListenerEntry = {
      listener: EventListenerOrEventListenerObject
      once: boolean
    }

    class MockEventTarget {
      private listeners = new Map<string, ListenerEntry[]>()

      addEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: AddEventListenerOptions
      ) {
        const entries = this.listeners.get(type) ?? []
        entries.push({ listener, once: options?.once === true })
        this.listeners.set(type, entries)
      }

      dispatch(type: string) {
        const entries = this.listeners.get(type) ?? []
        const event = new Event(type)
        for (const entry of [...entries]) {
          if (typeof entry.listener === "function") {
            entry.listener(event)
          } else {
            entry.listener.handleEvent(event)
          }
        }
        this.listeners.set(
          type,
          entries.filter((entry) => !entry.once)
        )
      }
    }

    class MockSourceBuffer extends MockEventTarget {
      updating = false
      appendBuffer = vi.fn(() => {
        bufferedEnd += bufferedEndForAppend
        queueMicrotask(() => this.dispatch("updateend"))
      })
      get buffered() {
        return {
          length: bufferedEnd > 0 ? 1 : 0,
          end: vi.fn(() => bufferedEnd),
        }
      }
    }

    class MockMediaSource extends MockEventTarget {
      static isTypeSupported = vi.fn(() => true)

      duration = Number.NaN
      readyState: "open" | "ended" = "open"
      sourceBuffer = new MockSourceBuffer()
      addSourceBuffer = vi.fn(() => this.sourceBuffer)
      endOfStream = vi.fn(() => {
        this.readyState = "ended"
      })

      constructor() {
        super()
        mediaSources.push(this)
        queueMicrotask(() => this.dispatch("sourceopen"))
      }
    }

    vi.stubGlobal("MediaSource", MockMediaSource)

    return {
      get mediaSource() {
        const mediaSource = mediaSources[0]
        if (!mediaSource) throw new Error("MediaSource was not created")
        return mediaSource
      },
    }
  }

  // --------------------------------------------------------------------------
  // Cache hit: JSON response (presigned URL path)
  // --------------------------------------------------------------------------

  describe("cache hit (JSON response)", () => {
    it("sets audio.src to presigned URL from JSON", async () => {
      const response = makeResponse(200, {
        url: "https://b2.example.com/audio.mp3",
        transcript: "Hello world",
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      const result = await requestReadAloudStreaming(
        "pair-1",
        "response",
        mockAudio as unknown as HTMLAudioElement
      )
      expect(mockAudio.src).toBe("https://b2.example.com/audio.mp3")
      expect(result.transcript).toBe("Hello world")
    })

    it("calls audio.play() for cache hit", async () => {
      const response = makeResponse(200, {
        url: "https://b2.example.com/audio.mp3",
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await requestReadAloudStreaming(
        "pair-1",
        "response",
        mockAudio as unknown as HTMLAudioElement
      )
      expect(mockAudio.play).toHaveBeenCalledOnce()
    })

    it("returns null transcript when JSON has no transcript", async () => {
      const response = makeResponse(200, {
        url: "https://b2.example.com/audio.mp3",
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      const result = await requestReadAloudStreaming(
        "pair-1",
        "response",
        mockAudio as unknown as HTMLAudioElement
      )
      expect(result.transcript).toBeNull()
    })

    it("returns no-op cleanup for cache hit", async () => {
      const response = makeResponse(200, {
        url: "https://b2.example.com/audio.mp3",
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      const result = await requestReadAloudStreaming(
        "pair-1",
        "response",
        mockAudio as unknown as HTMLAudioElement
      )
      // cleanup should be a no-op function (no blob URL to revoke)
      expect(typeof result.cleanup).toBe("function")
      result.cleanup()
      expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    })

    it("handles autoplay blocked gracefully for cache hit", async () => {
      const response = makeResponse(200, {
        url: "https://b2.example.com/audio.mp3",
      })
      mockFetchWithDittoHeaders.mockResolvedValue(response)
      mockAudio.play.mockRejectedValue(
        new DOMException("play() blocked", "NotAllowedError")
      )

      // Should not throw
      const result = await requestReadAloudStreaming(
        "pair-1",
        "response",
        mockAudio as unknown as HTMLAudioElement
      )
      expect(result.transcript).toBeNull()
    })

    it("sets empty src when JSON has no url", async () => {
      const response = makeResponse(200, { transcript: "text only" })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await requestReadAloudStreaming(
        "pair-1",
        "response",
        mockAudio as unknown as HTMLAudioElement
      )
      expect(mockAudio.src).toBe("")
    })
  })

  // --------------------------------------------------------------------------
  // Streaming response (MediaSource path)
  // --------------------------------------------------------------------------

  describe("streaming response", () => {
    it("updates MediaSource duration from buffered audio ranges", async () => {
      const media = installMediaSourceMock(1.25)
      mockFetchWithDittoHeaders.mockResolvedValue(
        makeStreamingResponse([new Uint8Array([1]), new Uint8Array([2])])
      )

      const result = await requestReadAloudStreaming(
        "pair-1",
        "response",
        mockAudio as unknown as HTMLAudioElement
      )

      expect(media.mediaSource.duration).toBe(2.5)
      expect(result.transcript).toBe("Hello stream")
    })

    it("sets final duration before ending the stream", async () => {
      const media = installMediaSourceMock(2)
      mockFetchWithDittoHeaders.mockResolvedValue(
        makeStreamingResponse([new Uint8Array([1])])
      )

      const result = await requestReadAloudStreaming(
        "pair-1",
        "response",
        mockAudio as unknown as HTMLAudioElement
      )

      expect(media.mediaSource.endOfStream).toHaveBeenCalledOnce()
      expect(media.mediaSource.duration).toBe(2)

      result.cleanup()
      expect(URL.revokeObjectURL).toHaveBeenCalledWith(
        "blob:http://localhost/ms-id"
      )
    })

    it("reports duration from SourceBuffer when audio buffered ranges lag", async () => {
      const media = installMediaSourceMock(1.5, { exposeAudioBuffered: false })
      const onDurationChange = vi.fn()
      mockFetchWithDittoHeaders.mockResolvedValue(
        makeStreamingResponse([new Uint8Array([1]), new Uint8Array([2])])
      )

      await requestReadAloudStreaming(
        "pair-1",
        "response",
        mockAudio as unknown as HTMLAudioElement,
        { onDurationChange }
      )

      expect(media.mediaSource.duration).toBe(3)
      expect(onDurationChange).toHaveBeenLastCalledWith(3)
    })
  })

  // --------------------------------------------------------------------------
  // Abort behavior
  // --------------------------------------------------------------------------

  describe("abort behavior", () => {
    it("propagates abort error when signal is aborted before fetch", async () => {
      const abortError = new DOMException("Aborted", "AbortError")
      mockFetchWithDittoHeaders.mockRejectedValue(abortError)

      const controller = new AbortController()
      controller.abort()

      await expect(
        requestReadAloudStreaming(
          "pair-1",
          "response",
          mockAudio as unknown as HTMLAudioElement,
          { signal: controller.signal }
        )
      ).rejects.toThrow("Aborted")
    })

    it("propagates network errors", async () => {
      mockFetchWithDittoHeaders.mockRejectedValue(
        new TypeError("Failed to fetch")
      )

      await expect(
        requestReadAloudStreaming(
          "pair-1",
          "response",
          mockAudio as unknown as HTMLAudioElement
        )
      ).rejects.toThrow("Failed to fetch")
    })

    it("throws for 401 responses", async () => {
      const response = makeResponse(401, { error: "Unauthorized" })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(
        requestReadAloudStreaming(
          "pair-1",
          "response",
          mockAudio as unknown as HTMLAudioElement
        )
      ).rejects.toThrow("User not authenticated")
    })

    it("throws for non-ok responses", async () => {
      const response = makeResponse(500, { error: "Server error" })
      mockFetchWithDittoHeaders.mockResolvedValue(response)

      await expect(
        requestReadAloudStreaming(
          "pair-1",
          "response",
          mockAudio as unknown as HTMLAudioElement
        )
      ).rejects.toThrow("ReadAloud failed: Server error")
    })
  })
})
