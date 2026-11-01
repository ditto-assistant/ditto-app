import { createRoot, flush } from "solid-js"
import { createStore, reconcile } from "solid-js"
import { CHAT_FEED_SELECTOR as DEFAULT_CHAT_SCROLL_SELECTOR } from "@/lib/chat/scrollController"

export interface MessageHeightFreeze {
  /** Captured block height in px before a width-changing layout transition. */
  height: number
  /** True when reflowed content exceeds `height` and needs a Show more affordance. */
  overflow: boolean
  /** User expanded — remove the ceiling for this message. */
  expanded: boolean
}

type FreezeStore = Record<string, MessageHeightFreeze>

const MESSAGE_PAIR_SELECTOR = ".message-pair[data-message-id]"

const escapeMessageId = (messageId: string) =>
  typeof CSS !== "undefined" && CSS.escape
    ? CSS.escape(messageId)
    : messageId.replace(/\\/g, "\\\\").replace(/"/g, '\\"')

const {
  freezes,
  clearFreezes,
  expandMessage,
  captureFreezes,
  finalizeFreezes,
} = createRoot(() => {
  const [freezes, setFreezes] = createStore<FreezeStore>({})

  const resolveContainer = (selector: string) =>
    document.querySelector(selector) as HTMLElement | null

  const captureFreezes = (selector = DEFAULT_CHAT_SCROLL_SELECTOR) => {
    const container = resolveContainer(selector)
    if (!container) return

    const next: FreezeStore = {}
    const rows = container.querySelectorAll<HTMLElement>(MESSAGE_PAIR_SELECTOR)

    for (const row of rows) {
      const messageId = row.dataset.messageId
      if (!messageId || row.dataset.streaming === "true") continue

      const height = row.getBoundingClientRect().height
      if (height <= 0) continue

      next[messageId] = {
        height,
        overflow: false,
        expanded: false,
      }
    }

    setFreezes(reconcile(next))
    // Freeze the measured layout before the caller changes the viewport width.
    flush()
  }

  const finalizeFreezes = (selector = DEFAULT_CHAT_SCROLL_SELECTOR) => {
    const container = resolveContainer(selector)
    if (!container) return

    setFreezes((state) => {
      for (const messageId of Object.keys(state)) {
        const row = container.querySelector<HTMLElement>(
          `${MESSAGE_PAIR_SELECTOR}[data-message-id="${escapeMessageId(messageId)}"]`
        )
        if (!row) {
          delete state[messageId]
          continue
        }

        const freeze = state[messageId]
        if (!freeze || freeze.expanded) {
          delete state[messageId]
          continue
        }

        const naturalHeight = row.scrollHeight
        if (naturalHeight > freeze.height + 1) {
          freeze.overflow = true
        } else {
          delete state[messageId]
        }
      }
    })
    flush()
  }

  const expandMessage = (messageId: string) => {
    setFreezes((state) => {
      delete state[messageId]
    })
    flush()
  }

  const clearFreezes = () => {
    setFreezes(reconcile({}))
    flush()
  }

  return {
    freezes,
    setFreezes,
    clearFreezes,
    expandMessage,
    captureFreezes,
    finalizeFreezes,
  }
})

export const messageHeightFreezes = freezes

export {
  captureFreezes as captureMessageHeightFreezes,
  clearFreezes as clearMessageHeightFreezes,
  expandMessage as expandFrozenMessage,
  finalizeFreezes as finalizeMessageHeightFreezes,
}

export const getMessageHeightFreeze = (
  messageId: string
): MessageHeightFreeze | undefined => freezes[messageId]
