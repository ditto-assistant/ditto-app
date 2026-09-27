import { createMemo, For, type JSX, Show } from "solid-js"
import type { AgentJobEvent } from "@/api/agentJobs"
import ChatMessage from "@/components/chat-message/ChatMessage"
import { JobStartupProgress } from "./JobStartupProgress"
import { jobTranscript } from "./jobTranscript"

/**
 * A job's run as a conversation, rendered by the chat's own message component
 * — the same user bubbles, text, and tool-call Details as Chats. Used for
 * tasks that predate Router code tasks (which are chat threads themselves)
 * and for DOCX Studio runs. Until the agent's first work event the startup
 * stepper stands in for the reply.
 */
export function JobTranscript(props: {
  jobId: string
  prompt: string
  createdAt: string
  output?: string | null
  events: AgentJobEvent[]
  isRunning: boolean
  cloudRunStatus?: string | null
  firstEventAt?: string | null
  /** DOCX Studio runs have no prompt bubble or coding startup stepper. */
  executionKind?: "agent" | "docx"
}): JSX.Element {
  const turns = createMemo(() =>
    jobTranscript({
      jobId: props.jobId,
      prompt: props.executionKind === "docx" ? "" : props.prompt,
      createdAt: props.createdAt,
      output: props.output,
      events: props.events,
    })
  )
  const booting = () =>
    props.isRunning &&
    props.executionKind !== "docx" &&
    !props.firstEventAt &&
    !turns().some((turn) => turn.role === "assistant")
  return (
    <div class="flex flex-col gap-3" data-testid="job-transcript">
      <For each={turns()}>
        {(turn, index) => (
          <ChatMessage
            isUser={turn.role === "user"}
            // The latest reply of a running job is still being written: its
            // open tool calls are running, not "no result".
            isOptimistic={
              props.isRunning &&
              turn.role === "assistant" &&
              index() === turns().length - 1
            }
            inputParts={turn.role === "user" ? turn.parts : undefined}
            outputParts={turn.role === "assistant" ? turn.parts : undefined}
            timestamp={new Date(turn.at)}
            menuProps={{ id: turn.id }}
            hideActions={{ delete: true, feedback: true }}
          />
        )}
      </For>
      <Show when={booting()}>
        <JobStartupProgress
          createdAt={props.createdAt}
          cloudRunStatus={props.cloudRunStatus}
          firstEventAt={props.firstEventAt}
          events={props.events}
        />
      </Show>
    </div>
  )
}
