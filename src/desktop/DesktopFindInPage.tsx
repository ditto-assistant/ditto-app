import { createEffect, onCleanup, onSettled } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"

/** Let editors handle Find before asking the shell for its separate find bar. */
export default function DesktopFindInPage() {
  const api = window.dittoDesktop
  if (!api?.openFindInPage) return null
  const { user } = useAuth()
  const t = useT()
  const openFind = async () => {
    try {
      const result = await api.openFindInPage!()
      if (!result.ok) throw new Error("Desktop find window unavailable")
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't open Find in page")),
        where: "Desktop Find in page",
      })
    }
  }
  let returnFocus: HTMLElement | undefined
  createEffect(
    () => user()?.uid,
    (_uid, previous) => {
      if (previous !== undefined) {
        returnFocus = undefined
        void api.closeFindInPage?.().catch(() => {})
      }
    }
  )
  onSettled(() => {
    const unsubscribeClosed = api.onFindClosed?.(() => {
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
    })
    const unsubscribeCommand = api.onCommand((command) => {
      if (command !== "find-in-page") return
      const mac = navigator.platform.startsWith("Mac")
      const event = new KeyboardEvent("keydown", {
        key: "f",
        code: "KeyF",
        metaKey: mac,
        ctrlKey: !mac,
        bubbles: true,
        cancelable: true,
      })
      ;(document.activeElement ?? document.body).dispatchEvent(event)
      if (!event.defaultPrevented) {
        returnFocus =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : undefined
        void openFind()
      }
    })
    return () => {
      unsubscribeClosed?.()
      unsubscribeCommand()
    }
  })
  onCleanup(() => {
    returnFocus = undefined
    void api.closeFindInPage?.().catch(() => {})
  })
  return null
}
