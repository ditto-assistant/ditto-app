import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { V2Icon } from "./V2Brand"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"

/** Shared by the desktop Chats rail and mobile app drawer. */
export default function V2DittoGroupMenu(props: { onNavigate?: () => void }) {
  const t = useT()
  const modal = useModal()
  const { setEditingSession } = useThreads()

  return (
    <DropdownMenu modal={false} placement="bottom-end">
      <DropdownMenuTrigger
        as="button"
        type="button"
        class="v2-studio-icon-button v2-studio-section-action"
        aria-label={t(msg("Ditto options"))}
        title={t(msg("Ditto options"))}
      >
        <V2Icon name="more" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        class="v2-floating-menu v2-portal-scope"
        onCloseAutoFocus={(event: Event) => {
          if (modal.getModalState(ModalId.newThread)) event.preventDefault()
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            setEditingSession(null)
            modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
            props.onNavigate?.()
          }}
        >
          <V2Icon name="plus" aria-hidden="true" />
          <T>New Ditto</T>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
