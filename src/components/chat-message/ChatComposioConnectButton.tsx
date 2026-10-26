import { createSignal, type JSX, onCleanup } from "solid-js"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useConnectComposioApp } from "@/hooks/useComposioApps"
import {
  assertNoPendingComposioConnection,
  releaseComposioAuthorization,
} from "@/hooks/useComposioConnectionCompletion"
import { msg, useT } from "@/i18n"
import { openComposioConnectPopup } from "@/lib/composioConnectFlow"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

/** A deliberate chat click starts the existing OAuth flow without leaving chat. */
export function ChatComposioConnectButton(props: {
  slug: string
  name: string
  children?: JSX.Element
  class?: string
}) {
  const t = useT()
  const { user } = useAuth()
  const [started, setStarted] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  // Historical cards must not each start completion polling just by rendering.
  const connect = useConnectComposioApp(started)
  let mounted = true
  onCleanup(() => {
    mounted = false
  })
  const finish = () => {
    if (mounted) setBusy(false)
  }

  const start = async () => {
    const uid = user()?.uid
    if (busy()) return
    if (!uid) {
      toast.error(t(msg("Sign in to connect {{name}}."), { name: props.name }))
      return
    }
    try {
      assertNoPendingComposioConnection(uid, props.slug)
    } catch {
      toast.error(
        t(msg("Finish the current account connection before adding another."))
      )
      return
    }
    // Reserve the window synchronously, before the network request, so the
    // provider's consent can open from this single user gesture.
    const popup = openComposioConnectPopup(props.slug)
    if (!popup) {
      toast.error(
        t(msg("Allow pop-ups to connect {{name}}."), { name: props.name })
      )
      return
    }
    setBusy(true)
    setStarted(true)
    try {
      // Await the mutation itself: per-call mutate callbacks disappear when
      // their observer unmounts, which could otherwise strand a blank window.
      const { redirectUrl, connectedAccountId } = await connect.mutateAsync({
        slug: props.slug,
      })
      if (popup.closed || user()?.uid !== uid) {
        popup.close()
        releaseComposioAuthorization(uid, connectedAccountId)
        finish()
        return
      }
      popup.location.href = redirectUrl
      // This observer belongs to the user-started popup, not the chat row. Keep
      // it alive across navigation, bounded by the completion queue's 15m TTL.
      const deadline = Date.now() + 15 * 60_000
      const closeTimer = window.setInterval(() => {
        if (!popup.closed && Date.now() < deadline) return
        window.clearInterval(closeTimer)
        // Closure releases the overlap guard; the shared completion queue
        // still verifies status. Closing is never treated as a disconnect.
        releaseComposioAuthorization(uid, connectedAccountId)
        finish()
      }, 250)
    } catch {
      popup.close()
      finish()
      if (user()?.uid === uid)
        toast.error(
          t(msg("Couldn't start the {{name}} connection."), {
            name: props.name,
          })
        )
    }
  }

  return (
    <Button
      variant="outline"
      class={cn("min-h-11 shrink-0", props.class)}
      aria-label={t(msg("Connect {{appName}}"), { appName: props.name })}
      disabled={busy()}
      onClick={start}
    >
      {props.children ?? t(msg("Connect {{appName}}"), { appName: props.name })}
    </Button>
  )
}
