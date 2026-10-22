import { type Component, Show } from "solid-js"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { V2FileSuggestionsReview } from "@/components/v2/V2FileSuggestionsReview"
import {
  clearFileSuggestionReviewRequest,
  fileSuggestionReviewRequest,
} from "@/hooks/useHomeScreen"

const ReviewDialog: Component<{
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
      class="v2-file-suggestions-dialog"
      aria-label="Review file organization"
    >
      <V2FileSuggestionsReview
        kgID={props.request.kgID}
        workspaceName={props.request.workspaceName}
        canWrite={props.request.canWrite}
        accessState={props.request.accessState}
        onDone={clearFileSuggestionReviewRequest}
      />
    </DialogContent>
  </Dialog>
)

/** Review owns the notification's graph without navigating the current workspace. */
export default function V2FileSuggestionsReviewDialog() {
  return (
    <Show when={fileSuggestionReviewRequest()} keyed>
      {(request) => <ReviewDialog request={request} />}
    </Show>
  )
}
