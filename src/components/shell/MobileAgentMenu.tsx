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

/** Secondary chat actions share one touch target; drawers keep their owners. */
export default function MobileAgentMenu(props: {
  onOpen?: () => void
  triggerRef: (element: HTMLButtonElement) => void
  onHistory: () => void
  onSearch: () => void
  onMemory: () => void
  onNotifications: () => void
  onDetails: () => void
  onHome: () => void
  onTemporaryChat: () => void
}) {
  const t = useT()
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
          unreadNotificationCount() > 0
            ? t(msg("Chat actions, {{count}} unread notifications"), {
                count: unreadNotificationCount(),
              })
            : t(msg("Chat actions"))
        }
      >
        <BrandIcon name="more" />
        <Show when={unreadNotificationCount() > 0}>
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
        <DropdownMenuItem
          class="min-h-11"
          onSelect={() => (action = props.onHistory)}
        >
          <BrandIcon name="chats" /> {t(msg("Chat history"))}
        </DropdownMenuItem>
        <DropdownMenuItem
          class="min-h-11"
          onSelect={() => (action = props.onSearch)}
        >
          <BrandIcon name="search" /> {t(msg("Search this chat"))}
        </DropdownMenuItem>
        <DropdownMenuItem
          class="min-h-11"
          onSelect={() => (action = props.onDetails)}
        >
          <BrandIcon name="info" /> {t(msg("Chat details"))}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          class="min-h-11"
          onSelect={() => (action = props.onMemory)}
        >
          <BrandIcon name="memory-dropdown" /> {t(msg("Switch memory"))}
        </DropdownMenuItem>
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
        <DropdownMenuSeparator />
        <DropdownMenuItem
          class="min-h-11"
          onSelect={() => (action = props.onTemporaryChat)}
        >
          <BrandIcon name="temporary-chat" /> {t(msg("Temporary chat"))}
        </DropdownMenuItem>
        <DropdownMenuItem
          class="min-h-11"
          onSelect={() => (action = props.onHome)}
        >
          <BrandIcon name="home" /> {t(msg("Your home"))}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
