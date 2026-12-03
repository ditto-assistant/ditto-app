import {
  type Accessor,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Minus, Palette, Plus, SlidersHorizontal, Type } from "lucide-solid"
import type { ChatAgent } from "@/api/chatAgents"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { msg, T, useT } from "@/i18n"
import { createMobileLongPress } from "@/lib/mobileLongPress"
import {
  APP_LABELS,
  setSidebarDrill,
  sidebarAppDisplayName,
  sidebarAppMeta,
  useActiveAIAppId,
  useActiveAppProvider,
} from "./agentPane"
import AppAvatar from "./AppAvatar"
import {
  aiAppKey,
  chatAppsShowLabels,
  chatAppsTileStyle,
  hideChatApp,
  isChatAppHidden,
  messagingAppKey,
  setChatAppsTileStyle,
  showAllChatApps,
  showChatApp,
  toggleChatAppsLabels,
  toggleChatAppsTileStyle,
} from "./chatAppsPrefs"
import {
  type SidebarContextMenuTrigger,
  useSidebarContextMenus,
} from "./contextMenus/useSidebarContextMenus"

type SidebarAppEntry =
  | {
      key: string
      kind: "messaging"
      label: string
      provider: string
      mcpClient: false
      unread: number
      active: boolean
      app: { provider: string; total: number; pinned?: number; unread?: number }
    }
  | {
      key: string
      kind: "ai"
      label: string
      provider: string
      mcpClient: true
      unread: number
      active: boolean
      agent: ChatAgent
    }

/**
 * Connected first-party apps in the pane (Telegram, Slack, Discord… plus
 * backend-promoted AI apps like Claude, ChatGPT/Codex, Grok, Cursor…).
 *
 * Defaults to a compact home-screen tile grid (icon tiles, no text labels) so
 * accounts with many connected apps keep "Your agents" immediately reachable.
 * Users can toggle labels on/off, switch between neutral light-backdrop tiles
 * and solid brand-color tiles for contrast on any theme, and hide/restore apps.
 */
export default function ChatAppsSection(props: {
  apps: Accessor<
    readonly {
      provider: string
      total: number
      pinned?: number
      unread?: number
    }[]
  >
  aiApps?: Accessor<readonly ChatAgent[]>
  mobile?: boolean
  onNavigate?: () => void
}) {
  const t = useT()
  const contextMenus = useSidebarContextMenus()
  const longPress = createMobileLongPress({ enabled: () => !!props.mobile })
  onCleanup(longPress.dispose)
  const activeProvider = useActiveAppProvider()
  const activeAIAppId = useActiveAIAppId()
  const [editing, setEditing] = createSignal(false)

  const aiApps = () => props.aiApps?.() ?? []
  const showLabels = () => chatAppsShowLabels()
  const tileStyle = () => chatAppsTileStyle()

  // The agent rows' rule: phone home is a full-screen inbox, not a pane
  // beside an open chat, so nothing is marked selected there.
  const isActive = (provider: string): boolean =>
    !props.mobile && activeProvider() === provider

  const isAIAppActive = (agent: ChatAgent): boolean => {
    if (props.mobile) return false
    const active = activeAIAppId()
    return (
      !!active &&
      (active === agent.id ||
        (!!agent.mainThreadId && active === agent.mainThreadId))
    )
  }

  const aiAppName = (agent: ChatAgent): string =>
    sidebarAppDisplayName(agent) || t(msg("App"))

  const aiAppLogoKey = (agent: ChatAgent): string => {
    const meta = sidebarAppMeta(agent)
    return meta?.logoKey || meta?.slug || ""
  }

  const allEntries = createMemo<SidebarAppEntry[]>(() => [
    ...props.apps().map((app) => ({
      key: messagingAppKey(app.provider),
      kind: "messaging" as const,
      label: APP_LABELS[app.provider] ?? app.provider,
      provider: app.provider,
      mcpClient: false as const,
      unread: app.unread ?? 0,
      active: isActive(app.provider),
      app,
    })),
    ...aiApps().map((agent) => ({
      key: aiAppKey(agent.id),
      kind: "ai" as const,
      label: aiAppName(agent),
      provider: aiAppLogoKey(agent),
      mcpClient: true as const,
      unread: agent.unreadMessages ?? 0,
      active: isAIAppActive(agent),
      agent,
    })),
  ])

  const visibleEntries = createMemo(() =>
    allEntries().filter((entry) => !isChatAppHidden(entry.key))
  )
  const hiddenEntries = createMemo(() =>
    allEntries().filter((entry) => isChatAppHidden(entry.key))
  )

  const hasAny = () => allEntries().length > 0
  const heading = () =>
    aiApps().length > 0 ? t(msg("Apps")) : t(msg("Chat apps"))

  const tileIconSize = (): number => {
    if (props.mobile) return showLabels() ? 46 : 48
    return showLabels() ? 36 : 38
  }

  const scrollToTop = (anchor: HTMLElement | null) => {
    // Open the app's chats at their header, not at the offset the pane was scrolled to.
    const scroller = anchor?.closest(".studio-sidebar-scroll")
    if (scroller) scroller.scrollTop = 0
  }

  const openEntry = (entry: SidebarAppEntry, anchor: HTMLElement | null) => {
    scrollToTop(anchor)
    if (entry.kind === "messaging") {
      setSidebarDrill({ kind: "app", provider: entry.provider })
    } else {
      setSidebarDrill({ kind: "agent", agent: entry.agent })
    }
  }

  const openEntryContextMenu = (
    trigger: SidebarContextMenuTrigger,
    entry: SidebarAppEntry
  ) => {
    const anchor =
      "preventDefault" in trigger
        ? trigger.currentTarget instanceof HTMLElement
          ? trigger.currentTarget
          : null
        : (trigger.returnFocusTo ?? null)
    if (entry.kind === "messaging") {
      contextMenus.openAppContextMenu(trigger, entry.app, {
        onOpen: () => openEntry(entry, anchor),
        onHide: () => hideChatApp(entry.key),
        onNavigate: props.onNavigate,
      })
    } else {
      contextMenus.openAgentContextMenu(trigger, entry.agent, {
        onShowHistory: () => openEntry(entry, anchor),
        onHide: () => hideChatApp(entry.key),
        onNavigate: props.onNavigate,
      })
    }
  }

  const unreadAriaLabel = (count: number): string =>
    count === 1
      ? t(msg("1 unread message"))
      : t(msg("{{count}} unread messages"), { count })

  const labelsToggleLabel = () =>
    showLabels() ? t(msg("Hide app labels")) : t(msg("Show app labels"))

  const styleToggleLabel = () =>
    tileStyle() === "solid"
      ? t(msg("Use light tile backdrop"))
      : t(msg("Use solid color tiles"))

  return (
    <Show when={hasAny()}>
      <section
        class="bot-chat-apps"
        aria-label={heading()}
        data-editing={editing() ? "" : undefined}
      >
        <div class="bot-apps-head">
          <h3 class="bot-heading bot-apps-head__title">
            <span>{heading()}</span>
          </h3>
          <div class="bot-apps-head__actions">
            <Show when={!editing() && hiddenEntries().length > 0}>
              <button
                type="button"
                class="bot-apps-head__hidden-pill"
                data-testid="apps-hidden-count"
                aria-label={t(msg("Show {{count}} hidden apps"), {
                  count: hiddenEntries().length,
                })}
                onClick={() => setEditing(true)}
              >
                {t(msg("{{count}} hidden"), { count: hiddenEntries().length })}
              </button>
            </Show>
            <Tooltip
              placement="bottom"
              gutter={6}
              open={props.mobile ? false : undefined}
            >
              <TooltipTrigger
                type="button"
                class="bot-apps-head__btn"
                data-testid="apps-toggle-labels"
                aria-pressed={showLabels() ? "true" : "false"}
                aria-label={labelsToggleLabel()}
                title={props.mobile ? labelsToggleLabel() : undefined}
                onClick={() => toggleChatAppsLabels()}
              >
                <Type size={14} aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent class="bot-apps-tooltip">
                {labelsToggleLabel()}
              </TooltipContent>
            </Tooltip>
            <Tooltip
              placement="bottom"
              gutter={6}
              open={props.mobile ? false : undefined}
            >
              <TooltipTrigger
                type="button"
                class="bot-apps-head__btn"
                data-testid="apps-toggle-style"
                aria-pressed={tileStyle() === "solid" ? "true" : "false"}
                aria-label={styleToggleLabel()}
                title={props.mobile ? styleToggleLabel() : undefined}
                onClick={() => toggleChatAppsTileStyle()}
              >
                <Palette size={14} aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent class="bot-apps-tooltip">
                {styleToggleLabel()}
              </TooltipContent>
            </Tooltip>
            <Show
              when={editing()}
              fallback={
                <Tooltip
                  placement="bottom"
                  gutter={6}
                  open={props.mobile ? false : undefined}
                >
                  <TooltipTrigger
                    type="button"
                    class="bot-apps-head__btn"
                    data-testid="apps-edit-toggle"
                    aria-expanded="false"
                    aria-label={t(msg("Edit apps"))}
                    title={props.mobile ? t(msg("Edit apps")) : undefined}
                    onClick={() => setEditing(true)}
                  >
                    <SlidersHorizontal size={14} aria-hidden="true" />
                  </TooltipTrigger>
                  <TooltipContent class="bot-apps-tooltip">
                    {t(msg("Edit apps"))}
                  </TooltipContent>
                </Tooltip>
              }
            >
              <button
                type="button"
                class="bot-apps-head__done"
                data-testid="apps-edit-toggle"
                aria-expanded="true"
                onClick={() => setEditing(false)}
              >
                <T>Done</T>
              </button>
            </Show>
          </div>
        </div>

        <Show when={editing()}>
          <div class="bot-apps-edit-bar" data-testid="apps-edit-bar">
            <div
              class="bot-apps-style-switch"
              role="group"
              aria-label={t(msg("App tile style"))}
            >
              <button
                type="button"
                class="bot-apps-style-switch__opt"
                data-testid="apps-style-light"
                aria-pressed={tileStyle() === "light" ? "true" : "false"}
                onClick={() => setChatAppsTileStyle("light")}
              >
                <T>Light tiles</T>
              </button>
              <button
                type="button"
                class="bot-apps-style-switch__opt"
                data-testid="apps-style-solid"
                aria-pressed={tileStyle() === "solid" ? "true" : "false"}
                onClick={() => setChatAppsTileStyle("solid")}
              >
                <T>Color tiles</T>
              </button>
            </div>
          </div>
        </Show>

        <Show
          when={visibleEntries().length > 0}
          fallback={
            <Show when={!editing()}>
              <div class="bot-apps-empty" data-testid="apps-all-hidden">
                <span>
                  <T>All apps hidden</T>
                </span>
                <button
                  type="button"
                  class="bot-apps-empty__show"
                  onClick={() => setEditing(true)}
                >
                  <T>Manage</T>
                </button>
              </div>
            </Show>
          }
        >
          <ul
            class="bot-apps-grid"
            aria-label={heading()}
            data-labels={showLabels() ? "shown" : "hidden"}
            data-tile-style={tileStyle()}
          >
            <For each={visibleEntries()} keyed={(entry) => entry.key}>
              {(entry) => {
                const press = longPress.rowHandlers((trigger) => {
                  if (editing()) return
                  openEntryContextMenu(trigger, entry())
                })
                const buttonAriaLabel = () =>
                  editing()
                    ? t(msg("Hide {{name}}"), { name: entry().label })
                    : undefined
                const tooltipEnabled = () =>
                  !props.mobile && !showLabels() && !editing()
                return (
                  <li class="bot-app-item">
                    <Tooltip
                      placement="bottom"
                      gutter={6}
                      open={tooltipEnabled() ? undefined : false}
                    >
                      <TooltipTrigger
                        type="button"
                        class="bot-app-tile"
                        data-app-key={entry().key}
                        aria-current={
                          !editing() && entry().active ? "page" : undefined
                        }
                        aria-label={buttonAriaLabel()}
                        data-unread={entry().unread > 0 ? "" : undefined}
                        aria-keyshortcuts={
                          props.mobile && !editing() ? "Shift+F10" : undefined
                        }
                        onPointerDown={press.onPointerDown}
                        onPointerMove={press.onPointerMove}
                        onPointerUp={press.onPointerUp}
                        onPointerCancel={press.onPointerCancel}
                        onContextMenu={press.onContextMenu}
                        onKeyDown={press.onKeyDown}
                        onClick={(event: MouseEvent) => {
                          if (editing()) {
                            hideChatApp(entry().key)
                            return
                          }
                          if (longPress.consumeSuppressedClick(event)) return
                          openEntry(
                            entry(),
                            event.currentTarget instanceof HTMLElement
                              ? event.currentTarget
                              : null
                          )
                        }}
                      >
                        <span class="bot-app-tile__frame">
                          <AppAvatar
                            provider={entry().provider}
                            mcpClient={entry().mcpClient}
                            size={tileIconSize()}
                            active={!editing() && entry().active}
                            tileStyle={tileStyle()}
                          />
                          <Show when={editing()}>
                            <span
                              class="bot-app-tile__edit-badge bot-app-tile__edit-badge--hide"
                              aria-hidden="true"
                            >
                              <Minus size={11} stroke-width={3} />
                            </span>
                          </Show>
                        </span>
                        <Show
                          when={showLabels()}
                          fallback={
                            <span class="sr-only">{entry().label}</span>
                          }
                        >
                          <span class="bot-app-tile__label">
                            {entry().label}
                          </span>
                        </Show>
                        <Show when={!editing() && entry().unread > 0}>
                          <span
                            class="bot-app-tile__badge"
                            role="img"
                            aria-label={unreadAriaLabel(entry().unread)}
                          >
                            {entry().unread > 99 ? "99+" : entry().unread}
                          </span>
                        </Show>
                      </TooltipTrigger>
                      <Show when={tooltipEnabled()}>
                        <TooltipContent class="bot-apps-tooltip">
                          {entry().label}
                        </TooltipContent>
                      </Show>
                    </Tooltip>
                  </li>
                )
              }}
            </For>
          </ul>
        </Show>

        <Show when={editing() && hiddenEntries().length > 0}>
          <div class="bot-apps-hidden" data-testid="apps-hidden-area">
            <div class="bot-apps-hidden__head">
              <span class="bot-apps-hidden__title">
                {t(msg("Hidden ({{count}})"), {
                  count: hiddenEntries().length,
                })}
              </span>
              <button
                type="button"
                class="bot-apps-hidden__show-all"
                data-testid="apps-show-all"
                onClick={() => showAllChatApps()}
              >
                <T>Show all</T>
              </button>
            </div>
            <ul
              class="bot-apps-grid bot-apps-grid--hidden"
              aria-label={t(msg("Hidden apps"))}
              data-labels="shown"
              data-tile-style={tileStyle()}
            >
              <For each={hiddenEntries()} keyed={(entry) => entry.key}>
                {(entry) => (
                  <li class="bot-app-item">
                    <button
                      type="button"
                      class="bot-app-tile bot-app-tile--hidden"
                      data-app-key={entry().key}
                      aria-label={t(msg("Show {{name}}"), {
                        name: entry().label,
                      })}
                      onClick={() => showChatApp(entry().key)}
                    >
                      <span class="bot-app-tile__frame">
                        <AppAvatar
                          provider={entry().provider}
                          mcpClient={entry().mcpClient}
                          size={props.mobile ? 44 : 34}
                          tileStyle={tileStyle()}
                        />
                        <span
                          class="bot-app-tile__edit-badge bot-app-tile__edit-badge--show"
                          aria-hidden="true"
                        >
                          <Plus size={11} stroke-width={3} />
                        </span>
                      </span>
                      <span class="bot-app-tile__label">{entry().label}</span>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>
      </section>
    </Show>
  )
}
