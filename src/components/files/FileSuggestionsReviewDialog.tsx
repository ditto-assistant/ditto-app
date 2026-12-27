import { lazy, Loading, Show } from "solid-js"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import { fileSuggestionReviewRequest } from "@/hooks/useHomeScreen"

const FileSuggestionsReviewModal = lazy(
  () => import("./FileSuggestionsReviewModal"),
  { export: "FileSuggestionsReviewModal" }
)

/** Review owns the notification's graph without navigating the current workspace. */
export default function FileSuggestionsReviewDialog() {
  return (
    <Show when={fileSuggestionReviewRequest()} keyed>
      {(request) => (
        <OptionalLazyBoundary name="FileSuggestionsReview">
          <Loading fallback={null}>
            <FileSuggestionsReviewModal request={request} />
          </Loading>
        </OptionalLazyBoundary>
      )}
    </Show>
  )
}
