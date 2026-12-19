import { createSignal, flush, onCleanup, Show } from "solid-js"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { track } from "@/lib/analytics"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { useThreads } from "@/hooks/useThreads"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useConnectComposioApp } from "@/hooks/useComposioApps"
import {
  assertNoPendingComposioConnection,
  cancelPendingComposioAppConnection,
  isComposioAppConnectionPending,
  releaseComposioAuthorization,
} from "@/hooks/useComposioConnectionCompletion"
import { msg, useT } from "@/i18n"
import {
  type ComposioConnectWindow,
  openComposioConnectPopup,
} from "@/lib/composioConnectFlow"
import { bindDesktopComposioConnection } from "@/lib/desktopComposioConnect"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

/** A deliberate chat click starts the existing OAuth flow without leaving chat. */
export function ChatComposioConnectButton(props: {
  slug: string
  name: string
  children?: JSX.Element
  class?: string
  reconnectId?: string
  connectionStatus?: string
  statusLabel?: string
  /**
   * Whether Ditto replies in this chat once the app is connected (default).
   * The setup chat answers in its own card instead (DITTO-2778): a reply
   * would land in another chat and leave the person a way out of setup.
   */
  reply?: boolean
  /**
   * Flag-gated recovery for Google Search Console: uses Desktop system browser
   * (so OS passkey prompts appear) and lets the user cancel/retry a pending
   * connection without getting stuck on "connecting".
   */
  gscRecovery?: boolean
  pendingConnectionId?: string
}) {
  const t = useT()
  const { user } = useAuth()
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const { activeThreadId } = useThreads()
  const graph = useActiveGraphState()
  const [started, setStarted] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [cancelling, setCancelling] = createSignal(false)
  let activePopup: ComposioConnectWindow | undefined
  let activeCloseTimer: number | undefined
  // Historical cards must not each start completion polling just by rendering.
  const connect = useConnectComposioApp(
    () =>
      started() ||
      Boolean(
        user()?.uid && isComposioAppConnectionPending(user()!.uid, props.slug)
      ),
    () => props.name
  )
  let mounted = true
  onCleanup(() => {
    mounted = false
  })
  const finish = () => {
    if (mounted) setBusy(false)
  }
  const clearActivePopup = () => {
    if (activeCloseTimer !== undefined) {
      window.clearInterval(activeCloseTimer)
      activeCloseTimer = undefined
    }
    if (activePopup) {
      activePopup.close()
      activePopup = undefined
    }
  }

  const reconnect = () =>
    props.connectionStatus === "needs_attention" && Boolean(props.reconnectId)
  const notFinished = () =>
    Boolean(props.gscRecovery) && props.connectionStatus === "not_finished"
  const actionable = () =>
    !props.connectionStatus ||
    props.connectionStatus === "available" ||
    notFinished() ||
    reconnect()
  const actionLabel = () =>
    reconnect()
      ? t(msg("Reconnect {{appName}}"), { appName: props.name })
      : t(msg("Connect {{appName}}"), { appName: props.name })

  const cancelPending = async () => {
    const uid = user()?.uid
    if (!uid || cancelling() || !props.gscRecovery) return
    setCancelling(true)
    clearActivePopup()
    finish()
    try {
      const outcome = await cancelPendingComposioAppConnection(
        uid,
        props.slug,
        props.pendingConnectionId
      )
      if (!mounted || user()?.uid !== uid) return
      if (outcome === "active") {
        toast.success(t(msg("{{appName}} connected."), { appName: props.name }))
      } else if (outcome === "failed") {
        toast.error(
          t(
            msg(
              "{{appName}} didn't connect because the sign-in wasn't finished. Connect it again to retry."
            ),
            { appName: props.name }
          )
        )
      }
    } finally {
      if (mounted) setCancelling(false)
    }
  }

  const [choosing, setChoosing] = createSignal(false)
  const start = async (gmailScan?: "yes" | "skip") => {
    setChoosing(false)
    const uid = user()?.uid
    if (busy() || !actionable()) return
    if (!uid) {
      toast.error(t(msg("Sign in to connect {{name}}."), { name: props.name }))
      return
    }
    // Capture before the first await: navigation while OAuth is open must not
    // retarget the eventual reply. Unresolved/read-only graphs cannot receive
    // it; a connection that asks for no reply (setup) needs no graph.
    const wantsReply = props.reply !== false
    const destination = graph()
    if (wantsReply && (!destination.ready || !destination.canWrite)) {
      toast.error(t(msg("Open a writable chat to connect this app.")))
      return
    }
    // Setup completes in personal Main even when its card lives in a draft.
    const replyTarget =
      gmailScan && !wantsReply
        ? { threadId: "main", kgID: "", gmailScan }
        : wantsReply
          ? {
              threadId: activeThreadId() ?? "main",
              kgID: destination.kgID,
              ...(gmailScan ? { gmailScan } : {}),
            }
          : undefined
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
    const popup = openComposioConnectPopup(props.slug, {
      closeButtonText: t(msg("Cancel")),
      ...(props.gscRecovery || desktopSystemBrowserOAuth()
        ? {
            useDesktopSystemBrowser: true,
            onDesktopOpenFailed: () => {
              if (mounted && user()?.uid === uid)
                toast.error(
                  t(msg("Couldn't start the {{name}} connection."), {
                    name: props.name,
                  })
                )
            },
          }
        : {}),
    })
    if (!popup) {
      toast.error(
        t(msg("Allow pop-ups to connect {{name}}."), { name: props.name })
      )
      return
    }
    setBusy(true)
    setStarted(true)
    // Publish the busy state and enable completion before the mutation transition.
    flush()
    try {
      if (notFinished() && props.pendingConnectionId) {
        const prior = await cancelPendingComposioAppConnection(
          uid,
          props.slug,
          props.pendingConnectionId
        )
        if (prior === "active") {
          popup.close()
          finish()
          if (user()?.uid === uid) {
            toast.success(
              t(msg("{{appName}} connected."), { appName: props.name })
            )
          }
          return
        }
      }
      // Await the mutation itself: per-call mutate callbacks disappear when
      // their observer unmounts, which could otherwise strand a blank window.
      const { redirectUrl, connectedAccountId } = await connect.mutate({
        slug: props.slug,
        ...(replyTarget ? { replyTarget } : {}),
        ...(reconnect()
          ? { connectionId: props.reconnectId, verifyReconnect: true }
          : {}),
      })
      if (popup.closed || user()?.uid !== uid) {
        popup.close()
        releaseComposioAuthorization(uid, connectedAccountId)
        finish()
        return
      }
      bindDesktopComposioConnection(popup, connectedAccountId)
      popup.location.href = redirectUrl
      activePopup = popup
      // This observer belongs to the user-started popup, not the chat row. Keep
      // it alive across navigation, bounded by the completion queue's 15m TTL.
      const deadline = Date.now() + 15 * 60_000
      const closeTimer = window.setInterval(() => {
        if (!popup.closed && Date.now() < deadline) return
        window.clearInterval(closeTimer)
        if (activeCloseTimer === closeTimer) activeCloseTimer = undefined
        if (activePopup === popup) activePopup = undefined
        // Closure releases the overlap guard; the shared completion queue
        // still verifies status. Closing is never treated as a disconnect.
        releaseComposioAuthorization(uid, connectedAccountId)
        finish()
      }, 250)
      activeCloseTimer = closeTimer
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

  let button: HTMLButtonElement | undefined
  let receipt: HTMLDivElement | undefined
  const preserveTileFocus = (
    previous: () => HTMLElement | undefined,
    next: () => HTMLElement | undefined
  ) => {
    onCleanup(() => {
      const element = previous()
      if (!element || document.activeElement !== element) return
      queueMicrotask(() => {
        const target = next()
        if (
          mounted &&
          target?.isConnected &&
          document.activeElement === document.body
        )
          target.focus({ preventScroll: true })
      })
    })
  }
  const ActionTile = () => {
    preserveTileFocus(
      () => button,
      () => receipt
    )
    return (
      <Button
        ref={(element) => {
          button = element
        }}
        variant="outline"
        class={cn(
          "min-h-11 shrink-0 aria-disabled:cursor-wait aria-disabled:opacity-50",
          props.class
        )}
        aria-label={actionLabel()}
        aria-disabled={busy() ? "true" : undefined}
        aria-busy={busy() ? "true" : undefined}
        onClick={() => {
          if (props.slug === "gmail" && !reconnect() && !busy()) {
            setChoosing(true)
            track("Gmail Scan Offered")
          } else void start()
        }}
      >
        {props.children ?? actionLabel()}
      </Button>
    )
  }
  const StatusTile = () => {
    preserveTileFocus(
      () => receipt,
      () => button
    )
    const canCancelPending = () =>
      Boolean(props.gscRecovery) && props.connectionStatus === "connecting"
    return (
      <div
        ref={(element) => {
          receipt = element
        }}
        tabindex={-1}
        role="group"
        data-connection-status={props.connectionStatus}
        class={cn(
          "relative flex items-center border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          props.class
        )}
        aria-label={
          props.connectionStatus === "connected"
            ? t(msg("{{appName}}, connected"), { appName: props.name })
            : t(msg("{{appName}}: {{status}}"), {
                appName: props.name,
                status: props.statusLabel ?? props.connectionStatus ?? "",
              })
        }
      >
        <Show when={canCancelPending()}>
          <button
            type="button"
            class="absolute top-1.5 right-1.5 inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            aria-label={t(msg("Cancel connecting {{appName}}"), {
              appName: props.name,
            })}
            disabled={cancelling()}
            onClick={() => void cancelPending()}
          >
            ×
          </button>
        </Show>
        {props.children}
      </div>
    )
  }

  // Keep this lifecycle owner mounted while the tile turns into a receipt;
  // otherwise a catalog's connecting update would stop OAuth verification.
  return (
    <Show when={actionable()} fallback={<StatusTile />}>
      <ActionTile />
      <Show when={choosing() && props.slug === "gmail" && !reconnect()}>
        <Dialog open onOpenChange={(open) => setChoosing(open)}>
          <DialogContent class="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                {t(msg("Scan your inbox after connecting?"))}
              </DialogTitle>
              <DialogDescription>
                {t(
                  msg(
                    "I’ll look through recent emails for requests, deadlines and replies you owe. Skip to connect Gmail without a scan."
                  )
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  void start("skip")
                  track("Gmail Scan Skipped")
                }}
              >
                {t(msg("Skip scan"))}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  void start("yes")
                  track("Gmail Scan Accepted")
                }}
              >
                {t(msg("Yes, scan"))}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Show>
    </Show>
  )
}
