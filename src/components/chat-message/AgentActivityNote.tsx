import { createSignal, Show } from "solid-js"
import type { JSX } from "@solidjs/web"

import { Bot, ChevronRight } from "@/components/shell/AppIcons"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { msg, T, useT } from "@/i18n"
import type { AgentActivityNoteKind } from "@/lib/agentActivityNote"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { joinSpokenParts, spokenPreview } from "@/lib/spokenLabel"

import { AgentReplyingIndicator } from "./AgentReplyingIndicator"

/**
 * Machine-to-machine traffic resting in a human transcript (DITTO-2089): one
 * quiet line of provenance and a clipped preview. The whole row is the
 * control (DITTO-2489): it highlights on hover, shows a focus ring for the
 * keyboard, keeps a 44px tap target, and a chevron says it opens. Pressing it
 * opens the whole exchange (or saved memory) in a modal for audit.
 */
export function AgentActivityNote(props: {
  kind: AgentActivityNoteKind
  /** Who the traffic came from: "Agent message via MCP", "Saved to memory by Codex". */
  label: string
  preview: string
  pairId: string
  /** The exchange is still streaming in. */
  live?: boolean
  /** Full content, mounted only while the modal is open. */
  children: () => JSX.Element
  /** Controlled open state, so the owner can keep an open audit stable. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const t = useT()
  const [localOpen, setLocalOpen] = createSignal(false)
  const open = () => props.open ?? localOpen()
  const setOpen = (next: boolean) => {
    setLocalOpen(next)
    props.onOpenChange?.(next)
  }
  let trigger: HTMLButtonElement | undefined
  let dialog: HTMLElement | undefined
  // Spoken only: the row itself is the control, so there is no visible link.
  const action = () =>
    props.kind === "exchange"
      ? t(msg("Open the exchange"))
      : t(msg("Open the saved memory"))
  return (
    <div
      class="agent-activity-note"
      data-testid="agent-activity-note"
      data-kind={props.kind}
      data-pair-id={props.pairId}
    >
      <button
        ref={(element) => {
          trigger = element
        }}
        type="button"
        class="agent-activity-row agent-activity-note-trigger"
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        aria-label={joinSpokenParts([
          props.label,
          props.live && t(msg("Ditto is replying")),
          spokenPreview(props.preview),
          action(),
        ])}
        aria-busy={props.live ? "true" : undefined}
        data-testid="agent-activity-note-trigger"
        onClick={() => {
          setOpen(true)
        }}
      >
        <Bot size={14} aria-hidden="true" class="shrink-0" />
        <span class="agent-activity-note-label">{props.label}</span>
        <Show when={props.live}>
          <AgentReplyingIndicator />
        </Show>
        <span class="agent-activity-note-preview" aria-hidden="true">
          {props.preview}
        </span>
        <ChevronRight
          size={14}
          aria-hidden="true"
          class="agent-activity-row-chevron"
        />
      </button>
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent
          class="agent-activity-dialog max-h-[85vh] overflow-y-auto focus-visible:outline-none sm:max-w-2xl"
          data-testid="agent-activity-dialog"
          ref={(element: HTMLElement) => {
            dialog = element
          }}
          onOpenAutoFocus={(event) => {
            // Start on the dialog, so its title is read first: the first
            // control is a message's Copy button.
            event.preventDefault()
            dialog?.focus({ preventScroll: true })
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            restoreFocusAfterModalClose(trigger)
          }}
        >
          <DialogHeader class="text-left">
            <DialogTitle>{props.label}</DialogTitle>
            <DialogDescription>
              <Show
                when={props.kind === "exchange"}
                fallback={
                  <T>
                    This was saved to memory from outside this conversation, so
                    it is kept out of the chat.
                  </T>
                }
              >
                <T>
                  An agent asked Ditto this over MCP. It is kept out of the chat
                  so the conversation stays yours.
                </T>
              </Show>
            </DialogDescription>
          </DialogHeader>
          <Show when={open()}>
            <div
              class="agent-activity-dialog-body"
              data-testid="agent-activity-dialog-body"
            >
              {props.children()}
            </div>
          </Show>
        </DialogContent>
      </Dialog>
    </div>
  )
}
