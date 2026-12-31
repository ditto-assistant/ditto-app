import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, createSignal, untrack } from "solid-js"
import {
  EMAIL_APP,
  type LauncherChat,
  type LauncherChatApp,
  type LauncherChatLimits,
  type LauncherChats,
  type LauncherPrompt,
} from "../../desktop/launcher/model"
import {
  type Connection,
  CONNECTOR_SEND_MAX_BYTES,
  CONNECTOR_SEND_MAX_FILES,
  sendConnectorMessage,
} from "@/api/connectors"
import type { Session } from "@/api/sessions"
import {
  chatProviderName,
  connectionForSession,
} from "@/components/shell/chatContacts"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAppScopedThreads } from "@/hooks/useAppScopedThreads"
import { useAuth } from "@/hooks/useAuth"
import { refreshSessionsKeepingDirectoryPages } from "@/hooks/useChatAgentDirectory"
import {
  connectorFailureDescription,
  useConnectorConnections,
} from "@/hooks/useConnectorMessages"
import { useThreadSearch } from "@/hooks/useThreads"
import { msg, type TranslateFn, useT } from "@/i18n"
import { connectionForProvider } from "@/lib/connectorChat"
import {
  connectorThreadBaseTitle,
  connectorThreadQualifiers,
} from "@/lib/connectorThreadTitles"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { getErrorStatus } from "@/types/errors"
import {
  canSendLocally,
  connectedLocalAccounts,
  isLocalSessionID,
  localAccountShortLabel,
  type LocalConversation,
  localError,
  type LocalService,
  localServiceName,
  localServices,
  localSessionID,
  type LocalStatus,
  MAX_DISCORD_ATTACHMENT_BYTES,
  MAX_DISCORD_ATTACHMENTS,
  MAX_DISCORD_TOTAL_BYTES,
  MAX_GOOGLE_MESSAGES_ATTACHMENT_BYTES,
  MAX_GOOGLE_MESSAGES_ATTACHMENTS,
  MAX_GOOGLE_MESSAGES_TOTAL_BYTES,
  parseLocalSessionID,
  sendLocalMessage,
} from "./local-chat-model"
import {
  bridge,
  channels,
  initializeLocalChannels,
  refreshChannel,
  resolveConversationAccountId,
  touchLocalConversationActivity,
} from "./local-chat-state"

/** The bar takes 300; a server's channels can run past that. */
const MAX_PUBLISHED = 300
/** After this, a chat found before is offered only until the server answers. */
const REMEMBER_MS = 10 * 60 * 1000

const CLOUD_LIMITS: LauncherChatLimits = {
  files: CONNECTOR_SEND_MAX_FILES,
  fileBytes: CONNECTOR_SEND_MAX_BYTES,
  totalBytes: CONNECTOR_SEND_MAX_BYTES,
  characters: 0,
}
const TEXT_ONLY: LauncherChatLimits = {
  files: 0,
  fileBytes: 0,
  totalBytes: 0,
  characters: 8_000,
}

function localLimits(
  service: LocalService,
  row: LocalConversation,
  status?: LocalStatus
): LauncherChatLimits {
  if (service === "discord")
    return {
      files: MAX_DISCORD_ATTACHMENTS,
      fileBytes: MAX_DISCORD_ATTACHMENT_BYTES,
      totalBytes: MAX_DISCORD_TOTAL_BYTES,
      characters: 4_000,
    }
  if (
    service === "googlemessages" &&
    row.pairingMethod !== "web" &&
    status?.pairingMethod !== "web"
  )
    return {
      files: MAX_GOOGLE_MESSAGES_ATTACHMENTS,
      fileBytes: MAX_GOOGLE_MESSAGES_ATTACHMENT_BYTES,
      totalBytes: MAX_GOOGLE_MESSAGES_TOTAL_BYTES,
      characters: 8_000,
    }
  return TEXT_ONLY
}

/** A chat on this computer, or null when a message can't go to it for sure. */
export function localLauncherChat(
  service: LocalService,
  row: LocalConversation,
  status: LocalStatus | undefined,
  t: TranslateFn
): LauncherChat | null {
  if (!status?.connected || !row.title?.trim()) return null
  if (!canSendLocally({ service, conversation: row }, status)) return null
  const accounts = connectedLocalAccounts(status)
  const account = row.accountId
    ? accounts.find((entry) => entry.accountId === row.accountId)
    : accounts.length === 1
      ? accounts[0]
      : undefined
  // Two accounts and no telling which one: the person has to open the chat.
  if (!account && accounts.length > 0) return null
  const label = localAccountShortLabel(account)
  return {
    id: localSessionID(service, row.id, row.accountId),
    app: { id: service, name: localServiceName(service) },
    title: row.title.trim(),
    detail: row.guildName || (row.kind === "direct" ? (row.handle ?? "") : ""),
    sendsAs: label
      ? t(msg("Sends as {{account}} from this computer"), { account: label })
      : t(msg("Sends as you from this computer")),
    lastActivityAt: Date.parse(row.latestMessageAt ?? "") || 0,
    limits: localLimits(service, row, status),
  }
}

/** A chat Ditto sends to from its servers, or null when it can't. */
export function cloudLauncherChat(
  session: Session,
  connections: readonly Connection[],
  qualifier: string,
  t: TranslateFn
): LauncherChat | null {
  const metadata = session.metadata
  const provider = metadata?.provider?.trim().toLowerCase()
  if (session.type !== "external" || !provider) return null
  if (isLocalSessionID(session.id)) return null
  const owner = connectionForSession(connections, session)
  const connection = owner ?? connectionForProvider(connections, provider)
  if (!connection) return null
  // Synced from a Ditto Desktop, which also has to carry the message.
  const relayed =
    metadata?.source === "desktop-local" &&
    (provider === "discord" || provider === "googlemessages")
  const account = (metadata?.desktopAccountId ?? metadata?.accountId)?.trim()
  const canSend = relayed
    ? account
      ? (connection.desktopAccounts ?? []).includes(account)
      : connection.desktopOnline === true
    : connection.capabilities?.canSend === true
  if (!canSend) return null
  // Not knowing which connection it is, any of them has to be able to send.
  const siblings = owner
    ? [owner]
    : connections.filter(
        (entry) =>
          entry.provider.trim().toLowerCase() === provider &&
          entry.status === connection.status
      )
  if (
    !relayed &&
    !siblings.every((entry) => entry.capabilities?.canSend === true)
  )
    return null
  const hint =
    !relayed && siblings.length === 1
      ? connection.capabilities?.sendHint.trim()
      : ""
  const sender = relayed
    ? metadata?.desktopAccountLabel?.trim()
    : owner?.displayName.trim()
  return {
    id: session.id,
    app: {
      id: provider,
      name:
        chatProviderName(provider) ?? (metadata?.connector?.trim() || provider),
    },
    title: connectorThreadBaseTitle(session),
    detail: qualifier || metadata?.guildName || "",
    sendsAs:
      hint ||
      (sender
        ? t(msg("Sends as {{account}}"), { account: sender })
        : t(msg("Sends as you"))),
    lastActivityAt:
      Date.parse(session.lastActivityAt ?? session.updatedAt) || 0,
    limits: CLOUD_LIMITS,
  }
}

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean)

/** The apps this person has used on this computer, so the bar can ask again. */
const usedKey = (uid: string) => `ditto-launcher-chat-apps:${uid}`
function usedServices(uid: string): LocalService[] {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(usedKey(uid)) ?? "[]"
    )
    return Array.isArray(saved)
      ? localServices.filter((service) => saved.includes(service))
      : []
  } catch {
    return []
  }
}

/**
 * Where the launcher bar can send a message besides an agent: chats in the
 * apps connected to Ditto, and chats in the apps signed in on this computer.
 */
export function useLauncherChats() {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const uid = () => auth.user()?.uid ?? ""
  const [asked, setAsked] = createSignal<{
    uid: string
    query: string
    appId: string | null
  } | null>(null)
  /** Only while the picker is open, for the account now signed in. */
  const request = () => {
    const current = asked()
    return current && current.uid === uid() ? current : null
  }
  const query = () => request()?.query ?? ""
  const wanted = () => request() !== null
  const connections = useConnectorConnections(wanted)
  const everywhere = useThreadSearch(query, {
    includeEmpty: true,
    enabled: wanted,
  })
  const inApp = useAppScopedThreads({
    provider: () => {
      const id = request()?.appId ?? ""
      return id === EMAIL_APP ? "" : id
    },
    search: query,
    enabled: wanted,
  })

  createEffect(
    () => ({
      uid: uid(),
      connected: localServices.filter(
        (service) => channels()[service]?.status?.connected
      ),
    }),
    ({ uid, connected }) => {
      if (!uid || connected.length === 0) return
      const known = usedServices(uid)
      if (connected.every((service) => known.includes(service))) return
      try {
        localStorage.setItem(
          usedKey(uid),
          JSON.stringify([...new Set([...known, ...connected])])
        )
      } catch {
        // Full or blocked storage only costs the bar a head start.
      }
    }
  )

  const activeKgID = useActiveGraphKgID()
  /**
   * Every chat found lately, by Space. Each letter typed is a new search that
   * starts out empty, and someone already listed must not vanish while it runs.
   */
  interface Seen {
    since: number
    sessions: Map<string, Session>
    /** Found long ago, and not named by the server since. */
    old: Set<string>
  }
  let seen = { uid: "", spaces: new Map<string, Seen>() }
  const remember = (found: readonly Session[], answered: boolean) => {
    if (seen.uid !== uid()) seen = { uid: uid(), spaces: new Map() }
    const space = activeKgID() ?? ""
    const here = seen.spaces.get(space) ?? {
      since: Date.now(),
      sessions: new Map<string, Session>(),
      old: new Set<string>(),
    }
    seen.spaces.set(space, here)
    for (const session of found) {
      here.sessions.set(session.id, session)
      here.old.delete(session.id)
    }
    if (answered) {
      for (const id of here.old) here.sessions.delete(id)
      here.old.clear()
    }
    return [...here.sessions.values()]
  }

  /**
   * The server has said what matches what is typed now. A search starts a
   * moment after the typing, so one that isn't running may be yet to run.
   */
  const answered = (typed: string, appId: string | null) => {
    const settled = [
      everywhere,
      ...(appId && appId !== EMAIL_APP ? [inApp] : []),
    ]
    return (
      everywhere.settledQuery() === typed.trim().slice(0, 128) &&
      !inApp.isSearchPending() &&
      settled.every(
        (search) =>
          !search.isPending() && !search.isFetching() && !search.isError()
      )
    )
  }

  const linked = createMemo((): readonly Connection[] => {
    if (!wanted()) return []
    return untrackedQueryData(connections) ?? []
  })

  const found = createMemo((): string => {
    const current = request()
    if (!current) return ""
    const external = remember(
      [...inApp.sessions(), ...everywhere.sessions()].filter(
        (session) => session.type === "external"
      ),
      answered(current.query, current.appId)
    )
    const qualifiers = connectorThreadQualifiers(external)
    const chats: LauncherChat[] = []
    const cloud = new Set<string>()
    const relayed: { chat: LauncherChat; key: string; account?: string }[] = []
    const keyOf = (provider: string, threadId?: string) =>
      `${provider}:${threadId ?? ""}`
    for (const session of external) {
      const chat = cloudLauncherChat(
        session,
        linked(),
        qualifiers.get(session.id) ?? "",
        t
      )
      if (!chat) continue
      const {
        source,
        desktopChannelId,
        threadId,
        desktopAccountId,
        accountId,
      } = session.metadata ?? {}
      if (source === "desktop-local")
        relayed.push({
          chat,
          key: keyOf(chat.app.id, desktopChannelId ?? threadId),
          account: (desktopAccountId ?? accountId)?.trim(),
        })
      else {
        chats.push(chat)
        cloud.add(keyOf(chat.app.id, threadId))
      }
    }
    /** The accounts each chat is listed for here, "" when not known. */
    const here = new Map<string, string[]>()
    for (const service of localServices) {
      const accounts = connectedLocalAccounts(channels()[service]?.status)
      const only = accounts.length === 1 ? accounts[0].accountId : ""
      for (const row of channels()[service]?.rows ?? []) {
        // The servers take files where this computer may not.
        if (cloud.has(keyOf(service, row.id))) continue
        const chat = localLauncherChat(
          service,
          row,
          channels()[service]?.status,
          t
        )
        if (!chat) continue
        const key = keyOf(service, row.id)
        here.set(key, [...(here.get(key) ?? []), row.accountId || only])
        chats.push(chat)
      }
    }
    for (const { chat, key, account } of relayed) {
      const listed = here.get(key) ?? []
      // The same chat seen by another account is another place to send from.
      const same = account
        ? listed.includes(account) || listed.includes("")
        : listed.length > 0
      if (!same) chats.push(chat)
    }

    const terms = words(current.query)
    const named = (chat: LauncherChat) => {
      const name = `${chat.app.name} ${chat.title} ${chat.detail}`.toLowerCase()
      return Number(terms.every((term) => name.includes(term)))
    }
    // The bar does the matching. This only decides what a long list drops.
    const shown = chats
      .filter((chat) => !current.appId || chat.app.id === current.appId)
      .map((chat) => ({ chat, named: named(chat) }))
      .sort(
        (a, b) =>
          b.named - a.named || b.chat.lastActivityAt - a.chat.lastActivityAt
      )
      .slice(0, MAX_PUBLISHED)
      .map(({ chat }) => chat)

    const apps = new Map<string, LauncherChatApp>()
    for (const { app } of chats) apps.set(app.id, app)
    for (const connection of linked()) {
      const id = connection.provider.trim().toLowerCase()
      const name = chatProviderName(id)
      if (name && connection.capabilities?.canSend) apps.set(id, { id, name })
    }
    return JSON.stringify({
      apps: [
        ...[...apps.values()].sort((a, b) => a.name.localeCompare(b.name)),
        { id: EMAIL_APP, name: t(msg("Email")) },
      ],
      chats: shown,
      loading:
        connections.isPending ||
        everywhere.isFetching() ||
        inApp.isFetching() ||
        localServices.some((service) => channels()[service]?.loading),
    } satisfies LauncherChats)
  })
  createEffect(found, (value) => {
    if (value)
      void window.dittoDesktop?.launcher?.chats?.(
        JSON.parse(value) as LauncherChats
      )
  })

  /** The bar's picker opened, or its text changed. */
  const find = (query: string, appId: string | null) => {
    const owner = untrack(uid)
    if (!owner) return
    // Between two uses of the bar, so nothing on screen changes.
    if (!untrack(asked))
      for (const space of seen.spaces.values()) {
        if (Date.now() - space.since <= REMEMBER_MS) continue
        space.since = Date.now()
        space.old = new Set(space.sessions.keys())
      }
    setAsked({ uid: owner, query, appId })
    if (!bridge()) return
    // Choosing where to send is the person asking for these apps. One they
    // never signed in to here is left alone.
    const missing = usedServices(owner).filter(
      (service) => untrack(channels)[service] === undefined
    )
    if (missing.length === 0) return
    initializeLocalChannels()
    for (const service of missing) void refreshChannel(service)
  }

  const unconfirmed = () =>
    t(
      msg(
        "Ditto couldn’t confirm this was sent. Check the chat before retrying."
      )
    )

  const sendLocal = async (
    chat: LauncherChat,
    prompt: LauncherPrompt,
    files: File[]
  ): Promise<string | null> => {
    const parsed = parseLocalSessionID(chat.id)
    const service = localServices.find((id) => id === parsed?.service)
    if (!parsed || !service || !bridge())
      return t(msg("That chat isn’t connected, so this wasn’t sent."))
    if (!untrack(channels)[service]?.status) await refreshChannel(service)
    const state = untrack(channels)[service]
    const conversation = state?.rows.find(
      (row) => localSessionID(service, row.id, row.accountId) === chat.id
    )
    if (
      !conversation ||
      !localLauncherChat(service, conversation, state?.status, t)
    )
      return t(msg("That chat isn’t connected, so this wasn’t sent."))
    const accountId = resolveConversationAccountId(service, conversation)
    try {
      await sendLocalMessage(bridge(), { service, conversation }, prompt.text, {
        files,
        retryActionId: prompt.actionId,
        localAccountId: accountId,
        status: state?.status,
      })
    } catch (error) {
      // The desktop's own sentences, as the chat's composer shows them.
      return localError(error).slice(0, 200) || unconfirmed()
    }
    touchLocalConversationActivity(service, conversation.id, {
      accountId: accountId || undefined,
      isSelf: true,
    })
    return null
  }

  /** Null when it was sent, otherwise what to tell the person. */
  const send = async (prompt: LauncherPrompt): Promise<string | null> => {
    const { chat } = prompt
    const user = untrack(auth.user)
    if (!chat || !user) return t(msg("Sign in to Ditto, then send this again."))
    const files = prompt.files.map(
      (file) =>
        new File([new Uint8Array(file.bytes)], file.name, { type: file.type })
    )
    if (isLocalSessionID(chat.id)) return sendLocal(chat, prompt, files)
    const result = await sendConnectorMessage(
      chat.id,
      prompt.text,
      prompt.actionId,
      { files },
      user
    )
    if (result.err) {
      const status = getErrorStatus(result.err)
      // Only a refusal proves nothing was posted.
      return status && status >= 400 && status < 500 && status !== 408
        ? connectorFailureDescription(result.err, t)
        : unconfirmed()
    }
    void queryClient.invalidateQueries({
      queryKey: ["connector-messages", user.uid, chat.id],
    })
    void refreshSessionsKeepingDirectoryPages(queryClient)
    return null
  }

  /** The picker closed, so nothing here needs to stay fresh. */
  const done = () => void setAsked(null)

  return { find, done, send }
}
