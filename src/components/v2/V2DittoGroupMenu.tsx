import { createSignal, Show } from "solid-js"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { V2Icon } from "./V2Brand"
import V2NewAgentSheet from "./V2NewAgentSheet"
import { msg, T, useT } from "@/i18n"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"

/** Shared by the desktop Chats rail and mobile app drawer. */
export default function V2DittoGroupMenu(props: { onNavigate?: () => void }) {
  const t = useT()
  const [newDittoOpen, setNewDittoOpen] = createSignal(false)
  let trigger: HTMLButtonElement | undefined

  const close = () => {
    setNewDittoOpen(false)
    restoreFocusAfterModalClose(trigger)
  }

  return (
    <>
      <DropdownMenu modal={false} placement="bottom-end">
        <DropdownMenuTrigger
          ref={(element: HTMLButtonElement) => {
            trigger = element
          }}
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
            if (newDittoOpen()) event.preventDefault()
          }}
        >
          <DropdownMenuItem onSelect={() => setNewDittoOpen(true)}>
            <V2Icon name="plus" aria-hidden="true" />
            <T>New Ditto</T>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Show when={newDittoOpen()}>
        <V2NewAgentSheet onClose={close} onCreated={props.onNavigate} />
      </Show>
    </>
  )
}
