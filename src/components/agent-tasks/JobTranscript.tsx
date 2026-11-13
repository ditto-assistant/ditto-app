import "@/components/code/Code.css"
import { createMemo, For, Show } from "solid-js"
import type { TokenUsage } from "@/api/LLM"
import type { AgentJobEvent } from "@/api/agentJobs"
import ChatMessage from "@/components/chat-message/ChatMessage"
import { useAuth } from "@/hooks/useAuth"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import { msg, useT } from "@/i18n"
import type { JSX } from "@solidjs/web"
import { JobStartupProgress } from "./JobStartupProgress"
import {
  jobTranscript,
  mergeJobEvents,
  type SeenJobEvents,
} from "./jobTranscriptModel"

/**
 * A job's run as a conversation, rendered by the chat's own message component
 * — the same bubbles, reasoning, tool-call Details and usage menu as Chats.
 * Used for tasks that are not Ditto Router threads (those open in the chat
 * itself) and for DOCX Studio runs. Until the agent's first work event the
 * startup stepper stands in for the reply.
 */
export function JobTranscript(props: {
  jobId: string
  prompt: string
  createdAt: string
  output?: string | null
  usage?: TokenUsage | null
  events: readonly AgentJobEvent[]
  isRunning: boolean
  cloudRunStatus?: string | null
  firstEventAt?: string | null
  /** DOCX Studio runs have no prompt bubble or coding startup stepper. */
  executionKind?: "agent" | "docx"
}): JSX.Element {
  const t = useT()
  const { user } = useAuth()
  const avatar = useUserAvatar()
  // A blank or reset poll must not unmount the reply (closing Details the
  // reader opened) or bring the boot line back over a running task.
  const events = createMemo((previous?: SeenJobEvents) =>
    mergeJobEvents(previous, props.jobId, props.events)
  )
  const turns = createMemo(() =>
    jobTranscript({
      jobId: props.jobId,
      prompt: props.executionKind === "docx" ? "" : props.prompt,
      createdAt: props.createdAt,
      output: props.output,
      usage: props.usage,
      events: events().events,
    })
  )
  // Until the reply has something to show; firstEventAt can land before the
  // events that make one (the stepper then reads "Agent ready").
  const booting = () =>
    props.isRunning &&
    props.executionKind !== "docx" &&
    !turns().some((turn) => turn.role === "assistant")
  return (
    <div class="messages-list code-task-messages" data-testid="job-transcript">
      {/* By position, not by object: every poll rebuilds the turns, and a
          keyed list would remount each message on each poll — collapsing
          Details the reader opened. A turn only grows at its position. */}
      <For keyed={false} each={turns()}>
        {(turn, index) => {
          const isUser = () => turn().role === "user"
          // The latest reply of a running job is still being written: its
          // open tool calls are running, not "no result".
          const live = () =>
            props.isRunning && !isUser() && index === turns().length - 1
          return (
            <div
              class="message-pair"
              data-message-id={turn().id}
              data-streaming={live() ? "true" : undefined}
            >
              <ChatMessage
                isUser={isUser()}
                isOptimistic={live()}
                inputParts={isUser() ? turn().parts : undefined}
                outputParts={isUser() ? undefined : turn().parts}
                timestamp={new Date(turn().at)}
                userAvatarSrc={isUser() ? avatar() : undefined}
                actorUID={user()?.uid}
                menuProps={{ id: turn().id }}
                hideActions={{ delete: true, feedback: true }}
                assistantFrame="flat"
              />
            </div>
          )
        }}
      </For>
      <Show
        when={
          props.isRunning &&
          props.executionKind === "docx" &&
          turns().length === 0
        }
      >
        <p class="code-task-startup-line" role="status">
          <span class="code-task-spinner" aria-hidden="true" />
          {t(msg("Preparing the document pipeline…"))}
        </p>
      </Show>
      <Show when={booting()}>
        <JobStartupProgress
          createdAt={props.createdAt}
          cloudRunStatus={props.cloudRunStatus}
          firstEventAt={props.firstEventAt}
          events={events().events}
        />
      </Show>
    </div>
  )
}
