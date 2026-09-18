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
  let fallbackKeydown: ((event: KeyboardEvent) => void) | undefined
  let shell: HTMLElement | undefined
  let shellWasInert = false
  let shellPointerEvents = ""
  let shellAriaHidden: string | null = null
  let documentOverflow = ""

  onMount(() => {
    const node = dialog()
    if (!node) return
    shell = document.querySelector<HTMLElement>(".v2-shell") ?? undefined
    if (shell) {
      shellWasInert = shell.inert === true
      shell.inert = true
    }
    if (typeof node.showModal === "function") {
      node.showModal()
      return
    }

    // WKWebView follows the installed iOS version; the app still supports
    // iOS 15.0-15.3, before <dialog>.showModal() shipped. Keep the review
    // usable there with an inert shell, explicit open state, Escape handling,
    // and the same focus entry point as the native modal path.
    node.dataset.fallback = "true"
    node.setAttribute("open", "")
    if (shell) {
      // `inert` arrived after <dialog> on some supported WKWebViews. Keep the
      // background non-interactive for those engines as well, while preserving
      // any state the shell already owned before the review opened.
      shellPointerEvents = shell.style.pointerEvents
      shellAriaHidden = shell.getAttribute("aria-hidden")
      shell.style.pointerEvents = "none"
      shell.setAttribute("aria-hidden", "true")
    }
    documentOverflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = "hidden"
    node.querySelector<HTMLElement>("[autofocus]")?.focus()
    fallbackKeydown = (event) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      clearFileSuggestionReviewRequest()
    }
    document.addEventListener("keydown", fallbackKeydown)
  })
  onCleanup(() => {
    if (shell) shell.inert = shellWasInert
    if (shell && dialog()?.dataset.fallback === "true") {
      shell.style.pointerEvents = shellPointerEvents
      if (shellAriaHidden === null) shell.removeAttribute("aria-hidden")
      else shell.setAttribute("aria-hidden", shellAriaHidden)
      document.documentElement.style.overflow = documentOverflow
    }
    if (fallbackKeydown)
      document.removeEventListener("keydown", fallbackKeydown)
    const node = dialog()
    if (!node?.open) return
    if (typeof node.close === "function") node.close()
    else node.removeAttribute("open")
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
        accessState={props.request.accessState}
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
    <Show when={fileSuggestionReviewRequest()} keyed>
      {(request) => (
        <Portal>
          <ReviewDialog request={request} />
        </Portal>
      )}
    </Show>
  )
}
