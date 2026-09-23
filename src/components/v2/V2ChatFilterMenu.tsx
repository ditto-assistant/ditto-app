import { createSignal, createUniqueId, Show } from "solid-js"
import { Archive, ListFilter } from "lucide-solid"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { V2ChatsOrganize } from "./v2ChatsSidebarPrefs"
import { msg, T, useT } from "@/i18n"

export default function V2ChatFilterMenu(props: {
  value: V2ChatsOrganize
  onChange: (value: V2ChatsOrganize) => void
  onOpenArchive?: () => void
}) {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const id = createUniqueId()
  const label = () =>
    t(msg("Filter chats: {{filter}}"), {
      filter: t(
        props.value === "by-agent"
          ? msg("Dittos")
          : props.value === "by-app"
            ? msg("Apps")
            : msg("Recents")
      ),
    })

  return (
    <DropdownMenu
      modal={false}
      placement="bottom-end"
      open={open()}
      onOpenChange={setOpen}
    >
      <DropdownMenuTrigger
        class="v2-chat-contacts__icon-button"
        aria-label={label()}
        title={label()}
      >
        <ListFilter size={18} aria-hidden="true" />
        <Show when={props.value !== "by-agent"}>
          <span class="v2-chat-contacts__filter-dot" aria-hidden="true" />
        </Show>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        class="v2-floating-menu v2-portal-scope v2-chat-contacts__filter-menu"
        aria-label={t(msg("Filter chats"))}
        aria-labelledby=""
        onEscapeKeyDown={(event) => {
          // The portaled menu owns the first Escape above the mobile drawer.
          event.preventDefault()
          event.stopPropagation()
          setOpen(false)
        }}
      >
        <DropdownMenuRadioGroup
          value={props.value}
          onChange={(value) => {
            if (
              value === "by-agent" ||
              value === "by-app" ||
              value === "one-list"
            )
              props.onChange(value)
          }}
        >
          <DropdownMenuRadioItem
            value="by-agent"
            closeOnSelect
            class="v2-chat-contacts__filter-option"
            aria-labelledby={`${id}-agents`}
            aria-describedby={`${id}-agents-description`}
            textValue={t(msg("Dittos"))}
          >
            <span>
              <span id={`${id}-agents`}>
                <T>Dittos</T>
              </span>
              <small id={`${id}-agents-description`}>
                <T>Chats grouped by Ditto</T>
              </small>
            </span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem
            value="by-app"
            closeOnSelect
            class="v2-chat-contacts__filter-option"
            aria-labelledby={`${id}-apps`}
            aria-describedby={`${id}-apps-description`}
            textValue={t(msg("Apps"))}
          >
            <span>
              <span id={`${id}-apps`}>
                <T>Apps</T>
              </span>
              <small id={`${id}-apps-description`}>
                <T>Chats grouped by app</T>
              </small>
            </span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem
            value="one-list"
            closeOnSelect
            class="v2-chat-contacts__filter-option"
            aria-labelledby={`${id}-recents`}
            aria-describedby={`${id}-recents-description`}
            textValue={t(msg("Recents"))}
          >
            <span>
              <span id={`${id}-recents`}>
                <T>Recents</T>
              </span>
              <small id={`${id}-recents-description`}>
                <T>Recent chats in one list</T>
              </small>
            </span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <Show when={props.onOpenArchive}>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => props.onOpenArchive?.()}>
            <Archive size={18} aria-hidden="true" />
            <T>Archive</T>
          </DropdownMenuItem>
        </Show>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
