import { useMessageBack } from "./useMessageBack"
import {
  Content as DialogContentPrimitive,
  Description as DialogDescriptionPrimitive,
  Overlay as DialogOverlayPrimitive,
  Portal as DialogPortalPrimitive,
  Root as DialogRoot,
  Title as DialogTitlePrimitive,
} from "@kobalte/core/dialog"
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { TextSelect } from "lucide-solid"
import { Check, Copy, Flag, Reply } from "@/components/shell/AppIcons"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { useOptionalQueryClient } from "@/lib/autoDecision"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { isComposingKey } from "@/lib/isComposingKey"
import { EnclosingDialogContext } from "@/lib/overlayMount"
import { getTopDrawerPortalRoot } from "@/lib/topDrawer"
import MarkdownRenderer from "../MarkdownRenderer"
import "./MessageActionSheet.css"

/** How far down (px) the sheet must be dragged before letting go closes it. */
const DISMISS_DISTANCE = 96
/** A downward flick this fast (px/ms) closes the sheet at any distance. */
const DISMISS_VELOCITY = 0.5

// Opening the sheet or selecting text moves focus before Enter is released.
function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

export interface MessageActionSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Copies the whole message; resolves whether it worked. */
  onCopy: () => Promise<boolean>
  /** Starts a reply to this message and focuses the composer. */
  canReply?: boolean
  onReply?: () => void
  /**
   * Reports this AI response. Required on assistant replies so offensive
   * generated content can be flagged without leaving the app (DITTO-3674).
   */
  canReport?: boolean
  onReport?: () => void
  /** The message as Markdown, shown selectable in "Select text". */
  text: string
  /** The message's own action row (feedback, ⋯ menu), unchanged. */
  children?: JSX.Element
}

/**
 * The phone's action sheet for one Ditto reply (DITTO-2635). On a narrow touch
 * screen the reply bubble holds only its content; a long press opens this
 * sheet, flush to the bottom edge, with Reply (when replyable), Copy, Select
 * text, and the reply's own action row. "Select text" swaps the list for the
 * reply rendered in a selectable view, because the long press no longer starts
 * native selection.
 *
 * Kobalte's modal dialog supplies the focus trap, Escape, aria-modal, inert
 * background and focus return to the bubble.
 */
export default function MessageActionSheet(props: MessageActionSheetProps) {
  useMessageBack(() => props.open)
  const t = useT()
  const isWritable = useOptionalQueryClient()
    ? useSelectedKgWritable()
    : () => true
  const [mode, setMode] = createSignal<"actions" | "select">("actions")
  const [copied, setCopied] = createSignal(false)
  const [drag, setDrag] = createSignal(0)
  let dragStart: { y: number; t: number; pointerId: number } | null = null
  // The latest movement segment: a quick flick at the end of a slow drag
  // should still close the sheet, so velocity is not the whole-drag average.
  let dragLast: { y: number; t: number; v: number } | null = null
  let content: HTMLElement | undefined
  let replyAction: HTMLButtonElement | undefined
  let firstAction: HTMLButtonElement | undefined
  let doneButton: HTMLButtonElement | undefined
  let copyClose: number | undefined
  onCleanup(() => clearTimeout(copyClose))
  const hasText = () => props.text.trim().length > 0
  // A touch user did not ask for a keyboard focus ring; focusVisible: false
  // keeps it off where the browser supports the option.
  const focusFirstAction = () => {
    // Select text has its own first control; an empty reply has no Reply/Copy,
    // so fall back to the first control the reply's own row offers.
    const candidates =
      mode() === "select" ? [doneButton] : [replyAction, firstAction]
    const target =
      candidates.find((element) => element?.isConnected) ??
      content?.querySelector<HTMLElement>("button:not([disabled])") ??
      content
    target?.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
  }

  // Every opening starts at the action list.
  createEffect(
    () => props.open,
    (open) => {
      if (open) {
        // A copy's pending close belongs to the previous opening.
        clearTimeout(copyClose)
        setMode("actions")
        setCopied(false)
        setDrag(0)
        // A touch hold leaves nothing focused, and the dialog does not always
        // move focus in on its own then; put it on the first action so
        // screen readers and keyboards start inside the sheet.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (content && !content.contains(document.activeElement))
              focusFirstAction()
          })
        )
      }
    }
  )

  const close = () => props.onOpenChange(false)

  const copy = async () => {
    const ok = await props.onCopy()
    if (!ok) return
    setCopied(true)
    // Long enough to read the confirmation, then get out of the way.
    // Only from the list: a switch to Select text keeps the sheet open.
    clearTimeout(copyClose)
    copyClose = window.setTimeout(() => {
      if (props.open && mode() === "actions") close()
    }, 450)
  }

  const startDrag = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return
    dragStart = {
      y: event.clientY,
      t: event.timeStamp,
      pointerId: event.pointerId,
    }
    dragLast = { y: event.clientY, t: event.timeStamp, v: 0 }
    ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  }
  const moveDrag = (event: PointerEvent) => {
    if (!dragStart || dragStart.pointerId !== event.pointerId) return
    setDrag(Math.max(0, event.clientY - dragStart.y))
    if (dragLast && event.timeStamp > dragLast.t) {
      const v = (event.clientY - dragLast.y) / (event.timeStamp - dragLast.t)
      dragLast = { y: event.clientY, t: event.timeStamp, v }
    }
  }
  const endDrag = (event: PointerEvent) => {
    if (!dragStart || dragStart.pointerId !== event.pointerId) return
    const distance = Math.max(0, event.clientY - dragStart.y)
    const average = distance / Math.max(1, event.timeStamp - dragStart.t)
    // The last segment counts only if the finger was still moving at release.
    const recent = dragLast && event.timeStamp - dragLast.t < 100
    const velocity = Math.max(average, recent ? dragLast!.v : 0)
    dragStart = null
    dragLast = null
    if (distance > DISMISS_DISTANCE || velocity > DISMISS_VELOCITY) close()
    else setDrag(0)
  }
  const cancelDrag = () => {
    dragStart = null
    dragLast = null
    setDrag(0)
  }

  return (
    <DialogRoot open={props.open} onOpenChange={props.onOpenChange} modal>
      {/* The shared portal root carries .portal-scope, where the theme tokens
          live; a bare <body> portal would render the sheet unthemed. */}
      <DialogPortalPrimitive mount={getTopDrawerPortalRoot()}>
        <DialogOverlayPrimitive
          class="message-action-sheet-backdrop"
          data-testid="message-action-sheet-backdrop"
        />
        <DialogContentPrimitive
          ref={(element: HTMLElement) => {
            content = element
          }}
          onFocusOut={(event: FocusEvent) => {
            // The lift after a touch hold can blur the sheet to nothing
            // (focus on <body>), which the dialog's trap does not catch.
            // Do not steal focus from a nested menu or dialog opened from
            // inside this sheet (e.g. More actions).
            if (!props.open || event.relatedTarget) return
            queueMicrotask(() => {
              const active = document.activeElement
              if (
                active instanceof Element &&
                active.closest(
                  '[data-slot="dropdown-menu-content"], [role="menu"], [role="dialog"]'
                )
              )
                return
              if (props.open && content && !content.contains(active))
                focusFirstAction()
            })
          }}
          class="message-action-sheet"
          aria-modal="true"
          data-mode={mode()}
          data-dragging={drag() > 0 ? "true" : undefined}
          data-testid="message-action-sheet"
          style={
            drag() > 0 ? { transform: `translateY(${drag()}px)` } : undefined
          }
        >
          <EnclosingDialogContext
            value={{
              mount: getTopDrawerPortalRoot,
              close,
            }}
          >
            <div
              class="message-action-sheet-grip"
              data-testid="message-action-sheet-grip"
              onPointerDown={startDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={cancelDrag}
            >
              <span class="message-action-sheet-handle" aria-hidden="true" />
            </div>
            <Show
              when={mode() === "select"}
              fallback={
                <>
                  <DialogTitlePrimitive class="sr-only">
                    <T>Message actions</T>
                  </DialogTitlePrimitive>
                  <DialogDescriptionPrimitive class="sr-only">
                    <T>Actions for this reply from Ditto.</T>
                  </DialogDescriptionPrimitive>
                  {/* An empty reply (or one hidden by content safety) has
                      nothing to copy or select. Report stays: hidden output
                      can still be the thing someone needs to flag. */}
                  <Show when={hasText() || (props.canReport && props.onReport)}>
                    <div class="message-action-sheet-list" role="group">
                      <Show when={hasText()}>
                        <Show
                          when={props.canReply && props.onReply && isWritable()}
                        >
                          <button
                            type="button"
                            class="message-action-sheet-item"
                            ref={(element: HTMLButtonElement) => {
                              replyAction = element
                            }}
                            data-testid="message-action-sheet-reply"
                            onKeyDown={preventRepeatedEnter}
                            onClick={() => {
                              triggerHaptic(HapticPattern.Light)
                              track("conversation", {
                                action: "reply",
                                entry: "action_sheet",
                              })
                              close()
                              requestAnimationFrame(() => props.onReply?.())
                            }}
                          >
                            <Reply size={20} aria-hidden="true" />
                            <span>
                              <T>Reply</T>
                            </span>
                          </button>
                        </Show>
                        <button
                          type="button"
                          class="message-action-sheet-item"
                          ref={(element: HTMLButtonElement) => {
                            firstAction = element
                          }}
                          data-testid="message-action-sheet-copy"
                          onKeyDown={preventRepeatedEnter}
                          onClick={() => void copy()}
                        >
                          <Show
                            when={copied()}
                            fallback={<Copy size={20} aria-hidden="true" />}
                          >
                            <Check size={20} aria-hidden="true" />
                          </Show>
                          <span>
                            <Show when={copied()} fallback={<T>Copy</T>}>
                              <T>Copied</T>
                            </Show>
                          </span>
                        </button>
                        <button
                          type="button"
                          class="message-action-sheet-item"
                          data-testid="message-action-sheet-select"
                          onKeyDown={preventRepeatedEnter}
                          onClick={() => {
                            setMode("select")
                            // The button that held focus is gone with the list.
                            queueMicrotask(() => doneButton?.focus())
                          }}
                        >
                          <TextSelect size={20} aria-hidden="true" />
                          <span>
                            <T>Select text</T>
                          </span>
                        </button>
                      </Show>
                      <Show when={props.canReport && props.onReport}>
                        <button
                          type="button"
                          class="message-action-sheet-item"
                          data-testid="message-action-sheet-report"
                          onKeyDown={preventRepeatedEnter}
                          onClick={() => {
                            triggerHaptic(HapticPattern.Light)
                            props.onReport?.()
                          }}
                        >
                          <Flag size={20} aria-hidden="true" />
                          <span>
                            <T>Report response</T>
                          </span>
                        </button>
                      </Show>
                    </div>
                  </Show>
                  <Show when={props.children}>
                    <div
                      class="message-action-sheet-actions"
                      data-testid="message-action-sheet-actions"
                    >
                      {props.children}
                    </div>
                  </Show>
                </>
              }
            >
              <div class="message-action-sheet-select-header">
                <DialogTitlePrimitive class="message-action-sheet-select-title">
                  <T>Select text</T>
                </DialogTitlePrimitive>
                <button
                  type="button"
                  ref={(element: HTMLButtonElement) => {
                    doneButton = element
                  }}
                  class="message-action-sheet-done"
                  data-testid="message-action-sheet-done"
                  onKeyDown={preventRepeatedEnter}
                  onClick={close}
                >
                  <T>Done</T>
                </button>
              </div>
              <DialogDescriptionPrimitive class="sr-only">
                <T>Touch and hold to select part of the reply.</T>
              </DialogDescriptionPrimitive>
              <div
                class="message-action-sheet-select-body prose dark:prose-invert max-w-none"
                data-testid="message-action-sheet-select-body"
                tabindex="0"
                aria-label={t(msg("Reply text"))}
              >
                <MarkdownRenderer>{props.text}</MarkdownRenderer>
              </div>
            </Show>
          </EnclosingDialogContext>
        </DialogContentPrimitive>
      </DialogPortalPrimitive>
    </DialogRoot>
  )
}
