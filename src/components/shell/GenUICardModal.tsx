import { type Component, createEffect, onCleanup, Show } from "solid-js"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { X } from "@/components/shell/AppIcons"
import type { AttentionCard } from "@/components/notifications/attentionCard"
import {
  closeCardModal,
  openCardModal,
  openCardModalID,
} from "@/components/shell/cardModal"
import { addCardReceipt } from "@/components/files/cardSurfaceState"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"

const GenUICardDialog: Component<{ card: AttentionCard }> = (props) => {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let modalRef: HTMLDivElement | undefined
  // The card closes by unmounting, so the Dialog never sees open turn false
  // and cannot return focus itself. Hand it back to whatever opened the card.
  const opener =
    document.activeElement instanceof HTMLElement &&
    document.activeElement !== document.body &&
    document.activeElement !== document.documentElement
      ? document.activeElement
      : null
  onCleanup(() => restoreFocusAfterModalClose(opener))

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeCardModal()
      }}
    >
      <DialogContent
        hideCloseButton
        ref={modalRef}
        class="card-modal top-drawer-dialog"
        data-size={props.card.sizeHint ?? "long"}
        aria-label={props.card.metadata().title}
        tabindex="-1"
      >
        <button
          type="button"
          class="card-modal-close"
          aria-label="Close card"
          onClick={() => closeCardModal()}
        >
          <X aria-hidden="true" />
        </button>
        <div class="card-modal-body">
          {props.card.render({
            dismiss: () => closeCardModal(),
            later: () => closeCardModal(),
            acknowledge: (receipt) =>
              addCardReceipt({ id: `ack:${props.card.id}`, ...receipt }),
            resolve: (receipt) => {
              if (receipt) {
                addCardReceipt({
                  id: `receipt:${props.card.id}`,
                  ...receipt,
                })
              }
              closeCardModal()
            },
            background: (receipt) => {
              addCardReceipt({
                id: `background:${props.card.id}`,
                ...receipt,
              })
              closeCardModal()
            },
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The one place a Gen UI card renders interactively: a modal over the active
 * chat feed. Replaces the full-screen swipe deck (Aug 28 redesign) — the
 * conversation stays visible behind it, and closing never navigates.
 */
export const GenUICardModal: Component<{
  cards: AttentionCard[]
}> = (props) => {
  const openCard = (): AttentionCard | undefined =>
    props.cards.find((card) => card.id === openCardModalID())

  // Message ids churn while a stream finalizes (optimistic → persisted), and
  // the open card's id churns with them — including a one-tick gap where the
  // list holds NEITHER id. Follow the card by uiId and retarget when its
  // successor appears; never close on the gap (the <Show> hides the modal
  // shell on its own while the id points at nothing, so a card that truly
  // never returns simply stays hidden).
  let lastOpenUI = ""
  createEffect(
    () => ({ card: openCard(), id: openCardModalID(), cards: props.cards }),
    ({ card, id, cards }) => {
      if (card) {
        lastOpenUI = card.uiId ?? ""
        return
      }
      if (!id || !lastOpenUI) return
      const successor = cards.find((candidate) => candidate.uiId === lastOpenUI)
      if (successor) openCardModal(successor.id)
    }
  )

  return (
    <Show when={openCard()}>{(card) => <GenUICardDialog card={card()} />}</Show>
  )
}
