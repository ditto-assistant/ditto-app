import { createSignal, Show } from "solid-js"
import type { JSX } from "@solidjs/web"

import ConnectorLogo from "@/components/connectors/ConnectorLogo"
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

/** What a Discord gateway event adds to its note. */
export interface DiscordNoteDetails {
  /** The line under the dialog's title: "2 messages in #118". */
  description: string
  mentioned: boolean
  /** The agent posted back to Discord. */
  replied: boolean
}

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
  /** A notice Ditto posted, which is not a saved memory. */
  notice?: boolean
  pairId: string
  /** The exchange is still streaming in. */
  live?: boolean
  /** Set for a Discord gateway event, which carries its own mark and cues. */
  discord?: DiscordNoteDetails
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
    props.discord
      ? t(msg("Open the Discord event"))
      : props.kind === "exchange"
        ? t(msg("Open the exchange"))
        : props.notice
          ? t(msg("Open the notification"))
          : t(msg("Open the saved memory"))
  return (
    <div
      class="agent-activity-note"
      data-testid="agent-activity-note"
      data-kind={props.kind}
      data-integration={props.discord ? "discord" : undefined}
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
          props.discord?.mentioned && t(msg("Mentioned your agent")),
          spokenPreview(props.preview),
          props.discord?.replied && t(msg("Posted to Discord")),
          action(),
        ])}
        aria-busy={props.live ? "true" : undefined}
        data-testid="agent-activity-note-trigger"
        onClick={() => {
          setOpen(true)
        }}
      >
        <AgentActivityMark discord={!!props.discord} />
        <span class="agent-activity-note-label">{props.label}</span>
        <Show when={props.live}>
          <AgentReplyingIndicator />
        </Show>
        <Show when={props.discord?.mentioned}>
          <span
            class="agent-activity-note-chip"
            data-tone="mention"
            data-testid="agent-activity-note-mention"
            aria-hidden="true"
          >
            <span class="agent-activity-note-chip-full">
              <T>@mention</T>
            </span>
            <span class="agent-activity-note-chip-short">@</span>
          </span>
        </Show>
        <span class="agent-activity-note-preview" aria-hidden="true">
          {props.preview}
        </span>
        <Show when={props.discord?.replied}>
          <span
            class="agent-activity-note-chip"
            data-testid="agent-activity-note-replied"
            aria-hidden="true"
          >
            <T>Replied</T>
          </span>
        </Show>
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
            <DialogTitle
              class={props.discord ? "flex items-center gap-2" : undefined}
            >
              <Show when={props.discord}>
                <ConnectorLogo provider="discord" size={20} decorative />
              </Show>
              <span class="min-w-0 [overflow-wrap:anywhere]">
                {props.label}
              </span>
            </DialogTitle>
            <DialogDescription>
              <Show
                when={props.discord}
                fallback={
                  <Show
                    when={props.kind === "exchange"}
                    fallback={
                      <Show
                        when={props.notice}
                        fallback={
                          <T>
                            This was saved to memory from outside this
                            conversation, so it is kept out of the chat.
                          </T>
                        }
                      >
                        <T>
                          Ditto posted this to let you know. It isn't part of
                          your conversation.
                        </T>
                      </Show>
                    }
                  >
                    <T>
                      An agent asked Ditto this over MCP. It is kept out of the
                      chat so the conversation stays yours.
                    </T>
                  </Show>
                }
              >
                {(discord) => discord().description}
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

/** The mark opening an activity row: Discord's own, or the generic agent. */
export function AgentActivityMark(props: { discord: boolean }) {
  return (
    <Show
      when={props.discord}
      fallback={<Bot size={14} aria-hidden="true" class="shrink-0" />}
    >
      <span
        class="inline-flex shrink-0"
        data-testid="agent-activity-discord-mark"
        aria-hidden="true"
      >
        <ConnectorLogo provider="discord" size={14} decorative />
      </span>
    </Show>
  )
}
