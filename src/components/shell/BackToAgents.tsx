import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { T } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { sidebarDrill } from "./agentPane"
import { aiAppKey, messagingAppKey } from "./chatAppsPrefs"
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
      onKeyDown={(event) => {
        // All chats can focus Back before the opening Enter is released.
        if (event.key === "Enter" && event.repeat && !isComposingKey(event))
          event.preventDefault()
      }}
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
              if (
                drill?.kind === "app" ||
                (drill?.kind === "agent" && drill.appOrigin)
              ) {
                const key =
                  drill.kind === "app"
                    ? messagingAppKey(drill.provider)
                    : aiAppKey(drill.agent.id)
                const fromSearch =
                  drill.kind === "app"
                    ? drill.fromSearch
                    : drill.appOrigin === "search"
                const home = sidebar.closest(".is-mobile-home")
                const tile = sidebar.querySelector<HTMLButtonElement>(
                  `.bot-app-tile[data-app-key="${CSS.escape(key)}"]`
                )
                const target =
                  home?.querySelector<HTMLButtonElement>(
                    fromSearch ? ".mobile-home__search" : ".launcher__trigger"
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
