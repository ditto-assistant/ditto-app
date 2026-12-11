import { createSignal } from "solid-js"
import type { PixelCompanionProps } from "@/components/chat/PixelCompanion"

/**
 * Hands the chat composer's Pixel inputs (focus, draft, streaming, the active
 * agent's look) to the header, which draws Pixel in the title pill instead of
 * over the newest messages. The composer publishes while it shows Pixel; the
 * newest publisher wins, and unmounting removes its entry.
 */
interface HeaderPixelEntry {
  readonly token: number
  readonly props: PixelCompanionProps
}

const [entries, setEntries] = createSignal<readonly HeaderPixelEntry[]>([])
let nextToken = 0

/** Returns the release function; call it when the publisher unmounts. */
export function publishHeaderPixel(props: PixelCompanionProps): () => void {
  const token = ++nextToken
  setEntries((prev) => [...prev, { token, props }])
  return () => setEntries((prev) => prev.filter((e) => e.token !== token))
}

/** The composer inputs the header Pixel should follow, if any. */
export function headerPixel(): PixelCompanionProps | undefined {
  const list = entries()
  return list.length > 0 ? list[list.length - 1].props : undefined
}
