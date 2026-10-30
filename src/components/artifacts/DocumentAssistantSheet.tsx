import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
} from "solid-js"
import { Portal } from "@solidjs/web"
import {
  ArrowUp,
  Check,
  LoaderCircle,
  RotateCcw,
  Square,
  X,
} from "lucide-solid"
import DOMPurify from "dompurify"
import { msg, useT } from "@/i18n"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { parseDittoLink } from "@/lib/ditto-links"
import type { PreparedDocumentAssistantProposal } from "./documentAssistantEditor"
import { hydrateDocumentEditorPreviewImages } from "./documentEditorEngine"
import type {
  ArtifactImageURLLoader,
  ArtifactImageURLResolver,
} from "./MarkdownWysiwygEditor"
import "./DocumentAssistantSheet.css"

const previewDocument = document.implementation.createHTMLDocument("")

/** Review content stays inert until a Ditto-owned image is explicitly resolved. */
const assistantPreviewHTML = (html: string): string => {
  const root = previewDocument.createElement("div")
  root.innerHTML = DOMPurify.sanitize(html, {
    FORBID_ATTR: ["src", "srcset", "poster"],
  })
  for (const image of root.querySelectorAll("img")) {
    const source = image.getAttribute("data-markdown-src") ?? ""
    if (parseDittoLink(source)) continue
    const placeholder = previewDocument.createElement("span")
    placeholder.className = "v2-document-assistant-image-placeholder"
    placeholder.setAttribute("role", "img")
    const host = (() => {
      try {
        return new URL(source).hostname
      } catch {
        return ""
      }
    })()
    const label = host ? `External image from ${host} hidden` : "Image hidden"
    placeholder.setAttribute("aria-label", label)
    placeholder.textContent = label
    image.replaceWith(placeholder)
  }
  return root.innerHTML
}

export interface DocumentAssistantReviewVariant {
  id: string
  title: string
  summary: string
  prepared: PreparedDocumentAssistantProposal
}

/** Presentation only. The file workspace owns scope, proposals, applying and saving. */
export default function DocumentAssistantSheet(props: {
  title: string
  instruction: string
  onInstructionChange: (value: string) => void
  selectionText: string
  imageHydrationToken: number
  resolveArtifactImageURL?: ArtifactImageURLResolver
  loadArtifactImageURL?: ArtifactImageURLLoader
  busy: boolean
  error: string
  failedInstructions?: string[]
  failedRequestLimitReached?: boolean
  onDiscardFailedInstruction?: (instruction: string) => void
  messages: Array<{ role: "user" | "assistant"; content: string }>
  clarification?: { message: string; choices: string[] }
  variants: DocumentAssistantReviewVariant[]
  selectedVariantId: string
  reviewError: string
  reviewNotice: string
  applied: boolean
  canUndo: boolean
  requestDisabled: boolean
  onSelectVariant: (id: string) => void
  onSubmit: (instruction: string) => Promise<boolean>
  onApply: (id: string) => void
  onDiscard: () => void
  onUndo: () => void
  onStop: () => void
  onClose: () => void
}) {
  const t = useT()
  const instruction = () => props.instruction
  const setInstruction = (value: string) => props.onInstructionChange(value)
  const [mobilePreview, setMobilePreview] = createSignal<"before" | "after">(
    "after"
  )
  const [viewportHeight, setViewportHeight] = createSignal(window.innerHeight)
  const [keyboardInset, setKeyboardInset] = createSignal(0)
  let sheet: HTMLElement | undefined
  let input: HTMLTextAreaElement | undefined
  let conversation: HTMLDivElement | undefined
  let conversationPinned = true
  let submitting = false
  const returnFocus =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  const selected = createMemo(
    () =>
      props.variants.find(
        (variant) => variant.id === props.selectedVariantId
      ) ?? props.variants[0]
  )
  // Both strings are serialized by the editor schema. Sanitize once more at the HTML sink.
  const beforeHTML = createMemo(() =>
    assistantPreviewHTML(selected()?.prepared.beforeHTML ?? "")
  )
  const afterHTML = createMemo(() =>
    assistantPreviewHTML(selected()?.prepared.afterHTML ?? "")
  )
  createEffect(
    () => [beforeHTML(), afterHTML(), props.imageHydrationToken] as const,
    () => {
      queueMicrotask(() => {
        if (sheet?.isConnected) {
          for (const control of sheet.querySelectorAll<HTMLElement>(
            ".v2-document-assistant-preview :is(a, button, input, select, textarea, [tabindex])"
          )) {
            control.tabIndex = -1
            if (
              control instanceof HTMLInputElement ||
              control instanceof HTMLButtonElement ||
              control instanceof HTMLSelectElement ||
              control instanceof HTMLTextAreaElement
            )
              control.disabled = true
          }
          hydrateDocumentEditorPreviewImages(
            sheet,
            props.resolveArtifactImageURL,
            props.loadArtifactImageURL
          )
        }
      })
    }
  )
  createEffect(
    () => [props.messages.length, props.busy] as const,
    () => {
      queueMicrotask(() => {
        if (conversationPinned && conversation?.isConnected)
          conversation.scrollTop = conversation.scrollHeight
      })
    }
  )
  const send = async (value = instruction(), fromComposer = true) => {
    if (
      submitting ||
      props.busy ||
      props.requestDisabled ||
      (fromComposer && props.failedRequestLimitReached) ||
      !value.trim()
    )
      return
    submitting = true
    conversationPinned = true
    if (fromComposer) setInstruction("")
    try {
      if (
        !(await props.onSubmit(value.trim())) &&
        fromComposer &&
        !instruction().trim()
      )
        setInstruction(value)
    } finally {
      submitting = false
    }
  }
  onSettled(() => {
    if (!sheet) return
    const release = activateModalFocusTrap({
      modalElement: sheet,
      initialFocusTarget: window.matchMedia("(prefers-reduced-motion: reduce)")
        .matches
        ? input
        : sheet,
      returnFocusTo: returnFocus,
      onClose: props.onClose,
    })
    const focusInput = (event: AnimationEvent) => {
      if (event.target === sheet && document.activeElement === sheet)
        input?.focus({ preventScroll: true })
    }
    sheet.addEventListener("animationend", focusInput)
    const viewport = window.visualViewport
    const resize = () => {
      setViewportHeight(viewport?.height ?? window.innerHeight)
      setKeyboardInset(
        Math.max(
          0,
          window.innerHeight -
            (viewport?.height ?? window.innerHeight) -
            (viewport?.offsetTop ?? 0)
        )
      )
    }
    resize()
    viewport?.addEventListener("resize", resize)
    viewport?.addEventListener("scroll", resize)
    return () => {
      release()
      sheet?.removeEventListener("animationend", focusInput)
      viewport?.removeEventListener("resize", resize)
      viewport?.removeEventListener("scroll", resize)
    }
  })
  return (
    <Portal mount={document.getElementById("modal-root") ?? document.body}>
      <div class="v2-portal-scope v2-document-assistant-overlay">
        <button
          class="v2-document-assistant-scrim"
          type="button"
          aria-label={t(msg("Close document assistant"))}
          tabindex="-1"
          onClick={props.onClose}
        />
        <section
          ref={(element) => {
            sheet = element
          }}
          class="v2-document-assistant-sheet"
          role="dialog"
          aria-modal="true"
          aria-label={t(msg("Edit with Ditto"))}
          data-modal-root="true"
          data-modal-z-index="220"
          tabindex="-1"
          style={{
            "--assistant-viewport-height": `${viewportHeight()}px`,
            "--assistant-keyboard-inset": `${keyboardInset()}px`,
          }}
        >
          <header class="v2-document-assistant-header">
            <div>
              <h2>{t(msg("Edit with Ditto"))}</h2>
              <p>
                {props.title}
                <Show when={props.selectionText}>
                  {" "}
                  · {t(msg("Selected text"))}
                </Show>
              </p>
            </div>
            <button
              type="button"
              class="v2-document-assistant-icon"
              aria-label={t(msg("Close document assistant"))}
              onClick={props.onClose}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>
          <div class="v2-document-assistant-body">
            <Show when={props.selectionText && props.messages.length === 0}>
              <blockquote class="v2-document-assistant-selection">
                {props.selectionText}
              </blockquote>
            </Show>
            <Show when={props.messages.length > 0}>
              <div
                class="v2-document-assistant-messages"
                ref={(element) => {
                  conversation = element
                }}
                onScroll={() => {
                  if (conversation)
                    conversationPinned =
                      conversation.scrollHeight -
                        conversation.clientHeight -
                        conversation.scrollTop <
                      32
                }}
                role="log"
                aria-label={t(msg("Document editing conversation"))}
              >
                <For
                  each={props.messages.filter(
                    (message, index) =>
                      !(
                        props.clarification &&
                        index === props.messages.length - 1 &&
                        message.role === "assistant"
                      )
                  )}
                >
                  {(message) => (
                    <p class={{ "is-user": message.role === "user" }}>
                      {message.content}
                    </p>
                  )}
                </For>
              </div>
            </Show>
            <Show when={props.busy}>
              <p class="v2-document-assistant-working" role="status">
                <LoaderCircle size={16} aria-hidden="true" />
                {t(msg("Working on your edit…"))}
              </p>
            </Show>
            <Show when={props.clarification}>
              {(question) => (
                <div class="v2-document-assistant-question">
                  <p>{question().message}</p>
                  <div>
                    <For each={question().choices}>
                      {(choice) => (
                        <button
                          type="button"
                          disabled={props.busy || props.requestDisabled}
                          onClick={() => void send(choice, false)}
                        >
                          {choice}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              )}
            </Show>
            <Show when={props.reviewNotice}>
              <p class="v2-document-assistant-summary" role="status">
                {props.reviewNotice}
              </p>
            </Show>
            <Show when={props.variants.length > 0 && selected()}>
              {(variant) => (
                <section
                  class="v2-document-assistant-review"
                  aria-label={t(msg("Review document changes"))}
                >
                  <div class="v2-document-assistant-review-heading">
                    <h3>
                      {props.variants.length > 1
                        ? t(msg("Choose a direction"))
                        : t(msg("Review changes"))}
                    </h3>
                    <div
                      class="v2-document-assistant-compare-switch"
                      role="group"
                      aria-label={t(msg("Preview version"))}
                    >
                      <button
                        type="button"
                        aria-pressed={
                          mobilePreview() === "before" ? "true" : "false"
                        }
                        onClick={() => setMobilePreview("before")}
                      >
                        {t(msg("Before"))}
                      </button>
                      <button
                        type="button"
                        aria-pressed={
                          mobilePreview() === "after" ? "true" : "false"
                        }
                        onClick={() => setMobilePreview("after")}
                      >
                        {t(msg("After"))}
                      </button>
                    </div>
                  </div>
                  <Show when={props.variants.length > 1}>
                    <div
                      class="v2-document-assistant-variants"
                      role="group"
                      aria-label={t(msg("Edit variations"))}
                    >
                      <For each={props.variants}>
                        {(option) => (
                          <button
                            type="button"
                            aria-pressed={
                              variant().id === option.id ? "true" : "false"
                            }
                            onClick={() => props.onSelectVariant(option.id)}
                          >
                            {option.title}
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                  <Show when={variant().summary}>
                    <p class="v2-document-assistant-summary">
                      {variant().summary}
                    </p>
                  </Show>
                  <div
                    class="v2-document-assistant-comparison"
                    data-mobile-preview={mobilePreview()}
                    onClick={(event) => {
                      if (
                        event.target instanceof Element &&
                        event.target.closest(
                          ".v2-document-assistant-preview :is(a, button, input, select, textarea)"
                        )
                      )
                        event.preventDefault()
                    }}
                  >
                    <div
                      class="v2-document-assistant-version"
                      data-version="before"
                    >
                      <h4>{t(msg("Before"))}</h4>
                      <div class="v2-document-assistant-preview v2-file-preview">
                        <div class="v2-doc-page" innerHTML={beforeHTML()} />
                      </div>
                    </div>
                    <div
                      class="v2-document-assistant-version"
                      data-version="after"
                    >
                      <h4>{t(msg("After"))}</h4>
                      <div class="v2-document-assistant-preview v2-file-preview">
                        <div class="v2-doc-page" innerHTML={afterHTML()} />
                      </div>
                    </div>
                  </div>
                  <div class="v2-document-assistant-review-actions">
                    <button
                      type="button"
                      onClick={() => {
                        props.onDiscard()
                        queueMicrotask(() =>
                          input?.focus({ preventScroll: true })
                        )
                      }}
                    >
                      {t(msg("Discard"))}
                    </button>
                    <button
                      type="button"
                      class="is-primary"
                      disabled={
                        props.busy ||
                        props.requestDisabled ||
                        !!props.reviewError
                      }
                      onClick={() => {
                        props.onApply(variant().id)
                        queueMicrotask(() =>
                          input?.focus({ preventScroll: true })
                        )
                      }}
                    >
                      <Check size={16} aria-hidden="true" />
                      {t(msg("Apply changes"))}
                    </button>
                  </div>
                </section>
              )}
            </Show>
            <Show when={props.applied}>
              <div class="v2-document-assistant-applied" role="status">
                <span>
                  <Check size={16} aria-hidden="true" />
                  {t(msg("Changes applied"))}
                </span>
                <Show when={props.canUndo}>
                  <button
                    type="button"
                    onClick={() => {
                      props.onUndo()
                      queueMicrotask(() =>
                        input?.focus({ preventScroll: true })
                      )
                    }}
                  >
                    <RotateCcw size={16} aria-hidden="true" />
                    {t(msg("Undo"))}
                  </button>
                </Show>
              </div>
            </Show>
            <For each={props.failedInstructions ?? []}>
              {(failedInstruction) => (
                <div class="v2-document-assistant-question">
                  <p>{failedInstruction}</p>
                  <div>
                    <button
                      type="button"
                      disabled={props.busy || props.requestDisabled}
                      onClick={() => void send(failedInstruction, false)}
                    >
                      {t(msg("Retry"))}
                    </button>
                    <button
                      type="button"
                      disabled={props.busy}
                      onClick={() =>
                        props.onDiscardFailedInstruction?.(failedInstruction)
                      }
                    >
                      {t(msg("Discard request"))}
                    </button>
                  </div>
                </div>
              )}
            </For>
            <Show when={props.failedRequestLimitReached}>
              <p class="v2-document-assistant-summary" role="status">
                {t(
                  msg(
                    "Retry or discard a failed request before sending another."
                  )
                )}
              </p>
            </Show>
            <Show when={props.error}>
              <p class="v2-document-assistant-error" role="alert">
                {props.error}
              </p>
            </Show>
            <Show when={props.reviewError && props.reviewError !== props.error}>
              <p class="v2-document-assistant-error" role="alert">
                {props.reviewError}
              </p>
            </Show>
          </div>
          <form
            class="v2-document-assistant-composer"
            onSubmit={(event) => {
              event.preventDefault()
              void send()
            }}
          >
            <label class="sr-only" for="document-assistant-instruction">
              {t(msg("Document editing instructions"))}
            </label>
            <textarea
              ref={(element) => {
                input = element
              }}
              id="document-assistant-instruction"
              value={instruction()}
              placeholder={
                props.variants.length > 0
                  ? t(msg("Ask for another change…"))
                  : t(msg("What would you like to change?"))
              }
              rows="2"
              onInput={(event) => setInstruction(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.isComposing &&
                  !window.matchMedia("(pointer: coarse)").matches
                ) {
                  event.preventDefault()
                  void send()
                }
              }}
            />
            <Show
              when={props.busy}
              fallback={
                <button
                  type="submit"
                  class="v2-document-assistant-send"
                  aria-label={t(msg("Send editing request"))}
                  disabled={
                    !instruction().trim() ||
                    props.requestDisabled ||
                    props.failedRequestLimitReached
                  }
                >
                  <ArrowUp size={20} aria-hidden="true" />
                </button>
              }
            >
              <button
                type="button"
                class="v2-document-assistant-send"
                aria-label={t(msg("Stop editing request"))}
                onClick={props.onStop}
              >
                <Square size={16} aria-hidden="true" />
              </button>
            </Show>
          </form>
        </section>
      </div>
    </Portal>
  )
}
