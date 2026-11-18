import { createSignal, flush, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useThreads } from "@/hooks/useThreads"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import {
  useCheckComposioConnection,
  useConnectComposioApp,
} from "@/hooks/useComposioApps"
import {
  assertNoPendingComposioConnection,
  isComposioAppConnectionPending,
  releaseComposioAuthorization,
} from "@/hooks/useComposioConnectionCompletion"
import { msg, useT } from "@/i18n"
import { openComposioConnectPopup } from "@/lib/composioConnectFlow"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import { isDesktopApp } from "@/lib/platform"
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
}) {
  const t = useT()
  const { user } = useAuth()
  const { activeThreadId } = useThreads()
  const graph = useActiveGraphState()
  const [started, setStarted] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [desktopCheck, setDesktopCheck] = createSignal<{
    uid: string
    connectionId: string
  }>()
  const checkConnection = useCheckComposioConnection()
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

  const reconnect = () =>
    props.connectionStatus === "needs_attention" && Boolean(props.reconnectId)
  const desktopCheckId = () => {
    const attempt = desktopCheck()
    return attempt &&
      attempt.uid === user()?.uid &&
      attempt.connectionId === props.reconnectId &&
      reconnect()
      ? attempt.connectionId
      : undefined
  }
  const actionable = () =>
    !props.connectionStatus ||
    props.connectionStatus === "available" ||
    reconnect()
  const actionLabel = () =>
    desktopCheckId()
      ? t(msg("Check {{appName}} connection"), { appName: props.name })
      : reconnect()
        ? t(msg("Reconnect {{appName}}"), { appName: props.name })
        : t(msg("Connect {{appName}}"), { appName: props.name })

  const checkDesktopReconnect = async (uid: string, connectionId: string) => {
    setBusy(true)
    try {
      const { status } = await checkConnection.mutate({
        slug: props.slug,
        connectionId,
      })
      if (user()?.uid !== uid) return
      setDesktopCheck(undefined)
      if (status === "valid")
        toast.success(t(msg("{{appName}} connected."), { appName: props.name }))
      else
        toast.error(
          t(msg("Couldn't reconnect {{appName}}. Try again."), {
            appName: props.name,
          })
        )
    } catch {
      if (user()?.uid === uid)
        toast.error(t(msg("Couldn't check the connection")))
    } finally {
      finish()
    }
  }

  const start = async () => {
    const uid = user()?.uid
    if (busy() || !actionable()) return
    if (!uid) {
      toast.error(t(msg("Sign in to connect {{name}}."), { name: props.name }))
      return
    }
    const checkId = desktopCheckId()
    if (checkId) return checkDesktopReconnect(uid, checkId)
    // Capture before the first await: navigation while OAuth is open must not
    // retarget the eventual reply. Unresolved/read-only graphs cannot receive
    // it; a connection that asks for no reply (setup) needs no graph.
    const wantsReply = props.reply !== false
    const destination = graph()
    if (wantsReply && (!destination.ready || !destination.canWrite)) {
      toast.error(t(msg("Open a writable chat to connect this app.")))
      return
    }
    const replyTarget = wantsReply
      ? { threadId: activeThreadId() ?? "main", kgID: destination.kgID }
      : undefined
    try {
      assertNoPendingComposioConnection(uid, props.slug)
    } catch {
      toast.error(
        t(msg("Finish the current account connection before adding another."))
      )
      return
    }
    const reconnectId = reconnect() ? props.reconnectId : undefined
    // Confluence can verify the selected account with a provider check. Other
    // reconnects need the hosted callback in this browser's storage.
    const desktop = isDesktopApp()
    const desktopReconnectId =
      desktop && props.slug === "confluence" ? reconnectId : undefined
    const openInSystemBrowser =
      desktop && (!reconnectId || !!desktopReconnectId)
    // Reserve the popup synchronously within the click where it's needed.
    const popup = openInSystemBrowser
      ? null
      : openComposioConnectPopup(props.slug, {
          closeButtonText: t(msg("Cancel")),
        })
    if (!popup && !openInSystemBrowser) {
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
      // Await the mutation itself: per-call mutate callbacks disappear when
      // their observer unmounts, which could otherwise strand a blank window.
      const { redirectUrl, connectedAccountId } = await connect.mutate({
        slug: props.slug,
        ...(replyTarget ? { replyTarget } : {}),
        ...(reconnectId
          ? { connectionId: reconnectId, verifyReconnect: !desktopReconnectId }
          : {}),
      })
      if (popup?.closed || user()?.uid !== uid) {
        popup?.close()
        if (!desktopReconnectId)
          releaseComposioAuthorization(uid, connectedAccountId)
        finish()
        return
      }
      if (!popup) {
        try {
          await openURLForCurrentPlatform(redirectUrl)
        } catch (error) {
          if (!desktopReconnectId)
            releaseComposioAuthorization(uid, connectedAccountId)
          throw error
        }
        if (desktopReconnectId && mounted && user()?.uid === uid)
          setDesktopCheck({ uid, connectionId: desktopReconnectId })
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
      popup?.close()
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
        onClick={start}
      >
        {desktopCheckId() ? actionLabel() : (props.children ?? actionLabel())}
      </Button>
    )
  }
  const StatusTile = () => {
    preserveTileFocus(
      () => receipt,
      () => button
    )
    return (
      <div
        ref={(element) => {
          receipt = element
        }}
        tabindex={-1}
        role="group"
        data-connection-status={props.connectionStatus}
        class={cn(
          "flex items-center border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
        {props.children}
      </div>
    )
  }

  // Keep this lifecycle owner mounted while the tile turns into a receipt;
  // otherwise a catalog's connecting update would stop OAuth verification.
  return (
    <Show when={actionable()} fallback={<StatusTile />}>
      <ActionTile />
    </Show>
  )
}
