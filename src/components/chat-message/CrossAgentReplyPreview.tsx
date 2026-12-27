import { children, Show } from "solid-js"
import type { JSX } from "@solidjs/web"

import { Bot, ChevronRight } from "@/components/shell/AppIcons"
import { msg, T, useT, Var } from "@/i18n"
import { joinSpokenParts, spokenPreview } from "@/lib/spokenLabel"

import { AgentReplyingIndicator } from "./AgentReplyingIndicator"

/**
 * Compact collapsed preview with an inline expand control for another agent's
 * reply inside this chat: a cross-agent mention handoff reply (Main Agent
 * replying inside the Travel chat), or the thread of a `message_agent`
 * handoff this chat's agent started (AgentHandoffThread). Keeps the full body
 * available on demand without cluttering the host agent's transcript.
 */
export function CrossAgentReplyPreview(props: {
  /** Responding agent display name (for example, "Main Agent"). */
  agentName: string
  /** Optional host or peer agent that mentioned this responder. */
  triggeredByAgentName?: string
  /**
   * Optional status after the name when there is no mention ("1 reply",
   * "working on it"). Read out with the name.
   */
  detail?: string
  /** The agent's face; a generic bot mark when absent. */
  leading?: JSX.Element
  /** The body is a thread with this agent, not one message from it. */
  thread?: boolean
  /** Single-line clipped preview of the reply text. */
  preview: string
  /** Optional hop-cap notice kept visible even while collapsed. */
  hopCapNotice?: string
  pairId: string
  /** Whether the reply is currently streaming. */
  live?: boolean
  /** Controlled expanded state so toggles survive refetches and live frames. */
  expanded: boolean
  onToggle: () => void
  /** Full assistant message, mounted only while expanded. */
  children: () => JSX.Element
}) {
  const t = useT()
  // Resolved once: a JSX prop read twice would build the face twice.
  const leading = children(() => props.leading)
  const panelId = () => `cross-agent-reply-body-${props.pairId}`
  const actionLabel = () =>
    props.expanded ? t(msg("Collapse")) : t(msg("Expand"))
  const ariaLabel = () => {
    const who = props.triggeredByAgentName
      ? t(msg("{{agent}}, mentioned by {{by}}"), {
          agent: props.agentName,
          by: props.triggeredByAgentName,
        })
      : props.detail
        ? `${props.agentName}, ${props.detail}`
        : props.agentName
    const agent = { agent: props.agentName }
    const verb = props.thread
      ? props.expanded
        ? t(msg("Collapse thread with {{agent}}"), agent)
        : t(msg("Expand thread with {{agent}}"), agent)
      : props.expanded
        ? t(msg("Collapse message from {{agent}}"), agent)
        : t(msg("Expand message from {{agent}}"), agent)
    return joinSpokenParts([
      who,
      props.live && t(msg("Ditto is replying")),
      !props.expanded && spokenPreview(props.preview),
      verb,
    ])
  }

  return (
    <div
      class="cross-agent-reply"
      data-testid="cross-agent-reply"
      data-pair-id={props.pairId}
      data-expanded={props.expanded ? "true" : "false"}
    >
      <button
        type="button"
        class="agent-activity-row cross-agent-reply-trigger"
        aria-expanded={props.expanded ? "true" : "false"}
        aria-controls={props.expanded ? panelId() : undefined}
        aria-label={ariaLabel()}
        data-testid="cross-agent-reply-toggle"
        onClick={() => props.onToggle()}
      >
        <div class="cross-agent-reply-header">
          <Show
            when={leading()}
            fallback={<Bot size={14} aria-hidden="true" class="shrink-0" />}
          >
            {leading()}
          </Show>
          <span class="cross-agent-reply-agent" aria-hidden="true">
            {props.agentName}
          </span>
          <Show when={props.triggeredByAgentName}>
            {(by) => (
              <span class="cross-agent-reply-via" aria-hidden="true">
                ·{" "}
                <T>
                  mentioned by <Var>{by()}</Var>
                </T>
              </span>
            )}
          </Show>
          <Show when={!props.triggeredByAgentName && props.detail}>
            {(detail) => (
              <span class="cross-agent-reply-via" aria-hidden="true">
                · {detail()}
              </span>
            )}
          </Show>
          <Show when={props.live}>
            <AgentReplyingIndicator />
          </Show>
          <span class="cross-agent-reply-action" aria-hidden="true">
            <span>{actionLabel()}</span>
            <ChevronRight
              size={14}
              aria-hidden="true"
              class="agent-activity-row-chevron cross-agent-reply-chevron"
            />
          </span>
        </div>
        <Show when={!props.expanded && props.preview}>
          <span
            class="cross-agent-reply-preview"
            data-testid="cross-agent-reply-preview"
            aria-hidden="true"
          >
            {props.preview}
          </span>
        </Show>
      </button>
      <Show when={props.hopCapNotice}>
        {(notice) => (
          <div
            class="mt-1.5 inline-flex self-start items-center rounded-md bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground"
            data-testid="mention-hop-cap-notice"
          >
            {notice()}
          </div>
        )}
      </Show>
      <Show when={props.expanded}>
        <div
          id={panelId()}
          class="cross-agent-reply-body"
          data-testid="cross-agent-reply-body"
        >
          {props.children()}
        </div>
      </Show>
    </div>
  )
}
