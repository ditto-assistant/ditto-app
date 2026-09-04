import { For, Show } from "solid-js"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  shouldShowV2Dock,
  V2_DOCK_DESTINATIONS,
  V2_PRIMARY_DESTINATIONS,
  V2_TEMPORARY_DESTINATION,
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
          destination={V2_TEMPORARY_DESTINATION.id}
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
  suppressSelection?: boolean
}) {
  const surfaces = useSurfaceCoordinator()
  const selected = () =>
    !props.suppressSelection &&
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
        "is-detached-temporary": !!props.detached,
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
    case "temporary":
      return "clock"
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
    case "temporary":
      return "Chats that are never saved to memory"
  }
}
