import type {
  DesktopComputerLiveResult,
  DittoDesktopComputerLiveAPI,
} from "@/types/desktop"

export type VoiceStep = () => Promise<DesktopComputerLiveResult<boolean>>
export type LiveSocket = {
  readonly readyState: number
  readonly bufferedAmount: number
  send(data: string): void
  close(): void
  onopen: (() => void) | null
  onmessage: ((event: MessageEvent, step?: VoiceStep) => void) | null
  onclose: ((event: CloseEvent) => void) | null
  onerror: (() => void) | null
}

// Only offer-capable voice calls use the isolated preload transport. The
// renderer cannot manufacture a native consent step from a JSON frame.
export function openLiveSocket(
  url: string,
  open?: DittoDesktopComputerLiveAPI["openVoiceSocket"]
): LiveSocket {
  if (!open) return new WebSocket(url) as LiveSocket
  const channel = open(url, (kind, data, step) => {
    switch (kind) {
      case "open":
        socket.onopen?.()
        break
      case "error":
        socket.onerror?.()
        break
      case "close":
        socket.onclose?.(new CloseEvent("close", { code: Number(data) }))
        break
      case "message":
        socket.onmessage?.(new MessageEvent("message", { data }), step)
        break
    }
  })
  if (!channel) {
    const fallback = new URL(url)
    fallback.searchParams.set("client_caps", "delegated_task")
    return new WebSocket(fallback.href) as LiveSocket
  }
  const socket: LiveSocket = {
    onopen: null,
    onclose: null,
    onmessage: null,
    onerror: null,
    get readyState() {
      return channel.readyState()
    },
    get bufferedAmount() {
      return channel.bufferedAmount()
    },
    send: channel.send,
    close: channel.close,
  }
  return socket
}
