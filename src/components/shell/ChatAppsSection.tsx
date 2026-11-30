import { For, onCleanup, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import { createMobileLongPress } from "@/lib/mobileLongPress"
import {
  APP_LABELS,
  setSidebarDrill,
  useActiveAppProvider,
  type useAgentPaneDirectory,
} from "./agentPane"
import AppAvatar from "./AppAvatar"
import { useSidebarContextMenus } from "./contextMenus/useSidebarContextMenus"

/**
 * Connected chat apps (Telegram, Slack, WhatsApp…) in the pane, each opening
 * its chat list in place. They were only in the launcher, and people looking
 * for their Telegram chats ended up in Settings › Connectors (DITTO-2191).
 * The list sits directly under Ditto, above "Your agents", so an account with
 * dozens of agents still sees it without scrolling (ditto-app#3743).
 * Hidden until an app has synced chats. Takes the pane's `apps` accessor so
 * the agent directory is not filtered a second time.
 */
export default function ChatAppsSection(props: {
  apps: ReturnType<typeof useAgentPaneDirectory>["apps"]
  mobile?: boolean
  onNavigate?: () => void
}) {
  const t = useT()
  const contextMenus = useSidebarContextMenus()
  const longPress = createMobileLongPress({ enabled: () => !!props.mobile })
  onCleanup(longPress.dispose)
  const activeProvider = useActiveAppProvider()
  // The agent rows' rule: phone home is a full-screen inbox, not a pane
  // beside an open chat, so nothing is marked selected there.
  const isActive = (provider: string): boolean =>
    !props.mobile && activeProvider() === provider

  const openApp = (provider: string, anchor: HTMLElement | null) => {
    // Open the app's chats at their header, not at the offset the pane was scrolled to.
    const scroller = anchor?.closest(".studio-sidebar-scroll")
    if (scroller) scroller.scrollTop = 0
    setSidebarDrill({ kind: "app", provider })
  }

  return (
    <Show when={props.apps().length}>
      <section class="bot-chat-apps" aria-label={t(msg("Chat apps"))}>
        <h3 class="bot-heading">
          <span>
            <T>Chat apps</T>
          </span>
        </h3>
        <ul class="bot-list" aria-label={t(msg("Chat apps"))}>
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
        </ul>
      </section>
    </Show>
  )
}
