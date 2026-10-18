import { type Component, type JSX, Show } from "solid-js"
import type { ContentV2 } from "@/api/getMemories"
import MessagePartsRenderer from "@/components/chat-message/MessagePartsRenderer"
import {
  AlertCircle,
  Check,
  Code2,
  Database,
  FileText,
  Flag,
  Github,
  Globe,
  Hash,
  Image,
  LoaderCircle,
} from "@/components/v2/V2AppIcons"
import type { DittoAppIcon } from "@/components/v2/V2AppIcons"
import { formatMs, type StepState, USER_PROMPT } from "../scenario"

const ICONS: Record<string, DittoAppIcon> = {
  discover_capabilities: FileText,
  search_memories: Database,
  search_web: Globe,
  read_links: FileText,
  run_code: Code2,
  browser_screenshot: Image,
  github__search_issues: Github,
  file_feedback_for_team: Flag,
  slack__send_message: Hash,
}

export function StepIcon(props: { name: string; class?: string }) {
  const Icon = () => ICONS[props.name] ?? FileText
  return (
    <span class={props.class} aria-hidden="true">
      {(() => {
        const I = Icon()
        return <I size={14} />
      })()}
    </span>
  )
}

export function StatusMark(props: { status: StepState["status"] }) {
  return (
    <span class="tc-status" data-status={props.status}>
      <Show when={props.status === "running"}>
        <LoaderCircle size={13} class="animate-spin" aria-label="Running" />
      </Show>
      <Show when={props.status === "done"}>
        <Check size={13} aria-label="Done" />
      </Show>
      <Show when={props.status === "error"}>
        <AlertCircle size={13} aria-label="Failed" />
      </Show>
    </span>
  )
}

export const stepDuration = (
  step: StepState,
  started: Record<string, number>,
  finished: Record<string, number>,
  now: number
) => {
  const start = started[step.info.id] ?? now
  const end = finished[step.info.id] ?? now
  return formatMs(end - start)
}

const pretty = (raw: string | undefined) => {
  if (raw === undefined) return "…"
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

/** Input and output JSON for one call: the bottom of every drill-down. */
export function StepJson(props: { step: StepState; tall?: boolean }) {
  return (
    <div class="tc-json" data-tall={props.tall ? "" : undefined}>
      <div>
        <div class="tc-json__label">Input · {props.step.info.name}</div>
        <pre>{pretty(props.step.call.toolCall?.args)}</pre>
      </div>
      <div>
        <div class="tc-json__label">
          {props.step.status === "error" ? "Error" : "Output"}
        </div>
        <pre>{pretty(props.step.result?.toolCallResponse?.output)}</pre>
      </div>
    </div>
  )
}

/** Real markdown answer text. */
export function AnswerText(props: { part: ContentV2; key: string }) {
  return (
    <MessagePartsRenderer
      parts={[props.part]}
      keyPrefix={props.key}
      compactAssistant
    />
  )
}

/**
 * A step that needs the user, rendered by the app's own card (approval,
 * feedback draft) once its result lands, in stream order.
 */
export function NeedsYouCard(props: { step: StepState; header?: boolean }) {
  return (
    <section class="tc-needs-you" aria-label={props.step.info.label}>
      <Show when={props.header !== false}>
        <div class="tc-needs-you__head">
          <StepIcon name={props.step.info.name} />
          <span>
            {props.step.result ? "Needs you" : "Preparing"} ·{" "}
            {props.step.info.label}
          </span>
        </div>
      </Show>
      <Show
        when={props.step.result}
        fallback={
          <div class="tc-needs-you__pending">{props.step.info.detail}…</div>
        }
      >
        {(result) => (
          <MessagePartsRenderer
            parts={[result()]}
            keyPrefix={`needs-${props.step.info.id}`}
            compactAssistant
            genUIEnabled
          />
        )}
      </Show>
    </section>
  )
}

/** Chat frame: the user's prompt, then the assistant column. */
export const TurnFrame: Component<{ children: JSX.Element }> = (props) => (
  <div class="tc-chat">
    <div class="tc-user">
      <div class="tc-user__bubble">{USER_PROMPT}</div>
    </div>
    <div class="tc-assistant">{props.children}</div>
  </div>
)
