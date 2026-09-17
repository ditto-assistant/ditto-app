import {
  type Component,
  createSignal,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Portal } from "solid-js/web"
import { V2FileSuggestionsReview } from "@/components/v2/V2FileSuggestionsReview"
import {
  clearFileSuggestionReviewRequest,
  fileSuggestionReviewRequest,
} from "@/hooks/useHomeScreen"

const ReviewDialog: Component<{
  request: NonNullable<ReturnType<typeof fileSuggestionReviewRequest>>
}> = (props) => {
  const [dialog, setDialog] = createSignal<HTMLDialogElement>()

  onMount(() => dialog()?.showModal())
  onCleanup(() => {
    if (dialog()?.open) dialog()?.close()
  })

  return (
    <dialog
      ref={setDialog}
      class="v2-portal-scope v2-file-suggestions-dialog"
      aria-label="Review file organization"
      onCancel={(event) => {
        event.preventDefault()
        clearFileSuggestionReviewRequest()
      }}
    >
      <V2FileSuggestionsReview
        kgID={props.request.kgID}
        workspaceName={props.request.workspaceName}
        canWrite={props.request.canWrite}
        available={props.request.available}
        onDone={clearFileSuggestionReviewRequest}
      />
    </dialog>
  )
}

/**
 * A focused approval destination that stays outside the app shell's query
 * lifecycle. Notifications can open it without changing graphs or remounting
 * the current surface; every write still carries the notification's exact kg.
 */
export default function V2FileSuggestionsReviewDialog() {
  return (
    <Show when={fileSuggestionReviewRequest()}>
      {(request) => (
        <Portal>
          <ReviewDialog request={request()} />
        </Portal>
      )}
    </Show>
  )
}
