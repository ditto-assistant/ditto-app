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

type PluginListenerHandle = {
  remove: () => Promise<void> | void
}

type NativeStreamPlugin = {
  request: (options: {
    id: string
    url: string
    method: string
    headers: Record<string, string>
    body?: string
  }) => Promise<void>
  cancel: (options: { id: string }) => Promise<void>
  addListener: (
    eventName: "streamEvent",
    listener: (event: NativeStreamEvent) => void
  ) => Promise<PluginListenerHandle>
}

type CapacitorGlobal = {
  isNativePlatform?: () => boolean
  getPlatform?: () => string
  isPluginAvailable?: (name: string) => boolean
  Plugins?: Record<string, NativeStreamPlugin | undefined>
}

const PLUGIN_NAME = "DittoNativeHttpStream"
const EVENT_NAME = "streamEvent"

function getCapacitor(): CapacitorGlobal | undefined {
  if (typeof window === "undefined") return undefined
  return (window as typeof window & { Capacitor?: CapacitorGlobal }).Capacitor
}

function getPlugin(): NativeStreamPlugin | undefined {
  const capacitor = getCapacitor()
  if (!capacitor?.isNativePlatform?.()) return undefined
  const platform = capacitor.getPlatform?.()
  if (platform !== "ios" && platform !== "android") return undefined
  if (!capacitor.isPluginAvailable?.(PLUGIN_NAME)) return undefined
  return capacitor.Plugins?.[PLUGIN_NAME]
}

function createStreamId() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `stream-${Date.now()}-${Math.random().toString(36).slice(2)}`
  )
}

function abortError() {
  return new DOMException("The operation was aborted.", "AbortError")
}

function decodeBase64(data: string): Uint8Array {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function requestBodyFrom(init?: RequestInit): string | undefined {
  const body = init?.body
  if (body == null) return undefined
  if (typeof body === "string") return body
  throw new Error("Native streaming fetch only supports string bodies")
}

async function nativeStreamingFetch(
  plugin: NativeStreamPlugin,
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const request = new Request(input, init)
  const requestBody = requestBodyFrom(init)
  const id = createStreamId()
  const headers: Record<string, string> = {}
  request.headers.forEach((value, key) => {
    headers[key] = value
  })

  let controller: ReadableStreamDefaultController<Uint8Array> | null = null
  let listenerHandle: PluginListenerHandle | null = null
  let didOpen = false
  let didSettle = false

  function cleanup() {
    init?.signal?.removeEventListener("abort", handleAbort)
    const handle = listenerHandle
    listenerHandle = null
    void handle?.remove()
  }

  function fail(error: Error) {
    if (didSettle) return
    didSettle = true
    if (didOpen) {
      controller?.error(error)
    } else {
      rejectOpen(error)
    }
    cleanup()
  }

  function handleAbort() {
    void plugin.cancel({ id })
    fail(abortError())
  }

  let resolveOpen!: (response: Response) => void
  let rejectOpen!: (error: Error) => void
  const openPromise = new Promise<Response>((resolve, reject) => {
    resolveOpen = resolve
    rejectOpen = reject
  })

  const body = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController
    },
    cancel() {
      void plugin.cancel({ id })
      cleanup()
    },
  })

  listenerHandle = await plugin.addListener(EVENT_NAME, (event) => {
    if (event.id !== id || didSettle) return

    if (event.type === "open") {
      didOpen = true
      resolveOpen(
        new Response(body, {
          status: event.status,
          headers: event.headers,
        })
      )
      return
    }

    if (event.type === "chunk") {
      controller?.enqueue(decodeBase64(event.data))
      return
    }

    if (event.type === "complete") {
      didSettle = true
      controller?.close()
      cleanup()
      return
    }

    fail(new Error(event.message || "Native stream failed"))
  })

  if (init?.signal?.aborted) {
    handleAbort()
    return openPromise
  }

  init?.signal?.addEventListener("abort", handleAbort, { once: true })

  plugin
    .request({
      id,
      url: request.url,
      method: request.method,
      headers,
      body: requestBody,
    })
    .catch((error: unknown) => {
      fail(error instanceof Error ? error : new Error(String(error)))
    })

  return openPromise
}

export function getNativeEventSourceFetch(): typeof fetch | undefined {
  const plugin = getPlugin()
  if (!plugin) return undefined
  return ((input, init) =>
    nativeStreamingFetch(plugin, input, init)) as typeof fetch
}
