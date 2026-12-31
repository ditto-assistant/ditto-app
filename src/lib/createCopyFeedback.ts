import { createSignal, onCleanup } from "solid-js"
import { copyTextToClipboard } from "@/lib/clipboard"

const COPIED_MS = 2_000

/**
 * What a Copy button inside an open dialog shows after a press. "Link copied"
 * notifications wait until every dialog has closed (see AppToaster), so the
 * button itself has to say it.
 */
export function createCopyFeedback(copiedMs = COPIED_MS) {
  const [last, setLast] = createSignal<{ text: string; ok: boolean } | null>(
    null
  )
  let timer: number | undefined
  let latest = 0
  const reset = () => {
    latest += 1
    window.clearTimeout(timer)
    setLast(null)
  }
  onCleanup(() => {
    latest += 1
    window.clearTimeout(timer)
  })

  /** "copied" for a moment, "failed" until the next copy. */
  const outcome = (text?: string): "copied" | "failed" | undefined => {
    const shown = last()
    if (!shown || (text !== undefined && shown.text !== text)) return undefined
    return shown.ok ? "copied" : "failed"
  }

  return {
    outcome,
    copied: (text?: string) => outcome(text) === "copied",
    reset,
    copy: async (text: string): Promise<boolean> => {
      reset()
      const attempt = latest
      const ok = await copyTextToClipboard(text)
      if (attempt !== latest) return ok
      setLast({ text, ok })
      if (ok) timer = window.setTimeout(() => setLast(null), copiedMs)
      return ok
    },
  }
}
