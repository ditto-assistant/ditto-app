import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  ExternalLink,
  Hash,
  Megaphone,
  MessageCircle,
  MoreHorizontal,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Users,
  X,
} from "lucide-solid"
import type { Session } from "@/api/sessions"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import {
  type ContextMenuEntry,
  useContextMenu,
} from "@/components/ui/context-menu"
import {
  MAX_DISCORD_PINNED_CHANNELS_PER_SERVER,
  useDiscordPinnedChannels,
} from "@/desktop/discord-channel-pins"
import {
  discordServerOrderKey,
  getDiscordServerOrderIndex,
  useDiscordServerOrder,
} from "@/desktop/discord-server-order"
import { useCloudDiscordBot } from "@/desktop/useCloudDiscordBot"
import { useCloudDiscordDirectory } from "@/hooks/useCloudDiscordDirectory"
import {
  createMobileLongPress,
  type MobileLongPressTrigger,
} from "@/lib/mobileLongPress"
import { useConnectorConnections } from "@/hooks/useConnectorMessages"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { reportScopedProviderLane } from "@/lib/appPageRoutes"
import {
  type CloudDiscordChannelNode,
  type CloudDiscordEntry,
  type CloudDiscordServerGroup,
  organizeCloudDiscordSessions,
} from "@/lib/cloudDiscordDirectory"
import { connectionForProvider } from "@/lib/connectorChat"
import {
  discordAccountShortLabel,
  discordServerInitials,
  parseDiscordSessionDisplay,
} from "@/lib/discordMedia"
import { toast } from "@/lib/toast"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { msg, T, useT } from "@/i18n"
import { isDittoCodeSession } from "./dittoCodeFilter"
import "@/desktop/discord-channel-pins.css"
import "./DiscordDirectory.css"

const EXPANDED_STORAGE_KEY = "ditto:cloud-discord-expanded-guilds:v1"
const DM_COLLAPSED_STORAGE_KEY = "ditto:cloud-discord-dm-collapsed:v1"
const SERVERS_COLLAPSED_STORAGE_KEY = "ditto:cloud-discord-servers-collapsed:v1"
const COLLAPSED_CATEGORIES_STORAGE_KEY =
  "ditto:cloud-discord-collapsed-categories:v1"

const DISCORD_DM_INITIAL_CAP = 6
const DISCORD_DM_STEP = 12
const DISCORD_DM_SEARCH_CAP = 50
const DISCORD_SERVER_INITIAL_CAP = 25

const SERVER_DRAG_MIME = "application/x-ditto-discord-server"
const PINNED_DRAG_MIME = "application/x-ditto-discord-pinned-channel"

function pinnedDragServerMime(serverKey: string): string {
  const encoded = encodeURIComponent(serverKey).replace(/%/g, "_").toLowerCase()
  return `application/x-ditto-discord-pinned-server-${encoded}`
}

function readStringSet(key: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === "string"))
    }
  } catch {
    /* ignore storage errors */
  }
  return new Set()
}

function writeStringSet(key: string, set: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify([...set]))
  } catch {
    /* ignore storage errors */
  }
}

function readBooleanPref(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === "true") return true
    if (raw === "false") return false
    return fallback
  } catch {
    return fallback
  }
}

function writeBooleanPref(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? "true" : "false")
  } catch {
    /* ignore storage errors */
  }
}

function discordWebURL(
  entry: CloudDiscordEntry,
  serverGuildId?: string
): string | undefined {
  const channelId = entry.display.channelId
  if (!/^\d{5,25}$/.test(channelId)) return undefined
  if (entry.display.isDirect) {
    return `https://discord.com/channels/@me/${channelId}`
  }
  const guildId = entry.display.guildId || serverGuildId || ""
  if (!/^\d{5,25}$/.test(guildId)) return undefined
  return `https://discord.com/channels/${guildId}/${channelId}`
}

function DiscordChannelIcon(props: { kind?: string; size?: number }) {
  const size = () => props.size ?? 15
  return (
    <Show
      when={props.kind === "announcement"}
      fallback={
        <Show
          when={props.kind === "thread"}
          fallback={<Hash size={size()} aria-hidden="true" />}
        >
          <CornerDownRight size={Math.max(12, size() - 2)} aria-hidden="true" />
        </Show>
      }
    >
      <Megaphone size={Math.max(13, size() - 1)} aria-hidden="true" />
    </Show>
  )
}

function CloudDiscordSkeleton() {
  return (
    <div
      class="ditto-discord-skeleton"
      role="status"
      aria-label="Loading Discord servers and direct messages"
      data-testid="discord-sidebar-loading"
    >
      <span class="sr-only">
        <T>Loading Discord chats…</T>
      </span>
      <div class="ditto-discord-skeleton-group" aria-hidden="true">
        <div class="ditto-discord-skeleton-heading" />
        <div class="ditto-discord-skeleton-row">
          <span class="ditto-discord-skeleton-avatar ditto-discord-skeleton-avatar--circle" />
          <span class="ditto-discord-skeleton-label" style={{ width: "58%" }} />
        </div>
        <div class="ditto-discord-skeleton-row">
          <span class="ditto-discord-skeleton-avatar ditto-discord-skeleton-avatar--circle" />
          <span class="ditto-discord-skeleton-label" style={{ width: "72%" }} />
        </div>
        <div class="ditto-discord-skeleton-row">
          <span class="ditto-discord-skeleton-avatar ditto-discord-skeleton-avatar--circle" />
          <span class="ditto-discord-skeleton-label" style={{ width: "46%" }} />
        </div>
      </div>
      <div class="ditto-discord-skeleton-group" aria-hidden="true">
        <div class="ditto-discord-skeleton-heading" style={{ width: "36%" }} />
        <div class="ditto-discord-skeleton-row">
          <span class="ditto-discord-skeleton-avatar ditto-discord-skeleton-avatar--squircle" />
          <span class="ditto-discord-skeleton-label" style={{ width: "64%" }} />
        </div>
        <div class="ditto-discord-skeleton-row">
          <span class="ditto-discord-skeleton-avatar ditto-discord-skeleton-avatar--squircle" />
          <span class="ditto-discord-skeleton-label" style={{ width: "52%" }} />
        </div>
        <div class="ditto-discord-skeleton-row">
          <span class="ditto-discord-skeleton-avatar ditto-discord-skeleton-avatar--squircle" />
          <span class="ditto-discord-skeleton-label" style={{ width: "60%" }} />
        </div>
      </div>
    </div>
  )
}

function UnreadIndicator(props: { label: string }) {
  return (
    <>
      <span class="ditto-discord-unread-dot" aria-hidden="true" />
      <span class="sr-only">, {props.label}</span>
    </>
  )
}

export function CloudDiscordPane(props: {
  mobile?: boolean
  onBeforeOpen?: () => void
  onNavigate?: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const contextMenu = useContextMenu()
  const longPress = createMobileLongPress({ enabled: () => !!props.mobile })
  onCleanup(longPress.dispose)
  const pinnedChannels = useDiscordPinnedChannels()
  const serverOrder = useDiscordServerOrder()
  const cloudBot = useCloudDiscordBot()

  const [search, setSearch] = createSignal("")
  const [accountFilter, setAccountFilter] = createSignal("all")
  const [expandedGuilds, setExpandedGuilds] = createSignal<Set<string>>(
    readStringSet(EXPANDED_STORAGE_KEY)
  )
  const [dmCollapsed, setDmCollapsed] = createSignal(
    readBooleanPref(DM_COLLAPSED_STORAGE_KEY, false)
  )
  const [serversCollapsed, setServersCollapsed] = createSignal(
    readBooleanPref(SERVERS_COLLAPSED_STORAGE_KEY, false)
  )
  const [collapsedCategories, setCollapsedCategories] = createSignal<
    Set<string>
  >(readStringSet(COLLAPSED_CATEGORIES_STORAGE_KEY))
  const [dmLimit, setDmLimit] = createSignal(DISCORD_DM_INITIAL_CAP)
  const [searchDmLimit, setSearchDmLimit] = createSignal(DISCORD_DM_SEARCH_CAP)
  const [serverLimit, setServerLimit] = createSignal(DISCORD_SERVER_INITIAL_CAP)
  const [draggingServerKey, setDraggingServerKey] = createSignal<string | null>(
    null
  )
  const [serverDropTarget, setServerDropTarget] = createSignal<{
    serverKey: string
    placement: "before" | "after"
  } | null>(null)
  const [draggingPinned, setDraggingPinned] = createSignal<{
    serverKey: string
    channelId: string
  } | null>(null)
  const [pinnedDropTarget, setPinnedDropTarget] = createSignal<{
    serverKey: string
    channelId: string
    placement: "before" | "after"
  } | null>(null)

  const lane = useCloudDiscordDirectory({
    search,
    enabled: () => true,
  })
  const connections = useConnectorConnections(() => true)
  const discordConnection = createMemo(() =>
    connectionForProvider(untrackedQueryData(connections) ?? [], "discord")
  )

  const rows = createMemo(() =>
    lane
      .sessions()
      .filter(
        (session) =>
          session.status !== "archived" &&
          session.status !== "deleted" &&
          !isDittoCodeSession(session)
      )
  )

  createEffect(
    () => ({ sessions: rows(), pending: lane.isPending() }),
    (snapshot) => {
      reportScopedProviderLane("discord", snapshot)
    }
  )
  onCleanup(() => reportScopedProviderLane("discord", null))

  const hasBotSessions = createMemo(() =>
    rows().some((s) => s.metadata?.source !== "desktop-local")
  )
  const hasBotAccount = createMemo(
    () => cloudBot().connected || hasBotSessions()
  )

  const availableAccountIds = createMemo(() => {
    const ids = new Set<string>()
    for (const acct of lane.accounts()) {
      if (acct.accountId) ids.add(acct.accountId)
    }
    for (const session of rows()) {
      const display = parseDiscordSessionDisplay(session)
      if (display.isDesktopSynced && display.accountId) {
        ids.add(display.accountId)
      }
    }
    return ids
  })

  const effectiveAccountFilter = createMemo(() => {
    const current = accountFilter()
    if (current === "all") return "all"
    if (current === "__bot__") {
      return hasBotAccount() ? "__bot__" : "all"
    }
    return availableAccountIds().has(current) ? current : "all"
  })

  createEffect(
    () =>
      effectiveAccountFilter() !== accountFilter()
        ? effectiveAccountFilter()
        : null,
    (next) => {
      if (next !== null) {
        setAccountFilter(next)
      }
    }
  )

  createEffect(
    () => effectiveAccountFilter(),
    () => {
      setDmLimit(DISCORD_DM_INITIAL_CAP)
      setSearchDmLimit(DISCORD_DM_SEARCH_CAP)
    }
  )

  createEffect(
    () => search(),
    () => {
      setSearchDmLimit(DISCORD_DM_SEARCH_CAP)
    }
  )

  const hasMultipleDesktopAccounts = createMemo(
    () => availableAccountIds().size > 1
  )
  const soleAccountId = createMemo(() => {
    if (hasMultipleDesktopAccounts()) return undefined
    const [only] = availableAccountIds()
    return only
  })
  const pinAccountFor = (accountId?: string) => accountId || soleAccountId()
  const allowUnscopedPinFallback = () => !hasMultipleDesktopAccounts()

  const directory = createMemo(() => {
    const currentServerOrder = serverOrder.serverOrder()
    return organizeCloudDiscordSessions(
      rows(),
      search(),
      effectiveAccountFilter(),
      {
        knownAccounts: lane.accounts(),
        isSessionUnread: (session) => threads.isThreadUnread(session),
        resolvePinnedIds: (guildId, accountId) =>
          pinnedChannels.getServerPinnedIds(
            guildId,
            pinAccountFor(accountId),
            allowUnscopedPinFallback()
          ),
        resolveServerOrderIndex: (guildId, accountId) =>
          getDiscordServerOrderIndex(
            currentServerOrder,
            guildId,
            pinAccountFor(accountId),
            allowUnscopedPinFallback()
          ),
      }
    )
  })

  const totalAccounts = createMemo(
    () => directory().accounts.length + (hasBotAccount() ? 1 : 0)
  )
  const showAccountSwitcher = createMemo(() => totalAccounts() > 1)
  const showingBotOnly = () => effectiveAccountFilter() === "__bot__"
  const isSearching = () => search().trim().length > 0

  const accountBadgeMap = createMemo(() => {
    const map = new Map<string, string>()
    for (const acct of directory().accounts) {
      map.set(
        acct.accountId,
        discordAccountShortLabel(acct.label, acct.handle, acct.accountId)
      )
    }
    return map
  })
  const badgeFor = (accountId?: string) =>
    hasMultipleDesktopAccounts() &&
    effectiveAccountFilter() === "all" &&
    accountId
      ? accountBadgeMap().get(accountId)
      : undefined

  const openSession = (session: Session): void => {
    props.onBeforeOpen?.()
    threads.registerThreadMetadata(session)
    surfaces.openThread(session.id)
    props.onNavigate?.()
  }

  const dmSectionOpen = () => isSearching() || !dmCollapsed()
  const serversSectionOpen = () => isSearching() || !serversCollapsed()

  const dmUnreadCount = createMemo(() => {
    let count = 0
    for (const dm of directory().directMessages) {
      if (threads.isThreadUnread(dm.session)) count += 1
    }
    return count
  })

  const serversUnreadCount = createMemo(() => {
    let count = 0
    for (const server of directory().servers) {
      count += server.unreadCount
    }
    return count
  })

  const visibleDirectMessages = createMemo(() => {
    const all = directory().directMessages
    const cap = isSearching() ? searchDmLimit() : dmLimit()
    const sliced = all.slice(0, cap)
    const activeId = threads.activeThreadId()
    if (activeId && !sliced.some((entry) => entry.session.id === activeId)) {
      const match = all.find((entry) => entry.session.id === activeId)
      if (match) return [...sliced, match]
    }
    return sliced
  })

  const hiddenDmCount = () =>
    Math.max(
      0,
      directory().directMessages.length - visibleDirectMessages().length
    )

  const canCollapseDmCap = () =>
    !isSearching() &&
    dmLimit() > DISCORD_DM_INITIAL_CAP &&
    directory().directMessages.length > DISCORD_DM_INITIAL_CAP

  const visibleServers = createMemo(() =>
    directory().servers.slice(0, serverLimit())
  )

  const canonicalServerOrderKey = (server: CloudDiscordServerGroup): string =>
    discordServerOrderKey(server.guildId, pinAccountFor(server.accountId))

  // Touch holds open the row's menu, which has Move up and Move down, so rows
  // are only draggable outside the mobile layout.
  const canDragServers = () =>
    !props.mobile && !isSearching() && visibleServers().length > 1
  const canOpenServerMenu = () =>
    !isSearching() && directory().servers.length > 1

  const isServerActive = (server: CloudDiscordServerGroup): boolean => {
    const activeId = threads.activeThreadId()
    if (!activeId) return false
    return (
      server.pinnedChannels.some(
        (node) =>
          node.channel.session.id === activeId ||
          node.threads.some((th) => th.session.id === activeId)
      ) ||
      server.categories.some((cat) =>
        cat.channels.some(
          (node) =>
            node.channel.session.id === activeId ||
            node.threads.some((th) => th.session.id === activeId)
        )
      )
    )
  }

  const isServerExpanded = (server: CloudDiscordServerGroup): boolean => {
    if (isSearching()) return true
    const key = server.guildKey
    if (expandedGuilds().has(`!${key}`)) return false
    if (expandedGuilds().has(key)) return true
    if (isServerActive(server)) return true
    return directory().servers.length <= 2
  }

  const toggleServer = (server: CloudDiscordServerGroup): void => {
    if (isSearching()) return
    const key = server.guildKey
    const next = new Set(expandedGuilds())
    const collapsed = `!${key}`
    if (isServerExpanded(server)) {
      next.delete(key)
      next.add(collapsed)
    } else {
      next.delete(collapsed)
      next.add(key)
    }
    setExpandedGuilds(next)
    writeStringSet(EXPANDED_STORAGE_KEY, next)
  }

  const categoryStorageKey = (
    server: CloudDiscordServerGroup,
    categoryId: string,
    categoryName: string
  ) => `${server.guildKey}::${categoryId || categoryName.toLowerCase()}`

  const isCategoryCollapsed = (
    server: CloudDiscordServerGroup,
    categoryId: string,
    categoryName: string
  ): boolean => {
    if (isSearching() || !categoryName) return false
    return collapsedCategories().has(
      categoryStorageKey(server, categoryId, categoryName)
    )
  }

  const toggleCategory = (
    server: CloudDiscordServerGroup,
    categoryId: string,
    categoryName: string
  ): void => {
    if (isSearching() || !categoryName) return
    const key = categoryStorageKey(server, categoryId, categoryName)
    const next = new Set(collapsedCategories())
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setCollapsedCategories(next)
    writeStringSet(COLLAPSED_CATEGORIES_STORAGE_KEY, next)
  }

  const clearServerDragState = () => {
    setDraggingServerKey(null)
    setServerDropTarget(null)
  }

  const readServerDragKey = (event: DragEvent): string | null => {
    const raw = event.dataTransfer?.getData(SERVER_DRAG_MIME)
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { serverKey?: unknown }
        if (typeof parsed.serverKey === "string" && parsed.serverKey.trim()) {
          return parsed.serverKey.trim()
        }
      } catch {
        /* ignore malformed payload */
      }
    }
    return draggingServerKey()
  }

  const computeDropPlacement = (event: DragEvent): "before" | "after" => {
    const target = event.currentTarget as HTMLElement | null
    if (!target) return "before"
    const rect = target.getBoundingClientRect()
    if (rect.height <= 0) return "before"
    return event.clientY >= rect.top + rect.height / 2 ? "after" : "before"
  }

  const openServerContextMenu = (
    server: CloudDiscordServerGroup,
    index: number,
    trigger: MouseEvent | MobileLongPressTrigger
  ) => {
    if (!canOpenServerMenu()) return
    const allServers = directory().servers
    const allKeys = allServers.map(canonicalServerOrderKey)
    const key = canonicalServerOrderKey(server)
    const entries: ContextMenuEntry[] = [
      {
        kind: "header",
        label: server.guildName || "Discord server",
      },
      {
        kind: "item",
        id: "move-discord-server-up",
        label: "Move up",
        icon: () => <ArrowUp size={14} />,
        disabled: index <= 0,
        onSelect: () => {
          serverOrder.moveServer(allKeys, key, -1, {
            allowUnscopedFallback: allowUnscopedPinFallback(),
          })
        },
      },
      {
        kind: "item",
        id: "move-discord-server-down",
        label: "Move down",
        icon: () => <ArrowDown size={14} />,
        disabled: index < 0 || index >= allServers.length - 1,
        onSelect: () => {
          serverOrder.moveServer(allKeys, key, 1, {
            allowUnscopedFallback: allowUnscopedPinFallback(),
          })
        },
      },
    ]
    const ariaLabel = `Server actions for ${server.guildName || "Discord server"}`
    if ("preventDefault" in trigger) {
      contextMenu.openFromEvent(trigger, entries, { ariaLabel })
      return
    }
    contextMenu.openAt({ x: trigger.x, y: trigger.y }, entries, {
      ariaLabel,
      returnFocusTo: trigger.returnFocusTo,
    })
  }

  const pinIdForEntry = (entry: CloudDiscordEntry): string =>
    entry.display.channelId || entry.session.id

  const togglePinWithToast = (
    server: CloudDiscordServerGroup,
    entry: CloudDiscordEntry
  ) => {
    const guildId = entry.display.guildId || server.guildId
    const channelId = pinIdForEntry(entry)
    const accountId = pinAccountFor(entry.display.accountId || server.accountId)
    const fallback = allowUnscopedPinFallback()
    const wasPinned = pinnedChannels.isPinned(
      guildId,
      channelId,
      accountId,
      fallback
    )
    const nowPinned = pinnedChannels.togglePin(
      guildId,
      channelId,
      accountId,
      fallback
    )
    const label = `#${entry.display.title || "channel"}`
    if (nowPinned === wasPinned) {
      if (!wasPinned) {
        toast.error(
          `Could not pin ${label} — limit of ${MAX_DISCORD_PINNED_CHANNELS_PER_SERVER} pinned channels reached for this server.`
        )
      }
      return
    }
    toast.success(nowPinned ? `Pinned ${label}` : `Unpinned ${label}`)
  }

  const openChannelContextMenu = (
    server: CloudDiscordServerGroup,
    entry: CloudDiscordEntry,
    trigger: MouseEvent | MobileLongPressTrigger | HTMLButtonElement
  ) => {
    const guildId = entry.display.guildId || server.guildId
    const channelId = pinIdForEntry(entry)
    const accountId = pinAccountFor(entry.display.accountId || server.accountId)
    const fallback = allowUnscopedPinFallback()
    const visiblePinnedIds = server.pinnedChannels.map((n) =>
      pinIdForEntry(n.channel)
    )
    const pinnedIndex = visiblePinnedIds.indexOf(channelId)
    const isPinned =
      pinnedIndex >= 0 ||
      pinnedChannels.isPinned(guildId, channelId, accountId, fallback)
    const prefix =
      entry.display.threadKind === "announcement"
        ? "📢 "
        : entry.display.threadKind === "thread"
          ? "↳ "
          : "#"
    const entries: ContextMenuEntry[] = [
      {
        kind: "header",
        label: `${prefix}${entry.display.title || "Untitled channel"}`,
        subtitle: server.guildName || undefined,
      },
      {
        kind: "item",
        id: isPinned ? "unpin-channel" : "pin-channel",
        label: isPinned ? "Unpin channel" : "Pin channel",
        icon: () => (isPinned ? <PinOff size={14} /> : <Pin size={14} />),
        onSelect: () => togglePinWithToast(server, entry),
      },
    ]
    if (isPinned && visiblePinnedIds.length > 1) {
      entries.push(
        {
          kind: "item",
          id: "move-pinned-channel-up",
          label: "Move up",
          icon: () => <ArrowUp size={14} />,
          disabled: pinnedIndex <= 0,
          onSelect: () => {
            pinnedChannels.movePinnedChannel(guildId, channelId, -1, {
              accountId,
              allowUnscopedFallback: fallback,
              visibleChannelIds: visiblePinnedIds,
            })
          },
        },
        {
          kind: "item",
          id: "move-pinned-channel-down",
          label: "Move down",
          icon: () => <ArrowDown size={14} />,
          disabled:
            pinnedIndex < 0 || pinnedIndex >= visiblePinnedIds.length - 1,
          onSelect: () => {
            pinnedChannels.movePinnedChannel(guildId, channelId, 1, {
              accountId,
              allowUnscopedFallback: fallback,
              visibleChannelIds: visiblePinnedIds,
            })
          },
        }
      )
    }
    const webUrl = discordWebURL(entry, server.guildId)
    if (webUrl) {
      entries.push(
        { kind: "separator" },
        {
          kind: "item",
          id: "open-channel-in-discord",
          label: "Open in Discord",
          icon: () => <ExternalLink size={14} />,
          onSelect: () => {
            window.open(webUrl, "_blank", "noopener,noreferrer")
          },
        }
      )
    }

    const ariaLabel = `Channel actions for ${entry.display.title || "channel"}`
    if ("preventDefault" in trigger) {
      contextMenu.openFromEvent(trigger, entries, { ariaLabel })
      return
    }
    if (!(trigger instanceof HTMLButtonElement)) {
      contextMenu.openAt({ x: trigger.x, y: trigger.y }, entries, {
        ariaLabel,
        returnFocusTo: trigger.returnFocusTo,
      })
      return
    }
    const rect = trigger.getBoundingClientRect()
    contextMenu.openAt({ x: rect.right, y: rect.bottom + 4 }, entries, {
      ariaLabel,
      returnFocusTo: trigger,
    })
  }

  const syncStatus = createMemo(() => {
    const conn = discordConnection()
    const relayOnline = lane.desktopOnline()
    const isOnline =
      relayOnline !== undefined ? relayOnline : Boolean(conn?.desktopOnline)
    if (conn?.syncPaused) {
      return {
        tone: "offline" as const,
        label: t(msg("Discord sync paused")),
        title: t(msg("Discord sync paused")),
      }
    }
    if (isOnline) {
      const count = totalAccounts()
      const liveLabel = t(msg("Live via Ditto Desktop"))
      return {
        tone: "online" as const,
        label:
          count > 1
            ? t(msg("{{count}} accounts connected"), { count })
            : liveLabel,
        title: liveLabel,
      }
    }
    if (
      conn?.desktopOnly ||
      rows().some((s) => s.metadata?.source === "desktop-local")
    ) {
      const offlineLabel = t(msg("Ditto Desktop offline"))
      return {
        tone: "offline" as const,
        label: offlineLabel,
        title: offlineLabel,
      }
    }
    if (cloudBot().connected) {
      return {
        tone: "online" as const,
        label: "Ditto Bot · Connected",
        title: "Ditto Bot · Connected",
      }
    }
    return null
  })

  const renderEntryRow = (
    entry: CloudDiscordEntry,
    options?: {
      server?: CloudDiscordServerGroup
      pinned?: boolean
      accountBadge?: () => string | undefined
    }
  ) => {
    const isSelected = () =>
      !props.mobile && threads.activeThreadId() === entry.session.id
    const unread = () => threads.isThreadUnread(entry.session)
    const server = options?.server
    const isChannel = Boolean(server) || !entry.display.isDirect
    const hasActions = Boolean(server)
    const isGroupDm =
      entry.display.threadKind === "group" ||
      entry.display.threadKind === "group-dm"
    const labelText = entry.display.title
    const press = server
      ? longPress.rowHandlers((trigger) =>
          openChannelContextMenu(server, entry, trigger)
        )
      : undefined

    return (
      <div
        class={[
          "studio-recent-row",
          "ditto-discord-row",
          {
            "is-selected": isSelected(),
            "ditto-discord-row--dm": !isChannel,
            "ditto-discord-row--channel": isChannel,
            "ditto-discord-row--unread": unread(),
            "ditto-discord-row--thread": entry.display.threadKind === "thread",
            "ditto-discord-row--pinned": Boolean(options?.pinned),
            "ditto-discord-row--has-actions": hasActions,
          },
        ]}
        onContextMenu={press?.onContextMenu}
      >
        <button
          type="button"
          class="studio-recent ditto-discord-row-btn"
          data-chat-thread-id={entry.session.id}
          data-discord-row-kind={entry.display.isDirect ? "dm" : "channel"}
          aria-current={isSelected() ? "page" : undefined}
          onPointerDown={press?.onPointerDown}
          onPointerMove={press?.onPointerMove}
          onPointerUp={press?.onPointerUp}
          onPointerCancel={press?.onPointerCancel}
          onKeyDown={press?.onKeyDown}
          onClick={(event) => {
            if (longPress.consumeSuppressedClick(event)) return
            openSession(entry.session)
          }}
        >
          <Show
            when={entry.display.isDirect}
            fallback={
              <span class="ditto-discord-channel-prefix" aria-hidden="true">
                <DiscordChannelIcon
                  kind={entry.display.threadKind || "channel"}
                  size={15}
                />
              </span>
            }
          >
            <Show
              when={entry.display.avatarUrl}
              fallback={
                <span class="ditto-discord-avatar-fallback" aria-hidden="true">
                  <Show
                    when={isGroupDm}
                    fallback={discordServerInitials(labelText)}
                  >
                    <Users size={13} />
                  </Show>
                </span>
              }
            >
              {(url) => (
                <img
                  class="ditto-discord-avatar"
                  src={url()}
                  alt=""
                  loading="lazy"
                />
              )}
            </Show>
          </Show>
          <span class="ditto-discord-row-title">{labelText}</span>
          <Show when={options?.pinned}>
            <span class="ditto-discord-row-pin-indicator" aria-hidden="true">
              <Pin size={11} />
            </span>
          </Show>
          <Show when={options?.accountBadge?.()}>
            {(badge) => (
              <span
                class="ditto-discord-account-pill"
                title={`Account ${badge()}`}
              >
                {badge()}
              </span>
            )}
          </Show>
          <Show when={unread()}>
            <UnreadIndicator label={t(msg("Unread"))} />
          </Show>
        </button>
        <Show when={server}>
          <div class="ditto-discord-row-actions">
            <Show when={options?.pinned}>
              <button
                type="button"
                class="ditto-discord-row-action-btn ditto-discord-row-action-btn--pinned"
                data-testid="discord-channel-quick-unpin"
                aria-label={`Unpin ${labelText}`}
                title="Unpin channel"
                onClick={(event) => {
                  event.stopPropagation()
                  const guildId = entry.display.guildId || server!.guildId
                  const channelId = pinIdForEntry(entry)
                  const accountId = pinAccountFor(
                    entry.display.accountId || server!.accountId
                  )
                  const fallback = allowUnscopedPinFallback()
                  const wasPinned = pinnedChannels.isPinned(
                    guildId,
                    channelId,
                    accountId,
                    fallback
                  )
                  pinnedChannels.unpinChannel(
                    guildId,
                    channelId,
                    accountId,
                    fallback
                  )
                  if (wasPinned) {
                    toast.success(`Unpinned #${labelText || "channel"}`)
                  }
                }}
              >
                <PinOff size={12} aria-hidden="true" />
              </button>
            </Show>
            <button
              type="button"
              class="ditto-discord-row-action-btn"
              data-testid="discord-channel-actions-btn"
              aria-label={`Channel actions for ${labelText}`}
              aria-haspopup="menu"
              title="Channel actions"
              onClick={(event) => {
                event.stopPropagation()
                openChannelContextMenu(server!, entry, event.currentTarget)
              }}
            >
              <MoreHorizontal size={13} aria-hidden="true" />
            </button>
          </div>
        </Show>
      </div>
    )
  }

  const renderChannelNode = (
    server: CloudDiscordServerGroup,
    node: CloudDiscordChannelNode,
    pinned = false
  ) => (
    <>
      {renderEntryRow(node.channel, { server, pinned })}
      <Show when={node.threads.length > 0}>
        <div class="ditto-discord-thread-children">
          <For each={node.threads}>
            {(thread) => renderEntryRow(thread, { server })}
          </For>
        </div>
      </Show>
    </>
  )

  const handleRefresh = () => {
    void lane.refetch()
    void connections.refetch?.()
  }

  const showDMsSection = () =>
    !showingBotOnly() &&
    (directory().directMessages.length > 0 ||
      (!isSearching() && directory().servers.length > 0))

  return (
    <>
      <Show when={syncStatus()}>
        {(status) => (
          <div
            class="ditto-discord-header"
            role="status"
            data-testid="cloud-discord-sync-bar"
            data-sync-tone={status().tone}
          >
            <div
              class="ditto-discord-account-trigger ditto-discord-account-trigger--static"
              title={status().title}
            >
              <span
                class={[
                  "ditto-discord-status-dot",
                  status().tone === "online" ? "is-connected" : "is-offline",
                ]}
                aria-hidden="true"
              />
              <span class="ditto-discord-account-label">{status().label}</span>
            </div>
            <div class="ditto-discord-header-actions">
              <button
                type="button"
                class="ditto-discord-header-btn ditto-discord-header-btn--icon"
                disabled={lane.isFetching()}
                aria-label={t(msg("Refresh Discord"))}
                title={t(msg("Refresh servers and chats"))}
                onClick={handleRefresh}
              >
                <RefreshCw
                  size={13}
                  class={lane.isFetching() ? "is-spinning" : undefined}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
        )}
      </Show>

      <div class="ditto-discord-search">
        <Search
          size={14}
          class="ditto-discord-search-icon"
          aria-hidden="true"
        />
        <input
          class="ditto-discord-search-input"
          type="search"
          value={search()}
          placeholder={t(msg("Search servers, channels, and DMs…"))}
          aria-label={t(msg("Search Discord servers, channels, and DMs"))}
          onInput={(event) => setSearch(event.currentTarget.value)}
        />
        <Show when={search().length > 0}>
          <button
            type="button"
            class="ditto-discord-search-clear"
            aria-label={t(msg("Clear Discord search"))}
            onClick={() => setSearch("")}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </Show>
      </div>

      <Show when={showAccountSwitcher()}>
        <div
          class="ditto-discord-account-switcher"
          role="group"
          aria-label={t(msg("Filter Discord accounts"))}
        >
          <button
            type="button"
            class={[
              "ditto-discord-account-chip",
              { "is-active": effectiveAccountFilter() === "all" },
            ]}
            aria-pressed={effectiveAccountFilter() === "all" ? "true" : "false"}
            onClick={() => setAccountFilter("all")}
          >
            <T>All</T> ({totalAccounts()})
          </button>
          <For each={directory().accounts}>
            {(acct) => {
              const shortLabel = () =>
                discordAccountShortLabel(
                  acct.label,
                  acct.handle,
                  acct.accountId
                )
              return (
                <button
                  type="button"
                  class={[
                    "ditto-discord-account-chip",
                    {
                      "is-active": effectiveAccountFilter() === acct.accountId,
                    },
                  ]}
                  aria-pressed={
                    effectiveAccountFilter() === acct.accountId
                      ? "true"
                      : "false"
                  }
                  title={acct.label}
                  onClick={() => setAccountFilter(acct.accountId)}
                >
                  <span>{shortLabel()}</span>
                </button>
              )
            }}
          </For>
          <Show when={hasBotAccount()}>
            <button
              type="button"
              class={[
                "ditto-discord-account-chip",
                { "is-active": effectiveAccountFilter() === "__bot__" },
              ]}
              data-testid="discord-account-chip-bot"
              aria-pressed={
                effectiveAccountFilter() === "__bot__" ? "true" : "false"
              }
              title="Ditto Bot · Cloud bot (limited channel access)"
              onClick={() => setAccountFilter("__bot__")}
            >
              <span>Ditto Bot</span>
              <span class="ditto-discord-chip-tag">Bot</span>
            </button>
          </Show>
        </div>
      </Show>

      <Show
        when={!lane.isPending() || rows().length > 0}
        fallback={<CloudDiscordSkeleton />}
      >
        <div
          class="ditto-discord-directory"
          data-testid="cloud-discord-directory"
        >
          <Show when={showDMsSection()}>
            <section
              class="ditto-discord-section ditto-discord-section--dms"
              aria-label={t(msg("Discord direct messages"))}
              data-testid="discord-dm-section"
            >
              <div class="ditto-discord-section-head">
                <button
                  type="button"
                  class="ditto-discord-section-toggle"
                  data-testid="discord-dm-section-toggle"
                  aria-expanded={dmSectionOpen() ? "true" : "false"}
                  aria-controls={
                    dmSectionOpen() ? "ditto-cloud-discord-dm-body" : undefined
                  }
                  onClick={() => {
                    if (isSearching()) return
                    const next = dmSectionOpen()
                    setDmCollapsed(next)
                    writeBooleanPref(DM_COLLAPSED_STORAGE_KEY, next)
                  }}
                >
                  <Show
                    when={dmSectionOpen()}
                    fallback={
                      <ChevronRight
                        size={13}
                        class="ditto-discord-chevron-icon"
                        aria-hidden="true"
                      />
                    }
                  >
                    <ChevronDown
                      size={13}
                      class="ditto-discord-chevron-icon"
                      aria-hidden="true"
                    />
                  </Show>
                  <span class="ditto-discord-section-title">
                    <T>Direct Messages</T>
                  </span>
                  <Show when={directory().directMessages.length > 0}>
                    <span class="ditto-discord-section-count">
                      {directory().directMessages.length}
                    </span>
                  </Show>
                  <Show when={!dmSectionOpen() && dmUnreadCount() > 0}>
                    <UnreadIndicator label={t(msg("Unread direct messages"))} />
                  </Show>
                </button>
              </div>
              <Show when={dmSectionOpen()}>
                <div
                  id="ditto-cloud-discord-dm-body"
                  class="ditto-discord-section-body"
                >
                  <Show
                    when={directory().directMessages.length > 0}
                    fallback={
                      <Show when={!isSearching()}>
                        <p class="ditto-discord-section-empty">
                          <T>No direct messages yet.</T>
                        </p>
                      </Show>
                    }
                  >
                    <div
                      class="ditto-discord-dm-list"
                      data-testid="discord-dm-list"
                    >
                      <For each={visibleDirectMessages()}>
                        {(entry) =>
                          renderEntryRow(entry, {
                            accountBadge: () =>
                              badgeFor(entry.display.accountId),
                          })
                        }
                      </For>
                    </div>
                    <Show when={hiddenDmCount() > 0 || canCollapseDmCap()}>
                      <div class="ditto-discord-list-footer">
                        <Show when={hiddenDmCount() > 0}>
                          <button
                            type="button"
                            class="ditto-discord-more-btn"
                            data-testid="discord-dm-show-more"
                            onClick={() => {
                              if (isSearching()) {
                                setSearchDmLimit(
                                  (value) => value + DISCORD_DM_SEARCH_CAP
                                )
                              } else {
                                setDmLimit((value) => value + DISCORD_DM_STEP)
                              }
                            }}
                          >
                            Show more DMs ({hiddenDmCount()} more)
                          </button>
                        </Show>
                        <Show when={canCollapseDmCap()}>
                          <button
                            type="button"
                            class="ditto-discord-more-btn ditto-discord-more-btn--quiet"
                            data-testid="discord-dm-show-less"
                            onClick={() => setDmLimit(DISCORD_DM_INITIAL_CAP)}
                          >
                            Show fewer
                          </button>
                        </Show>
                      </div>
                    </Show>
                  </Show>
                </div>
              </Show>
            </section>
          </Show>

          <Show when={!showingBotOnly() && directory().servers.length > 0}>
            <section
              class="ditto-discord-section ditto-discord-section--servers"
              aria-label={t(msg("Discord servers"))}
              data-testid="discord-servers-section"
            >
              <div class="ditto-discord-section-head">
                <button
                  type="button"
                  class="ditto-discord-section-toggle"
                  data-testid="discord-servers-section-toggle"
                  aria-expanded={serversSectionOpen() ? "true" : "false"}
                  aria-controls={
                    serversSectionOpen()
                      ? "ditto-cloud-discord-servers-body"
                      : undefined
                  }
                  onClick={() => {
                    if (isSearching()) return
                    const next = !serversCollapsed()
                    setServersCollapsed(next)
                    writeBooleanPref(SERVERS_COLLAPSED_STORAGE_KEY, next)
                  }}
                >
                  <Show
                    when={serversSectionOpen()}
                    fallback={
                      <ChevronRight
                        size={13}
                        class="ditto-discord-chevron-icon"
                        aria-hidden="true"
                      />
                    }
                  >
                    <ChevronDown
                      size={13}
                      class="ditto-discord-chevron-icon"
                      aria-hidden="true"
                    />
                  </Show>
                  <span class="ditto-discord-section-title">
                    <T>Servers</T>
                  </span>
                  <span class="ditto-discord-section-count">
                    {directory().servers.length}
                  </span>
                  <Show
                    when={!serversSectionOpen() && serversUnreadCount() > 0}
                  >
                    <UnreadIndicator label={t(msg("Unread server channels"))} />
                  </Show>
                </button>
              </div>
              <Show when={serversSectionOpen()}>
                <div
                  id="ditto-cloud-discord-servers-body"
                  class="ditto-discord-servers"
                >
                  <For each={visibleServers()}>
                    {(server, serverIndex) => {
                      const expanded = () => isServerExpanded(server)
                      const active = () => isServerActive(server)
                      const serverHasUnread = () => server.unreadCount > 0
                      const orderKey = () => canonicalServerOrderKey(server)
                      const press = longPress.rowHandlers(
                        (trigger) =>
                          openServerContextMenu(server, serverIndex(), trigger),
                        { enabled: canOpenServerMenu }
                      )
                      return (
                        <div
                          class={[
                            "ditto-discord-server",
                            {
                              "is-expanded": expanded(),
                              "is-active": active(),
                              "has-unread": serverHasUnread(),
                              "is-dragging": draggingServerKey() === orderKey(),
                              "is-drag-over-before":
                                serverDropTarget()?.serverKey === orderKey() &&
                                serverDropTarget()?.placement === "before",
                              "is-drag-over-after":
                                serverDropTarget()?.serverKey === orderKey() &&
                                serverDropTarget()?.placement === "after",
                            },
                          ]}
                          data-discord-guild-id={server.guildId}
                          data-discord-server-key={orderKey()}
                          onDragOver={(event) => {
                            if (!canDragServers()) return
                            const draggedKey = readServerDragKey(event)
                            if (draggedKey) {
                              if (draggedKey === orderKey()) return
                            } else {
                              const types = Array.from(
                                event.dataTransfer?.types ?? []
                              )
                              if (!types.includes(SERVER_DRAG_MIME)) return
                            }
                            event.preventDefault()
                            if (event.dataTransfer) {
                              event.dataTransfer.dropEffect = "move"
                            }
                            setServerDropTarget({
                              serverKey: orderKey(),
                              placement: computeDropPlacement(event),
                            })
                          }}
                          onDragLeave={(event) => {
                            const current =
                              event.currentTarget as HTMLElement | null
                            const related = event.relatedTarget as Node | null
                            if (current && related && current.contains(related))
                              return
                            if (serverDropTarget()?.serverKey === orderKey()) {
                              setServerDropTarget(null)
                            }
                          }}
                          onDrop={(event) => {
                            const draggedKey = readServerDragKey(event)
                            const placement =
                              serverDropTarget()?.serverKey === orderKey()
                                ? serverDropTarget()!.placement
                                : computeDropPlacement(event)
                            if (!draggedKey) return
                            event.preventDefault()
                            event.stopPropagation()
                            clearServerDragState()
                            if (
                              !canDragServers() ||
                              draggedKey === orderKey()
                            ) {
                              return
                            }
                            const allKeys = directory().servers.map(
                              canonicalServerOrderKey
                            )
                            const fromIdx = allKeys.indexOf(draggedKey)
                            const targetIdx = serverIndex()
                            if (fromIdx < 0 || targetIdx < 0) return
                            let toIdx =
                              placement === "after" ? targetIdx + 1 : targetIdx
                            if (fromIdx < toIdx) toIdx -= 1
                            toIdx = Math.max(
                              0,
                              Math.min(allKeys.length - 1, toIdx)
                            )
                            if (toIdx !== fromIdx) {
                              serverOrder.reorderServer(
                                allKeys,
                                draggedKey,
                                toIdx,
                                {
                                  allowUnscopedFallback:
                                    allowUnscopedPinFallback(),
                                }
                              )
                            }
                          }}
                        >
                          <button
                            type="button"
                            class={[
                              "ditto-discord-server-header",
                              {
                                "is-expanded": expanded(),
                                "is-active": active(),
                                "has-unread": serverHasUnread(),
                              },
                            ]}
                            aria-expanded={expanded() ? "true" : "false"}
                            draggable={canDragServers() ? "true" : "false"}
                            onDragStart={(event) => {
                              if (!canDragServers()) return
                              const selection = event.view?.getSelection()
                              if (selection && !selection.isCollapsed) return
                              event.stopPropagation()
                              const key = orderKey()
                              setDraggingServerKey(key)
                              if (event.dataTransfer) {
                                event.dataTransfer.effectAllowed = "move"
                                event.dataTransfer.setData(
                                  SERVER_DRAG_MIME,
                                  JSON.stringify({ serverKey: key })
                                )
                                event.dataTransfer.setData(
                                  "text/plain",
                                  server.guildName || server.guildId
                                )
                              }
                            }}
                            onDragEnd={clearServerDragState}
                            onPointerDown={press.onPointerDown}
                            onPointerMove={press.onPointerMove}
                            onPointerUp={press.onPointerUp}
                            onPointerCancel={press.onPointerCancel}
                            onKeyDown={press.onKeyDown}
                            onContextMenu={(event) => {
                              if (canOpenServerMenu())
                                press.onContextMenu(event)
                            }}
                            onClick={(event) => {
                              if (longPress.consumeSuppressedClick(event))
                                return
                              toggleServer(server)
                            }}
                          >
                            <Show
                              when={server.guildAvatarUrl}
                              fallback={
                                <span
                                  class="ditto-discord-server-icon ditto-discord-server-initials"
                                  aria-hidden="true"
                                >
                                  {discordServerInitials(server.guildName)}
                                </span>
                              }
                            >
                              {(url) => (
                                <img
                                  class="ditto-discord-server-icon"
                                  src={url()}
                                  alt=""
                                  draggable={false}
                                  loading="lazy"
                                />
                              )}
                            </Show>
                            <span class="ditto-discord-server-name">
                              {server.guildName}
                            </span>
                            <Show when={badgeFor(server.accountId)}>
                              <span class="ditto-discord-account-pill">
                                {badgeFor(server.accountId)}
                              </span>
                            </Show>
                            <Show when={serverHasUnread()}>
                              <UnreadIndicator
                                label={t(msg("Unread channels"))}
                              />
                            </Show>
                            <span
                              class="ditto-discord-chevron"
                              aria-hidden="true"
                            >
                              <Show
                                when={expanded()}
                                fallback={<ChevronRight size={13} />}
                              >
                                <ChevronDown size={13} />
                              </Show>
                            </span>
                          </button>

                          <Show when={expanded()}>
                            <div class="ditto-discord-server-channels">
                              <Show when={server.pinnedChannels.length > 0}>
                                <div
                                  class="ditto-discord-pinned-group"
                                  role="group"
                                  aria-label={`Pinned channels in ${server.guildName}`}
                                  data-testid="discord-pinned-channels"
                                  data-discord-guild-id={server.guildId}
                                >
                                  <div class="ditto-discord-pinned-header">
                                    <span
                                      class="ditto-discord-pinned-header-icon"
                                      aria-hidden="true"
                                    >
                                      <Pin size={11} />
                                    </span>
                                    <span>Pinned</span>
                                    <span class="ditto-discord-pinned-count">
                                      {server.pinnedChannels.length}
                                    </span>
                                  </div>
                                  <For each={server.pinnedChannels}>
                                    {(node, pinnedIndex) => {
                                      const channelId = () =>
                                        pinIdForEntry(node.channel)
                                      const canDrag = () =>
                                        !props.mobile &&
                                        server.pinnedChannels.length > 1
                                      const sKey = server.guildKey
                                      const readPinPayload = (
                                        event: DragEvent
                                      ) => {
                                        const raw =
                                          event.dataTransfer?.getData(
                                            PINNED_DRAG_MIME
                                          )
                                        if (raw) {
                                          try {
                                            const parsed = JSON.parse(raw) as {
                                              serverKey?: unknown
                                              channelId?: unknown
                                            }
                                            if (
                                              typeof parsed.serverKey ===
                                                "string" &&
                                              typeof parsed.channelId ===
                                                "string"
                                            ) {
                                              return {
                                                serverKey: parsed.serverKey,
                                                channelId: parsed.channelId,
                                              }
                                            }
                                          } catch {
                                            /* ignore */
                                          }
                                        }
                                        return draggingPinned()
                                      }
                                      return (
                                        <div
                                          class={[
                                            "ditto-discord-pinned-item",
                                            {
                                              "is-dragging":
                                                draggingPinned()?.serverKey ===
                                                  sKey &&
                                                draggingPinned()?.channelId ===
                                                  channelId(),
                                              "is-drag-over-before":
                                                pinnedDropTarget()
                                                  ?.serverKey === sKey &&
                                                pinnedDropTarget()
                                                  ?.channelId === channelId() &&
                                                pinnedDropTarget()
                                                  ?.placement === "before",
                                              "is-drag-over-after":
                                                pinnedDropTarget()
                                                  ?.serverKey === sKey &&
                                                pinnedDropTarget()
                                                  ?.channelId === channelId() &&
                                                pinnedDropTarget()
                                                  ?.placement === "after",
                                            },
                                          ]}
                                          data-pinned-channel-id={channelId()}
                                          draggable={
                                            canDrag() ? "true" : "false"
                                          }
                                          onDragStart={(event) => {
                                            if (!canDrag()) return
                                            const selection =
                                              event.view?.getSelection()
                                            if (
                                              selection &&
                                              !selection.isCollapsed
                                            ) {
                                              return
                                            }
                                            event.stopPropagation()
                                            setDraggingPinned({
                                              serverKey: sKey,
                                              channelId: channelId(),
                                            })
                                            if (event.dataTransfer) {
                                              event.dataTransfer.effectAllowed =
                                                "move"
                                              event.dataTransfer.setData(
                                                PINNED_DRAG_MIME,
                                                JSON.stringify({
                                                  serverKey: sKey,
                                                  channelId: channelId(),
                                                })
                                              )
                                              event.dataTransfer.setData(
                                                pinnedDragServerMime(sKey),
                                                "1"
                                              )
                                              event.dataTransfer.setData(
                                                "text/plain",
                                                channelId()
                                              )
                                            }
                                          }}
                                          onDragOver={(event) => {
                                            const payload =
                                              readPinPayload(event)
                                            if (payload) {
                                              if (
                                                payload.serverKey !== sKey ||
                                                payload.channelId ===
                                                  channelId()
                                              ) {
                                                return
                                              }
                                            } else {
                                              const types = Array.from(
                                                event.dataTransfer?.types ?? []
                                              )
                                              if (
                                                !types.includes(
                                                  PINNED_DRAG_MIME
                                                ) ||
                                                !types.includes(
                                                  pinnedDragServerMime(sKey)
                                                )
                                              ) {
                                                return
                                              }
                                            }
                                            event.preventDefault()
                                            if (event.dataTransfer) {
                                              event.dataTransfer.dropEffect =
                                                "move"
                                            }
                                            setPinnedDropTarget({
                                              serverKey: sKey,
                                              channelId: channelId(),
                                              placement:
                                                computeDropPlacement(event),
                                            })
                                          }}
                                          onDragLeave={(event) => {
                                            const current =
                                              event.currentTarget as HTMLElement | null
                                            const related =
                                              event.relatedTarget as Node | null
                                            if (
                                              current &&
                                              related &&
                                              current.contains(related)
                                            ) {
                                              return
                                            }
                                            if (
                                              pinnedDropTarget()?.serverKey ===
                                                sKey &&
                                              pinnedDropTarget()?.channelId ===
                                                channelId()
                                            ) {
                                              setPinnedDropTarget(null)
                                            }
                                          }}
                                          onDrop={(event) => {
                                            const payload =
                                              readPinPayload(event)
                                            if (!payload) {
                                              return
                                            }
                                            event.preventDefault()
                                            event.stopPropagation()
                                            const placement =
                                              pinnedDropTarget()?.serverKey ===
                                                sKey &&
                                              pinnedDropTarget()?.channelId ===
                                                channelId()
                                                ? pinnedDropTarget()!.placement
                                                : computeDropPlacement(event)
                                            setDraggingPinned(null)
                                            setPinnedDropTarget(null)
                                            if (
                                              payload.serverKey !== sKey ||
                                              payload.channelId === channelId()
                                            ) {
                                              return
                                            }
                                            const list = server.pinnedChannels
                                            const fromIdx = list.findIndex(
                                              (item) =>
                                                pinIdForEntry(item.channel) ===
                                                payload.channelId
                                            )
                                            const targetIdx = pinnedIndex()
                                            if (fromIdx < 0 || targetIdx < 0) {
                                              return
                                            }
                                            let toIdx =
                                              placement === "after"
                                                ? targetIdx + 1
                                                : targetIdx
                                            if (fromIdx < toIdx) toIdx -= 1
                                            toIdx = Math.max(
                                              0,
                                              Math.min(list.length - 1, toIdx)
                                            )
                                            if (toIdx !== fromIdx) {
                                              pinnedChannels.reorderPinnedChannel(
                                                server.guildId,
                                                payload.channelId,
                                                toIdx,
                                                {
                                                  accountId: pinAccountFor(
                                                    server.accountId
                                                  ),
                                                  allowUnscopedFallback:
                                                    allowUnscopedPinFallback(),
                                                  visibleChannelIds: list.map(
                                                    (n) =>
                                                      pinIdForEntry(n.channel)
                                                  ),
                                                }
                                              )
                                            }
                                          }}
                                          onDragEnd={() => {
                                            setDraggingPinned(null)
                                            setPinnedDropTarget(null)
                                          }}
                                        >
                                          {renderChannelNode(
                                            server,
                                            node,
                                            true
                                          )}
                                        </div>
                                      )
                                    }}
                                  </For>
                                </div>
                              </Show>

                              <For each={server.categories}>
                                {(category) => {
                                  const catCollapsed = () =>
                                    isCategoryCollapsed(
                                      server,
                                      category.categoryId,
                                      category.categoryName
                                    )
                                  const visibleNodes = createMemo(() => {
                                    if (!catCollapsed())
                                      return category.channels
                                    const activeId = threads.activeThreadId()
                                    return category.channels.filter(
                                      (node) =>
                                        threads.isThreadUnread(
                                          node.channel.session
                                        ) ||
                                        node.channel.session.id === activeId ||
                                        node.threads.some(
                                          (th) =>
                                            threads.isThreadUnread(
                                              th.session
                                            ) || th.session.id === activeId
                                        )
                                    )
                                  })
                                  return (
                                    <div class="ditto-discord-category">
                                      <Show when={category.categoryName}>
                                        <button
                                          type="button"
                                          class="ditto-discord-category-toggle"
                                          aria-expanded={
                                            catCollapsed() ? "false" : "true"
                                          }
                                          onClick={() =>
                                            toggleCategory(
                                              server,
                                              category.categoryId,
                                              category.categoryName
                                            )
                                          }
                                        >
                                          <Show
                                            when={!catCollapsed()}
                                            fallback={
                                              <ChevronRight
                                                size={11}
                                                aria-hidden="true"
                                              />
                                            }
                                          >
                                            <ChevronDown
                                              size={11}
                                              aria-hidden="true"
                                            />
                                          </Show>
                                          <span class="ditto-discord-category-label">
                                            {category.categoryName}
                                          </span>
                                        </button>
                                      </Show>
                                      <For each={visibleNodes()}>
                                        {(node) =>
                                          renderChannelNode(server, node, false)
                                        }
                                      </For>
                                    </div>
                                  )
                                }}
                              </For>
                            </div>
                          </Show>
                        </div>
                      )
                    }}
                  </For>
                  <Show when={directory().servers.length > serverLimit()}>
                    <div class="ditto-discord-list-footer">
                      <button
                        type="button"
                        class="ditto-discord-more-btn"
                        onClick={() =>
                          setServerLimit(
                            (value) => value + DISCORD_SERVER_INITIAL_CAP
                          )
                        }
                      >
                        Show more servers (
                        {directory().servers.length - serverLimit()} more)
                      </button>
                    </div>
                  </Show>
                </div>
              </Show>
            </section>
          </Show>

          <Show
            when={
              directory().botSessions.length > 0 ||
              (showingBotOnly() && hasBotAccount())
            }
          >
            <section
              class="ditto-discord-section ditto-discord-section--bot"
              aria-label={t(msg("Ditto Bot chats"))}
              data-testid="cloud-discord-bot-section"
            >
              <div class="ditto-discord-section-head">
                <div class="ditto-discord-section-static-head">
                  <span class="ditto-discord-section-title">Ditto Bot</span>
                  <Show when={directory().botSessions.length > 0}>
                    <span class="ditto-discord-section-count">
                      {directory().botSessions.length}
                    </span>
                  </Show>
                </div>
                <span class="ditto-discord-bot-badge">Bot</span>
              </div>
              <Show when={showingBotOnly()}>
                <p class="ditto-discord-bot-subtitle">
                  Cloud bot · limited channel access
                </p>
              </Show>
              <Show
                when={directory().botSessions.length > 0}
                fallback={
                  <Show when={!isSearching()}>
                    <p class="ditto-discord-section-empty">
                      <T>No Ditto Bot chats yet.</T>
                    </p>
                  </Show>
                }
              >
                <div class="ditto-discord-bot-list">
                  <For each={directory().botSessions}>
                    {(session) => {
                      const isSelected = () =>
                        !props.mobile && threads.activeThreadId() === session.id
                      const unread = () => threads.isThreadUnread(session)
                      return (
                        <div
                          class={[
                            "studio-recent-row",
                            "ditto-discord-row",
                            {
                              "is-selected": isSelected(),
                              "ditto-discord-row--unread": unread(),
                            },
                          ]}
                        >
                          <button
                            type="button"
                            class="studio-recent ditto-discord-row-btn"
                            data-chat-thread-id={session.id}
                            aria-current={isSelected() ? "page" : undefined}
                            onClick={() => openSession(session)}
                          >
                            <ConnectorLogo provider="discord" size={16} />
                            <span class="ditto-discord-row-title">
                              {session.title || t(msg("Untitled chat"))}
                            </span>
                            <Show when={effectiveAccountFilter() === "all"}>
                              <span class="ditto-discord-bot-badge">Bot</span>
                            </Show>
                            <Show when={unread()}>
                              <UnreadIndicator label={t(msg("Unread"))} />
                            </Show>
                          </button>
                        </div>
                      )
                    }}
                  </For>
                </div>
              </Show>
            </section>
          </Show>

          <Show
            when={
              directory().totalCount === 0 &&
              !(showingBotOnly() && hasBotAccount())
            }
          >
            <div
              class="ditto-discord-empty ditto-discord-empty--compact"
              role="status"
            >
              <Show
                when={lane.isError()}
                fallback={
                  <Show
                    when={isSearching()}
                    fallback={
                      <>
                        <div
                          class="ditto-discord-empty-icon"
                          aria-hidden="true"
                        >
                          <MessageCircle size={18} />
                        </div>
                        <p class="ditto-discord-empty-title">
                          <T>No Discord chats synced yet.</T>
                        </p>
                      </>
                    }
                  >
                    <p class="ditto-discord-empty-copy">
                      <T>No Discord channels or DMs match.</T>
                    </p>
                    <button
                      type="button"
                      class="ditto-discord-empty-btn"
                      onClick={() => setSearch("")}
                    >
                      <T>Clear search</T>
                    </button>
                  </Show>
                }
              >
                <p class="ditto-discord-empty-title">
                  <T>Couldn’t load Discord chats.</T>
                </p>
                <button
                  type="button"
                  class="ditto-discord-empty-btn"
                  data-testid="discord-directory-retry"
                  onClick={() => void lane.refetch()}
                >
                  <T>Retry</T>
                </button>
              </Show>
            </div>
          </Show>
        </div>
      </Show>

      <InfiniteListSentinel
        hasMore={lane.hasNextPage}
        isFetching={lane.isFetching}
        isError={lane.isError}
        fetchNext={() => void lane.fetchNextPage()}
        label={t(msg("Discord chats"))}
        quiet
      />
    </>
  )
}
