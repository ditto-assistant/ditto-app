import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { T } from "@/i18n"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { sidebarDrill } from "./agentPane"
import { messagingAppKey } from "./chatAppsPrefs"
import { BrandIcon } from "./Brand"

export default function BackToAgents(props: {
  onBack?: () => void
  returnToThread?: string
  onNavigate?: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  return (
    <button
      class="bot-threads__back"
      type="button"
      onClick={(event) => {
        if (props.onBack) {
          const thread = props.returnToThread
          const sidebar = event.currentTarget.closest(".bot-sidebar")
          const drill = sidebarDrill()
          if (
            event.detail === 0 &&
            sidebar &&
            (thread || drill?.kind === "app")
          ) {
            // Back replaces the history with newly mounted agent buttons.
            scheduleRestoreFocusIfDropped(() => {
              if (!sidebar.isConnected || sidebar.closest("[hidden], [inert]"))
                return
              if (drill?.kind === "app") {
                const home = sidebar.closest(".is-mobile-home")
                const tile = sidebar.querySelector<HTMLButtonElement>(
                  `.bot-app-tile[data-app-key="${CSS.escape(messagingAppKey(drill.provider))}"]`
                )
                const target =
                  home?.querySelector<HTMLButtonElement>(
                    drill.fromSearch
                      ? ".mobile-home__search"
                      : ".launcher__trigger"
                  ) ?? tile
                if (target) return target
              }
              const rows = sidebar.querySelectorAll<HTMLButtonElement>(
                "button[data-agent-thread]"
              )
              return (
                Array.from(rows).find(
                  (row) => row.dataset.agentThread === thread
                ) ??
                rows[0] ??
                sidebar.querySelector<HTMLButtonElement>(".bot-heading__action")
              )
            })
          }
          return props.onBack()
        }
        surfaces.openPrimary("chats")
        props.onNavigate?.()
      }}
    >
      <BrandIcon name="back" size={16} />
      <span>
        <T>Back to agents</T>
      </span>
    </button>
  )
}
