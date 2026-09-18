import type { Component } from "solid-js"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  type V2ChatsOrganize,
  v2ChatsOrganizeLabel,
  type V2ChatsSort,
  v2ChatsSortLabel,
} from "@/components/v2/v2ChatsSidebarPrefs"
import { useV2ChatsSidebarPrefs } from "@/hooks/useV2ChatsSidebarPrefs"
import { msg, T, useT } from "@/i18n"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

/**
 * The Chats rail's overflow menu: how the rail is organized, how it is sorted,
 * and whether that choice stays on this device.
 *
 * Rendered from BOTH shell headers (desktop context pane and the mobile Chats
 * drawer), which are never mounted together. The state behind it is
 * module-level in useV2ChatsSidebarPrefs, so either instance drives the list.
 *
 * The mutually-exclusive choices are `DropdownMenuRadioItem`s rather than the
 * item-plus-trailing-check pattern used elsewhere: only the radio primitive
 * emits `role="menuitemradio"` + `aria-checked`, so the current value is
 * actually announced instead of being a visual-only tick.
 */
export const V2ChatsSidebarMenu: Component<{
  variant?: "desktop" | "mobile"
  onNavigate?: () => void
}> = (props) => {
  const t = useT()
  const prefs = useV2ChatsSidebarPrefs()
  const surfaces = useSurfaceCoordinator()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        as="button"
        type="button"
        class={
          props.variant === "mobile"
            ? "v2-mobile-chats-action"
            : "v2-desktop-context-action is-quiet"
        }
        aria-label={t(msg("Chats sidebar options"))}
        title={t(msg("Chats sidebar options"))}
      >
        <V2Icon name="more" />
      </DropdownMenuTrigger>

      <DropdownMenuContent class="v2-floating-menu v2-portal-scope">
        <DropdownMenuItem
          onSelect={() => {
            surfaces.openArchive()
            props.onNavigate?.()
          }}
        >
          <V2Icon name="archived-settings" aria-hidden="true" />
          <T>Archive</T>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger class="v2-composer-context-menu-item">
            <span>
              <T>Organize sidebar</T>
            </span>
            <span class="v2-composer-menu-value">
              {t(v2ChatsOrganizeLabel(prefs.organize()))}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent class="v2-floating-menu v2-portal-scope">
            <DropdownMenuRadioGroup
              value={prefs.organize()}
              onChange={(value) => prefs.setOrganize(value as V2ChatsOrganize)}
            >
              <DropdownMenuRadioItem value="by-agent">
                <T>By agent</T>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="one-list">
                <T>Recents with sources</T>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger class="v2-composer-context-menu-item">
            <span>
              <T>Sort chats by</T>
            </span>
            <span class="v2-composer-menu-value">
              {t(v2ChatsSortLabel(prefs.sort()))}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent class="v2-floating-menu v2-portal-scope">
            <DropdownMenuRadioGroup
              value={prefs.sort()}
              onChange={(value) => prefs.setSort(value as V2ChatsSort)}
            >
              <DropdownMenuRadioItem value="priority">
                <T>Priority</T>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="updated">
                <T>Last updated</T>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="manual">
                <T>Manual order</T>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            {/* Manual order is a graph-scoped list of ids, so it is not worth
                syncing; say so rather than let it look broken on a second
                device. */}
            <p class="v2-composer-context-menu-note">
              <T>Manual order is saved on this device.</T>
            </p>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={prefs.deviceOnly()}
          onChange={(checked) => prefs.setDeviceOnly(checked)}
        >
          <T>Only on this device</T>
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default V2ChatsSidebarMenu
