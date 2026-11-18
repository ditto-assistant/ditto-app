import { Show } from "solid-js"
import { BrandIcon } from "./Brand"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { unreadNotificationCount } from "@/components/notifications/notificationList"
import { msg, useT } from "@/i18n"

/**
 * Secondary chat actions share one touch target; drawers keep their owners.
 * An action left out is not offered: conversational onboarding (DITTO-2775)
 * hands the menu only what the person's stage has revealed.
 */
export default function MobileAgentMenu(props: {
  onOpen?: () => void
  triggerRef: (element: HTMLButtonElement) => void
  onHistory?: () => void
  onSearch?: () => void
  onMemory?: () => void
  onNotifications?: () => void
  onDetails?: () => void
  onHome?: () => void
  onTemporaryChat?: () => void
}) {
  const t = useT()
  // Unread notifications are only pointed at when the menu offers them.
  const unread = () => (props.onNotifications ? unreadNotificationCount() : 0)
  let action: (() => void) | undefined
  return (
    <DropdownMenu
      placement="bottom-end"
      onOpenChange={(open) => {
        if (open) props.onOpen?.()
      }}
    >
      <DropdownMenuTrigger
        ref={props.triggerRef}
        class="studio-icon-button mobile-agent-menu-trigger"
        aria-label={
          unread() > 0
            ? t(msg("Chat actions, {{count}} unread notifications"), {
                count: unread(),
              })
            : t(msg("Chat actions"))
        }
      >
        <BrandIcon name="more" />
        <Show when={unread() > 0}>
          <span class="mobile-agent-menu-unread" aria-hidden="true" />
        </Show>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        class="w-60"
        onCloseAutoFocus={(event) => {
          const next = action
          action = undefined
          if (!next) return
          // Let Kobalte release its modal lock before a drawer takes focus.
          event.preventDefault()
          next()
        }}
      >
        <Show when={props.onHistory}>
          <DropdownMenuItem
            class="min-h-11"
            onSelect={() => (action = props.onHistory)}
          >
            <BrandIcon name="chats" /> {t(msg("Chat history"))}
          </DropdownMenuItem>
        </Show>
        <Show when={props.onSearch}>
          <DropdownMenuItem
            class="min-h-11"
            onSelect={() => (action = props.onSearch)}
          >
            <BrandIcon name="search" /> {t(msg("Search this chat"))}
          </DropdownMenuItem>
        </Show>
        <Show when={props.onDetails}>
          <DropdownMenuItem
            class="min-h-11"
            onSelect={() => (action = props.onDetails)}
          >
            <BrandIcon name="info" /> {t(msg("Chat details"))}
          </DropdownMenuItem>
        </Show>
        <Show
          when={
            (props.onHistory || props.onSearch || props.onDetails) &&
            (props.onMemory || props.onNotifications)
          }
        >
          <DropdownMenuSeparator />
        </Show>
        <Show when={props.onMemory}>
          <DropdownMenuItem
            class="min-h-11"
            onSelect={() => (action = props.onMemory)}
          >
            <BrandIcon name="memory-dropdown" /> {t(msg("Switch memory"))}
          </DropdownMenuItem>
        </Show>
        <Show when={props.onNotifications}>
          <DropdownMenuItem
            class="min-h-11"
            onSelect={() => (action = props.onNotifications)}
          >
            <BrandIcon name="bell" /> {t(msg("Notifications"))}
            <Show when={unreadNotificationCount() > 0}>
              <span class="ml-auto text-xs text-muted-foreground">
                {unreadNotificationCount()}
              </span>
            </Show>
          </DropdownMenuItem>
        </Show>
        <Show
          when={
            (props.onHistory ||
              props.onSearch ||
              props.onDetails ||
              props.onMemory ||
              props.onNotifications) &&
            (props.onTemporaryChat || props.onHome)
          }
        >
          <DropdownMenuSeparator />
        </Show>
        <Show when={props.onTemporaryChat}>
          <DropdownMenuItem
            class="min-h-11"
            onSelect={() => (action = props.onTemporaryChat)}
          >
            <BrandIcon name="temporary-chat" /> {t(msg("Temporary chat"))}
          </DropdownMenuItem>
        </Show>
        <Show when={props.onHome}>
          <DropdownMenuItem
            class="min-h-11"
            onSelect={() => (action = props.onHome)}
          >
            <BrandIcon name="home" /> {t(msg("Your home"))}
          </DropdownMenuItem>
        </Show>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
