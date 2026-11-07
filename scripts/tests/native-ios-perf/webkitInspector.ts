// Minimal WebKit Inspector Protocol client for a WKWebView exposed by
// ios_webkit_debug_proxy (the simulator's webinspectord socket). WebKit wraps
// page commands in Target.sendMessageToTarget and its Runtime.evaluate does
// not await promises, so callers get `evaluate` (sync) and `evaluateAsync`.

export type InspectablePage = {
  url: string
  title: string
  webSocketDebuggerUrl: string
  appId?: string
}

export async function listPages(port: number): Promise<InspectablePage[]> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json`, {
      signal: AbortSignal.timeout(1_000),
    })
    if (!response.ok) return []
    return (await response.json()) as InspectablePage[]
  } catch {
    return []
  }
}

type Pending = (message: InspectorResponse) => void
type InspectorResponse = {
  id?: number
  result?: Record<string, unknown>
  error?: { message: string }
}

export class WebKitPage {
  private nextId = 0
  private targetId: string | null = null
  private readonly pending = new Map<number, Pending>()
  private readonly ready: Promise<void>
  private readonly socket: WebSocket

  private constructor(socket: WebSocket) {
    this.socket = socket
    let markReady: () => void = () => {}
    this.ready = new Promise((resolve) => (markReady = resolve))
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data))
      if (message.method === "Target.targetCreated") {
        this.targetId = message.params.targetInfo.targetId
        markReady()
        return
      }
      if (message.method === "Target.dispatchMessageFromTarget") {
        const inner = JSON.parse(message.params.message) as InspectorResponse
        if (inner.id !== undefined) this.pending.get(inner.id)?.(inner)
        return
      }
      if (message.id !== undefined) this.pending.get(message.id)?.(message)
    })
    // Older WebKit exposes the page directly, without Target wrapping.
    setTimeout(markReady, 1_500)
  }

  static async connect(page: InspectablePage): Promise<WebKitPage> {
    const socket = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true })
      socket.addEventListener(
        "error",
        () => reject(new Error("inspector socket error")),
        {
          once: true,
        }
      )
    })
    const client = new WebKitPage(socket)
    await client.ready
    return client
  }

  send(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 10_000
  ) {
    const id = ++this.nextId
    const response = new Promise<InspectorResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} timed out`))
      }, timeoutMs)
      this.pending.set(id, (message) => {
        clearTimeout(timer)
        this.pending.delete(id)
        resolve(message)
      })
    })
    const payload = JSON.stringify({ id, method, params })
    if (this.targetId) {
      this.socket.send(
        JSON.stringify({
          id: ++this.nextId,
          method: "Target.sendMessageToTarget",
          params: { targetId: this.targetId, message: payload },
        })
      )
    } else {
      this.socket.send(payload)
    }
    return response
  }

  /** Evaluate a synchronous expression and return its JSON value. */
  async evaluate<T>(expression: string): Promise<T> {
    const response = await this.send("Runtime.evaluate", {
      expression: `JSON.stringify((() => (${expression}))())`,
      returnByValue: true,
    })
    const result = response.result as
      | { result?: { value?: string }; wasThrown?: boolean }
      | undefined
    if (response.error || result?.wasThrown) {
      throw new Error(
        `evaluate failed: ${response.error?.message ?? JSON.stringify(result)}`
      )
    }
    const value = result?.result?.value
    return (value === undefined ? undefined : JSON.parse(value)) as T
  }

  close() {
    this.socket.close()
  }
}
