import { createSignal, onCleanup } from "solid-js"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useConnectComposioApp } from "@/hooks/useComposioApps"
import { releaseComposioAuthorization } from "@/hooks/useComposioConnectionCompletion"
import { msg, useT } from "@/i18n"
import { openComposioConnectPopup } from "@/lib/composioConnectFlow"
import { toast } from "@/lib/toast"

/** A deliberate chat click starts the existing OAuth flow without leaving chat. */
export function ChatComposioConnectButton(props: {
  slug: string
  name: string
}) {
  const t = useT()
  const { user } = useAuth()
  const [started, setStarted] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  // Historical cards must not each start completion polling just by rendering.
  const connect = useConnectComposioApp(started)
  let closeTimer: number | undefined
  onCleanup(() => window.clearInterval(closeTimer))

  const start = () => {
    const uid = user()?.uid
    if (!uid || busy()) return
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
    connect.mutate(
      { slug: props.slug },
      {
        onSuccess: ({ redirectUrl, connectedAccountId }) => {
          if (popup.closed || user()?.uid !== uid) {
            popup.close()
            releaseComposioAuthorization(uid, connectedAccountId)
            setBusy(false)
            return
          }
          popup.location.href = redirectUrl
          closeTimer = window.setInterval(() => {
            if (!popup.closed) return
            window.clearInterval(closeTimer)
            // Closure releases the overlap guard; the shared completion queue
            // still verifies status. Closing is never treated as a disconnect.
            releaseComposioAuthorization(uid, connectedAccountId)
            setBusy(false)
          }, 250)
        },
        onError: () => {
          popup.close()
          setBusy(false)
          toast.error(
            t(msg("Couldn't start the {{name}} connection."), {
              name: props.name,
            })
          )
        },
      }
    )
  }

  return (
    <Button class="min-h-11 shrink-0" disabled={busy()} onClick={start}>
      {t(msg("Connect {{appName}}"), { appName: props.name })}
    </Button>
  )
}
