import { For, Show } from "solid-js"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import {
  V2_PRIMARY_DESTINATIONS,
  V2_TEMPORARY_DESTINATION,
  v2DestinationForSurface,
  type V2PrimaryDestination,
} from "@/lib/v2Shell"

/** Mobile primary destinations live in the drawer, never below the composer. */
export default function V2MobileNavigation(props: { onNavigate?: () => void }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  return (
    <nav
      class="v2-mobile-primary-navigation"
      aria-label={t(msg("Primary navigation"))}
    >
      <For
        each={[
          ...V2_PRIMARY_DESTINATIONS.filter((item) => item.id !== "chats"),
          V2_TEMPORARY_DESTINATION,
        ]}
      >
        {(destination) => (
          <V2DestinationButton
            destination={destination.id}
            compact
            onNavigate={props.onNavigate}
            suppressSelection={mainSurface() === "settings"}
          />
        )}
      </For>
      <button
        type="button"
        class="v2-tab-button"
        classList={{ "is-selected": mainSurface() === "settings" }}
        aria-current={mainSurface() === "settings" ? "page" : undefined}
        aria-label={t(msg("Settings"))}
        title={t(msg("Settings"))}
        onClick={() => {
          props.onNavigate?.()
          surfaces.openSettings()
        }}
      >
        <V2Icon name="sliders" class="v2-navigation-icon" aria-hidden="true" />
        <span>
          <strong>{t(msg("Settings"))}</strong>
        </span>
      </button>
    </nav>
  )
}

export function V2DestinationButton(props: {
  destination: V2PrimaryDestination
  compact?: boolean
  detached?: boolean
  onNavigate?: () => void
  suppressSelection?: boolean
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const selected = () =>
    !props.suppressSelection &&
    v2DestinationForSurface(mainSurface()) === props.destination
  const definition = () =>
    [...V2_PRIMARY_DESTINATIONS, V2_TEMPORARY_DESTINATION].find(
      (item) => item.id === props.destination
    )!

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
        props.compact || props.detached ? t(definition().label) : undefined
      }
      title={props.compact ? t(definition().label) : undefined}
      onClick={navigate}
    >
      <V2Icon
        name={destinationIcon(props.destination)}
        class="v2-navigation-icon"
        data-v2-navigation-icon={props.destination}
        aria-hidden="true"
      />
      <span>
        <strong>{t(definition().label)}</strong>
        <Show when={!props.compact}>
          <small>{t(destinationDescription(props.destination))}</small>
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
    case "ai":
      return "agents-settings"
    case "connections":
      return "connections-settings"
    case "friends":
      return "people"
    case "temporary":
      return "temporary-chat"
  }
}

/** Returns a `msg()`-marked source string; callers translate with `t()`. */
function destinationDescription(destination: V2PrimaryDestination): string {
  switch (destination) {
    case "chats":
      return msg("Conversations and decisions")
    case "friends":
      return msg("People and shared context")
    case "files":
      return msg("Files, folders, and tasks")
    case "ai":
      return msg("Agents, workflows, and memory")
    case "connections":
      return msg("Connected services and tools")
    case "temporary":
      return msg("Chats that are never saved to memory")
  }
}
