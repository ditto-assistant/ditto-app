import {
  bridge,
  channels,
  initializeLocalChannels,
  localSelection,
  localSessions,
  openLocalSession,
  refreshChannel,
  setLocalSelection,
} from "./local-chat-state"
import "./local-chats.css"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import { LocalChatCloudSync } from "./chat-sync"
import { toast } from "@/lib/toast"
import type { Session } from "@/api/sessions"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import type ConnectorChatSurfaceComponent from "@/components/shell/ConnectorChatSurface"
import {
  canSendLocally,
  discordConversationURLs,
  isLocalSessionID,
  type LocalConversation,
  localError,
  type LocalService,
  localServiceName,
  localServices,
  localSessionID,
} from "./local-chat-model"
export { isLocalSessionID, localServices, localServiceName }

export function LocalChatRow(props: {
  session: Session
  onNavigate?: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  const selected = () => {
    const current = localSelection()
    return (
      !!current?.conversation &&
      localSessionID(current.service, current.conversation.id) ===
        props.session.id
    )
  }
  return (
    <div class={["studio-recent-row", { "is-selected": selected() }]}>
      <button
        type="button"
        class="studio-recent"
        aria-label={`${props.session.title}, Local ${props.session.metadata?.connector}`}
        aria-current={selected() ? "page" : undefined}
        onClick={() => {
          surfaces.openChatDirectory()
          openLocalSession(props.session.id)
          props.onNavigate?.()
        }}
      >
        <ConnectorLogo provider={props.session.metadata?.provider} size={17} />
        <span>{props.session.title || "Untitled chat"}</span>
        <span class="ditto-local-badge">Local</span>
      </button>
    </div>
  )
}
export function LocalChatRows(props: {
  provider?: string
  search?: string
  onNavigate?: () => void
  showSetup?: boolean
  showConversations?: boolean
}) {
  const surfaces = useSurfaceCoordinator()
  onSettled(() => {
    initializeLocalChannels()
  })
  const service = () => localServices.find((row) => row === props.provider)
  const state = () => (service() ? channels()[service()!] : undefined)
  const [limit, setLimit] = createSignal(100)
  const rows = createMemo(() =>
    (state()?.rows ?? []).filter((row) =>
      `${row.title} ${row.guildName || ""}`
        .toLowerCase()
        .includes((props.search || "").toLowerCase())
    )
  )
  const open = (conversation?: LocalConversation) => {
    const provider = service()
    if (!provider) return
    surfaces.openChatDirectory()
    setLocalSelection({ service: provider, conversation })
    props.onNavigate?.()
  }
  return (
    <Show when={service()}>
      <Show when={props.showSetup !== false}>
        <button
          type="button"
          class="studio-recent ditto-local-connection"
          onClick={() => open()}
          aria-label={`Manage ${localServiceName(service()!)} on this Mac`}
        >
          <span>
            {state()?.status?.connected
              ? "Connected on this Mac"
              : "Connect on this Mac"}
          </span>
          <span class="ditto-local-badge">Local</span>
        </button>
      </Show>
      <Show when={state()?.loading && !rows().length}>
        <p class="studio-sidebar-status" role="status">
          Checking local chats…
        </p>
      </Show>
      <Show when={state()?.error}>
        <p class="studio-sidebar-status" role="status">
          {state()?.error}
        </p>
      </Show>
      <Show when={props.showConversations !== false}>
        <For each={rows().slice(0, limit())}>
          {(row) => (
            <LocalChatRow
              session={
                localSessions().find(
                  (session) => session.id === localSessionID(service()!, row.id)
                )!
              }
              onNavigate={props.onNavigate}
            />
          )}
        </For>
        <Show when={rows().length > limit()}>
          <button
            type="button"
            class="studio-sidebar-retry"
            onClick={() => setLimit((value) => value + 100)}
          >
            Show more chats
          </button>
        </Show>
      </Show>
    </Show>
  )
}

// The chat surface is passed in by ChatFeed, which already loads it. Importing
// it here would make Rollup split it, and ConnectorChat.css, into a shared
// chunk and reorder the web stylesheet cascade.
export function LocalChatSurface(props: {
  surface: typeof ConnectorChatSurfaceComponent
}) {
  const ConnectorChatSurface = props.surface
  const selection = () => localSelection()!
  const service = () => selection().service
  const state = () => channels()[service()]
  const surfaces = useSurfaceCoordinator()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const [packetBusy, setPacketBusy] = createSignal(false)
  const [qr, setQR] = createSignal("")
  let loginTimer: ReturnType<typeof setTimeout> | undefined
  let loginGeneration = 0
  const pollLogin = async (
    provider: LocalService,
    generation: number,
    deadline: number
  ) => {
    await refreshChannel(provider)
    if (generation !== loginGeneration) return
    const status = channels()[provider]?.status
    setQR(status?.qrDataUrl || "")
    if (status?.connected) {
      setBusy(false)
      setQR("")
      return
    }
    if (status?.loginPending || status?.restoring) {
      if (Date.now() < deadline)
        loginTimer = setTimeout(
          () => void pollLogin(provider, generation, deadline),
          2500
        )
      else {
        setBusy(false)
        setQR("")
        setError("Sign-in expired. Connect again to retry.")
      }
    } else {
      setBusy(false)
      setQR("")
    }
  }
  createEffect(service, (provider) => {
    clearTimeout(loginTimer)
    const generation = ++loginGeneration
    setError("")
    setBusy(false)
    setQR("")
    // Account events and explicit Refresh update the directory. Merely opening
    // another conversation must not refetch every Discord server/channel.
    const knownStatus = untrack(() => channels()[provider]?.status)
    const ready =
      knownStatus && !knownStatus.loginPending && !knownStatus.restoring
        ? Promise.resolve()
        : refreshChannel(provider)
    void ready.then(() => {
      if (generation !== loginGeneration) return
      const status = channels()[provider]?.status
      if (status?.loginPending || status?.restoring) {
        setBusy(true)
        void pollLogin(provider, generation, Date.now() + 180000)
      }
    })
  })
  onSettled(() => () => {
    ++loginGeneration
    clearTimeout(loginTimer)
  })
  const connect = async () => {
    const provider = service(),
      generation = ++loginGeneration
    setBusy(true)
    setError("")
    try {
      const result = await bridge().channelLogin(provider)
      if (generation !== loginGeneration) return
      setQR(result.qrDataUrl || "")
      void pollLogin(
        provider,
        generation,
        Date.now() + (result.expiresInSeconds || 180) * 1000
      )
    } catch (failure) {
      if (generation === loginGeneration) {
        setError(localError(failure))
        setBusy(false)
      }
    }
  }
  const cancelLogin = async () => {
    const provider = service()
    ++loginGeneration
    clearTimeout(loginTimer)
    setQR("")
    setError("")
    try {
      await bridge().channelCancelLogin(provider)
      await refreshChannel(provider)
    } catch (failure) {
      if (service() === provider) setError(localError(failure))
    } finally {
      setBusy(false)
    }
  }
  const disconnect = async () => {
    const provider = service()
    setBusy(true)
    setError("")
    try {
      await bridge().channelLogout(provider)
      await refreshChannel(provider)
    } catch (failure) {
      if (service() === provider) setError(localError(failure))
    } finally {
      setBusy(false)
    }
  }
  const packet = async () => {
    const destination = selection()
    if (!destination.conversation) return
    setPacketBusy(true)
    try {
      const result = await bridge().createPacket(
        destination.service,
        destination.conversation.id
      )
      surfaces.openPrimary("code")
      window.dispatchEvent(
        new CustomEvent("ditto-desktop-local-packet", { detail: result })
      )
    } catch (failure) {
      toast.error(localError(failure))
    } finally {
      setPacketBusy(false)
    }
  }
  const openInDiscord = async () => {
    const urls = selection().conversation && discordConversationURLs(selection().conversation!)
    if (!urls) return
    try {
      const result = await window.dittoDesktop?.openExternal(urls.app)
      if (result?.ok) return
    } catch { /* The Discord app may not be installed. */ }
    try {
      const result = await window.dittoDesktop?.openExternal(urls.web)
      if (!result?.ok) toast.error("Could not open this conversation in Discord.")
    } catch {
      toast.error("Could not open this conversation in Discord.")
    }
  }
  return (
    <section
      class="ditto-integrated-chat"
      aria-label={`${localServiceName(service())} local chat`}
    >
      <LocalChatCloudSync
        selection={selection()}
        accountId={state()?.status?.user?.id}
      />
      <Show when={!selection().conversation}>
        <header class="ditto-integrated-chat-head">
          <ConnectorLogo provider={service()} size={22} />
          <strong>
            {selection().conversation?.title || localServiceName(service())}
          </strong>
          <span class="ditto-local-badge">Local</span>
        </header>
      </Show>
      <Show
        when={selection().conversation && state()?.status?.connected}
        fallback={
          <div class="ditto-local-setup">
            <ConnectorLogo provider={service()} size={42} />
            <h2>{localServiceName(service())} on this Mac</h2>
            <p role="status">
              {error() ||
                state()?.error ||
                state()?.status?.detail ||
                "Checking local connection…"}
            </p>
            <Show
              when={state()?.status?.connected}
              fallback={
                <p>
                  {service() === "imessage"
                    ? "Allow Ditto Desktop in System Settings → Privacy & Security → Full Disk Access to read Messages."
                    : state()?.status?.configured === false
                      ? "This build needs the local chat component configured before sign-in is available."
                      : "Connect your account on this Mac to read chats and send messages as yourself. Your cloud chats stay in the same app group."}
                </p>
              }
            >
              <p>
                Signed in as {state()?.status?.user?.displayName || "you"}.
                Choose a conversation in the sidebar.
              </p>
            </Show>
            <Show when={qr()}>
              <img
                class="ditto-inbox-qr"
                src={qr()}
                alt={`Scan with ${localServiceName(service())} on your phone`}
              />
              <p>
                {service() === "discord"
                  ? "Discord → You → Scan QR Code"
                  : "Telegram → Settings → Devices → Link Desktop Device"}
              </p>
            </Show>
            <div class="ditto-local-setup-actions">
              <Show
                when={
                  service() !== "imessage" &&
                  !state()?.status?.connected &&
                  state()?.status?.configured !== false
                }
              >
                <button
                  type="button"
                  disabled={busy() || state()?.loading}
                  onClick={() => void connect()}
                >
                  {busy() ? "Waiting for sign-in…" : "Connect on this Mac"}
                </button>
              </Show>
              <Show
                when={
                  busy() &&
                  service() === "discord" &&
                  !state()?.status?.connected
                }
              >
                <button type="button" onClick={() => void cancelLogin()}>
                  Cancel sign-in
                </button>
              </Show>
              <Show
                when={service() === "imessage" && !state()?.status?.connected}
              >
                <button
                  type="button"
                  onClick={() => void bridge().messagesSettings()}
                >
                  Open Full Disk Access settings
                </button>
              </Show>
              <button
                type="button"
                disabled={state()?.loading}
                onClick={() => void refreshChannel(service())}
              >
                Refresh
              </button>
              <Show
                when={service() !== "imessage" && state()?.status?.connected}
              >
                <button
                  type="button"
                  disabled={busy()}
                  onClick={() => void disconnect()}
                >
                  Disconnect this Mac
                </button>
              </Show>
            </div>
          </div>
        }
      >
        <Show
          when={localSessionID(service(), selection().conversation!.id)}
          keyed
        >
          {(id) => (
            <ConnectorChatSurface
              session={
                localSessions().find((row) => row.id === id) || {
                  id,
                  type: "external",
                  title: selection().conversation!.title,
                  status: "active",
                  pinned: false,
                  createdAt: "",
                  updatedAt: "",
                  metadata: {
                    provider: service(),
                    connector: localServiceName(service()),
                    threadKind: selection().conversation!.kind,
                    chat: selection().conversation!.title,
                  },
                }
              }
            />
          )}
        </Show>
      </Show>
      <Show when={selection().conversation && state()?.status?.connected}>
        <Show when={service() === "discord" && discordConversationURLs(selection().conversation!)}>
          <button type="button" onClick={() => void openInDiscord()}>
            Open in Discord
          </button>
        </Show>
        <div class="connector-destination-shelf ditto-local-destination-shelf">
          <div class="connector-mode-toggle" role="group" aria-label="Send to">
            <button
              type="button"
              class="connector-mode-option"
              aria-pressed="true"
              disabled={!canSendLocally(selection())}
              aria-label={`Reply in ${localServiceName(service())} as yourself on this Mac`}
              onClick={(event) =>
                event.currentTarget
                  .closest("section")
                  ?.querySelector<HTMLTextAreaElement>("textarea")
                  ?.focus()
              }
            >
              <ConnectorLogo provider={service()} size={18} />
              <span class="connector-mode-label">
                Reply in {localServiceName(service())}
              </span>
            </button>
            <button
              type="button"
              class="connector-mode-option"
              disabled={packetBusy()}
              onClick={() => void packet()}
              aria-label="Use this local conversation in Ditto Code"
            >
              <span class="connector-mode-label">Use in Ditto Code →</span>
            </button>
          </div>
        </div>
      </Show>
    </section>
  )
}
