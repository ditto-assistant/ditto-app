import { TriangleAlert } from "lucide-solid"
import { Show } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { msg, useT } from "@/i18n"

/** Asks before a file is deleted, or moved to the Trash of a Space. */
export default function FileDeleteDialog(props: {
  name: string
  /** A Space keeps deleted files for 30 days; personal files are gone. */
  inSpace: boolean
  pending: boolean
  /** Toasts are hidden behind the dialog, so failures show in it. */
  error: string
  onConfirm: () => void
  onClose: () => void
  returnFocusTo?: () => HTMLElement | null | undefined
}) {
  const t = useT()
  return (
    <Dialog
      open
      returnFocusTo={props.returnFocusTo}
      onOpenChange={(open) => {
        if (!open && !props.pending) props.onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {props.inSpace
              ? t(msg("Move to Space Trash?"))
              : t(msg("Delete this file?"))}
          </DialogTitle>
          <DialogDescription class="break-words">
            {props.inSpace
              ? t(
                  msg(
                    "Editors can restore “{{name}}” for 30 days. Space admins can permanently delete it sooner."
                  ),
                  { name: props.name }
                )
              : t(
                  msg(
                    "“{{name}}” is removed from your files. This cannot be undone."
                  ),
                  { name: props.name }
                )}
          </DialogDescription>
        </DialogHeader>
        <Show when={props.error}>
          <div role="alert" class="feedback-dialog-error">
            <TriangleAlert size={20} aria-hidden="true" />
            <p>{props.error}</p>
          </div>
        </Show>
        <DialogFooter class="flex-row gap-2 sm:flex-row">
          <Button
            variant="outline"
            disabled={props.pending}
            onClick={props.onClose}
          >
            {t(msg("Cancel"))}
          </Button>
          <Button
            variant="destructive"
            disabled={props.pending}
            onClick={props.onConfirm}
          >
            {props.pending
              ? t(msg("Deleting…"))
              : props.inSpace
                ? t(msg("Move to Trash"))
                : t(msg("Delete"))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
