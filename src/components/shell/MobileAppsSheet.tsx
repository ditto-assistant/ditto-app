import { lazy, Loading, onSettled, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { msg, T, useT } from "@/i18n"
import ChatAppsSection from "./ChatAppsSection"
import type { useAgentPaneDirectory } from "./agentPane"
const DesktopSubscriptionLauncher = lazy(
  () => import("./DesktopSubscriptionLauncher")
)

export default function MobileAppsSheet(props: {
  pane: ReturnType<typeof useAgentPaneDirectory>
  close: () => void
  onConnect?: () => void
  onNavigate: () => void
  children: JSX.Element
}) {
  const t = useT()
  let sheet: HTMLDivElement | undefined
  let exitEditing: (() => void) | undefined
  onSettled(() => {
    if (sheet)
      return activateModalFocusTrap({
        modalElement: sheet,
        initialFocusTarget: sheet,
        onClose: () => (exitEditing ?? props.close)(),
      })
  })
  return (
    <div
      class="home-apps-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.close()
      }}
    >
      <div
        class="home-apps-sheet launcher"
        ref={sheet}
        role="dialog"
        data-modal-root="true"
        data-modal-z-index="130"
        aria-modal="true"
        aria-label={t(msg("Apps and tools"))}
        tabindex={-1}
      >
        <button type="button" class="home-apps-done" onClick={props.close}>
          <T>Close</T>
        </button>
        <ChatAppsSection
          mobile
          registerEditEscape={(exit) => {
            exitEditing = exit
          }}
          apps={props.pane.apps}
          aiApps={props.pane.aiApps}
          onConnect={props.onConnect}
          onNavigate={props.onNavigate}
          onDrill={() => {
            const scroller = sheet
              ?.closest(".is-mobile-home")
              ?.querySelector(".studio-sidebar-scroll")
            if (scroller) scroller.scrollTop = 0
            props.close()
          }}
        />
        <Loading fallback={null}>
          <DesktopSubscriptionLauncher mobile onNavigate={props.onNavigate} />
        </Loading>
        <Show
          when={
            props.onConnect &&
            !props.pane.apps().length &&
            !props.pane.aiApps().length
          }
        >
          <button type="button" class="home-connect" onClick={props.onConnect}>
            <T>Connect apps</T>
          </button>
        </Show>
        <h3 class="bot-heading">
          <T>Tools</T>
        </h3>
        {props.children}
      </div>
    </div>
  )
}
