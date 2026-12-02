import { For, onCleanup, Show } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import { msg, useT } from "@/i18n"
import { createMobileLongPress } from "@/lib/mobileLongPress"
import {
  APP_LABELS,
  isOtherAppsContainer,
  setSidebarDrill,
  sidebarAppMeta,
  useActiveAIAppId,
  useActiveAppProvider,
  type useAgentPaneDirectory,
} from "./agentPane"
import AppAvatar from "./AppAvatar"
import { useSidebarContextMenus } from "./contextMenus/useSidebarContextMenus"

/**
 * Connected first-party apps in the pane (Telegram, Slack, Discord… plus
 * backend-promoted AI apps like Claude, ChatGPT/Codex, Grok, Cursor…), each
 * opening its thread list in place. Sits directly under Ditto, above "Your
 * agents", so accounts with dozens of agents reach their apps without
 * scrolling (DITTO-2191, ditto-app#3743).
 */
export default function ChatAppsSection(props: {
  apps: ReturnType<typeof useAgentPaneDirectory>["apps"]
  aiApps?: ReturnType<typeof useAgentPaneDirectory>["aiApps"]
  mobile?: boolean
  onNavigate?: () => void
}) {
  const t = useT()
  const contextMenus = useSidebarContextMenus()
  const longPress = createMobileLongPress({ enabled: () => !!props.mobile })
  onCleanup(longPress.dispose)
  const activeProvider = useActiveAppProvider()
  const activeAIAppId = useActiveAIAppId()
  const aiApps = () => props.aiApps?.() ?? []
  const hasAny = () => props.apps().length > 0 || aiApps().length > 0
  const heading = () =>
    aiApps().length > 0 ? t(msg("Apps")) : t(msg("Chat apps"))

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
    isOtherAppsContainer(agent)
      ? t(msg("Other apps"))
      : agent.name || sidebarAppMeta(agent)?.slug || t(msg("App"))

  const aiAppLogoKey = (agent: ChatAgent): string => {
    const meta = sidebarAppMeta(agent)
    return meta?.logoKey || meta?.slug || ""
  }

  const scrollToTop = (anchor: HTMLElement | null) => {
    // Open the app's chats at their header, not at the offset the pane was scrolled to.
    const scroller = anchor?.closest(".studio-sidebar-scroll")
    if (scroller) scroller.scrollTop = 0
  }

  const openApp = (provider: string, anchor: HTMLElement | null) => {
    scrollToTop(anchor)
    setSidebarDrill({ kind: "app", provider })
  }

  const openAIApp = (agent: ChatAgent, anchor: HTMLElement | null) => {
    scrollToTop(anchor)
    setSidebarDrill({ kind: "agent", agent })
  }

  return (
    <Show when={hasAny()}>
      <section class="bot-chat-apps" aria-label={heading()}>
        <h3 class="bot-heading">
          <span>{heading()}</span>
        </h3>
        <ul class="bot-list" aria-label={heading()}>
          <For each={props.apps()} keyed={(app) => app.provider}>
            {(app) => {
              const press = longPress.rowHandlers((trigger) => {
                const anchor =
                  "preventDefault" in trigger
                    ? trigger.currentTarget instanceof HTMLElement
                      ? trigger.currentTarget
                      : null
                    : trigger.returnFocusTo
                contextMenus.openAppContextMenu(trigger, app(), {
                  onOpen: () => openApp(app().provider, anchor),
                  onNavigate: props.onNavigate,
                })
              })
              return (
                <li class="bot-row">
                  {/* The agent rows' line, so an app row takes the same
                      hover, focus and selected treatment (BotSidebar.css). */}
                  <div class="bot-row__line">
                    <button
                      type="button"
                      class="bot-row__open"
                      aria-current={
                        isActive(app().provider) ? "page" : undefined
                      }
                      data-unread={(app().unread ?? 0) > 0 ? "" : undefined}
                      aria-keyshortcuts={props.mobile ? "Shift+F10" : undefined}
                      onPointerDown={press.onPointerDown}
                      onPointerMove={press.onPointerMove}
                      onPointerUp={press.onPointerUp}
                      onPointerCancel={press.onPointerCancel}
                      onContextMenu={press.onContextMenu}
                      onKeyDown={press.onKeyDown}
                      onClick={(event) => {
                        if (longPress.consumeSuppressedClick(event)) return
                        openApp(app().provider, event.currentTarget)
                      }}
                    >
                      <AppAvatar
                        provider={app().provider}
                        size={36}
                        active={isActive(app().provider)}
                      />
                      <span class="bot-row__copy">
                        <span class="bot-row__name">
                          {APP_LABELS[app().provider] ?? app().provider}
                        </span>
                      </span>
                      <Show when={(app().unread ?? 0) > 0}>
                        <span
                          class="bot-row__count"
                          role="img"
                          aria-label={
                            app().unread === 1
                              ? t(msg("1 unread message"))
                              : t(msg("{{count}} unread messages"), {
                                  count: app().unread ?? 0,
                                })
                          }
                        >
                          {app().unread! > 99 ? "99+" : app().unread}
                        </span>
                      </Show>
                    </button>
                  </div>
                </li>
              )
            }}
          </For>
          <For each={aiApps()} keyed={(agent) => agent.id}>
            {(agent) => {
              const press = longPress.rowHandlers((trigger) => {
                const anchor =
                  "preventDefault" in trigger
                    ? trigger.currentTarget instanceof HTMLElement
                      ? trigger.currentTarget
                      : null
                    : trigger.returnFocusTo
                contextMenus.openAgentContextMenu(trigger, agent(), {
                  onOpen: () => openAIApp(agent(), anchor),
                  onShowHistory: () => openAIApp(agent(), anchor),
                  onNavigate: props.onNavigate,
                })
              })
              const unread = () => agent().unreadMessages ?? 0
              return (
                <li class="bot-row">
                  <div class="bot-row__line">
                    <button
                      type="button"
                      class="bot-row__open"
                      aria-current={isAIAppActive(agent()) ? "page" : undefined}
                      data-unread={unread() > 0 ? "" : undefined}
                      aria-keyshortcuts={props.mobile ? "Shift+F10" : undefined}
                      onPointerDown={press.onPointerDown}
                      onPointerMove={press.onPointerMove}
                      onPointerUp={press.onPointerUp}
                      onPointerCancel={press.onPointerCancel}
                      onContextMenu={press.onContextMenu}
                      onKeyDown={press.onKeyDown}
                      onClick={(event) => {
                        if (longPress.consumeSuppressedClick(event)) return
                        openAIApp(agent(), event.currentTarget)
                      }}
                    >
                      <AppAvatar
                        provider={aiAppLogoKey(agent())}
                        mcpClient
                        size={36}
                        active={isAIAppActive(agent())}
                      />
                      <span class="bot-row__copy">
                        <span class="bot-row__name">{aiAppName(agent())}</span>
                      </span>
                      <Show when={unread() > 0}>
                        <span
                          class="bot-row__count"
                          role="img"
                          aria-label={
                            unread() === 1
                              ? t(msg("1 unread message"))
                              : t(msg("{{count}} unread messages"), {
                                  count: unread(),
                                })
                          }
                        >
                          {unread() > 99 ? "99+" : unread()}
                        </span>
                      </Show>
                    </button>
                  </div>
                </li>
              )
            }}
          </For>
        </ul>
      </section>
    </Show>
  )
}
