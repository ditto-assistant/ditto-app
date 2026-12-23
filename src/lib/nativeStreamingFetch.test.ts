import { afterEach, describe, expect, it, vi } from "vitest"
import { getNativeEventSourceFetch } from "./nativeStreamingFetch"

type NativeStreamEvent =
  | {
      id: string
      type: "open"
      status: number
      headers?: Record<string, string>
    }
  | {
      id: string
      type: "chunk"
      data: string
    }
  | {
      id: string
      type: "complete"
    }
  | {
      id: string
      type: "error"
      message?: string
    }

type NativeStreamListener = (event: NativeStreamEvent) => void

function setCapacitorGlobal({
  platform,
  plugin,
}: {
  platform: "android" | "ios" | "web"
  plugin?: {
    request: ReturnType<typeof vi.fn>
    cancel: ReturnType<typeof vi.fn>
    addListener: ReturnType<typeof vi.fn>
  }
}) {
  ;(
    window as typeof window & {
      Capacitor?: {
        isNativePlatform: () => boolean
        getPlatform: () => string
        isPluginAvailable: (name: string) => boolean
        Plugins: Record<string, unknown>
      }
    }
  ).Capacitor = {
    isNativePlatform: () => platform !== "web",
    getPlatform: () => platform,
    isPluginAvailable: (name) => name === "DittoNativeHttpStream" && !!plugin,
    Plugins: plugin ? { DittoNativeHttpStream: plugin } : {},
  }
}

function base64From(text: string) {
  return btoa(text)
}

describe("native streaming fetch", () => {
  afterEach(() => {
    delete (
      window as typeof window & {
        Capacitor?: unknown
      }
    ).Capacitor
    vi.restoreAllMocks()
  })

  it("is unavailable outside the native iOS and Android plugin path", () => {
    setCapacitorGlobal({ platform: "web" })

    expect(getNativeEventSourceFetch()).toBeUndefined()
  })

  it("streams Android native plugin chunks as a Response body", async () => {
    let listener: NativeStreamListener | null = null
    const request = vi.fn(async (options: { id: string }) => {
      queueMicrotask(() => {
        listener?.({
          id: options.id,
          type: "open",
          status: 200,
          headers: { "content-type": "text/event-stream" },
        })
        listener?.({
          id: options.id,
          type: "chunk",
          data: base64From("hello "),
        })
        listener?.({
          id: options.id,
          type: "chunk",
          data: base64From("android"),
        })
        listener?.({ id: options.id, type: "complete" })
      })
    })
    const cancel = vi.fn(async () => {})
    const addListener = vi.fn(async (_eventName, callback) => {
      listener = callback
      return { remove: vi.fn() }
    })

    setCapacitorGlobal({
      platform: "android",
      plugin: { request, cancel, addListener },
    })

    const nativeFetch = getNativeEventSourceFetch()
    expect(nativeFetch).toBeDefined()

    const response = await nativeFetch!("https://api.example.test/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: "test" }),
    })

    expect(response.status).toBe(200)
    await expect(response.text()).resolves.toBe("hello android")
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.example.test/prompt",
        method: "POST",
        headers: expect.objectContaining({
          "content-type": "application/json",
        }),
        body: JSON.stringify({ input: "test" }),
      })
    )
  })

  it("keeps the existing iOS native plugin path available", () => {
    const plugin = {
      request: vi.fn(),
      cancel: vi.fn(),
      addListener: vi.fn(),
    }
    setCapacitorGlobal({ platform: "ios", plugin })

    expect(getNativeEventSourceFetch()).toBeDefined()
  })
})
