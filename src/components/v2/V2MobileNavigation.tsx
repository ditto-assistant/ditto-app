import { For, Show } from "solid-js"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { msg, useT } from "@/i18n"
import {
  V2_ALL_DESTINATIONS,
  V2_PRIMARY_DESTINATIONS,
  V2_TEMPORARY_DESTINATION,
  v2DestinationForSurface,
  v2NavigationEntryIsCurrent,
  type V2PrimaryDestination,
} from "@/lib/v2Shell"

/** Mobile primary destinations live in the drawer, never below the composer. */
export default function V2MobileNavigation(props: { onNavigate?: () => void }) {
  const t = useT()
  return (
    <nav
      class="v2-mobile-primary-navigation"
      aria-label={t(msg("Primary navigation"))}
    >
      <For each={[...V2_PRIMARY_DESTINATIONS, V2_TEMPORARY_DESTINATION]}>
        {(destination) => (
          <V2DestinationButton
            destination={destination.id}
            compact
            onNavigate={props.onNavigate}
            suppressSelection={mainSurface() === "settings"}
          />
        )}
      </For>
    </nav>
  )
}

export function V2DestinationButton(props: {
  destination: V2PrimaryDestination
  compact?: boolean
  detached?: boolean
  onNavigate?: () => void
  suppressSelection?: boolean
  /** Icon-only presentation (the collapsed rail) names itself on hover. */
  tooltip?: boolean
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const selected = () =>
    !props.suppressSelection &&
    v2NavigationEntryIsCurrent(
      props.destination,
      v2DestinationForSurface(mainSurface())
    )
  const definition = () =>
    V2_ALL_DESTINATIONS.find((item) => item.id === props.destination)!

  const href = () => {
    const graph = activeGraphAlias()
    return `${definition().path}${graph && graph !== "main" ? `?graph=${encodeURIComponent(graph)}` : ""}`
  }
  const navigate = (event: MouseEvent): void => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return
    event.preventDefault()
    surfaces.openPrimary(props.destination)
    props.onNavigate?.()
  }

  return (
    <a
      href={href()}
      class={[
        props.compact ? "v2-tab-button" : "v2-sidebar-nav-button",
        {
          "is-selected": selected(),
          "is-detached-temporary": !!props.detached,
        },
      ]}
      aria-current={selected() ? "page" : undefined}
      aria-label={t(definition().label)}
      title={props.compact || props.tooltip ? t(definition().label) : undefined}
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
    </a>
  )
}

export function destinationIcon(destination: V2PrimaryDestination): V2IconName {
  switch (destination) {
    case "chats":
      return "chats"
    case "code":
      return "code-mode"
    case "files":
      return "doc"
    case "studio":
      return "image"
    case "ai":
      return "customize"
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
    case "code":
      return msg("Code tasks on your repositories")
    case "friends":
      return msg("People and shared context")
    case "files":
      return msg("Files, folders, and tasks")
    case "studio":
      return msg("Start documents and continue in Library")
    case "ai":
      return msg("Agents, workflows, models, apps, and tools")
    case "connections":
      return msg("Connected services and tools")
    case "temporary":
      return msg("Chats that are never saved to memory")
  }
}
