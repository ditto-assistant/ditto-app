import { onCleanup, Show } from "solid-js"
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
  onTemporaryChat?: () => void
}) {
  const t = useT()
  // Unread notifications are only pointed at when the menu offers them.
  const unread = () => (props.onNotifications ? unreadNotificationCount() : 0)
  let action: (() => void) | undefined
  return (
    <DropdownMenu
      placement="bottom-end"
      gutter={6}
      onOpenChange={(open) => {
        if (open) props.onOpen?.()
      }}
    >
      <DropdownMenuTrigger
        ref={(element: HTMLButtonElement) => {
          props.triggerRef(element)
          // Kobalte opens even after preventDefault, so intercept repeats first.
          const stopRepeat = (event: KeyboardEvent) => {
            if (!event.repeat || (event.key !== "Enter" && event.key !== " "))
              return
            event.preventDefault()
            event.stopPropagation()
          }
          element.addEventListener("keydown", stopRepeat, true)
          onCleanup(() =>
            element.removeEventListener("keydown", stopRepeat, true)
          )
        }}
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
        class="floating-menu portal-scope mobile-agent-menu-content w-60"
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
            <BrandIcon name="bell" />
            <span class="min-w-0 wrap-anywhere">{t(msg("Notifications"))}</span>
            <Show when={unreadNotificationCount() > 0}>
              <span class="ml-auto shrink-0 text-xs text-muted-foreground">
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
            props.onTemporaryChat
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
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
