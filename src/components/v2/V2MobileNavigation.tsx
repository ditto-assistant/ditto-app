import { For, Show } from "solid-js"
import { isActiveSearchCardSession } from "@/api/sessions"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import {
  v2CardSurfaceView,
  v2SelectedCardID,
} from "@/components/v2/v2CardSurfaceState"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import {
  shouldShowV2Dock,
  V2_DOCK_DESTINATIONS,
  V2_PRIMARY_DESTINATIONS,
  V2_SEARCH_DESTINATION,
  v2DestinationForSurface,
  type V2PrimaryDestination,
} from "@/lib/v2Shell"

export default function V2MobileNavigation() {
  return (
    <Show when={shouldShowV2Dock(mainSurface())}>
      {/* Distinct from the sidebar's "Primary navigation": two landmarks whose
          names differ only by a word are the same problem as two identical
          ones when you are moving by landmark. */}
      <nav class="v2-tab-bar" aria-label="Primary tabs">
        <div class="v2-dock-cluster">
          <For each={V2_DOCK_DESTINATIONS}>
            {(destination) => (
              <V2DestinationButton destination={destination.id} compact />
            )}
          </For>
        </div>
        <V2DestinationButton
          destination={V2_SEARCH_DESTINATION.id}
          compact
          detached
        />
      </nav>
    </Show>
  )
}

export function V2DestinationButton(props: {
  destination: V2PrimaryDestination
  compact?: boolean
  detached?: boolean
  onNavigate?: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  const { activeThreadId, sessions } = useThreads()
  const searchCardActive = () => {
    if (v2CardSurfaceView() !== "cards") return false
    const activeID = activeThreadId()
    if (activeID && v2SelectedCardID() === activeID) return true
    return (
      !!activeID &&
      sessions().some(
        (session) =>
          session.id === activeID && isActiveSearchCardSession(session)
      )
    )
  }
  const selected = () =>
    props.destination === "search"
      ? searchCardActive()
      : !searchCardActive() &&
        v2DestinationForSurface(mainSurface()) === props.destination
  const definition = () =>
    V2_PRIMARY_DESTINATIONS.find((item) => item.id === props.destination)!

  const navigate = (): void => {
    surfaces.openPrimary(props.destination)
    props.onNavigate?.()
  }

  return (
    <button
      type="button"
      class={props.compact ? "v2-tab-button" : "v2-sidebar-nav-button"}
      classList={{
        "is-selected": selected(),
        "is-detached-search": !!props.detached,
      }}
      aria-current={selected() ? "page" : undefined}
      aria-label={
        props.compact || props.detached ? definition().label : undefined
      }
      title={props.compact ? definition().label : undefined}
      onClick={navigate}
    >
      <V2Icon
        name={destinationIcon(props.destination)}
        class="v2-navigation-icon"
        data-v2-navigation-icon={props.destination}
        aria-hidden="true"
      />
      <span>
        <strong>{definition().label}</strong>
        <Show when={!props.compact}>
          <small>{destinationDescription(props.destination)}</small>
        </Show>
      </span>
    </button>
  )
}

function destinationIcon(destination: V2PrimaryDestination): V2IconName {
  switch (destination) {
    case "chats":
      return "chats"
    case "files":
      return "doc"
    case "friends":
      return "people"
    case "search":
      return "search"
  }
}

function destinationDescription(destination: V2PrimaryDestination): string {
  switch (destination) {
    case "chats":
      return "Conversations and decisions"
    case "friends":
      return "People and shared context"
    case "files":
      return "Files, memories, and graphs"
    case "search":
      return "Ask Ditto and shape an adaptive result"
  }
}
