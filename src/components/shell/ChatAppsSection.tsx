import { For, Show } from "solid-js"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { msg, T, useT } from "@/i18n"
import {
  APP_LABELS,
  setSidebarDrill,
  type useAgentPaneDirectory,
} from "./agentPane"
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
}) {
  const t = useT()
  const contextMenus = useSidebarContextMenus()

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
            {(app) => (
              <li class="bot-row">
                <button
                  type="button"
                  class="bot-row__open"
                  data-unread={(app().unread ?? 0) > 0 ? "" : undefined}
                  onClick={(event) => {
                    // Open the app's chats at their header, not at the
                    // offset the pane was scrolled to.
                    const scroller = event.currentTarget.closest(
                      ".studio-sidebar-scroll"
                    )
                    if (scroller) scroller.scrollTop = 0
                    setSidebarDrill({ kind: "app", provider: app().provider })
                  }}
                  onContextMenu={(event) =>
                    contextMenus.openAppContextMenu(event, app(), {
                      onOpen: () =>
                        setSidebarDrill({
                          kind: "app",
                          provider: app().provider,
                        }),
                    })
                  }
                >
                  <span class="bot-row__logo" aria-hidden="true">
                    <ConnectorLogo provider={app().provider} size={20} />
                  </span>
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
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  )
}
