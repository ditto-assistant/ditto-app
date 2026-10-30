import { For, Show } from "solid-js"
import { BrandIcon, type IconName } from "@/components/shell/Brand"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { msg, useT } from "@/i18n"
import {
  ALL_DESTINATIONS,
  destinationForSurface,
  navigationEntryIsCurrent,
  PRIMARY_DESTINATIONS,
  type PrimaryDestination,
  TEMPORARY_DESTINATION,
} from "@/lib/shell"

/** Mobile primary destinations live in the drawer, never below the composer. */
export default function MobileNavigation(props: { onNavigate?: () => void }) {
  const t = useT()
  return (
    <nav
      class="mobile-primary-navigation"
      aria-label={t(msg("Primary navigation"))}
    >
      <For each={[...PRIMARY_DESTINATIONS, TEMPORARY_DESTINATION]}>
        {(destination) => (
          <DestinationButton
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

export function DestinationButton(props: {
  destination: PrimaryDestination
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
    navigationEntryIsCurrent(
      props.destination,
      destinationForSurface(mainSurface())
    )
  const definition = () =>
    ALL_DESTINATIONS.find((item) => item.id === props.destination)!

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
        props.compact ? "tab-button" : "sidebar-nav-button",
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
      <BrandIcon
        name={destinationIcon(props.destination)}
        class="navigation-icon"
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

export function destinationIcon(destination: PrimaryDestination): IconName {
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
function destinationDescription(destination: PrimaryDestination): string {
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
