import type { Component } from "solid-js"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { FileSuggestionsReview } from "@/components/files/FileSuggestionsReview"
import {
  clearFileSuggestionReviewRequest,
  type fileSuggestionReviewRequest,
} from "@/hooks/useHomeScreen"

/** The review and its dialog, together so the dialog opens onto its content. */
export const FileSuggestionsReviewModal: Component<{
  request: NonNullable<ReturnType<typeof fileSuggestionReviewRequest>>
}> = (props) => (
  <Dialog
    open
    onOpenChange={(open) => {
      if (!open) clearFileSuggestionReviewRequest()
    }}
  >
    <DialogContent
      hideCloseButton
      class="file-suggestions-dialog"
      aria-label="Review file organization"
    >
      <FileSuggestionsReview
        kgID={props.request.kgID}
        workspaceName={props.request.workspaceName}
        canWrite={props.request.canWrite}
        accessState={props.request.accessState}
        onDone={clearFileSuggestionReviewRequest}
      />
    </DialogContent>
  </Dialog>
)
