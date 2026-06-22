import { createMemo, createSignal, For, Show } from "solid-js"
import { ChevronDown, MessagesSquare } from "lucide-solid"
import type { AgentJobEvent } from "@/api/agentJobs"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { cn } from "@/lib/utils"

interface QAPair {
  id: number
  question: string
  answer: string | null
}

function isAskQuestion(e: AgentJobEvent): boolean {
  const p = e.payload as Record<string, unknown>
  return (
    e.eventType === "user_message" &&
    (p?.kind === "ask" || (p?.label as string) === "User Question")
  )
}

// Pair each /ask question with the next agent_answer that follows it (stopping
// at the next question, so an unanswered question stays "waiting").
function buildPairs(events: AgentJobEvent[]): QAPair[] {
  const pairs: QAPair[] = []
  for (let i = 0; i < events.length; i++) {
    if (!isAskQuestion(events[i])) continue
    const question = (
      ((events[i].payload as Record<string, unknown>)?.message as string) ?? ""
    ).trim()
    let answer: string | null = null
    for (let j = i + 1; j < events.length; j++) {
      if (events[j].eventType === "agent_answer") {
        answer = (
          ((events[j].payload as Record<string, unknown>)?.answer as string) ??
          ""
        ).trim()
        break
      }
      if (isAskQuestion(events[j])) break
    }
    pairs.push({ id: events[i].id, question, answer })
  }
  return pairs
}

export function JobQAPanel(props: { events: AgentJobEvent[] }) {
  const pairs = createMemo(() => buildPairs(props.events))
  return (
    <Show when={pairs().length > 0}>
      <section class="job-qa-panel">
        <h2 class="job-qa-panel-title">
          <MessagesSquare class="h-3.5 w-3.5" />
          Q&amp;A
        </h2>
        <div class="job-qa-panel-list">
          <For each={pairs()}>{(pair) => <QAItem pair={pair} />}</For>
        </div>
      </section>
    </Show>
  )
}

function QAItem(props: { pair: QAPair }) {
  const [open, setOpen] = createSignal(true)
  return (
    <div class="job-qa-item">
      <div class="job-qa-question">
        <div class="job-qa-kicker">You asked</div>
        <div class="job-qa-question-text">{props.pair.question}</div>
      </div>
      <Show
        when={props.pair.answer}
        fallback={
          <div class="job-qa-waiting">Waiting for the agent to answer…</div>
        }
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          class="job-qa-answer-toggle"
        >
          <span>Agent answered</span>
          <ChevronDown
            class={cn(
              "h-4 w-4 text-muted-foreground transition-transform",
              open() && "rotate-180"
            )}
          />
        </button>
        <Show when={open()}>
          <div class="job-qa-answer">
            <MarkdownRenderer>{props.pair.answer!}</MarkdownRenderer>
          </div>
        </Show>
      </Show>
    </div>
  )
}
