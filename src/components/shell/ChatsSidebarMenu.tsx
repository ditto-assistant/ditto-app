import type { Component } from "solid-js"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { BrandIcon } from "@/components/shell/Brand"
import {
  type ChatsOrganize,
  chatsOrganizeLabel,
  type ChatsSort,
  chatsSortLabel,
} from "@/components/shell/chatsSidebarPrefs"
import { useChatsSidebarPrefs } from "@/hooks/useChatsSidebarPrefs"
import { msg, T, useT } from "@/i18n"

/**
 * The Chats rail's overflow menu: how the rail is organized, how it is sorted,
 * and whether that choice stays on this device.
 *
 * Rendered from BOTH shell headers (desktop context pane and the mobile Chats
 * drawer), which are never mounted together. The state behind it is
 * module-level in useChatsSidebarPrefs, so either instance drives the list.
 *
 * The mutually-exclusive choices are `DropdownMenuRadioItem`s rather than the
 * item-plus-trailing-check pattern used elsewhere: only the radio primitive
 * emits `role="menuitemradio"` + `aria-checked`, so the current value is
 * actually announced instead of being a visual-only tick.
 */
export const ChatsSidebarMenu: Component<{
  variant?: "desktop" | "mobile"
}> = (props) => {
  const t = useT()
  const prefs = useChatsSidebarPrefs()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        as="button"
        type="button"
        class={
          props.variant === "mobile"
            ? "mobile-chats-action"
            : "desktop-context-action is-quiet"
        }
        aria-label={t(msg("Chats sidebar options"))}
        title={t(msg("Chats sidebar options"))}
      >
        <BrandIcon name="more" />
      </DropdownMenuTrigger>

      <DropdownMenuContent class="floating-menu portal-scope">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger class="composer-context-menu-item">
            <span>
              <T>Show</T>
            </span>
            <span class="composer-menu-value">
              {t(chatsOrganizeLabel(prefs.organize()))}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent class="floating-menu portal-scope">
            <DropdownMenuRadioGroup
              value={prefs.organize()}
              onChange={(value) => prefs.setOrganize(value as ChatsOrganize)}
            >
              <DropdownMenuRadioItem value="by-agent">
                <T>Dittos</T>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="by-app">
                <T>Apps</T>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="one-list">
                <T>Recents</T>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger class="composer-context-menu-item">
            <span>
              <T>Sort chats by</T>
            </span>
            <span class="composer-menu-value">
              {t(chatsSortLabel(prefs.sort()))}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent class="floating-menu portal-scope">
            <DropdownMenuRadioGroup
              value={prefs.sort()}
              onChange={(value) => prefs.setSort(value as ChatsSort)}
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
            <p class="composer-context-menu-note">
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

export default ChatsSidebarMenu
