import { For, Show } from "solid-js"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import {
  V2_ALL_DESTINATIONS,
  V2_MORE_DESTINATIONS,
  V2_PRIMARY_DESTINATIONS,
  v2DestinationForSurface,
  v2NavigationEntryIsCurrent,
  type V2PrimaryDestination,
} from "@/lib/v2Shell"
import { V2Icon, type V2IconName } from "./V2Brand"
import "./V2MobileDestinationMenu.css"

const icons: Record<V2PrimaryDestination, V2IconName> = {
  chats: "chats",
  code: "code-mode",
  files: "doc",
  studio: "image",
  ai: "customize",
  connections: "connections-settings",
  friends: "people",
  temporary: "temporary-chat",
}

/** Keep every app section reachable without a vertical navigation stack. */
export default function V2MobileDestinationMenu(props: {
  onNavigate?: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const current = () => v2DestinationForSurface(mainSurface())
  const selected = (id: V2PrimaryDestination) =>
    mainSurface() !== "settings" &&
    mainSurface() !== "archived" &&
    v2NavigationEntryIsCurrent(id, current())
  const label = (id: V2PrimaryDestination) =>
    id === "temporary"
      ? t(msg("Temporary chat"))
      : t(V2_ALL_DESTINATIONS.find((item) => item.id === id)!.label)
  const currentLabel = () => {
    if (mainSurface() === "settings") return t(msg("Settings"))
    if (mainSurface() === "archived") return t(msg("Archive"))
    const entry = V2_PRIMARY_DESTINATIONS.find((item) => selected(item.id))
    return label(entry?.id ?? current() ?? "chats")
  }
  const go = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  const Destination = (item: { id: V2PrimaryDestination }) => (
    <DropdownMenuItem
      class="v2-mobile-destination-item"
      aria-current={selected(item.id) ? "page" : undefined}
      onSelect={() => go(() => surfaces.openPrimary(item.id))}
    >
      <V2Icon name={icons[item.id]} size={18} aria-hidden="true" />
      <span>{label(item.id)}</span>
      <Show when={selected(item.id)}>
        <V2Icon
          name="check"
          size={16}
          class="v2-mobile-destination-current"
          aria-hidden="true"
        />
      </Show>
    </DropdownMenuItem>
  )
  return (
    <DropdownMenu modal={false} placement="bottom-start" gutter={4}>
      <DropdownMenuTrigger
        type="button"
        class="v2-mobile-destination-trigger"
        aria-label={t(msg("Switch app section: {{section}}"), {
          section: currentLabel(),
        })}
      >
        <span>{currentLabel()}</span>
        <V2Icon name="down" size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="v2-floating-menu v2-portal-scope v2-mobile-destination-menu">
        <For each={V2_PRIMARY_DESTINATIONS}>
          {(item) => <Destination id={item.id} />}
        </For>
        <DropdownMenuSeparator />
        <For each={V2_MORE_DESTINATIONS}>{(id) => <Destination id={id} />}</For>
        <DropdownMenuItem
          class="v2-mobile-destination-item"
          aria-current={mainSurface() === "archived" ? "page" : undefined}
          onSelect={() => go(surfaces.openArchive)}
        >
          <V2Icon name="folder" size={18} aria-hidden="true" />
          <span>
            <T>Archive</T>
          </span>
          <Show when={mainSurface() === "archived"}>
            <V2Icon
              name="check"
              size={16}
              class="v2-mobile-destination-current"
              aria-hidden="true"
            />
          </Show>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
