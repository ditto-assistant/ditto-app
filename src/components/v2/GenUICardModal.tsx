import { type Component, createEffect, onCleanup, Show } from "solid-js"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { X } from "@/components/v2/V2AppIcons"
import type { V2AttentionCard } from "@/components/v2/v2AttentionCard"
import {
  closeV2CardModal,
  openV2CardModal,
  v2OpenCardModalID,
} from "@/components/v2/v2CardModal"
import { addV2CardReceipt } from "@/components/v2/v2CardSurfaceState"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"

const GenUICardDialog: Component<{ card: V2AttentionCard }> = (props) => {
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
        if (!open) closeV2CardModal()
      }}
    >
      <DialogContent
        hideCloseButton
        ref={modalRef}
        class="v2-card-modal v2-top-drawer-dialog"
        data-size={props.card.sizeHint ?? "long"}
        aria-label={props.card.metadata().title}
        tabindex="-1"
      >
        <button
          type="button"
          class="v2-card-modal-close"
          aria-label="Close card"
          onClick={() => closeV2CardModal()}
        >
          <X aria-hidden="true" />
        </button>
        <div class="v2-card-modal-body">
          {props.card.render({
            dismiss: () => closeV2CardModal(),
            later: () => closeV2CardModal(),
            acknowledge: (receipt) =>
              addV2CardReceipt({ id: `ack:${props.card.id}`, ...receipt }),
            resolve: (receipt) => {
              if (receipt) {
                addV2CardReceipt({
                  id: `receipt:${props.card.id}`,
                  ...receipt,
                })
              }
              closeV2CardModal()
            },
            background: (receipt) => {
              addV2CardReceipt({
                id: `background:${props.card.id}`,
                ...receipt,
              })
              closeV2CardModal()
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
  cards: V2AttentionCard[]
}> = (props) => {
  const openCard = (): V2AttentionCard | undefined =>
    props.cards.find((card) => card.id === v2OpenCardModalID())

  // Message ids churn while a stream finalizes (optimistic → persisted), and
  // the open card's id churns with them — including a one-tick gap where the
  // list holds NEITHER id. Follow the card by uiId and retarget when its
  // successor appears; never close on the gap (the <Show> hides the modal
  // shell on its own while the id points at nothing, so a card that truly
  // never returns simply stays hidden).
  let lastOpenUI = ""
  createEffect(
    () => ({ card: openCard(), id: v2OpenCardModalID(), cards: props.cards }),
    ({ card, id, cards }) => {
      if (card) {
        lastOpenUI = card.uiId ?? ""
        return
      }
      if (!id || !lastOpenUI) return
      const successor = cards.find((candidate) => candidate.uiId === lastOpenUI)
      if (successor) openV2CardModal(successor.id)
    }
  )

  return (
    <Show when={openCard()}>{(card) => <GenUICardDialog card={card()} />}</Show>
  )
}
