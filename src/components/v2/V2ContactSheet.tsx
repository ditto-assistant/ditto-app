import { onCleanup, onMount } from "solid-js"
import { Portal } from "solid-js/web"
import V2ChatContactsSidebar from "@/components/v2/V2ChatContactsSidebar"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"

/** Contact resources on phones belong over the chat, outside navigation. */
export default function V2ContactSheet(props: {
  contactId: string
  onClose: () => void
}) {
  let panel: HTMLDivElement | undefined
  onMount(() => {
    if (!panel) return
    const release = activateModalFocusTrap({
      modalElement: panel,
      onClose: props.onClose,
    })
    onCleanup(release)
  })

  return (
    <Portal mount={getInteractiveOverlayRoot()}>
      <div class="v2-contact-sheet-overlay v2-portal-scope">
        <button
          type="button"
          class="v2-contact-sheet-scrim"
          aria-label="Close contact details"
          onClick={props.onClose}
        />
        <div
          ref={(element) => {
            panel = element
          }}
          class="v2-contact-sheet"
          role="dialog"
          data-modal-root="true"
          data-modal-z-index="130"
          aria-modal="true"
          aria-label="Contact details"
          tabindex="-1"
        >
          <V2ChatContactsSidebar
            detailContactId={props.contactId}
            onCloseDetails={props.onClose}
            onNavigate={props.onClose}
          />
        </div>
      </div>
    </Portal>
  )
}
