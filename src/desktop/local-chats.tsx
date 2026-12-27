import { T } from "@/i18n"
import { discordPause } from "../../desktop/discordPause"
import { discordBlocked, discordHealth } from "./discord-health"
import {
  bridge,
  channels,
  clearLocalSelection,
  clearPendingAddAccountRequest,
  DISCORD_BOT_ACCOUNT_FILTER,
  discordAccountFilter,
  initializeLocalChannels,
  localSelection,
  localSessions,
  markLocalConversationRead,
  openLocalConversation,
  openLocalSession,
  pendingAddAccountRequest,
  refreshChannel,
  requestAddLocalAccount,
  resolveConversationAccountId,
  setDiscordAccountFilter,
  setLocalSelection,
} from "./local-chat-state"
import { useCloudDiscordBot } from "./useCloudDiscordBot"
import {
  MAX_DISCORD_PINNED_CHANNELS_PER_SERVER,
  useDiscordPinnedChannels,
} from "./discord-channel-pins"
import {
  discordServerOrderKey,
  getDiscordServerOrderIndex,
  useDiscordServerOrder,
} from "./discord-server-order"
import {
  buildDiscordChannelContextMenuEntries,
  DiscordServerPinnedSection,
} from "./DiscordServerPinnedSection"
import "./local-chats.css"
import {
  type ContextMenuEntry,
  useContextMenu,
} from "@/components/ui/context-menu"
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  Hash,
  Megaphone,
  MessageCircle,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Users,
  X,
} from "lucide-solid"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import {
  AccountCloudSyncControl,
  ChatSyncHeaderButton,
  DiscordAccountCloudSyncControl,
  DiscordBotCloudSyncControl,
  DiscordChatSyncHeaderButton,
  LocalChannelDataFlowContract,
  LocalChannelPrivacyModes,
  LocalChatCloudSync,
  resolveProviderPrivacyMode,
} from "./chat-sync"
import { FLAG_DESKTOP_MULTI_ACCOUNT_CHAT } from "@/api/features"
import MachineConnectorAccess from "./MachineConnectorAccess"
import { isMachineConnectorService } from "./machineConnectors"
import { useFeature } from "@/hooks/useFeatures"
import { setPendingMessagingRoute } from "@/lib/appPageRoutes"
import { toast } from "@/lib/toast"
import type { ConnectorMessage } from "@/api/connectors"
import type { Session } from "@/api/sessions"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import type ConnectorChatSurfaceComponent from "@/components/shell/ConnectorChatSurface"
import {
  canSendLocally,
  connectedLocalAccounts,
  discordConversationURLs,
  type DiscordServerGroup,
  extractLocalMessageId,
  isLocalSessionID,
  localAccountLabel,
  localAccountShortLabel,
  type LocalAccountStatus,
  type LocalConversation,
  localError,
  type LocalMessage,
  type LocalParticipant,
  type LocalService,
  localServiceName,
  localServices,
  localSessionID,
  organizeDiscordDirectory,
} from "./local-chat-model"
export { isLocalSessionID, localServices, localServiceName }

function useMultiAccountChatEnabled(): Accessor<boolean> {
  try {
    return useFeature(FLAG_DESKTOP_MULTI_ACCOUNT_CHAT)
  } catch {
    // Fail closed when rendered outside QueryClientProvider (e.g. isolated unit tests).
    return () => false
  }
}

const DISCORD_EXPANDED_GUILDS_KEY = "ditto.desktop.discord.expandedGuilds"
const DISCORD_DM_COLLAPSED_KEY = "ditto.desktop.discord.dmSectionCollapsed"
const DISCORD_SERVERS_COLLAPSED_KEY =
  "ditto.desktop.discord.serversSectionCollapsed"
const DISCORD_COLLAPSED_CATEGORIES_KEY =
  "ditto.desktop.discord.collapsedCategories"
export const DISCORD_DM_INITIAL_CAP = 6
const DISCORD_DM_STEP = 12
const DISCORD_DM_SEARCH_CAP = 50
const DISCORD_SERVER_INITIAL_CAP = 25

function readStringSetPref(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === "string")
        : []
    )
  } catch {
    return new Set()
  }
}

function writeStringSetPref(key: string, ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...ids]))
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function readBooleanPref(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    if (raw === "true") return true
    if (raw === "false") return false
    return fallback
  } catch {
    return fallback
  }
}

function writeBooleanPref(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "true" : "false")
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function serverInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return "?"
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return `${words[0][0]}${words[1][0]}`.toUpperCase()
}

function formatLocalStatusDetail(
  service: LocalService,
  rawDetail: string
): string {
  if (service === "discord" && discordBlocked(rawDetail)) {
    return "Discord blocked this request (Cloudflare 40333). Wait before trying again. You can still check your account in the Discord app."
  }
  if (
    service === "discord" &&
    /HTTP 401|401:\s*Unauthorized|authentication_failed/i.test(rawDetail)
  ) {
    return "Your Discord session expired or was signed out. Scan a QR code to reconnect."
  }
  if (
    service === "discord" &&
    /HTTP 429|Cloudflare 1015|error code:\s*1015|rate-limiting this network|Discord requests paused/i.test(
      rawDetail
    )
  ) {
    return discordPause(rawDetail)
  }
  if (
    service === "discord" &&
    /captcha[_ -]?required|CAPTCHA to finish QR sign-in/i.test(rawDetail)
  ) {
    return "Discord asked for a CAPTCHA to finish QR sign-in. Sign in on discord.com in your browser on this network, then retry QR sign-in."
  }
  return rawDetail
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

function DiscordSidebarSkeleton() {
  return (
    <div
      class="ditto-discord-skeleton"
      role="status"
      aria-label="Loading Discord servers and direct messages"
      data-testid="discord-sidebar-loading"
    >
      <span class="sr-only">Loading Discord servers and direct messages…</span>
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

function parseLocalTimestampMs(iso?: string): number {
  if (!iso) return 0
  const ms = Date.parse(iso)
  return Number.isFinite(ms) && ms > 0 ? ms : 0
}

function formatLocalRelativeTime(iso?: string): string {
  const ms = parseLocalTimestampMs(iso)
  if (ms <= 0) return ""
  const diffSec = Math.floor((Date.now() - ms) / 1000)
  if (diffSec < 60) return "Just now"
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`
  if (diffSec < 7 * 86400) return `${Math.floor(diffSec / 86400)}d`
  try {
    return new Date(ms).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    })
  } catch {
    return ""
  }
}

export function LocalChatRow(props: {
  session: Session
  onNavigate?: () => void
  conversation?: LocalConversation
  compact?: boolean
  showTimestamp?: boolean
  accountBadge?: string
  pinned?: boolean
  onContextMenu?: (event: MouseEvent) => void
  onOpenMenu?: (anchor: HTMLButtonElement) => void
  onUnpin?: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  const selected = () => {
    const current = localSelection()
    return (
      !!current?.conversation &&
      localSessionID(
        current.service,
        current.conversation.id,
        current.conversation.accountId
      ) === props.session.id
    )
  }
  const conv = () => props.conversation
  const isDiscord = () => props.session.metadata?.provider === "discord"
  const isGoogleMessages = () =>
    props.session.metadata?.provider === "googlemessages"
  const isDiscordGuildChannel = () => isDiscord() && !!conv()?.guildId
  const isDiscordDm = () => isDiscord() && !conv()?.guildId
  const labelText = () =>
    isDiscordGuildChannel()
      ? conv()?.title || props.session.title || "Untitled channel"
      : props.session.title || "Untitled chat"
  const hasRowActions = () => Boolean(props.onOpenMenu || props.onUnpin)
  const hasMentions = () => (conv()?.mentionCount ?? 0) > 0
  const hasUnread = () => conv()?.hasUnread === true
  const timeLabel = () =>
    props.showTimestamp || isGoogleMessages()
      ? formatLocalRelativeTime(
          conv()?.latestMessageAt || props.session.updatedAt
        )
      : ""
  return (
    <div
      class={[
        "studio-recent-row",
        {
          "is-selected": selected(),
          "ditto-discord-row": isDiscord() || isGoogleMessages(),
          "ditto-discord-row--dm": isDiscordDm() || isGoogleMessages(),
          "ditto-discord-row--channel": isDiscordGuildChannel(),
          "ditto-discord-row--unread": hasUnread() || hasMentions(),
          "ditto-discord-row--thread": conv()?.kind === "thread",
          "ditto-discord-row--pinned": Boolean(props.pinned),
          "ditto-discord-row--has-actions": hasRowActions(),
        },
      ]}
      onContextMenu={props.onContextMenu}
    >
      <button
        type="button"
        class="studio-recent ditto-discord-row-btn"
        aria-label={`${props.session.title}${props.accountBadge ? ` (${props.accountBadge})` : ""}, ${isGoogleMessages() ? "Google Messages" : `Local ${props.session.metadata?.connector}`}`}
        aria-current={selected() ? "page" : undefined}
        onClick={() => {
          setPendingMessagingRoute(null)
          surfaces.openChatDirectory()
          openLocalSession(props.session.id)
          props.onNavigate?.()
        }}
      >
        <Show
          when={isDiscordGuildChannel()}
          fallback={
            <Show
              when={conv()?.avatarUrl}
              fallback={
                <Show
                  when={isDiscordDm()}
                  fallback={
                    <ConnectorLogo
                      provider={props.session.metadata?.provider}
                      size={17}
                    />
                  }
                >
                  <span
                    class="ditto-discord-avatar-fallback"
                    aria-hidden="true"
                  >
                    <Show
                      when={conv()?.kind === "group"}
                      fallback={serverInitials(labelText())}
                    >
                      <Users size={13} />
                    </Show>
                  </span>
                </Show>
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
          }
        >
          <span class="ditto-discord-channel-prefix" aria-hidden="true">
            <DiscordChannelIcon kind={conv()?.kind || "channel"} size={15} />
          </span>
        </Show>
        <span class="ditto-discord-row-title">{labelText()}</span>
        <Show when={timeLabel()}>
          <span class="ditto-discord-bot-time">{timeLabel()}</span>
        </Show>
        <Show when={props.pinned}>
          <span class="ditto-discord-row-pin-indicator" aria-hidden="true">
            <Pin size={11} />
          </span>
        </Show>
        <Show when={props.accountBadge}>
          <span
            class="ditto-discord-account-pill"
            title={`Account ${props.accountBadge}`}
          >
            {props.accountBadge}
          </span>
        </Show>
        <Show when={hasMentions()}>
          <span
            class="ditto-discord-mention-badge"
            aria-label={`${conv()!.mentionCount} unread mentions`}
          >
            {conv()!.mentionCount! > 99 ? "99+" : conv()!.mentionCount}
          </span>
        </Show>
        <Show when={hasUnread() && !hasMentions()}>
          <span class="ditto-discord-unread-dot" aria-label="Unread" />
        </Show>
        <Show when={!props.compact && !isGoogleMessages()}>
          <span class="ditto-local-badge">Local</span>
        </Show>
      </button>
      <Show when={hasRowActions()}>
        <div class="ditto-discord-row-actions">
          <Show when={props.pinned && props.onUnpin}>
            <button
              type="button"
              class="ditto-discord-row-action-btn ditto-discord-row-action-btn--pinned"
              data-testid="discord-channel-quick-unpin"
              aria-label={`Unpin ${labelText()}`}
              title="Unpin channel"
              onClick={(event) => {
                event.stopPropagation()
                props.onUnpin?.()
              }}
            >
              <PinOff size={12} aria-hidden="true" />
            </button>
          </Show>
          <Show when={props.onOpenMenu}>
            <button
              type="button"
              class="ditto-discord-row-action-btn"
              data-testid="discord-channel-actions-btn"
              aria-label={`Channel actions for ${labelText()}`}
              aria-haspopup="menu"
              title="Channel actions"
              onClick={(event) => {
                event.stopPropagation()
                props.onOpenMenu?.(event.currentTarget)
              }}
            >
              <MoreHorizontal size={13} aria-hidden="true" />
            </button>
          </Show>
        </div>
      </Show>
    </div>
  )
}

function toggleDiscordChannelPinWithToast(
  pinnedChannels: ReturnType<typeof useDiscordPinnedChannels>,
  guildId: string,
  channelId: string,
  channelTitle: string | undefined,
  accountId: string | undefined,
  allowFallback: boolean
): void {
  const wasPinned = pinnedChannels.isPinned(
    guildId,
    channelId,
    accountId,
    allowFallback
  )
  const nowPinned = pinnedChannels.togglePin(
    guildId,
    channelId,
    accountId,
    allowFallback
  )
  const label = `#${channelTitle || "channel"}`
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

function DiscordOrganizedDirectory(props: {
  rows: LocalConversation[]
  accounts: LocalAccountStatus[]
  localConnected?: boolean
  loading?: boolean
  activeAccountFilter: string
  onSelectAccountFilter: (accountId: string) => void
  search: string
  onClearSearch?: () => void
  onRefresh?: () => void
  onNavigate?: () => void
  botSessions?: Session[]
  hasCloudBot?: boolean
  botLoading?: boolean
  botHasMore?: boolean
  botLoadingMore?: boolean
  onLoadMoreBotSessions?: () => void
  activeBotThreadId?: string | null
  onOpenBotSession?: (session: Session) => void
}) {
  const surfaces = useSurfaceCoordinator()
  const contextMenu = useContextMenu()
  const pinnedChannels = useDiscordPinnedChannels()
  const serverOrder = useDiscordServerOrder()
  const [draggingServerKey, setDraggingServerKey] = createSignal<string | null>(
    null
  )
  const [serverDropTarget, setServerDropTarget] = createSignal<{
    serverKey: string
    placement: "before" | "after"
  } | null>(null)
  const [expandedGuilds, setExpandedGuilds] = createSignal<ReadonlySet<string>>(
    readStringSetPref(DISCORD_EXPANDED_GUILDS_KEY)
  )
  const [dmCollapsed, setDmCollapsed] = createSignal(
    readBooleanPref(DISCORD_DM_COLLAPSED_KEY, false)
  )
  const [serversCollapsed, setServersCollapsed] = createSignal(
    readBooleanPref(DISCORD_SERVERS_COLLAPSED_KEY, false)
  )
  const [collapsedCategories, setCollapsedCategories] = createSignal<
    ReadonlySet<string>
  >(readStringSetPref(DISCORD_COLLAPSED_CATEGORIES_KEY))
  const [dmPickerOpen, setDmPickerOpen] = createSignal(false)
  const [dmAccountId, setDmAccountId] = createSignal("")
  const [dmFriends, setDmFriends] = createSignal<LocalParticipant[]>([])
  const [dmLoading, setDmLoading] = createSignal(false)
  const [dmQuery, setDmQuery] = createSignal("")
  const [dmBusyId, setDmBusyId] = createSignal("")
  const [dmLimit, setDmLimit] = createSignal(DISCORD_DM_INITIAL_CAP)
  const [searchDmLimit, setSearchDmLimit] = createSignal(DISCORD_DM_SEARCH_CAP)
  const [serverLimit, setServerLimit] = createSignal(DISCORD_SERVER_INITIAL_CAP)

  createEffect(
    () => props.activeAccountFilter,
    () => {
      ++dmFriendsReqSeq
      setDmPickerOpen(false)
      setDmLoading(false)
      setDmAccountId("")
      setDmFriends([])
      setDmQuery("")
      setDmLimit(DISCORD_DM_INITIAL_CAP)
      setSearchDmLimit(DISCORD_DM_SEARCH_CAP)
    }
  )

  createEffect(
    () => props.search,
    () => {
      setSearchDmLimit(DISCORD_DM_SEARCH_CAP)
    }
  )

  const hasBotAccount = () =>
    Boolean(props.hasCloudBot || (props.botSessions?.length ?? 0) > 0)
  const hasMultipleLocalAccounts = () => props.accounts.length > 1
  const totalAccounts = () => props.accounts.length + (hasBotAccount() ? 1 : 0)
  const showAccountSwitcher = () => totalAccounts() > 1
  const effectiveFilter = () =>
    props.activeAccountFilter === DISCORD_BOT_ACCOUNT_FILTER && !hasBotAccount()
      ? "all"
      : props.activeAccountFilter
  const showingBotOnly = () => effectiveFilter() === DISCORD_BOT_ACCOUNT_FILTER
  const showingLocal = () =>
    !showingBotOnly() &&
    (props.localConnected !== false || props.rows.length > 0)
  const showingBot = () =>
    hasBotAccount() && (effectiveFilter() === "all" || showingBotOnly())
  const isSearching = () => props.search.trim().length > 0

  const accountBadgeMap = createMemo(() => {
    const map = new Map<string, string>()
    for (const acct of props.accounts) {
      map.set(acct.accountId, localAccountShortLabel(acct))
    }
    return map
  })
  const badgeFor = (accountId?: string) =>
    hasMultipleLocalAccounts() && effectiveFilter() === "all" && accountId
      ? accountBadgeMap().get(accountId)
      : undefined
  const filteredRows = createMemo(() => {
    const filter = effectiveFilter()
    if (filter === DISCORD_BOT_ACCOUNT_FILTER) return []
    if (filter === "all") return props.rows
    if (props.accounts.length === 1 && filter === props.accounts[0].accountId) {
      return props.rows.filter(
        (row) => !row.accountId || row.accountId === filter
      )
    }
    return props.rows.filter((row) => row.accountId === filter)
  })
  const filteredBotSessions = createMemo(() => {
    const list = props.botSessions ?? []
    const q = props.search.trim().toLowerCase()
    if (!q) return list
    return list.filter((session) =>
      `${session.title || ""} ${session.metadata?.chat || ""}`
        .toLowerCase()
        .includes(q)
    )
  })
  const pinAccountFor = (accountId?: string) =>
    accountId ||
    (!hasMultipleLocalAccounts() ? props.accounts[0]?.accountId : undefined)
  const allowUnscopedPinFallback = () => !hasMultipleLocalAccounts()

  const directory = createMemo(() => {
    const currentServerOrder = serverOrder.serverOrder()
    return organizeDiscordDirectory(
      filteredRows(),
      props.search,
      (guildId, accountId) =>
        pinnedChannels.getServerPinnedIds(
          guildId,
          pinAccountFor(accountId),
          allowUnscopedPinFallback()
        ),
      (guildId, accountId) =>
        getDiscordServerOrderIndex(
          currentServerOrder,
          guildId,
          pinAccountFor(accountId),
          allowUnscopedPinFallback()
        )
    )
  })

  const SERVER_DRAG_MIME = "application/x-ditto-discord-server"

  const canonicalServerOrderKey = (server: DiscordServerGroup): string =>
    discordServerOrderKey(server.guildId, pinAccountFor(server.accountId))

  const visibleServers = createMemo(() =>
    directory().servers.slice(0, serverLimit())
  )

  const canReorderServers = () => !isSearching() && visibleServers().length > 1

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
        // Fall through to in-memory drag state.
      }
    }
    return draggingServerKey()
  }

  const computeServerDropPlacement = (event: DragEvent): "before" | "after" => {
    const target = event.currentTarget as HTMLElement | null
    if (!target) return "before"
    const rect = target.getBoundingClientRect()
    if (rect.height <= 0) return "before"
    return event.clientY >= rect.top + rect.height / 2 ? "after" : "before"
  }

  const openServerContextMenu = (
    server: DiscordServerGroup,
    index: number,
    event: MouseEvent
  ) => {
    const list = visibleServers()
    if (isSearching() || list.length < 2) return
    const visibleKeys = list.map(canonicalServerOrderKey)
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
          serverOrder.moveServer(visibleKeys, key, -1, {
            allowUnscopedFallback: allowUnscopedPinFallback(),
          })
        },
      },
      {
        kind: "item",
        id: "move-discord-server-down",
        label: "Move down",
        icon: () => <ArrowDown size={14} />,
        disabled: index < 0 || index >= list.length - 1,
        onSelect: () => {
          serverOrder.moveServer(visibleKeys, key, 1, {
            allowUnscopedFallback: allowUnscopedPinFallback(),
          })
        },
      },
    ]
    contextMenu.openFromEvent(event, entries, {
      ariaLabel: `Server actions for ${server.guildName || "Discord server"}`,
    })
  }

  const openChannelContextMenu = (
    server: DiscordServerGroup,
    conv: LocalConversation,
    trigger: MouseEvent | HTMLButtonElement
  ) => {
    const guildId = conv.guildId || server.guildId
    const accountId = pinAccountFor(conv.accountId || server.accountId)
    const fallback = allowUnscopedPinFallback()
    const visiblePinnedIds = server.pinnedChannels.map((n) => n.channel.id)
    const pinnedIndex = visiblePinnedIds.indexOf(conv.id)
    const isPinned =
      pinnedIndex >= 0 ||
      pinnedChannels.isPinned(guildId, conv.id, accountId, fallback)
    const urls = discordConversationURLs(conv)
    const entries = buildDiscordChannelContextMenuEntries({
      conversation: conv,
      isPinned,
      pinnedIndex,
      pinnedCount: visiblePinnedIds.length,
      onTogglePin: () => {
        toggleDiscordChannelPinWithToast(
          pinnedChannels,
          guildId,
          conv.id,
          conv.title,
          accountId,
          fallback
        )
      },
      onMoveUp: () => {
        pinnedChannels.movePinnedChannel(guildId, conv.id, -1, {
          accountId,
          allowUnscopedFallback: fallback,
          visibleChannelIds: visiblePinnedIds,
        })
      },
      onMoveDown: () => {
        pinnedChannels.movePinnedChannel(guildId, conv.id, 1, {
          accountId,
          allowUnscopedFallback: fallback,
          visibleChannelIds: visiblePinnedIds,
        })
      },
      onMarkRead:
        conv.hasUnread && conv.lastMessageId && bridge()?.channelAck
          ? () => {
              const targetAcct = resolveConversationAccountId("discord", conv)
              markLocalConversationRead(
                "discord",
                conv.id,
                conv.lastMessageId,
                targetAcct || undefined
              )
              if (targetAcct) {
                void bridge()
                  .channelAck?.(
                    "discord",
                    conv.id,
                    conv.lastMessageId!,
                    targetAcct
                  )
                  .catch(() => {})
              }
            }
          : undefined,
      onOpenInDiscord: urls
        ? () => {
            void (async () => {
              try {
                const res = await window.dittoDesktop?.openExternal(urls.app)
                if (res?.ok) return
              } catch {
                // Fall back to web URL below.
              }
              try {
                const res = await window.dittoDesktop?.openExternal(urls.web)
                if (!res?.ok) {
                  toast.error("Could not open this conversation in Discord.")
                }
              } catch {
                toast.error("Could not open this conversation in Discord.")
              }
            })()
          }
        : undefined,
    })

    const ariaLabel = `Channel actions for ${conv.title || "channel"}`
    if ("preventDefault" in trigger) {
      contextMenu.openFromEvent(trigger, entries, { ariaLabel })
      return
    }
    const rect = trigger.getBoundingClientRect()
    contextMenu.openAt({ x: rect.right, y: rect.bottom + 4 }, entries, {
      ariaLabel,
      returnFocusTo: trigger,
    })
  }
  const sessionById = createMemo(
    () => new Map(localSessions().map((s) => [s.id, s]))
  )
  const sessionFor = (row: LocalConversation): Session =>
    sessionById().get(localSessionID("discord", row.id, row.accountId)) ?? {
      id: localSessionID("discord", row.id, row.accountId),
      type: "external",
      title: [row.title || "Untitled chat", row.guildName]
        .filter(Boolean)
        .join(" · "),
      status: "active",
      pinned: false,
      createdAt: row.latestMessageAt || "",
      updatedAt: row.latestMessageAt || "",
      metadata: {
        provider: "discord",
        connector: "Discord",
        source: "desktop-local",
        threadId: row.id,
        threadKind: row.kind,
        chat: row.title,
        ...(row.accountId ? { accountId: row.accountId } : {}),
      },
    }

  const dmSectionOpen = () => isSearching() || dmPickerOpen() || !dmCollapsed()
  const serversSectionOpen = () => isSearching() || !serversCollapsed()

  const dmUnreadStats = createMemo(() => {
    let unreadCount = 0
    let mentionCount = 0
    for (const dm of directory().directMessages) {
      if (dm.hasUnread) unreadCount += 1
      mentionCount += dm.mentionCount ?? 0
    }
    return { unreadCount, mentionCount }
  })

  const serversUnreadStats = createMemo(() => {
    let unreadCount = 0
    let mentionCount = 0
    for (const server of directory().servers) {
      unreadCount += server.unreadCount
      mentionCount += server.mentionCount
    }
    return { unreadCount, mentionCount }
  })

  const visibleDirectMessages = createMemo(() => {
    const all = directory().directMessages
    const cap = isSearching() ? searchDmLimit() : dmLimit()
    const sliced = all.slice(0, cap)
    const active = localSelection()?.conversation
    if (
      active &&
      !active.guildId &&
      !sliced.some(
        (row) =>
          row.id === active.id &&
          (!active.accountId ||
            !row.accountId ||
            row.accountId === active.accountId)
      )
    ) {
      const activeMatch = all.find(
        (row) =>
          row.id === active.id &&
          (!active.accountId ||
            !row.accountId ||
            row.accountId === active.accountId)
      )
      if (activeMatch) return [...sliced, activeMatch]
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

  const serverKey = (server: DiscordServerGroup) =>
    server.accountId ? `${server.accountId}::${server.guildId}` : server.guildId

  const isServerActive = (server: DiscordServerGroup): boolean => {
    const active = localSelection()?.conversation
    return (
      active?.guildId === server.guildId &&
      (!server.accountId || active?.accountId === server.accountId)
    )
  }

  const isServerExpanded = (server: DiscordServerGroup): boolean => {
    if (isSearching()) return true
    const key = serverKey(server)
    if (expandedGuilds().has(`!${key}`)) return false
    if (expandedGuilds().has(key)) return true
    if (isServerActive(server)) return true
    return directory().servers.length <= 2
  }

  const toggleServer = (server: DiscordServerGroup) => {
    if (isSearching()) return
    const key = serverKey(server)
    const current = expandedGuilds()
    const next = new Set(current)
    const collapsedId = `!${key}`
    const currentlyExpanded =
      current.has(key) ||
      (!current.has(collapsedId) &&
        (isServerActive(server) || directory().servers.length <= 2))
    if (currentlyExpanded) {
      next.delete(key)
      next.add(collapsedId)
    } else {
      next.delete(collapsedId)
      next.add(key)
    }
    setExpandedGuilds(next)
    writeStringSetPref(DISCORD_EXPANDED_GUILDS_KEY, next)
  }

  const categoryStorageKey = (
    server: DiscordServerGroup,
    categoryId: string,
    categoryName: string
  ) => `${serverKey(server)}::${categoryId || categoryName.toLowerCase()}`

  const isCategoryCollapsed = (
    server: DiscordServerGroup,
    categoryId: string,
    categoryName: string
  ): boolean => {
    if (isSearching() || !categoryName) return false
    return collapsedCategories().has(
      categoryStorageKey(server, categoryId, categoryName)
    )
  }

  const toggleCategory = (
    server: DiscordServerGroup,
    categoryId: string,
    categoryName: string
  ) => {
    if (isSearching() || !categoryName) return
    const key = categoryStorageKey(server, categoryId, categoryName)
    const next = new Set(collapsedCategories())
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setCollapsedCategories(next)
    writeStringSetPref(DISCORD_COLLAPSED_CATEGORIES_KEY, next)
  }

  const isConversationSelected = (row: LocalConversation): boolean => {
    const active = localSelection()?.conversation
    return (
      active?.id === row.id &&
      (!row.accountId ||
        !active?.accountId ||
        active.accountId === row.accountId)
    )
  }

  let dmFriendsReqSeq = 0

  const loadFriendsForAccount = async (targetAccountId: string) => {
    if (!bridge()?.channelFriends) return
    const seq = ++dmFriendsReqSeq
    const isCurrent = () =>
      dmFriendsReqSeq === seq &&
      dmPickerOpen() &&
      dmAccountId() === targetAccountId
    setDmLoading(true)
    try {
      const list = hasMultipleLocalAccounts()
        ? await bridge().channelFriends?.("discord", targetAccountId)
        : await bridge().channelFriends?.("discord")
      if (isCurrent()) setDmFriends(Array.isArray(list) ? list : [])
    } catch (error) {
      if (isCurrent()) toast.error(localError(error))
    } finally {
      if (isCurrent()) setDmLoading(false)
    }
  }

  const openDmPicker = async () => {
    if (dmPickerOpen()) {
      setDmPickerOpen(false)
      return
    }
    setDmPickerOpen(true)
    setDmQuery("")
    setDmFriends([])
    if (hasMultipleLocalAccounts()) {
      const filter = effectiveFilter()
      const explicit =
        filter !== "all" && filter !== DISCORD_BOT_ACCOUNT_FILTER ? filter : ""
      setDmAccountId(explicit)
      if (explicit) await loadFriendsForAccount(explicit)
      return
    }
    const soleId =
      props.accounts[0]?.accountId || channels().discord?.status?.user?.id || ""
    setDmAccountId(soleId)
    await loadFriendsForAccount(soleId)
  }

  const filteredFriends = createMemo(() => {
    const q = dmQuery().trim().toLowerCase()
    if (!q) return dmFriends()
    return dmFriends().filter((f) =>
      `${f.displayName || ""} ${f.handle || ""}`.toLowerCase().includes(q)
    )
  })

  const startDm = async (friend: LocalParticipant) => {
    const accountId = hasMultipleLocalAccounts()
      ? dmAccountId()
      : dmAccountId() ||
        props.accounts[0]?.accountId ||
        channels().discord?.status?.user?.id ||
        ""
    if (!friend.id || !accountId || !bridge()?.channelOpenDm) return
    const selectionAtStart = localSelection()
    setDmBusyId(friend.id)
    try {
      const conv = await bridge().channelOpenDm!(
        "discord",
        friend.id,
        accountId
      )
      const scopedConv: LocalConversation = hasMultipleLocalAccounts()
        ? { ...conv, accountId: conv.accountId || accountId }
        : conv
      const selectionNow = localSelection()
      if (
        selectionNow?.service !== selectionAtStart?.service ||
        selectionNow?.conversation?.id !== selectionAtStart?.conversation?.id ||
        selectionNow?.conversation?.accountId !==
          selectionAtStart?.conversation?.accountId
      ) {
        void refreshChannel("discord")
        return
      }
      surfaces.openChatDirectory()
      openLocalConversation("discord", scopedConv)
      setDmPickerOpen(false)
      props.onNavigate?.()
    } catch (error) {
      toast.error(localError(error))
    } finally {
      setDmBusyId("")
    }
  }

  const isConnectedEmpty = () =>
    showingLocal() &&
    !props.loading &&
    !isSearching() &&
    !dmPickerOpen() &&
    directory().directMessages.length === 0 &&
    directory().servers.length === 0 &&
    (!showingBot() || (!props.botLoading && filteredBotSessions().length === 0))

  return (
    <div class="ditto-discord-directory" data-testid="discord-directory">
      <Show when={showAccountSwitcher()}>
        <div
          class="ditto-discord-account-switcher"
          role="group"
          aria-label="Filter Discord accounts"
        >
          <button
            type="button"
            class={[
              "ditto-discord-account-chip",
              { "is-active": effectiveFilter() === "all" },
            ]}
            aria-pressed={effectiveFilter() === "all" ? "true" : "false"}
            onClick={() => props.onSelectAccountFilter("all")}
          >
            All ({totalAccounts()})
          </button>
          <For each={props.accounts}>
            {(acct) => (
              <button
                type="button"
                class={[
                  "ditto-discord-account-chip",
                  {
                    "is-active": effectiveFilter() === acct.accountId,
                  },
                ]}
                aria-pressed={
                  effectiveFilter() === acct.accountId ? "true" : "false"
                }
                title={localAccountLabel(acct)}
                onClick={() => props.onSelectAccountFilter(acct.accountId)}
              >
                <Show when={acct.user?.avatarUrl}>
                  {(url) => (
                    <img
                      class="ditto-discord-chip-avatar"
                      src={url()}
                      alt=""
                      loading="lazy"
                    />
                  )}
                </Show>
                <span>{localAccountShortLabel(acct)}</span>
              </button>
            )}
          </For>
          <Show when={hasBotAccount()}>
            <button
              type="button"
              class={[
                "ditto-discord-account-chip",
                {
                  "is-active": effectiveFilter() === DISCORD_BOT_ACCOUNT_FILTER,
                },
              ]}
              data-testid="discord-account-chip-bot"
              aria-pressed={
                effectiveFilter() === DISCORD_BOT_ACCOUNT_FILTER
                  ? "true"
                  : "false"
              }
              title="Ditto Bot · Cloud bot (limited channel access)"
              onClick={() =>
                props.onSelectAccountFilter(DISCORD_BOT_ACCOUNT_FILTER)
              }
            >
              <span>Ditto Bot</span>
              <span class="ditto-discord-chip-tag">Bot</span>
            </button>
          </Show>
        </div>
      </Show>

      <Show when={showingLocal() && props.loading && props.rows.length === 0}>
        <DiscordSidebarSkeleton />
      </Show>
      <Show
        when={!isConnectedEmpty()}
        fallback={
          <div
            class="ditto-discord-empty"
            role="status"
            data-testid="discord-sidebar-empty"
          >
            <div class="ditto-discord-empty-icon" aria-hidden="true">
              <MessageCircle size={18} />
            </div>
            <p class="ditto-discord-empty-title">No servers or DMs yet</p>
            <p class="ditto-discord-empty-copy">
              Start a direct message or refresh to sync your Discord directory.
            </p>
            <div class="ditto-discord-empty-actions">
              <Show when={bridge()?.channelOpenDm}>
                <button
                  type="button"
                  class="ditto-discord-empty-btn ditto-discord-empty-btn--primary"
                  aria-label="Start a Discord direct message"
                  onClick={() => void openDmPicker()}
                >
                  <Plus size={13} aria-hidden="true" />
                  <span>New DM</span>
                </button>
              </Show>
              <Show when={props.onRefresh}>
                <button
                  type="button"
                  class="ditto-discord-empty-btn"
                  onClick={() => props.onRefresh?.()}
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  <span>Refresh</span>
                </button>
              </Show>
            </div>
          </div>
        }
      >
        <Show
          when={showingLocal() && !(props.loading && props.rows.length === 0)}
        >
          <section
            class="ditto-discord-section ditto-discord-section--dms"
            aria-label="Discord Direct Messages"
            data-testid="discord-dm-section"
          >
            <div class="ditto-discord-section-head">
              <button
                type="button"
                class="ditto-discord-section-toggle"
                data-testid="discord-dm-section-toggle"
                aria-expanded={dmSectionOpen() ? "true" : "false"}
                aria-controls={
                  dmSectionOpen() ? "ditto-discord-dm-body" : undefined
                }
                onClick={() => {
                  if (isSearching()) return
                  const next = dmSectionOpen()
                  if (dmPickerOpen()) setDmPickerOpen(false)
                  setDmCollapsed(next)
                  writeBooleanPref(DISCORD_DM_COLLAPSED_KEY, next)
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
                <span class="ditto-discord-section-title">Direct Messages</span>
                <Show when={directory().directMessages.length > 0}>
                  <span class="ditto-discord-section-count">
                    {directory().directMessages.length}
                  </span>
                </Show>
                <Show
                  when={!dmSectionOpen() && dmUnreadStats().mentionCount > 0}
                >
                  <span
                    class="ditto-discord-mention-badge"
                    aria-label={`${dmUnreadStats().mentionCount} unread DM mentions`}
                  >
                    {dmUnreadStats().mentionCount > 99
                      ? "99+"
                      : dmUnreadStats().mentionCount}
                  </span>
                </Show>
                <Show
                  when={
                    !dmSectionOpen() &&
                    dmUnreadStats().mentionCount === 0 &&
                    dmUnreadStats().unreadCount > 0
                  }
                >
                  <span
                    class="ditto-discord-unread-dot"
                    aria-label="Unread direct messages"
                  />
                </Show>
              </button>
              <Show when={bridge()?.channelOpenDm}>
                <button
                  type="button"
                  class={[
                    "ditto-discord-icon-action",
                    { "is-active": dmPickerOpen() },
                  ]}
                  onClick={() => void openDmPicker()}
                  aria-expanded={dmPickerOpen() ? "true" : "false"}
                  aria-label="Start a Discord direct message"
                  title={dmPickerOpen() ? "Close New DM" : "New DM"}
                >
                  <Show
                    when={dmPickerOpen()}
                    fallback={<Plus size={14} aria-hidden="true" />}
                  >
                    <X size={14} aria-hidden="true" />
                  </Show>
                </button>
              </Show>
            </div>

            <Show when={dmSectionOpen()}>
              <div
                id="ditto-discord-dm-body"
                class="ditto-discord-section-body"
              >
                <Show when={dmPickerOpen()}>
                  <div class="ditto-discord-dm-picker">
                    <Show when={hasMultipleLocalAccounts()}>
                      <label class="ditto-discord-dm-account-picker">
                        <span>From:</span>
                        <select
                          aria-label="Choose Discord account for new DM"
                          value={dmAccountId()}
                          onChange={(e) => {
                            const nextId = e.currentTarget.value
                            setDmAccountId(nextId)
                            setDmFriends([])
                            if (nextId) void loadFriendsForAccount(nextId)
                          }}
                        >
                          <option value="">Choose an account…</option>
                          <For each={props.accounts}>
                            {(acct) => (
                              <option value={acct.accountId}>
                                {localAccountLabel(acct)}
                              </option>
                            )}
                          </For>
                        </select>
                      </label>
                    </Show>
                    <Show
                      when={!hasMultipleLocalAccounts() || dmAccountId()}
                      fallback={
                        <p class="studio-sidebar-status">
                          Select which Discord account to message from.
                        </p>
                      }
                    >
                      <div class="ditto-discord-search ditto-discord-search--compact">
                        <Search
                          size={13}
                          class="ditto-discord-search-icon"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          class="ditto-discord-search-input"
                          placeholder="Find a Discord contact…"
                          aria-label="Find a Discord contact"
                          value={dmQuery()}
                          onInput={(e) => setDmQuery(e.currentTarget.value)}
                        />
                        <Show when={dmQuery().length > 0}>
                          <button
                            type="button"
                            class="ditto-discord-search-clear"
                            aria-label="Clear contact search"
                            onClick={() => setDmQuery("")}
                          >
                            <X size={12} aria-hidden="true" />
                          </button>
                        </Show>
                      </div>
                      <Show when={dmLoading()}>
                        <p class="studio-sidebar-status" role="status">
                          Loading contacts…
                        </p>
                      </Show>
                      <Show
                        when={!dmLoading() && filteredFriends().length === 0}
                      >
                        <p class="studio-sidebar-status">
                          No Discord contacts found. Open a server channel to
                          message its members.
                        </p>
                      </Show>
                      <div class="ditto-discord-dm-candidates">
                        <For each={filteredFriends().slice(0, 20)}>
                          {(friend) => (
                            <button
                              type="button"
                              class="ditto-discord-dm-candidate"
                              disabled={dmBusyId() === friend.id}
                              onClick={() => void startDm(friend)}
                            >
                              <Show
                                when={friend.avatarUrl}
                                fallback={
                                  <span class="ditto-discord-avatar-fallback">
                                    {serverInitials(
                                      friend.displayName || friend.handle || "?"
                                    )}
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
                              <span class="ditto-discord-dm-name">
                                <span>
                                  {friend.displayName || friend.handle}
                                </span>
                                <Show
                                  when={
                                    friend.handle &&
                                    friend.handle !== friend.displayName
                                  }
                                >
                                  <small>@{friend.handle}</small>
                                </Show>
                              </span>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                </Show>

                <Show
                  when={directory().directMessages.length > 0}
                  fallback={
                    <Show when={!isSearching() && !dmPickerOpen()}>
                      <p class="ditto-discord-section-empty">
                        No direct messages yet.
                      </p>
                    </Show>
                  }
                >
                  <div
                    class="ditto-discord-dm-list"
                    data-testid="discord-dm-list"
                  >
                    <For each={visibleDirectMessages()}>
                      {(row) => (
                        <LocalChatRow
                          session={sessionFor(row)}
                          conversation={row}
                          accountBadge={badgeFor(row.accountId)}
                          onNavigate={props.onNavigate}
                          compact
                        />
                      )}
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

          <Show when={directory().servers.length > 0}>
            <section
              class="ditto-discord-section ditto-discord-section--servers"
              aria-label="Discord Servers"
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
                      ? "ditto-discord-servers-body"
                      : undefined
                  }
                  onClick={() => {
                    if (isSearching()) return
                    const next = !serversCollapsed()
                    setServersCollapsed(next)
                    writeBooleanPref(DISCORD_SERVERS_COLLAPSED_KEY, next)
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
                  <span class="ditto-discord-section-title">Servers</span>
                  <span class="ditto-discord-section-count">
                    {directory().servers.length}
                  </span>
                  <Show
                    when={
                      !serversSectionOpen() &&
                      serversUnreadStats().mentionCount > 0
                    }
                  >
                    <span
                      class="ditto-discord-mention-badge"
                      aria-label={`${serversUnreadStats().mentionCount} unread server mentions`}
                    >
                      {serversUnreadStats().mentionCount > 99
                        ? "99+"
                        : serversUnreadStats().mentionCount}
                    </span>
                  </Show>
                  <Show
                    when={
                      !serversSectionOpen() &&
                      serversUnreadStats().mentionCount === 0 &&
                      serversUnreadStats().unreadCount > 0
                    }
                  >
                    <span
                      class="ditto-discord-unread-dot"
                      aria-label="Unread server channels"
                    />
                  </Show>
                </button>
              </div>

              <Show when={serversSectionOpen()}>
                <div
                  id="ditto-discord-servers-body"
                  class="ditto-discord-servers"
                >
                  <For each={visibleServers()}>
                    {(server, serverIndex) => {
                      const expanded = () => isServerExpanded(server)
                      const active = () => isServerActive(server)
                      const hasServerUnread = () =>
                        server.unreadCount > 0 || server.mentionCount > 0
                      const orderKey = () => canonicalServerOrderKey(server)
                      return (
                        <div
                          class={[
                            "ditto-discord-server",
                            {
                              "is-expanded": expanded(),
                              "is-active": active(),
                              "has-unread": hasServerUnread(),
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
                            if (!canReorderServers()) return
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
                              placement: computeServerDropPlacement(event),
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
                                : computeServerDropPlacement(event)
                            if (!draggedKey) return
                            event.preventDefault()
                            event.stopPropagation()
                            clearServerDragState()
                            if (
                              !canReorderServers() ||
                              draggedKey === orderKey()
                            ) {
                              return
                            }
                            const list = visibleServers()
                            const visibleKeys = list.map(
                              canonicalServerOrderKey
                            )
                            const fromIdx = visibleKeys.indexOf(draggedKey)
                            const targetIdx = serverIndex()
                            if (fromIdx < 0 || targetIdx < 0) return
                            let toIdx =
                              placement === "after" ? targetIdx + 1 : targetIdx
                            if (fromIdx < toIdx) toIdx -= 1
                            toIdx = Math.max(
                              0,
                              Math.min(visibleKeys.length - 1, toIdx)
                            )
                            if (toIdx !== fromIdx) {
                              serverOrder.reorderServer(
                                visibleKeys,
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
                                "has-unread": hasServerUnread(),
                              },
                            ]}
                            aria-expanded={expanded() ? "true" : "false"}
                            draggable={canReorderServers() ? "true" : "false"}
                            onDragStart={(event) => {
                              if (!canReorderServers()) return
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
                            onContextMenu={(event) =>
                              openServerContextMenu(
                                server,
                                serverIndex(),
                                event
                              )
                            }
                            onClick={() => toggleServer(server)}
                          >
                            <Show
                              when={server.guildAvatarUrl}
                              fallback={
                                <span
                                  class="ditto-discord-server-icon ditto-discord-server-initials"
                                  aria-hidden="true"
                                >
                                  {serverInitials(server.guildName)}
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
                            <Show when={server.mentionCount > 0}>
                              <span
                                class="ditto-discord-mention-badge"
                                aria-label={`${server.mentionCount} unread mentions`}
                              >
                                {server.mentionCount > 99
                                  ? "99+"
                                  : server.mentionCount}
                              </span>
                            </Show>
                            <Show
                              when={
                                server.unreadCount > 0 &&
                                server.mentionCount === 0
                              }
                            >
                              <span
                                class="ditto-discord-unread-dot"
                                aria-label="Unread channels"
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
                              <DiscordServerPinnedSection
                                server={server}
                                serverKey={serverKey(server)}
                                onReorder={(channelId, toIndex) =>
                                  pinnedChannels.reorderPinnedChannel(
                                    server.guildId,
                                    channelId,
                                    toIndex,
                                    {
                                      accountId: pinAccountFor(
                                        server.accountId
                                      ),
                                      allowUnscopedFallback:
                                        allowUnscopedPinFallback(),
                                      visibleChannelIds:
                                        server.pinnedChannels.map(
                                          (n) => n.channel.id
                                        ),
                                    }
                                  )
                                }
                                renderChannelNode={(node) => (
                                  <>
                                    <LocalChatRow
                                      session={sessionFor(node.channel)}
                                      conversation={node.channel}
                                      onNavigate={props.onNavigate}
                                      compact
                                      pinned
                                      onContextMenu={(event) =>
                                        openChannelContextMenu(
                                          server,
                                          node.channel,
                                          event
                                        )
                                      }
                                      onOpenMenu={(anchor) =>
                                        openChannelContextMenu(
                                          server,
                                          node.channel,
                                          anchor
                                        )
                                      }
                                      onUnpin={() => {
                                        pinnedChannels.unpinChannel(
                                          node.channel.guildId ||
                                            server.guildId,
                                          node.channel.id,
                                          pinAccountFor(
                                            node.channel.accountId ||
                                              server.accountId
                                          ),
                                          allowUnscopedPinFallback()
                                        )
                                        toast.success(
                                          `Unpinned #${node.channel.title || "channel"}`
                                        )
                                      }}
                                    />
                                    <Show when={node.threads.length > 0}>
                                      <div class="ditto-discord-thread-children">
                                        <For each={node.threads}>
                                          {(thread) => (
                                            <LocalChatRow
                                              session={sessionFor(thread)}
                                              conversation={thread}
                                              onNavigate={props.onNavigate}
                                              compact
                                              onContextMenu={(event) =>
                                                openChannelContextMenu(
                                                  server,
                                                  thread,
                                                  event
                                                )
                                              }
                                              onOpenMenu={(anchor) =>
                                                openChannelContextMenu(
                                                  server,
                                                  thread,
                                                  anchor
                                                )
                                              }
                                            />
                                          )}
                                        </For>
                                      </div>
                                    </Show>
                                  </>
                                )}
                              />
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
                                    // Mirror Discord desktop: collapsed categories keep unread or selected channels visible.
                                    return category.channels.filter(
                                      (node) =>
                                        node.channel.hasUnread ||
                                        (node.channel.mentionCount ?? 0) > 0 ||
                                        isConversationSelected(node.channel) ||
                                        node.threads.some(
                                          (th) =>
                                            th.hasUnread ||
                                            (th.mentionCount ?? 0) > 0 ||
                                            isConversationSelected(th)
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
                                        {(node) => (
                                          <>
                                            <LocalChatRow
                                              session={sessionFor(node.channel)}
                                              conversation={node.channel}
                                              onNavigate={props.onNavigate}
                                              compact
                                              onContextMenu={(event) =>
                                                openChannelContextMenu(
                                                  server,
                                                  node.channel,
                                                  event
                                                )
                                              }
                                              onOpenMenu={(anchor) =>
                                                openChannelContextMenu(
                                                  server,
                                                  node.channel,
                                                  anchor
                                                )
                                              }
                                            />
                                            <Show
                                              when={node.threads.length > 0}
                                            >
                                              <div class="ditto-discord-thread-children">
                                                <For each={node.threads}>
                                                  {(thread) => (
                                                    <LocalChatRow
                                                      session={sessionFor(
                                                        thread
                                                      )}
                                                      conversation={thread}
                                                      onNavigate={
                                                        props.onNavigate
                                                      }
                                                      compact
                                                      onContextMenu={(event) =>
                                                        openChannelContextMenu(
                                                          server,
                                                          thread,
                                                          event
                                                        )
                                                      }
                                                      onOpenMenu={(anchor) =>
                                                        openChannelContextMenu(
                                                          server,
                                                          thread,
                                                          anchor
                                                        )
                                                      }
                                                    />
                                                  )}
                                                </For>
                                              </div>
                                            </Show>
                                          </>
                                        )}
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
        </Show>

        <Show when={showingBot()}>
          <section
            class="ditto-discord-section ditto-discord-section--bot"
            data-testid="discord-bot-section"
            aria-label="Ditto Bot chats"
          >
            <div class="ditto-discord-section-head">
              <div class="ditto-discord-section-static-head">
                <span class="ditto-discord-section-title">Ditto Bot</span>
                <Show when={filteredBotSessions().length > 0}>
                  <span class="ditto-discord-section-count">
                    {filteredBotSessions().length}
                  </span>
                </Show>
              </div>
              <span class="ditto-discord-bot-badge">Bot</span>
            </div>
            <Show when={showingBotOnly() || !props.localConnected}>
              <p class="ditto-discord-bot-subtitle">
                Cloud bot · limited channel access
              </p>
            </Show>
            <Show when={props.botLoading && filteredBotSessions().length === 0}>
              <p class="studio-sidebar-status" role="status">
                Loading Ditto Bot chats…
              </p>
            </Show>
            <Show
              when={
                !props.botLoading &&
                filteredBotSessions().length === 0 &&
                !isSearching()
              }
            >
              <p class="studio-sidebar-status" role="status">
                No Ditto Bot chats yet.
              </p>
            </Show>
            <Show when={filteredBotSessions().length > 0}>
              <div class="ditto-discord-bot-list">
                <For each={filteredBotSessions()}>
                  {(session) => {
                    const isSelected = () =>
                      !localSelection() &&
                      props.activeBotThreadId === session.id
                    return (
                      <div
                        class={[
                          "studio-recent-row",
                          "ditto-discord-row",
                          { "is-selected": isSelected() },
                        ]}
                      >
                        <button
                          type="button"
                          class="studio-recent ditto-discord-row-btn"
                          data-chat-thread-id={session.id}
                          aria-current={isSelected() ? "page" : undefined}
                          aria-label={`${session.title || "Untitled chat"}, Ditto Bot`}
                          onClick={() => {
                            clearLocalSelection()
                            props.onOpenBotSession?.(session)
                          }}
                        >
                          <ConnectorLogo provider="discord" size={16} />
                          <span class="ditto-discord-row-title">
                            {session.title || "Untitled chat"}
                          </span>
                          <Show when={effectiveFilter() === "all"}>
                            <span class="ditto-discord-bot-badge">Bot</span>
                          </Show>
                        </button>
                      </div>
                    )
                  }}
                </For>
                <Show when={props.botHasMore && props.onLoadMoreBotSessions}>
                  <div class="ditto-discord-list-footer">
                    <button
                      type="button"
                      class="ditto-discord-more-btn"
                      disabled={props.botLoadingMore}
                      onClick={() => props.onLoadMoreBotSessions?.()}
                    >
                      {props.botLoadingMore
                        ? "Loading more…"
                        : "Show more Ditto Bot chats"}
                    </button>
                  </div>
                </Show>
              </div>
            </Show>
          </section>
        </Show>

        <Show
          when={
            isSearching() &&
            (!showingLocal() || directory().totalCount === 0) &&
            (!showingBot() || filteredBotSessions().length === 0)
          }
        >
          <div
            class="ditto-discord-empty ditto-discord-empty--compact"
            role="status"
          >
            <p class="ditto-discord-empty-copy">
              No Discord channels or DMs match "{props.search.trim()}".
            </p>
            <Show when={props.onClearSearch}>
              <button
                type="button"
                class="ditto-discord-empty-btn"
                onClick={() => props.onClearSearch?.()}
              >
                Clear search
              </button>
            </Show>
          </div>
        </Show>
      </Show>
    </div>
  )
}

export function LocalChatRows(props: {
  provider?: string
  search?: string
  onSearchChange?: (value: string) => void
  onNavigate?: () => void
  showSetup?: boolean
  showConversations?: boolean
  botSessions?: Session[]
  hasCloudBot?: boolean
  botLoading?: boolean
  botHasMore?: boolean
  botLoadingMore?: boolean
  onLoadMoreBotSessions?: () => void
  activeBotThreadId?: string | null
  onOpenBotSession?: (session: Session) => void
}) {
  const surfaces = useSurfaceCoordinator()
  const multiAccountFlag = useMultiAccountChatEnabled()
  onSettled(() => {
    initializeLocalChannels()
  })
  createEffect(multiAccountFlag, (enabled) => {
    void bridge()
      ?.channelSetMultiAccount?.(enabled)
      ?.catch?.(() => {})
  })
  const service = () => localServices.find((row) => row === props.provider)
  const state = () => (service() ? channels()[service()!] : undefined)
  const connectedAccounts = createMemo(() =>
    connectedLocalAccounts(state()?.status)
  )
  const hasCloudBot = () =>
    service() === "discord" &&
    Boolean(props.hasCloudBot || (props.botSessions?.length ?? 0) > 0)
  const [limit, setLimit] = createSignal(100)
  const [localSearch, setLocalSearch] = createSignal("")
  const [showArchived, setShowArchived] = createSignal(false)
  const effectiveSearch = () =>
    props.search !== undefined ? props.search : localSearch()
  const updateSearch = (value: string) => {
    if (props.onSearchChange) props.onSearchChange(value)
    else setLocalSearch(value)
  }
  const localRows = () =>
    service() === "googlemessages" && state()?.status?.connected === false
      ? []
      : (state()?.rows ?? [])
  const rows = createMemo(() => {
    const source = localRows()
    const needle = effectiveSearch().toLowerCase()
    if (!needle) return source
    return source.filter((row) =>
      `${row.title} ${row.guildName || ""}`.toLowerCase().includes(needle)
    )
  })
  const activeRows = createMemo(() =>
    service() === "googlemessages"
      ? rows().filter((row) => row.archived !== true)
      : rows()
  )
  const archivedRows = createMemo(() =>
    service() === "googlemessages"
      ? rows().filter((row) => row.archived === true)
      : []
  )
  const isWaitingForInitialLocalRows = () =>
    state()?.status?.connected !== false &&
    Boolean(state()?.loading) &&
    (state()?.rows?.length ?? 0) === 0
  const cloudGoogleMessages = createMemo(() => {
    if (service() !== "googlemessages") return []
    if (isWaitingForInitialLocalRows()) return []
    const needle = effectiveSearch().trim().toLowerCase()
    const localIds = new Set(localRows().map((r) => r.id))
    return (props.botSessions ?? []).filter((session) => {
      const tid = String(session.metadata?.threadId || "").trim()
      if (tid && localIds.has(tid)) return false
      if (!needle) return true
      return (session.title || "").toLowerCase().includes(needle)
    })
  })
  const localSessionById = createMemo(
    () => new Map(localSessions().map((session) => [session.id, session]))
  )
  type MainConversationItem =
    | { kind: "local"; row: LocalConversation; sortTs: number }
    | { kind: "cloud"; session: Session; sortTs: number }
  const localItemCache = new WeakMap<
    LocalConversation,
    Extract<MainConversationItem, { kind: "local" }>
  >()
  const cloudItemCache = new WeakMap<
    Session,
    Extract<MainConversationItem, { kind: "cloud" }>
  >()
  const mainConversationItems = createMemo<MainConversationItem[]>(() => {
    const localItems: MainConversationItem[] = activeRows().map((row) => {
      const sortTs = parseLocalTimestampMs(row.latestMessageAt)
      let item = localItemCache.get(row)
      if (!item) {
        item = { kind: "local", row, sortTs }
        localItemCache.set(row, item)
      } else {
        item.sortTs = sortTs
      }
      return item
    })
    if (service() !== "googlemessages") return localItems
    const cloudItems: MainConversationItem[] = cloudGoogleMessages().map(
      (session) => {
        const sortTs = parseLocalTimestampMs(
          session.lastActivityAt || session.updatedAt || session.createdAt
        )
        let item = cloudItemCache.get(session)
        if (!item) {
          item = { kind: "cloud", session, sortTs }
          cloudItemCache.set(session, item)
        } else {
          item.sortTs = sortTs
        }
        return item
      }
    )
    if (cloudItems.length === 0) return localItems
    return [...localItems, ...cloudItems].sort((a, b) => b.sortTs - a.sortTs)
  })
  const hasMoreLocalMainItems = () => mainConversationItems().length > limit()
  const hasMoreCloudMainItems = () =>
    service() === "googlemessages" &&
    !isWaitingForInitialLocalRows() &&
    Boolean(props.botHasMore && props.onLoadMoreBotSessions)
  const hasMoreMainItems = () =>
    hasMoreLocalMainItems() || hasMoreCloudMainItems()
  const handleShowMoreChats = () => {
    if (hasMoreLocalMainItems()) {
      const nextLimit = limit() + 100
      setLimit(nextLimit)
      if (
        hasMoreCloudMainItems() &&
        !props.botLoadingMore &&
        nextLimit >= mainConversationItems().length
      ) {
        props.onLoadMoreBotSessions?.()
      }
      return
    }
    if (hasMoreCloudMainItems() && !props.botLoadingMore) {
      props.onLoadMoreBotSessions?.()
    }
  }
  // Keep search mounted even if the current filter matches no cloud rows.
  const hasCloudMessages = () =>
    service() === "googlemessages" && Boolean(props.botSessions?.length)
  const messagesOffline = () =>
    service() === "googlemessages" &&
    state()?.status?.connected === false &&
    !hasCloudMessages()
  const isUnifiedHeaderService = () =>
    service() === "discord" || service() === "googlemessages"
  const open = (conversation?: LocalConversation) => {
    const provider = service()
    if (!provider) return
    setPendingMessagingRoute(null)
    surfaces.openChatDirectory()
    setLocalSelection({ service: provider, conversation })
    props.onNavigate?.()
  }
  const openAddDiscordAccount = () => {
    surfaces.openChatDirectory()
    requestAddLocalAccount("discord")
    props.onNavigate?.()
  }
  const connectionLabel = () => {
    if (!state()?.status?.connected) {
      if (state()?.status?.reconnectRequired && service()) {
        return `Reconnect ${localServiceName(service()!)}`
      }
      if (service() === "discord") return "Connect your Discord account"
      if (service() === "googlemessages") return "Connect Google Messages"
      return "Connect on this Mac"
    }
    const totalCount = connectedAccounts().length + (hasCloudBot() ? 1 : 0)
    if (totalCount > 1) {
      return `${totalCount} accounts connected`
    }
    const single = connectedAccounts()[0]?.user ?? state()?.status?.user
    if (
      service() === "discord" &&
      multiAccountFlag() &&
      connectedAccounts().length === 1
    ) {
      return single?.displayName
        ? `${single.displayName} · 1 account`
        : "1 account connected"
    }
    return single?.displayName
      ? `${single.displayName} · Connected`
      : service() === "googlemessages"
        ? "Connected locally"
        : "Connected on this Mac"
  }
  return (
    <Show when={service()}>
      <Show when={props.showSetup !== false}>
        <Show
          when={isUnifiedHeaderService()}
          fallback={
            <div class="ditto-local-setup-bar">
              <button
                type="button"
                class="studio-recent ditto-local-connection"
                onClick={() => open()}
                aria-label={`Manage ${localServiceName(service()!)} on this Mac`}
              >
                <span>{connectionLabel()}</span>
                <span class="ditto-local-badge">Local</span>
              </button>
              <Show when={state()?.status?.connected}>
                <button
                  type="button"
                  class="ditto-discord-mini-btn"
                  disabled={state()?.loading}
                  onClick={() => void refreshChannel(service()!)}
                  aria-label={`Refresh ${localServiceName(service()!)}`}
                  title="Refresh chats"
                >
                  <RefreshCw size={13} aria-hidden="true" />
                </button>
              </Show>
            </div>
          }
        >
          <div
            class="ditto-discord-header"
            data-testid={`${service()}-sidebar-header`}
          >
            <button
              type="button"
              class="ditto-discord-account-trigger"
              onClick={() => open()}
              aria-label={
                service() === "googlemessages"
                  ? "Manage Google Messages account"
                  : "Manage Discord accounts"
              }
              title={connectionLabel()}
            >
              <span
                class={[
                  "ditto-discord-status-dot",
                  { "is-connected": Boolean(state()?.status?.connected) },
                ]}
                aria-hidden="true"
              />
              <span class="ditto-discord-account-label">
                {connectionLabel()}
              </span>
              <Settings2
                size={13}
                class="ditto-discord-account-manage-icon"
                aria-hidden="true"
              />
            </button>
            <Show when={state()?.status?.connected}>
              <div class="ditto-discord-header-actions">
                <Show when={service() === "discord" && multiAccountFlag()}>
                  <button
                    type="button"
                    class="ditto-discord-header-btn ditto-discord-header-btn--add"
                    data-testid="sidebar-add-discord-account"
                    aria-label={
                      connectedAccounts().length > 1
                        ? "Add Discord account"
                        : "Add another Discord account"
                    }
                    title={
                      connectedAccounts().length > 1
                        ? "Add Discord account"
                        : "Add another Discord account"
                    }
                    onClick={openAddDiscordAccount}
                  >
                    <Plus size={13} aria-hidden="true" />
                    <span>
                      Add
                      <span class="sr-only">
                        {connectedAccounts().length > 1
                          ? " Discord account"
                          : " another Discord account"}
                      </span>
                    </span>
                  </button>
                </Show>
                <button
                  type="button"
                  class="ditto-discord-header-btn ditto-discord-header-btn--icon"
                  disabled={state()?.loading}
                  onClick={() => void refreshChannel(service()!)}
                  aria-label={`Refresh ${localServiceName(service()!)}`}
                  title={
                    service() === "googlemessages"
                      ? "Refresh Google Messages"
                      : "Refresh servers and chats"
                  }
                >
                  <RefreshCw
                    size={13}
                    class={state()?.loading ? "is-spinning" : undefined}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </Show>
          </div>
        </Show>
      </Show>
      <Show
        when={
          isUnifiedHeaderService() &&
          !messagesOffline() &&
          props.showConversations !== false &&
          (props.search === undefined || props.onSearchChange !== undefined) &&
          (state()?.status?.connected ||
            (state()?.rows?.length ?? 0) > 0 ||
            hasCloudBot() ||
            hasCloudMessages())
        }
      >
        <div class="ditto-discord-search">
          <Search
            size={14}
            class="ditto-discord-search-icon"
            aria-hidden="true"
          />
          <input
            type="search"
            class="ditto-discord-search-input"
            placeholder={
              service() === "googlemessages"
                ? "Search chats"
                : state()?.status?.connected
                  ? "Search servers, channels, and DMs…"
                  : "Search Discord chats…"
            }
            aria-label={
              service() === "googlemessages"
                ? "Search Google Messages chats"
                : state()?.status?.connected
                  ? "Search Discord servers, channels, and DMs"
                  : "Search Discord chats"
            }
            value={effectiveSearch()}
            onInput={(e) => updateSearch(e.currentTarget.value)}
          />
          <Show when={effectiveSearch().length > 0}>
            <button
              type="button"
              class="ditto-discord-search-clear"
              aria-label={`Clear ${localServiceName(service()!)} search`}
              onClick={() => updateSearch("")}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </Show>
        </div>
      </Show>
      <Show when={state()?.loading && !(state()?.rows?.length ?? 0)}>
        <Show
          when={service() === "discord"}
          fallback={
            <p class="studio-sidebar-status" role="status">
              Checking local chats…
            </p>
          }
        >
          <Show when={!state()?.status?.connected && !hasCloudBot()}>
            <DiscordSidebarSkeleton />
          </Show>
        </Show>
      </Show>
      <Show
        when={
          service() === "googlemessages" &&
          !state()?.loading &&
          props.botLoading &&
          mainConversationItems().length === 0 &&
          archivedRows().length === 0
        }
      >
        <p class="studio-sidebar-status" role="status">
          Loading chats…
        </p>
      </Show>
      <Show when={state()?.error}>
        <Show
          when={service() === "discord"}
          fallback={
            <p class="studio-sidebar-status" role="status">
              {state()?.error}
            </p>
          }
        >
          <div class="ditto-discord-error" role="status">
            <span class="ditto-discord-error-copy">{state()?.error}</span>
            <button
              type="button"
              class="ditto-discord-mini-btn"
              onClick={() => void refreshChannel("discord")}
            >
              Retry
            </button>
          </div>
        </Show>
      </Show>
      <Show
        when={
          service() === "discord" &&
          props.showSetup !== false &&
          !state()?.status?.connected &&
          !state()?.loading &&
          !state()?.error &&
          !hasCloudBot() &&
          (state()?.rows?.length ?? 0) === 0
        }
      >
        <div
          class="ditto-discord-empty ditto-discord-empty--compact"
          data-testid="discord-sidebar-disconnected"
          data-reconnect-required={
            state()?.status?.reconnectRequired ? "true" : undefined
          }
        >
          <p class="ditto-discord-empty-copy">
            {state()?.status?.reconnectRequired
              ? state()?.status?.detail ||
                "Your Discord session is no longer valid. Reconnect Discord to resume syncing."
              : "Connect Discord to browse your servers, channels, and direct messages here."}
          </p>
          <button
            type="button"
            class="ditto-discord-empty-btn ditto-discord-empty-btn--primary"
            onClick={() => open()}
          >
            {state()?.status?.reconnectRequired
              ? "Reconnect Discord"
              : "Connect Discord"}
          </button>
        </div>
      </Show>
      <Show when={props.showConversations !== false}>
        <Show
          when={
            service() === "discord" &&
            (Boolean(state()?.status?.connected) ||
              (state()?.rows?.length ?? 0) > 0 ||
              hasCloudBot())
          }
          fallback={
            <>
              <Show
                when={
                  service() === "googlemessages" &&
                  props.showSetup !== false &&
                  !state()?.status?.connected &&
                  !state()?.loading &&
                  !props.botLoading &&
                  !state()?.error &&
                  activeRows().length === 0 &&
                  archivedRows().length === 0 &&
                  !hasCloudMessages()
                }
              >
                <div
                  class="ditto-discord-empty ditto-discord-empty--compact"
                  data-testid="googlemessages-sidebar-disconnected"
                  data-reconnect-required={
                    state()?.status?.reconnectRequired ? "true" : undefined
                  }
                >
                  <p class="ditto-discord-empty-copy">
                    {state()?.status?.reconnectRequired
                      ? state()?.status?.detail ||
                        "Your Google Messages session is no longer valid. Reconnect Google Messages to resume syncing."
                      : "Connect Google Messages to read and reply to your SMS and RCS chats here."}
                  </p>
                  <button
                    type="button"
                    class="ditto-discord-empty-btn ditto-discord-empty-btn--primary"
                    onClick={() => open()}
                  >
                    {state()?.status?.reconnectRequired
                      ? "Reconnect Google Messages"
                      : "Connect Google Messages"}
                  </button>
                </div>
              </Show>
              <Show when={!messagesOffline()}>
                <For each={mainConversationItems().slice(0, limit())}>
                  {(item) =>
                    item.kind === "local" ? (
                      <Show
                        when={localSessionById().get(
                          localSessionID(
                            service()!,
                            item.row.id,
                            item.row.accountId
                          )
                        )}
                      >
                        {(session) => (
                          <LocalChatRow
                            session={session()}
                            conversation={item.row}
                            compact={service() === "googlemessages"}
                            showTimestamp={service() === "googlemessages"}
                            onNavigate={props.onNavigate}
                          />
                        )}
                      </Show>
                    ) : (
                      <div
                        class={[
                          "studio-recent-row ditto-discord-row ditto-discord-row--dm",
                          {
                            "is-selected":
                              props.activeBotThreadId === item.session.id &&
                              !localSelection()?.conversation,
                          },
                        ]}
                      >
                        <button
                          type="button"
                          class="studio-recent ditto-discord-row-btn"
                          data-chat-thread-id={item.session.id}
                          aria-current={
                            props.activeBotThreadId === item.session.id &&
                            !localSelection()?.conversation
                              ? "page"
                              : undefined
                          }
                          onClick={() => props.onOpenBotSession?.(item.session)}
                        >
                          <ConnectorLogo provider="googlemessages" size={17} />
                          <span class="ditto-discord-row-title">
                            {item.session.title || "Google Messages chat"}
                          </span>
                          <Show
                            when={formatLocalRelativeTime(
                              item.session.lastActivityAt ||
                                item.session.updatedAt
                            )}
                          >
                            {(label) => (
                              <span class="ditto-discord-bot-time">
                                {label()}
                              </span>
                            )}
                          </Show>
                        </button>
                      </div>
                    )
                  }
                </For>
                <Show when={hasMoreMainItems()}>
                  <button
                    type="button"
                    class="studio-sidebar-retry"
                    disabled={
                      !hasMoreLocalMainItems() && Boolean(props.botLoadingMore)
                    }
                    onClick={handleShowMoreChats}
                  >
                    {!hasMoreLocalMainItems() && props.botLoadingMore
                      ? "Loading more…"
                      : "Show more chats"}
                  </button>
                </Show>
                <Show when={archivedRows().length > 0}>
                  <div class="ditto-discord-section">
                    <button
                      type="button"
                      class="ditto-discord-section-head"
                      aria-expanded={
                        showArchived() || effectiveSearch().trim().length > 0
                          ? "true"
                          : "false"
                      }
                      onClick={() => setShowArchived((v) => !v)}
                    >
                      <Show
                        when={
                          showArchived() || effectiveSearch().trim().length > 0
                        }
                        fallback={<ChevronRight size={13} aria-hidden="true" />}
                      >
                        <ChevronDown size={13} aria-hidden="true" />
                      </Show>
                      <span>Archived ({archivedRows().length})</span>
                    </button>
                    <Show
                      when={
                        showArchived() || effectiveSearch().trim().length > 0
                      }
                    >
                      <For each={archivedRows().slice(0, 100)}>
                        {(row) => (
                          <Show
                            when={localSessionById().get(
                              localSessionID(service()!, row.id, row.accountId)
                            )}
                          >
                            {(session) => (
                              <LocalChatRow
                                session={session()}
                                conversation={row}
                                compact
                                showTimestamp
                                onNavigate={props.onNavigate}
                              />
                            )}
                          </Show>
                        )}
                      </For>
                    </Show>
                  </div>
                </Show>
              </Show>
            </>
          }
        >
          <DiscordOrganizedDirectory
            rows={state()?.rows ?? []}
            accounts={connectedAccounts()}
            localConnected={Boolean(state()?.status?.connected)}
            loading={Boolean(state()?.loading)}
            activeAccountFilter={discordAccountFilter()}
            onSelectAccountFilter={setDiscordAccountFilter}
            search={effectiveSearch()}
            onClearSearch={
              props.search === undefined || props.onSearchChange !== undefined
                ? () => updateSearch("")
                : undefined
            }
            onRefresh={() => void refreshChannel("discord")}
            onNavigate={props.onNavigate}
            botSessions={props.botSessions}
            hasCloudBot={hasCloudBot()}
            botLoading={props.botLoading}
            botHasMore={props.botHasMore}
            botLoadingMore={props.botLoadingMore}
            onLoadMoreBotSessions={props.onLoadMoreBotSessions}
            activeBotThreadId={props.activeBotThreadId}
            onOpenBotSession={props.onOpenBotSession}
          />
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
  return (
    <Show when={Boolean(localSelection())}>
      <LocalChatSurfaceInner surface={props.surface} />
    </Show>
  )
}

function LocalChatSurfaceInner(props: {
  surface: typeof ConnectorChatSurfaceComponent
}) {
  const ConnectorChatSurface = props.surface
  const selection = () => localSelection() ?? { service: "discord" as const }
  const service = createMemo(() => selection().service)
  const state = () => channels()[service()]
  const surfaces = useSurfaceCoordinator()
  const multiAccountFlag = useMultiAccountChatEnabled()
  const cloudDiscordBot = useCloudDiscordBot(() => service() === "discord")
  const pinnedChannels = useDiscordPinnedChannels()
  type MultiAccountRuntimeState =
    | "disabled"
    | "checking"
    | "ready"
    | "needs-update"
  const [runtimeMultiAccountState, setRuntimeMultiAccountState] =
    createSignal<MultiAccountRuntimeState>(
      untrack(multiAccountFlag)
        ? typeof bridge()?.channelSetMultiAccount === "function"
          ? "checking"
          : "needs-update"
        : "disabled"
    )
  let runtimeSyncGen = 0
  onCleanup(() => {
    ++runtimeSyncGen
  })
  createEffect(multiAccountFlag, (enabled) => {
    const gen = ++runtimeSyncGen
    if (!enabled) {
      setRuntimeMultiAccountState("disabled")
      void bridge()
        ?.channelSetMultiAccount?.(false)
        ?.catch?.(() => {})
      return
    }
    const setMulti = bridge()?.channelSetMultiAccount
    if (typeof setMulti !== "function") {
      setRuntimeMultiAccountState("needs-update")
      return
    }
    setRuntimeMultiAccountState("checking")
    void Promise.resolve(setMulti(true)).then(
      (res) => {
        if (gen !== runtimeSyncGen) return
        setRuntimeMultiAccountState(
          res?.multiAccountEnabled !== false ? "ready" : "needs-update"
        )
      },
      () => {
        if (gen !== runtimeSyncGen) return
        setRuntimeMultiAccountState("needs-update")
      }
    )
  })
  const connectedAccounts = createMemo(() =>
    connectedLocalAccounts(state()?.status)
  )
  const activeConvAccountId = () =>
    resolveConversationAccountId(service(), selection().conversation)
  const activeConvAccount = createMemo(() => {
    const id = activeConvAccountId()
    return id
      ? connectedAccounts().find((acct) => acct.accountId === id)
      : undefined
  })
  const canAddDiscordAccount = () =>
    service() === "discord" &&
    multiAccountFlag() &&
    runtimeMultiAccountState() === "ready" &&
    state()?.status?.configured !== false
  const discordRuntimeNeedsUpdate = () =>
    service() === "discord" &&
    multiAccountFlag() &&
    runtimeMultiAccountState() === "needs-update" &&
    state()?.status?.configured !== false
  const [busy, setBusy] = createSignal(false)
  const [webPairing, setWebPairing] = createSignal(false)
  const [addingAccount, setAddingAccount] = createSignal(false)
  const [error, setError] = createSignal("")
  const [showAlternatives, setShowAlternatives] = createSignal(false)
  const [packetBusy, setPacketBusy] = createSignal(false)
  const [qr, setQR] = createSignal("")
  const [pairingEmoji, setPairingEmoji] = createSignal("")
  const [qrRateLimitWarning, setQRRateLimitWarning] = createSignal("")
  const [activePanel, setActivePanel] = createSignal<
    null | "pins" | "members" | "threads"
  >(null)
  const [pins, setPins] = createSignal<LocalMessage[]>([])
  const [pinsLoading, setPinsLoading] = createSignal(false)
  const [pinsError, setPinsError] = createSignal("")
  const [members, setMembers] = createSignal<LocalParticipant[]>([])
  const [membersLoading, setMembersLoading] = createSignal(false)
  const [memberQuery, setMemberQuery] = createSignal("")
  const [threadDraftOpen, setThreadDraftOpen] = createSignal(false)
  const [threadName, setThreadName] = createSignal("")
  const [threadSourceMsgId, setThreadSourceMsgId] = createSignal("")
  const [threadBusy, setThreadBusy] = createSignal(false)
  let loginTimer: ReturnType<typeof setTimeout> | undefined
  let qrExpiryTimer: ReturnType<typeof setTimeout> | undefined
  let memberSearchTimer: ReturnType<typeof setTimeout> | undefined
  let loginGeneration = 0
  const applyPairingVisuals = (
    qrDataUrl?: string,
    emoji?: string,
    qrExpiresAt?: string
  ) => {
    clearTimeout(qrExpiryTimer)
    const expiresMs = qrExpiresAt ? Date.parse(qrExpiresAt) : Number.NaN
    if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) {
      setQR("")
      setPairingEmoji("")
      return
    }
    setQR(qrDataUrl || "")
    setPairingEmoji(emoji || "")
    if (Number.isFinite(expiresMs) && (qrDataUrl || emoji)) {
      qrExpiryTimer = setTimeout(
        () => {
          setQR("")
          setPairingEmoji("")
        },
        Math.max(0, expiresMs - Date.now())
      )
    }
  }
  onCleanup(() => {
    ++loginGeneration
    clearTimeout(loginTimer)
    clearTimeout(qrExpiryTimer)
    clearTimeout(memberSearchTimer)
  })

  // Clear lingering pairing visuals (emoji challenge / QR / Cancel sign-in)
  // the instant the channel reports connected instead of waiting for pollLogin's
  // next tick or initial catalog sync to return. Only fires when a pairing
  // visual is actually active so in-flight disconnect() busy state is untouched.
  createEffect(
    () => ({
      connected: Boolean(state()?.status?.connected),
      loginPending: Boolean(state()?.status?.loginPending),
      adding: addingAccount(),
      hasPairingVisual: Boolean(pairingEmoji() || qr()),
    }),
    ({ connected, loginPending, adding, hasPairingVisual }) => {
      if (!connected || loginPending || adding || !hasPairingVisual) return
      ++loginGeneration
      clearTimeout(loginTimer)
      clearTimeout(qrExpiryTimer)
      setBusy(false)
      setQR("")
      setPairingEmoji("")
      setQRRateLimitWarning("")
    }
  )

  // Google's window hides itself once the chats load, so say that it worked.
  let announceWebPairing = false
  const pollLogin = async (
    provider: LocalService,
    generation: number,
    deadline: number,
    isAddAccount = false,
    previousAccountIds: ReadonlySet<string> = new Set()
  ) => {
    await refreshChannel(provider)
    if (generation !== loginGeneration) return
    const channel = channels()[provider]
    const status = channel?.status
    const connected = connectedLocalAccounts(status)
    const completed = isAddAccount
      ? connected.some((acct) => !previousAccountIds.has(acct.accountId))
      : Boolean(status?.connected)
    if (completed) {
      if (announceWebPairing) {
        announceWebPairing = false
        toast.success(
          "Google Messages is connected. Ditto keeps its window running in the background."
        )
      }
      clearTimeout(qrExpiryTimer)
      setBusy(false)
      setAddingAccount(false)
      setQR("")
      setPairingEmoji("")
      setQRRateLimitWarning("")
      return
    }
    const statusError = channel?.statusError
    if (statusError) {
      clearTimeout(qrExpiryTimer)
      setBusy(false)
      setAddingAccount(false)
      setQR("")
      setPairingEmoji("")
      setQRRateLimitWarning("")
      const friendlyStatusError = formatLocalStatusDetail(provider, statusError)
      setError(friendlyStatusError)
      toast.error(friendlyStatusError)
      return
    }
    applyPairingVisuals(
      status?.qrDataUrl,
      status?.pairingEmoji,
      status?.qrExpiresAt
    )
    setQRRateLimitWarning(status?.rateLimitWarning || "")
    const statusExpiry = status?.qrExpiresAt
      ? Date.parse(status.qrExpiresAt)
      : Number.NaN
    const captchaExpiry = status?.captchaExpiresAt
      ? Date.parse(status.captchaExpiresAt)
      : Number.NaN
    const effectiveDeadline = Math.max(
      Number.isFinite(statusExpiry) ? statusExpiry : deadline,
      Number.isFinite(captchaExpiry) ? captchaExpiry : 0
    )
    if (status?.loginPending || status?.restoring) {
      if (Date.now() < effectiveDeadline)
        loginTimer = setTimeout(
          () =>
            void pollLogin(
              provider,
              generation,
              effectiveDeadline,
              isAddAccount,
              previousAccountIds
            ),
          2500
        )
      else {
        clearTimeout(qrExpiryTimer)
        setBusy(false)
        setAddingAccount(false)
        setQR("")
        setPairingEmoji("")
        setQRRateLimitWarning("")
        const expiredMsg = "Sign-in expired. Connect again to retry."
        setError(expiredMsg)
        toast.error(expiredMsg)
      }
    } else {
      clearTimeout(qrExpiryTimer)
      setBusy(false)
      setAddingAccount(false)
      setQR("")
      setPairingEmoji("")
      setQRRateLimitWarning("")
      const fallbackMsg = isAddAccount
        ? "Sign-in ended before an account was added."
        : "Sign-in ended before connecting."
      const friendly = formatLocalStatusDetail(
        provider,
        status?.detail || fallbackMsg
      )
      setError(friendly)
      toast.error(friendly)
    }
  }
  createEffect(service, (provider) => {
    setShowAlternatives(false)
    setWebPairing(false)
    announceWebPairing = false
    clearTimeout(loginTimer)
    clearTimeout(qrExpiryTimer)
    const generation = ++loginGeneration
    setError("")
    setBusy(false)
    setAddingAccount(false)
    setQR("")
    setPairingEmoji("")
    setQRRateLimitWarning("")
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
        const isAdd = Boolean(status.addAccountPending)
        const web = String(status.pairingMethod) === "web"
        setWebPairing(web)
        // Restoring a saved pairing at launch is not news.
        announceWebPairing = web && status.loginPending === true
        setBusy(true)
        setAddingAccount(isAdd)
        void pollLogin(
          provider,
          generation,
          Date.now() + 180000,
          isAdd,
          new Set(connectedLocalAccounts(status).map((acct) => acct.accountId))
        )
      }
    })
  })
  // Reset side panels when switching conversations.
  createEffect(
    () =>
      `${selection().conversation?.accountId || ""}::${selection().conversation?.id || ""}`,
    () => {
      clearTimeout(memberSearchTimer)
      setActivePanel(null)
      setPins([])
      setPinsError("")
      setMembers([])
      setMemberQuery("")
      setThreadDraftOpen(false)
      setThreadName("")
      setThreadSourceMsgId("")
    }
  )
  onSettled(() => () => {
    ++loginGeneration
    clearTimeout(loginTimer)
    clearTimeout(qrExpiryTimer)
  })
  const needsGoogleVerification = () =>
    service() === "googlemessages" &&
    !busy() &&
    !state()?.status?.connected &&
    (error() || state()?.error || state()?.status?.detail || "").includes(
      "Google requires an extra security check"
    )

  const messagesPrivacy = () => resolveProviderPrivacyMode("googlemessages")
  const messagesSetup = () =>
    service() === "googlemessages" && !state()?.status?.connected
  const canPairMessages = () =>
    messagesSetup() &&
    !state()?.status?.grantRequired &&
    state()?.status?.configured !== false
  const supportsWebPairing = () =>
    canPairMessages() &&
    window.dittoDesktop?.googleMessages?.supportsWebPairing === true
  const changeSending = async () => {
    const current = state()?.status
    const id = current?.user?.id
    if (!id || current.pairingMethod !== "web" || busy()) return
    setError("")
    try {
      const ok = await window.dittoDesktop?.googleMessages?.setSending?.(
        id,
        !current.sendInDitto
      )
      if (!ok) setError("Sending settings unchanged.")
      await refreshChannel("googlemessages")
    } catch {
      setError("Couldn’t update sending. Refresh and try again.")
    }
  }
  const webPairingNotice =
    "Ditto and authorized agents can read recent texts and request sends. By default, you confirm each send on this Mac. Opening a chat can mark it as read. Attachments are unavailable."
  const webPairingStorage =
    "Ditto saves a separate browser profile on this Mac so you stay paired after restarting. Disconnect to remove it."
  const openPrivateMessages = async () => {
    try {
      const result =
        await window.dittoDesktop?.googleMessages?.openPrivateWindow?.()
      if (result?.ok) return
    } catch {
      // Never show navigation errors, which can contain account details.
    }
    toast.error(
      "Couldn’t open the private Messages window. Check your Ditto sign-in."
    )
  }

  const openGoogleMessagesWeb = async () => {
    try {
      const result = await window.dittoDesktop?.openExternal(
        "https://messages.google.com/web/"
      )
      if (result?.ok) return
    } catch {
      // Do not display browser errors that might contain private details.
    }
    toast.error("Open messages.google.com/web in your browser.")
  }
  const connect = async (
    addAccount = false,
    method: "google" | "qr" | "web" = "google"
  ) => {
    const provider = service(),
      generation = ++loginGeneration
    const previousAccountIds = new Set(
      connectedAccounts().map((acct) => acct.accountId)
    )
    clearTimeout(qrExpiryTimer)
    setShowAlternatives(false)
    setWebPairing(method === "web")
    announceWebPairing = provider === "googlemessages" && method === "web"
    setBusy(true)
    setAddingAccount(addAccount)
    setQR("")
    setPairingEmoji("")
    setQRRateLimitWarning("")
    setError("")
    try {
      const loginOptions =
        provider === "googlemessages"
          ? {
              ...(addAccount ? { addAccount: true } : {}),
              method,
            }
          : addAccount
            ? { addAccount: true }
            : undefined
      if (provider === "discord") discordHealth("qr", "started")
      const result = loginOptions
        ? await bridge().channelLogin(provider, loginOptions)
        : await bridge().channelLogin(provider)
      if (generation !== loginGeneration) return
      applyPairingVisuals(
        result.qrDataUrl,
        result.pairingEmoji,
        result.qrExpiresAt
      )
      setQRRateLimitWarning(result.rateLimitWarning || "")
      const expiresMs = result.qrExpiresAt
        ? Date.parse(result.qrExpiresAt)
        : Number.NaN
      const deadline = Number.isFinite(expiresMs)
        ? expiresMs
        : Date.now() + (result.expiresInSeconds || 180) * 1000
      void pollLogin(
        provider,
        generation,
        deadline,
        addAccount,
        previousAccountIds
      )
    } catch (failure) {
      if (generation === loginGeneration) {
        const message = localError(failure)
        if (provider === "discord") discordHealth("qr", "failed", message)
        setError(formatLocalStatusDetail(provider, message))
        setBusy(false)
        setAddingAccount(false)
      }
    }
  }
  createEffect(
    () => ({
      req: pendingAddAccountRequest(),
      svc: service(),
      connected: Boolean(state()?.status?.connected),
      runtime: runtimeMultiAccountState(),
      flag: multiAccountFlag(),
      isBusy: busy(),
      hasConv: Boolean(selection().conversation),
    }),
    (next) => {
      if (!next.req) return
      if (next.req.service !== next.svc || next.hasConv) {
        clearPendingAddAccountRequest(next.req.seq)
        return
      }
      if (!next.flag || !next.connected) {
        clearPendingAddAccountRequest(next.req.seq)
        return
      }
      if (next.runtime === "checking" || next.runtime === "disabled") return
      if (next.runtime === "ready" && next.isBusy) return
      clearPendingAddAccountRequest(next.req.seq)
      if (next.runtime === "ready") {
        untrack(() => {
          void connect(true)
        })
      }
    }
  )
  const cancelLogin = async () => {
    const provider = service()
    ++loginGeneration
    clearTimeout(loginTimer)
    clearTimeout(qrExpiryTimer)
    setQR("")
    setPairingEmoji("")
    setQRRateLimitWarning("")
    setError("")
    try {
      await bridge().channelCancelLogin(provider)
      await refreshChannel(provider)
    } catch (failure) {
      if (service() === provider) setError(localError(failure))
    } finally {
      setBusy(false)
      setAddingAccount(false)
    }
  }
  const disconnect = async (accountId?: string) => {
    const provider = service()
    setBusy(true)
    setError("")
    try {
      if (accountId) await bridge().channelLogout(provider, accountId)
      else await bridge().channelLogout(provider)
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
      const acct = activeConvAccountId()
      const result = acct
        ? await bridge().createPacket(
            destination.service,
            destination.conversation.id,
            acct
          )
        : await bridge().createPacket(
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
    const urls =
      selection().conversation &&
      discordConversationURLs(selection().conversation!)
    if (!urls) return
    try {
      const result = await window.dittoDesktop?.openExternal(urls.app)
      if (result?.ok) return
    } catch {
      /* The Discord app may not be installed. */
    }
    try {
      const result = await window.dittoDesktop?.openExternal(urls.web)
      if (!result?.ok)
        toast.error("Could not open this conversation in Discord.")
    } catch {
      toast.error("Could not open this conversation in Discord.")
    }
  }

  let pinsReqSeq = 0
  let membersReqSeq = 0

  const loadPins = async () => {
    const conv = selection().conversation
    if (!conv || !bridge()?.channelPins) return
    const seq = ++pinsReqSeq
    const isCurrent = () =>
      pinsReqSeq === seq &&
      selection().service === "discord" &&
      selection().conversation?.id === conv.id &&
      selection().conversation?.accountId === conv.accountId
    setPinsLoading(true)
    setPinsError("")
    try {
      const acct = conv.accountId || undefined
      const list = acct
        ? await bridge().channelPins!("discord", conv.id, acct)
        : await bridge().channelPins!("discord", conv.id)
      if (isCurrent()) setPins(Array.isArray(list) ? list : [])
    } catch (failure) {
      if (isCurrent()) {
        const message = localError(failure)
        setPinsError(message)
        toast.error(message)
      }
    } finally {
      if (isCurrent()) setPinsLoading(false)
    }
  }

  const togglePinsPanel = async () => {
    if (activePanel() === "pins") {
      setActivePanel(null)
      return
    }
    const conv = selection().conversation
    if (!conv || !bridge()?.channelPins) return
    setActivePanel("pins")
    await loadPins()
  }

  const unpinMessage = async (msgId: string) => {
    const conv = selection().conversation
    const accountId = activeConvAccountId()
    if (!conv || !accountId || !bridge()?.channelPin) return
    try {
      await bridge().channelPin!(
        "discord",
        conv.id,
        msgId,
        false,
        accountId,
        conv.guildId
      )
      if (
        selection().conversation?.id !== conv.id ||
        selection().conversation?.accountId !== conv.accountId
      )
        return
      setPins((current) => current.filter((m) => m.id !== msgId))
      toast.success("Message unpinned")
    } catch (failure) {
      toast.error(localError(failure))
    }
  }

  const loadMembers = async (query = "") => {
    const conv = selection().conversation
    if (!conv || !bridge()?.channelMembers) return
    const seq = ++membersReqSeq
    const isCurrent = () =>
      membersReqSeq === seq &&
      selection().service === "discord" &&
      selection().conversation?.id === conv.id &&
      selection().conversation?.accountId === conv.accountId &&
      memberQuery() === query
    setMembersLoading(true)
    try {
      const acct = conv.accountId || undefined
      const list = acct
        ? await bridge().channelMembers!(
            "discord",
            conv.id,
            conv.guildId,
            query,
            60,
            acct
          )
        : await bridge().channelMembers!(
            "discord",
            conv.id,
            conv.guildId,
            query,
            60
          )
      if (isCurrent()) setMembers(Array.isArray(list) ? list : [])
    } catch (failure) {
      if (isCurrent()) toast.error(localError(failure))
    } finally {
      if (isCurrent()) setMembersLoading(false)
    }
  }

  const toggleMembersPanel = () => {
    if (activePanel() === "members") {
      setActivePanel(null)
      return
    }
    setActivePanel("members")
    void loadMembers(memberQuery())
  }

  const openMemberDm = async (member: LocalParticipant) => {
    const accountId = activeConvAccountId()
    if (!member.id || !accountId || !bridge()?.channelOpenDm) return
    const selectionAtStart = selection()
    try {
      const conv = await bridge().channelOpenDm!(
        "discord",
        member.id,
        accountId
      )
      const scopedConv: LocalConversation =
        connectedAccounts().length > 1
          ? { ...conv, accountId: conv.accountId || accountId }
          : conv
      const selectionNow = localSelection()
      if (
        selectionNow?.service !== selectionAtStart.service ||
        selectionNow?.conversation?.id !== selectionAtStart.conversation?.id ||
        selectionNow?.conversation?.accountId !==
          selectionAtStart.conversation?.accountId
      ) {
        void refreshChannel("discord")
        return
      }
      openLocalConversation("discord", scopedConv)
      setActivePanel(null)
    } catch (failure) {
      toast.error(localError(failure))
    }
  }

  const channelThreads = createMemo(() => {
    const conv = selection().conversation
    if (service() !== "discord" || !conv?.guildId) return []
    const parentId = conv.kind === "thread" ? conv.parentId : conv.id
    if (!parentId) return []
    return (state()?.rows ?? []).filter(
      (row) =>
        row.kind === "thread" &&
        row.parentId === parentId &&
        (!conv.accountId || !row.accountId || row.accountId === conv.accountId)
    )
  })

  const beginCreateThread = (source?: ConnectorMessage) => {
    const conv = selection().conversation
    if (!conv) return
    setThreadSourceMsgId(
      source
        ? extractLocalMessageId(
            "discord",
            conv.id,
            source.messageId,
            conv.accountId
          )
        : ""
    )
    setThreadName(source?.text ? source.text.trim().slice(0, 60) : "")
    setThreadDraftOpen(true)
  }

  const submitCreateThread = async (event: Event) => {
    event.preventDefault()
    const conv = selection().conversation
    const accountId = activeConvAccountId()
    const name = threadName().trim()
    if (!conv || !accountId || !name || !bridge()?.channelCreateThread) return
    const selectionAtStart = localSelection()
    setThreadBusy(true)
    try {
      const created = await bridge().channelCreateThread!(
        "discord",
        conv.id,
        name,
        threadSourceMsgId() || undefined,
        accountId,
        conv.guildId
      )
      const scopedCreated: LocalConversation =
        connectedAccounts().length > 1
          ? { ...created, accountId: created.accountId || accountId }
          : created
      const selectionNow = localSelection()
      if (
        selectionNow?.service !== selectionAtStart?.service ||
        selectionNow?.conversation?.id !== selectionAtStart?.conversation?.id ||
        selectionNow?.conversation?.accountId !==
          selectionAtStart?.conversation?.accountId
      ) {
        void refreshChannel("discord")
        return
      }
      setThreadDraftOpen(false)
      setThreadName("")
      setThreadSourceMsgId("")
      openLocalConversation("discord", scopedCreated)
    } catch (failure) {
      toast.error(localError(failure))
    } finally {
      setThreadBusy(false)
    }
  }

  return (
    <section
      class="ditto-integrated-chat"
      aria-label={`${localServiceName(service())} local chat`}
    >
      <LocalChatCloudSync
        selection={selection()}
        accountId={activeConvAccountId() || undefined}
      />
      <Show when={!selection().conversation}>
        <header class="ditto-integrated-chat-head">
          <ConnectorLogo provider={service()} size={22} />
          <strong>
            {selection().conversation?.title || localServiceName(service())}
          </strong>
          <Show
            when={service() !== "discord" && service() !== "googlemessages"}
          >
            <span class="ditto-local-badge">Local</span>
          </Show>
        </header>
      </Show>
      <Show
        when={
          selection().conversation &&
          state()?.status?.connected &&
          service() === "googlemessages"
        }
      >
        {(_) => {
          const conv = () => selection().conversation!
          return (
            <header
              class="ditto-discord-channel-bar"
              data-testid="googlemessages-channel-bar"
            >
              <div class="ditto-discord-channel-meta">
                <ConnectorLogo provider="googlemessages" size={20} />
                <div class="ditto-discord-channel-titles">
                  <div class="ditto-discord-channel-name-row">
                    <strong>{conv().title || "Untitled conversation"}</strong>
                    <Show when={conv().archived}>
                      <span class="ditto-discord-guild-pill">Archived</span>
                    </Show>
                  </div>
                </div>
              </div>
              <div class="ditto-discord-channel-actions">
                <ChatSyncHeaderButton
                  provider="googlemessages"
                  conversationId={conv().id}
                  accountId={activeConvAccountId() || undefined}
                  onOpenAccounts={() =>
                    setLocalSelection({ service: "googlemessages" })
                  }
                />
                <button
                  type="button"
                  onClick={() =>
                    setLocalSelection({ service: "googlemessages" })
                  }
                >
                  Account
                </button>
              </div>
            </header>
          )
        }}
      </Show>
      <Show
        when={
          selection().conversation &&
          state()?.status?.connected &&
          service() === "discord"
        }
      >
        {(_) => {
          const conv = () => selection().conversation!
          return (
            <header class="ditto-discord-channel-bar">
              <div class="ditto-discord-channel-meta">
                <Show
                  when={conv().guildId}
                  fallback={
                    <Show
                      when={conv().avatarUrl}
                      fallback={<ConnectorLogo provider="discord" size={20} />}
                    >
                      {(url) => (
                        <img class="ditto-discord-avatar" src={url()} alt="" />
                      )}
                    </Show>
                  }
                >
                  <span class="ditto-discord-channel-hash" aria-hidden="true">
                    <DiscordChannelIcon kind={conv().kind} size={16} />
                  </span>
                </Show>
                <div class="ditto-discord-channel-titles">
                  <div class="ditto-discord-channel-name-row">
                    <strong>{conv().title || "Untitled channel"}</strong>
                    <Show when={conv().guildName}>
                      <span class="ditto-discord-guild-pill">
                        <Show when={conv().guildAvatarUrl}>
                          {(url) => (
                            <img
                              class="ditto-discord-guild-pill-icon"
                              src={url()}
                              alt=""
                            />
                          )}
                        </Show>
                        <span>{conv().guildName}</span>
                      </span>
                    </Show>
                    <Show
                      when={
                        connectedAccounts().length > 1 && activeConvAccount()
                      }
                    >
                      <span
                        class="ditto-discord-guild-pill"
                        title={`Signed-in account: ${localAccountLabel(activeConvAccount())}`}
                      >
                        As {localAccountShortLabel(activeConvAccount())}
                      </span>
                    </Show>
                    <Show when={conv().parentName && conv().kind === "thread"}>
                      <span class="ditto-discord-topic">
                        in #{conv().parentName}
                      </span>
                    </Show>
                  </div>
                  <Show when={conv().topic}>
                    <p class="ditto-discord-topic" title={conv().topic}>
                      {conv().topic}
                    </p>
                  </Show>
                </div>
              </div>
              <div class="ditto-discord-channel-actions">
                <Show
                  when={
                    Boolean(activeConvAccountId()) ||
                    connectedAccounts().length <= 1
                  }
                >
                  <DiscordChatSyncHeaderButton
                    conversationId={conv().id}
                    accountId={activeConvAccountId() || undefined}
                    onOpenAccounts={() =>
                      setLocalSelection({ service: "discord" })
                    }
                  />
                </Show>
                <Show when={conv().guildId}>
                  {(() => {
                    const pinAccountId = () =>
                      activeConvAccountId() || conv().accountId
                    const allowFallback = () => connectedAccounts().length <= 1
                    const unresolvedPinScope = () =>
                      connectedAccounts().length > 1 && !pinAccountId()
                    const pinned = () =>
                      !unresolvedPinScope() &&
                      pinnedChannels.isPinned(
                        conv().guildId!,
                        conv().id,
                        pinAccountId(),
                        allowFallback()
                      )
                    return (
                      <button
                        type="button"
                        class={[
                          "ditto-discord-channel-pin-btn",
                          { "is-active": pinned() },
                        ]}
                        data-testid="discord-channel-pin-btn"
                        disabled={unresolvedPinScope()}
                        aria-pressed={pinned() ? "true" : "false"}
                        aria-label={pinned() ? "Unpin channel" : "Pin channel"}
                        title={
                          pinned()
                            ? "Unpin channel from top of server"
                            : "Pin channel to top of server"
                        }
                        onClick={() => {
                          const accountId = pinAccountId()
                          if (connectedAccounts().length > 1 && !accountId) {
                            toast.error(
                              "Select a Discord account before pinning this channel."
                            )
                            return
                          }
                          toggleDiscordChannelPinWithToast(
                            pinnedChannels,
                            conv().guildId!,
                            conv().id,
                            conv().title,
                            accountId,
                            allowFallback()
                          )
                        }}
                      >
                        <Show
                          when={pinned()}
                          fallback={<Pin size={13} aria-hidden="true" />}
                        >
                          <PinOff size={13} aria-hidden="true" />
                        </Show>
                        <span>{pinned() ? "Pinned" : "Pin channel"}</span>
                      </button>
                    )
                  })()}
                </Show>
                <Show when={bridge()?.channelPins}>
                  <button
                    type="button"
                    class={{ "is-active": activePanel() === "pins" }}
                    onClick={() => void togglePinsPanel()}
                    aria-pressed={activePanel() === "pins" ? "true" : "false"}
                  >
                    Pins
                  </button>
                </Show>
                <Show when={conv().guildId && conv().kind !== "thread"}>
                  <button
                    type="button"
                    class={{ "is-active": activePanel() === "threads" }}
                    onClick={() =>
                      setActivePanel(
                        activePanel() === "threads" ? null : "threads"
                      )
                    }
                    aria-pressed={
                      activePanel() === "threads" ? "true" : "false"
                    }
                  >
                    Threads
                    <Show when={channelThreads().length > 0}>
                      {" "}
                      ({channelThreads().length})
                    </Show>
                  </button>
                </Show>
                <Show
                  when={
                    (conv().guildId || conv().kind === "group") &&
                    bridge()?.channelMembers
                  }
                >
                  <button
                    type="button"
                    class={{ "is-active": activePanel() === "members" }}
                    onClick={toggleMembersPanel}
                    aria-pressed={
                      activePanel() === "members" ? "true" : "false"
                    }
                  >
                    Members
                  </button>
                </Show>
                <Show when={discordConversationURLs(conv())}>
                  <button type="button" onClick={() => void openInDiscord()}>
                    Open in Discord
                  </button>
                </Show>
                <button
                  type="button"
                  onClick={() => setLocalSelection({ service: "discord" })}
                >
                  {(() => {
                    const total =
                      connectedAccounts().length +
                      (cloudDiscordBot().connected ||
                      cloudDiscordBot().threadCount > 0
                        ? 1
                        : 0)
                    return total > 1 || multiAccountFlag()
                      ? `Accounts (${total})`
                      : "Account"
                  })()}
                </button>
                <Show when={multiAccountFlag()}>
                  <button
                    type="button"
                    class="ditto-discord-header-add-btn"
                    onClick={() => requestAddLocalAccount("discord")}
                  >
                    + Add account
                  </button>
                </Show>
              </div>
            </header>
          )
        }}
      </Show>

      <Show when={threadDraftOpen() && service() === "discord"}>
        <form
          class="ditto-discord-inline-drawer"
          onSubmit={(e) => void submitCreateThread(e)}
        >
          <div class="ditto-discord-drawer-head">
            <strong>
              {threadSourceMsgId()
                ? "Create thread from message"
                : "New thread in #" + (selection().conversation?.title || "")}
            </strong>
            <button
              type="button"
              onClick={() => setThreadDraftOpen(false)}
              aria-label="Close thread form"
            >
              ✕
            </button>
          </div>
          <div class="ditto-discord-thread-form">
            <input
              type="text"
              maxlength={100}
              placeholder="Thread name…"
              aria-label="Thread name"
              value={threadName()}
              onInput={(e) => setThreadName(e.currentTarget.value)}
            />
            <button
              type="submit"
              disabled={threadBusy() || !threadName().trim()}
            >
              {threadBusy() ? "Creating…" : "Create thread"}
            </button>
          </div>
        </form>
      </Show>

      <Show when={activePanel() === "pins" && service() === "discord"}>
        <div
          class="ditto-discord-inline-drawer"
          role="region"
          aria-label="Pinned messages"
        >
          <div class="ditto-discord-drawer-head">
            <strong>Pinned messages</strong>
            <button
              type="button"
              onClick={() => setActivePanel(null)}
              aria-label="Close pinned messages"
            >
              ✕
            </button>
          </div>
          <Show when={pinsLoading()}>
            <p class="ditto-discord-drawer-empty">Loading pins…</p>
          </Show>
          <Show when={!pinsLoading() && pinsError()}>
            <p class="ditto-discord-drawer-empty" role="alert">
              {pinsError()}{" "}
              <button
                type="button"
                class="ditto-discord-mini-btn"
                onClick={() => void loadPins()}
              >
                Retry
              </button>
            </p>
          </Show>
          <Show when={!pinsLoading() && !pinsError() && pins().length === 0}>
            <p class="ditto-discord-drawer-empty">
              No pinned messages in this channel.
            </p>
          </Show>
          <div class="ditto-discord-drawer-list">
            <For each={pins()}>
              {(pin) => (
                <div class="ditto-discord-pin-item">
                  <div class="ditto-discord-pin-meta">
                    <strong>{pin.author?.displayName || "Unknown"}</strong>
                    <span>
                      {pin.timestamp
                        ? new Date(pin.timestamp).toLocaleString()
                        : ""}
                    </span>
                    <button
                      type="button"
                      class="ditto-discord-mini-btn"
                      onClick={() => void unpinMessage(pin.id)}
                    >
                      Unpin
                    </button>
                  </div>
                  <p class="ditto-discord-pin-body">
                    {pin.content || "(attachment)"}
                  </p>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>

      <Show when={activePanel() === "threads" && service() === "discord"}>
        <div
          class="ditto-discord-inline-drawer"
          role="region"
          aria-label="Channel threads"
        >
          <div class="ditto-discord-drawer-head">
            <strong>Threads</strong>
            <div class="ditto-discord-drawer-head-actions">
              <Show when={bridge()?.channelCreateThread}>
                <button
                  type="button"
                  class="ditto-discord-mini-btn"
                  onClick={() => {
                    setActivePanel(null)
                    beginCreateThread()
                  }}
                >
                  + New thread
                </button>
              </Show>
              <button
                type="button"
                onClick={() => setActivePanel(null)}
                aria-label="Close threads"
              >
                ✕
              </button>
            </div>
          </div>
          <Show
            when={channelThreads().length > 0}
            fallback={
              <p class="ditto-discord-drawer-empty">
                No active threads in this channel yet.
              </p>
            }
          >
            <div class="ditto-discord-drawer-list">
              <For each={channelThreads()}>
                {(thread) => (
                  <button
                    type="button"
                    class="ditto-discord-thread-item"
                    onClick={() => {
                      setActivePanel(null)
                      openLocalConversation("discord", thread)
                    }}
                  >
                    <span>↳ {thread.title}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>

      <Show when={activePanel() === "members" && service() === "discord"}>
        <div
          class="ditto-discord-inline-drawer"
          role="region"
          aria-label="Channel members"
        >
          <div class="ditto-discord-drawer-head">
            <strong>Members</strong>
            <button
              type="button"
              onClick={() => setActivePanel(null)}
              aria-label="Close members"
            >
              ✕
            </button>
          </div>
          <div class="ditto-discord-member-search-row">
            <input
              type="search"
              placeholder="Search server members…"
              aria-label="Search server members"
              value={memberQuery()}
              onInput={(e) => {
                const value = e.currentTarget.value
                setMemberQuery(value)
                clearTimeout(memberSearchTimer)
                memberSearchTimer = setTimeout(() => {
                  void loadMembers(value)
                }, 200)
              }}
            />
          </div>
          <Show when={membersLoading()}>
            <p class="ditto-discord-drawer-empty">Loading members…</p>
          </Show>
          <Show when={!membersLoading() && members().length === 0}>
            <p class="ditto-discord-drawer-empty">
              No members found. Try typing a username to search this server.
            </p>
          </Show>
          <div class="ditto-discord-drawer-list">
            <For each={members()}>
              {(member) => (
                <div class="ditto-discord-member-item">
                  <Show
                    when={member.avatarUrl}
                    fallback={
                      <span class="ditto-discord-avatar-fallback">
                        {serverInitials(
                          member.displayName || member.handle || "?"
                        )}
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
                  <div class="ditto-discord-member-copy">
                    <strong>
                      {member.displayName || member.handle}
                      <Show when={member.isBot}>
                        <span class="ditto-local-badge">BOT</span>
                      </Show>
                    </strong>
                    <Show when={member.handle}>
                      <span>@{member.handle}</span>
                    </Show>
                  </div>
                  <Show
                    when={
                      !member.isSelf &&
                      !member.isBot &&
                      member.id &&
                      bridge()?.channelOpenDm
                    }
                  >
                    <button
                      type="button"
                      class="ditto-discord-mini-btn"
                      onClick={() => void openMemberDm(member)}
                    >
                      Message
                    </button>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>

      <Show
        when={selection().conversation && state()?.status?.connected}
        fallback={
          <div
            class={["ditto-local-setup", { "ditto-gm-setup": messagesSetup() }]}
          >
            <ConnectorLogo provider={service()} size={42} />
            <h2>
              {needsGoogleVerification() && supportsWebPairing()
                ? "Finish pairing your phone"
                : needsGoogleVerification()
                  ? "Phone pairing didn’t start"
                  : messagesSetup() &&
                      !busy() &&
                      !state()?.status?.reconnectRequired
                    ? "Connect Google Messages"
                    : service() === "discord" || service() === "googlemessages"
                      ? localServiceName(service())
                      : `${localServiceName(service())} on this Mac`}
            </h2>
            <p role="status">
              {needsGoogleVerification() && supportsWebPairing()
                ? "Google sign-in worked, but Google blocked direct pairing. Continue in Ditto and match the emoji on your phone."
                : needsGoogleVerification()
                  ? "Google sign-in worked, but an extra security check blocked pairing. Ditto agents can’t access your phone’s messages yet."
                  : messagesSetup() && busy() && webPairing()
                    ? "Finish pairing in the Google Messages window. Match the emoji on your phone."
                    : messagesSetup() && busy() && !pairingEmoji() && !qr()
                      ? "Finish sign-in with Google to continue pairing."
                      : canPairMessages() &&
                          !busy() &&
                          !error() &&
                          !state()?.error &&
                          (!state()?.status?.detail ||
                            state()?.status?.detail ===
                              "Sign in with Google to connect Google Messages locally.")
                        ? "Use the Google Account on your Android phone, then match the emoji in Google Messages to connect your chats to Ditto."
                        : formatLocalStatusDetail(
                            service(),
                            error() ||
                              state()?.error ||
                              state()?.status?.detail ||
                              (state()?.status?.connected
                                ? "Connected"
                                : "Checking local connection…")
                          )}
            </p>
            <Show
              when={state()?.status?.connected}
              fallback={
                <>
                  <Show
                    when={
                      !messagesSetup() || state()?.status?.configured === false
                    }
                  >
                    <p>
                      {service() === "imessage"
                        ? "Allow Ditto Desktop in System Settings → Privacy & Security → Full Disk Access to read Messages."
                        : state()?.status?.configured === false &&
                            !state()?.status?.permissionDenied
                          ? "This build needs the local chat component configured before sign-in is available."
                          : service() === "slack"
                            ? state()?.status?.permissionDenied
                              ? 'Allow Ditto Desktop to access Slack data ("Access data from other apps" or System Settings → Privacy & Security → Full Disk Access).'
                              : "Ditto reads cached Slack Desktop workspaces, channels, DMs, and local files directly on this Mac (read-only, no Slack sign-in required)."
                            : service() === "discord"
                              ? "Connect your Discord account to browse all servers and DMs, read chats, react, edit, upload files, and send messages as yourself."
                              : service() === "googlemessages"
                                ? error()
                                  ? null
                                  : qr()
                                    ? "Scan the code below to pair this computer."
                                    : "On your Android phone, open Google Messages → account menu → Device pairing. Use the same Google Account here and tap the matching emoji on your phone. Your paired session stays on this computer."
                                : "Connect your account on this Mac to browse servers and DMs, read chats, react, edit, upload files, and send messages as yourself."}
                    </p>
                  </Show>
                  <Show
                    when={
                      service() === "discord" && !state()?.status?.connected
                    }
                  >
                    {(() => {
                      const mode = () => resolveProviderPrivacyMode("discord")
                      return (
                        <div class="ditto-local-privacy-section">
                          <LocalChannelPrivacyModes activeMode={mode()} />
                          <LocalChannelDataFlowContract mode={mode()} />
                        </div>
                      )
                    })()}
                  </Show>
                  <Show
                    when={
                      service() === "discord" && cloudDiscordBot().connected
                    }
                  >
                    <div class="ditto-local-accounts-section">
                      <div class="ditto-local-accounts-section-head">
                        <span>Connected Discord accounts (1)</span>
                      </div>
                      <div
                        class="ditto-local-accounts-list"
                        data-testid="discord-connected-accounts"
                      >
                        <div
                          class="ditto-local-account-card"
                          data-testid="discord-bot-account-card"
                        >
                          <ConnectorLogo provider="discord" size={22} />
                          <div class="ditto-local-account-card-copy">
                            <strong class="ditto-local-account-card-title">
                              <span>Ditto Bot</span>
                              <span class="ditto-discord-bot-badge">Bot</span>
                            </strong>
                            <span>
                              Cloud bot · limited channel access
                              {cloudDiscordBot().threadCount > 0
                                ? ` · ${cloudDiscordBot().threadCount} ${cloudDiscordBot().threadCount === 1 ? "chat" : "chats"}`
                                : ""}
                            </span>
                          </div>
                          <DiscordBotCloudSyncControl
                            connectionId={cloudDiscordBot().connectionId}
                            syncPaused={cloudDiscordBot().syncPaused}
                          />
                          <button
                            type="button"
                            onClick={() => surfaces.openSettings?.("apps")}
                          >
                            Settings
                          </button>
                        </div>
                      </div>
                    </div>
                  </Show>
                </>
              }
            >
              <Show
                when={
                  service() === "discord" &&
                  (multiAccountFlag() || connectedAccounts().length > 1)
                }
                fallback={
                  <>
                    <p>
                      Signed in as {state()?.status?.user?.displayName || "you"}
                      .{" "}
                      {service() === "googlemessages"
                        ? state()?.status?.readOnly
                          ? "Choose a chat to read recent texts. Opening a chat can mark it as read. Sending and attachments are unavailable."
                          : state()?.status?.pairingMethod === "web"
                            ? state()?.status?.sendInDitto
                              ? "You and authorized agents can send texts from Ditto without further confirmation."
                              : "You confirm each text in Google Messages. Enable sending from Ditto to let authorized agents send without further confirmation."
                            : "Choose a conversation in the sidebar."
                        : "Choose a server channel or DM in the sidebar."}
                    </p>
                    <Show
                      when={
                        service() === "googlemessages" &&
                        state()?.status?.pairingMethod === "web" &&
                        state()?.status?.user?.id &&
                        !state()?.status?.readOnly &&
                        window.dittoDesktop?.googleMessages?.setSending
                      }
                    >
                      <button
                        type="button"
                        disabled={busy()}
                        onClick={() => void changeSending()}
                      >
                        {state()?.status?.sendInDitto
                          ? "Turn off sending from Ditto"
                          : "Enable sending from Ditto"}
                      </button>
                    </Show>
                    <Show
                      when={
                        (service() === "discord" ||
                          service() === "googlemessages") &&
                        Boolean(state()?.status?.connected) &&
                        connectedAccounts().length > 0
                      }
                    >
                      <div class="ditto-local-accounts-section">
                        <div class="ditto-local-accounts-section-head">
                          <span>Privacy &amp; cloud memory</span>
                        </div>
                        <div class="ditto-local-accounts-list">
                          <div class="ditto-local-account-card ditto-local-account-card--with-sync">
                            <div class="ditto-local-account-card-top">
                              <div class="ditto-local-account-card-copy">
                                <strong>
                                  {state()?.status?.user?.displayName || "You"}
                                </strong>
                                <span>
                                  {state()?.status?.user?.handle
                                    ? `@${state()?.status?.user?.handle}`
                                    : service() === "googlemessages"
                                      ? "Google Messages"
                                      : state()?.status?.user?.id || "Discord"}
                                </span>
                              </div>
                            </div>
                            <AccountCloudSyncControl
                              provider={
                                service() === "googlemessages"
                                  ? "googlemessages"
                                  : "discord"
                              }
                              accountId={
                                connectedAccounts()[0]?.accountId ||
                                state()?.status?.user?.id ||
                                ""
                              }
                              accountLabel={
                                state()?.status?.user?.displayName ||
                                state()?.status?.user?.handle ||
                                localServiceName(service())
                              }
                              excludedTitles={Object.fromEntries(
                                (state()?.rows ?? []).map((r) => [
                                  r.id,
                                  r.guildName
                                    ? `${r.guildName} · ${r.title}`
                                    : r.title,
                                ])
                              )}
                            />
                          </div>
                        </div>
                      </div>
                    </Show>
                    <Show
                      when={
                        service() === "discord" && cloudDiscordBot().connected
                      }
                    >
                      <div class="ditto-local-accounts-section">
                        <div class="ditto-local-accounts-section-head">
                          <span>Bot account</span>
                        </div>
                        <div class="ditto-local-accounts-list">
                          <div
                            class="ditto-local-account-card"
                            data-testid="discord-bot-account-card"
                          >
                            <ConnectorLogo provider="discord" size={22} />
                            <div class="ditto-local-account-card-copy">
                              <strong class="ditto-local-account-card-title">
                                <span>Ditto Bot</span>
                                <span class="ditto-discord-bot-badge">Bot</span>
                              </strong>
                              <span>
                                Cloud bot · limited channel access
                                {cloudDiscordBot().threadCount > 0
                                  ? ` · ${cloudDiscordBot().threadCount} ${cloudDiscordBot().threadCount === 1 ? "chat" : "chats"}`
                                  : ""}
                              </span>
                            </div>
                            <DiscordBotCloudSyncControl
                              connectionId={cloudDiscordBot().connectionId}
                              syncPaused={cloudDiscordBot().syncPaused}
                            />
                            <button
                              type="button"
                              onClick={() => surfaces.openSettings?.("apps")}
                            >
                              Settings
                            </button>
                          </div>
                        </div>
                      </div>
                    </Show>
                  </>
                }
              >
                <div class="ditto-local-accounts-section">
                  <div class="ditto-local-accounts-section-head">
                    <span>
                      Connected Discord accounts (
                      {connectedAccounts().length +
                        (cloudDiscordBot().connected ? 1 : 0)}
                      )
                    </span>
                  </div>
                  <div
                    class="ditto-local-accounts-list"
                    data-testid="discord-connected-accounts"
                  >
                    <For each={connectedAccounts()}>
                      {(acct) => (
                        <div class="ditto-local-account-card ditto-local-account-card--with-sync">
                          <div class="ditto-local-account-card-top">
                            <Show
                              when={acct.user?.avatarUrl}
                              fallback={
                                <span class="ditto-discord-avatar-fallback">
                                  {serverInitials(localAccountLabel(acct))}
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
                            <div class="ditto-local-account-card-copy">
                              <strong>
                                {acct.user?.displayName || acct.accountId}
                              </strong>
                              <span>
                                {acct.user?.handle
                                  ? `@${acct.user.handle}`
                                  : acct.accountId}
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={busy()}
                              aria-label={`Disconnect ${localAccountLabel(acct)}`}
                              onClick={() => void disconnect(acct.accountId)}
                            >
                              Disconnect
                            </button>
                          </div>
                          <DiscordAccountCloudSyncControl
                            accountId={acct.accountId}
                            accountLabel={localAccountLabel(acct)}
                            excludedTitles={Object.fromEntries(
                              (state()?.rows ?? [])
                                .filter((r) => r.accountId === acct.accountId)
                                .map((r) => [
                                  r.id,
                                  r.guildName
                                    ? `${r.guildName} · ${r.title}`
                                    : r.title,
                                ])
                            )}
                          />
                        </div>
                      )}
                    </For>
                    <Show when={cloudDiscordBot().connected}>
                      <div
                        class="ditto-local-account-card"
                        data-testid="discord-bot-account-card"
                      >
                        <ConnectorLogo provider="discord" size={22} />
                        <div class="ditto-local-account-card-copy">
                          <strong class="ditto-local-account-card-title">
                            <span>Ditto Bot</span>
                            <span class="ditto-discord-bot-badge">Bot</span>
                          </strong>
                          <span>
                            Cloud bot · limited channel access
                            {cloudDiscordBot().threadCount > 0
                              ? ` · ${cloudDiscordBot().threadCount} ${cloudDiscordBot().threadCount === 1 ? "chat" : "chats"}`
                              : ""}
                          </span>
                        </div>
                        <DiscordBotCloudSyncControl
                          connectionId={cloudDiscordBot().connectionId}
                          syncPaused={cloudDiscordBot().syncPaused}
                        />
                        <button
                          type="button"
                          onClick={() => surfaces.openSettings?.("apps")}
                        >
                          Settings
                        </button>
                      </div>
                    </Show>
                  </div>
                  <Show when={canAddDiscordAccount() && !busy()}>
                    <div class="ditto-local-add-account-cta">
                      <button
                        type="button"
                        class="ditto-local-primary-action"
                        data-testid="add-discord-account-btn"
                        disabled={busy()}
                        onClick={() => void connect(true)}
                      >
                        {connectedAccounts().length > 1
                          ? "+ Add Discord account (QR code)"
                          : "+ Add another Discord account (QR code)"}
                      </button>
                      <p class="ditto-local-add-account-hint">
                        Scan a QR code with the Discord mobile app on your phone
                        — no token pasting required.
                      </p>
                    </div>
                  </Show>
                  <Show
                    when={
                      service() === "discord" &&
                      multiAccountFlag() &&
                      runtimeMultiAccountState() === "checking" &&
                      !busy()
                    }
                  >
                    <button
                      type="button"
                      class="ditto-local-primary-action"
                      disabled
                    >
                      Checking desktop runtime…
                    </button>
                  </Show>
                  <Show when={discordRuntimeNeedsUpdate() && !busy()}>
                    <div
                      class="ditto-local-update-callout"
                      role="note"
                      data-testid="discord-multi-account-update-notice"
                    >
                      <strong>
                        Update Ditto Desktop to connect multiple Discord
                        accounts
                      </strong>
                      <p>
                        Your Ditto Desktop app is running an older local runtime
                        that only supports one Discord account. Update and
                        restart Ditto Desktop to add more accounts via QR code.
                      </p>
                    </div>
                  </Show>
                </div>
              </Show>
            </Show>
            <Show
              when={
                pairingEmoji() &&
                service() === "googlemessages" &&
                !state()?.status?.connected
              }
            >
              <div
                class="ditto-local-qr-card ditto-local-emoji-card"
                data-testid="local-gm-pairing-emoji"
              >
                <strong>Match this emoji on your Android phone</strong>
                <div
                  class="ditto-local-emoji-badge"
                  role="img"
                  aria-label={`Pairing emoji ${pairingEmoji()}`}
                >
                  {pairingEmoji()}
                </div>
                <p>
                  Open Google Messages on your Android phone and tap the
                  matching emoji to finish pairing with Ditto locally.
                </p>
              </div>
            </Show>
            <Show
              when={
                service() === "discord" &&
                (!state()?.status?.connected ||
                  canAddDiscordAccount() ||
                  addingAccount())
              }
            >
              <p role="note" class="ditto-local-add-account-hint">
                <T>
                  Discord prohibits personal account automation and may ban your
                  account. Use a bot for automation. Avoid repeated searches and
                  bulk sends. Stop if you see a warning.
                </T>
              </p>
            </Show>
            <Show
              when={
                service() === "discord" &&
                Boolean(
                  qrRateLimitWarning() || state()?.status?.rateLimitWarning
                )
              }
            >
              <div
                class="ditto-local-update-callout"
                role="alert"
                data-testid="local-qr-rate-limit-warning"
              >
                <strong>Network rate-limited by Discord</strong>
                <p>
                  {discordPause(
                    qrRateLimitWarning() ||
                      state()?.status?.rateLimitWarning ||
                      ""
                  )}
                </p>
              </div>
            </Show>
            <Show
              when={qr() && (!state()?.status?.connected || addingAccount())}
            >
              <div class="ditto-local-qr-card">
                <Show when={addingAccount() && service() === "discord"}>
                  <strong>Scan to add another Discord account</strong>
                </Show>
                <div class="ditto-inbox-qr-frame">
                  <img
                    class="ditto-inbox-qr"
                    src={qr()}
                    alt={`Scan with ${localServiceName(service())} on your phone`}
                  />
                </div>
                <p>
                  {service() === "discord"
                    ? addingAccount()
                      ? "Open Discord on your phone (signed into the account you want to add) → You → Settings → Scan QR Code"
                      : "Open Discord on your phone → You → Settings → Scan QR Code"
                    : service() === "googlemessages"
                      ? "Google Messages → Profile icon → Device pairing → Switch to QR pairing → QR code scanner"
                      : "Telegram → Settings → Devices → Link Desktop Device"}
                </p>
              </div>
            </Show>
            <Show
              when={
                Boolean(state()?.status?.reconnectRequired) &&
                !state()?.status?.connected &&
                !state()?.status?.loginPending
              }
            >
              <div
                class="ditto-local-update-callout"
                role="alert"
                data-testid="local-session-reconnect-notice"
              >
                <strong>Reconnect {localServiceName(service())}</strong>
                <p>
                  {state()?.status?.detail ||
                    `Your saved ${localServiceName(service())} session is no longer valid. Reconnect ${localServiceName(service())} to resume syncing. Other connected chat apps are unaffected.`}
                </p>
              </div>
            </Show>
            <Show
              when={(() => {
                const current = service()
                return isMachineConnectorService(current) ? current : null
              })()}
            >
              {(machineService) => (
                <MachineConnectorAccess
                  service={machineService()}
                  serviceName={localServiceName(service())}
                  status={state()?.status}
                />
              )}
            </Show>
            <Show when={supportsWebPairing() && !busy()}>
              <p class="ditto-gm-consent">{webPairingNotice}</p>
            </Show>
            <div class="ditto-local-setup-actions">
              <Show
                when={
                  service() !== "imessage" &&
                  service() !== "slack" &&
                  !state()?.status?.connected &&
                  !state()?.status?.grantRequired &&
                  state()?.status?.configured !== false
                }
              >
                <Show when={!messagesSetup() || !busy()}>
                  <button
                    type="button"
                    class="ditto-local-primary-action"
                    disabled={busy()}
                    onClick={() =>
                      void connect(
                        false,
                        supportsWebPairing() ? "web" : "google"
                      )
                    }
                  >
                    {supportsWebPairing()
                      ? state()?.status?.unreadable
                        ? "Open Google Messages"
                        : "Pair with Google"
                      : busy()
                        ? "Waiting for sign-in…"
                        : needsGoogleVerification()
                          ? "Try pairing again"
                          : state()?.status?.reconnectRequired
                            ? service() === "discord"
                              ? "Reconnect Discord account (QR code)"
                              : service() === "googlemessages"
                                ? "Reconnect with Google"
                                : `Reconnect ${localServiceName(service())}`
                            : service() === "discord"
                              ? "Connect Discord account (QR code)"
                              : service() === "googlemessages"
                                ? "Sign in with Google"
                                : "Connect on this Mac"}
                  </button>
                </Show>
              </Show>
              <Show
                when={
                  busy() &&
                  (!state()?.status?.connected || addingAccount()) &&
                  (service() === "discord" || service() === "googlemessages")
                }
              >
                <button type="button" onClick={() => void cancelLogin()}>
                  Cancel sign-in
                </button>
              </Show>
              <Show
                when={
                  (service() === "imessage" ||
                    (service() === "slack" &&
                      state()?.status?.permissionDenied)) &&
                  !state()?.status?.connected
                }
              >
                <button
                  type="button"
                  onClick={() => {
                    const ch = bridge()
                    const openSettings =
                      service() === "slack"
                        ? ch?.slackSettings
                        : ch?.messagesSettings
                    if (!openSettings) {
                      setError(
                        "Open macOS System Settings → Privacy & Security → Full Disk Access."
                      )
                      return
                    }
                    void Promise.resolve(openSettings()).catch(() => {
                      setError(
                        "Could not open macOS Privacy & Security settings."
                      )
                    })
                  }}
                >
                  Open Full Disk Access settings
                </button>
              </Show>
              <Show when={!canPairMessages()}>
                <button
                  type="button"
                  disabled={state()?.loading}
                  onClick={() => void refreshChannel(service())}
                >
                  Refresh
                </button>
              </Show>
              <Show
                when={
                  service() !== "imessage" &&
                  service() !== "slack" &&
                  (state()?.status?.connected ||
                    (canPairMessages() &&
                      state()?.status?.pairingMethod === "web" &&
                      !state()?.status?.loginPending &&
                      !state()?.status?.restoring)) &&
                  !(
                    service() === "discord" &&
                    (multiAccountFlag() || connectedAccounts().length > 1)
                  )
                }
              >
                <button
                  type="button"
                  disabled={busy()}
                  onClick={() => void disconnect()}
                >
                  {service() === "googlemessages"
                    ? "Disconnect this computer"
                    : "Disconnect this Mac"}
                </button>
              </Show>
            </div>
            <Show when={messagesSetup() && !busy()}>
              <Show when={supportsWebPairing()}>
                <p class="ditto-gm-profile">{webPairingStorage}</p>
              </Show>
              <div class="ditto-gm-options">
                <Show when={canPairMessages()}>
                  <button
                    type="button"
                    class="ditto-gm-disclosure"
                    aria-expanded={showAlternatives() ? "true" : "false"}
                    onClick={() => setShowAlternatives((v) => !v)}
                  >
                    Other ways to connect
                    <ChevronDown size={15} aria-hidden="true" />
                  </button>
                  <Show when={showAlternatives()}>
                    <div class="ditto-gm-alternatives">
                      <Show when={supportsWebPairing()}>
                        <button type="button" onClick={() => void connect()}>
                          {needsGoogleVerification()
                            ? "Retry direct pairing"
                            : "Use direct pairing"}
                        </button>
                      </Show>
                      <p>
                        If your phone offers QR pairing, open Google Messages →
                        account menu → Device pairing.
                      </p>
                      <button
                        type="button"
                        onClick={() => void connect(false, "qr")}
                      >
                        Pair Ditto with a QR code
                      </button>
                      <p>
                        Just want to read messages? Pairing in these windows
                        won’t connect Ditto agents.
                      </p>
                      <Show
                        when={Boolean(
                          window.dittoDesktop?.googleMessages?.openPrivateWindow
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => void openPrivateMessages()}
                        >
                          Open private Messages window
                        </button>
                        <p>
                          This session clears when you quit Ditto or switch
                          accounts.
                        </p>
                      </Show>
                      <button
                        type="button"
                        onClick={() => void openGoogleMessagesWeb()}
                      >
                        Open Google Messages for web
                      </button>
                      <button
                        type="button"
                        disabled={state()?.loading}
                        onClick={() => void refreshChannel(service())}
                      >
                        Refresh connection
                      </button>
                    </div>
                  </Show>
                </Show>
                <details>
                  <summary class="ditto-gm-disclosure">
                    <span>
                      Privacy{" "}
                      <span class="ditto-gm-mode">
                        ·{" "}
                        {messagesPrivacy() === "cloud-vault"
                          ? "Vault memory"
                          : messagesPrivacy() === "on-demand"
                            ? "On demand"
                            : "Data settings"}
                      </span>
                    </span>
                    <ChevronDown size={15} aria-hidden="true" />
                  </summary>
                  <div class="ditto-local-privacy-section">
                    <LocalChannelPrivacyModes activeMode={messagesPrivacy()} />
                    <LocalChannelDataFlowContract mode={messagesPrivacy()} />
                  </div>
                </details>
              </div>
            </Show>
          </div>
        }
      >
        <Show
          when={localSessionID(
            service(),
            selection().conversation!.id,
            selection().conversation!.accountId
          )}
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
                    ...(selection().conversation!.accountId
                      ? { accountId: selection().conversation!.accountId }
                      : {}),
                  },
                }
              }
              onStartLocalThread={
                service() === "discord" ? beginCreateThread : undefined
              }
            />
          )}
        </Show>
      </Show>
      <Show when={selection().conversation && state()?.status?.connected}>
        <div class="connector-destination-shelf ditto-local-destination-shelf">
          <div class="connector-mode-toggle" role="group" aria-label="Send to">
            <button
              type="button"
              class="connector-mode-option"
              aria-pressed="true"
              disabled={!canSendLocally(selection(), state()?.status)}
              aria-label={
                service() === "googlemessages"
                  ? "Reply in Google Messages as yourself"
                  : `Reply in ${localServiceName(service())} as yourself on this Mac`
              }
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
