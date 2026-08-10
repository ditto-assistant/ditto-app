import { createMemo, createSignal, For, Show } from "solid-js"
import { ChevronDown, MessagesSquare } from "lucide-solid"
import type { AgentJobEvent } from "@/api/agentJobs"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { T } from "@/i18n"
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
      <section>
        <h2 class="mb-2 flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <MessagesSquare class="h-3.5 w-3.5" />
          <T>Q&amp;A</T>
        </h2>
        <div class="flex flex-col gap-2">
          <For each={pairs()}>{(pair) => <QAItem pair={pair} />}</For>
        </div>
      </section>
    </Show>
  )
}

function QAItem(props: { pair: QAPair }) {
  const [open, setOpen] = createSignal(true)
  return (
    <div class="overflow-hidden rounded-xl border border-border bg-card/60">
      <div class="border-b border-border px-3 py-2">
        <div class="text-[10px] font-semibold uppercase tracking-wide text-primary">
          <T>You asked</T>
        </div>
        <div class="mt-0.5 text-[13px] text-foreground">
          {props.pair.question}
        </div>
      </div>
      <Show
        when={props.pair.answer}
        fallback={
          <div class="px-3 py-2 text-[12px] italic text-muted-foreground">
            <T>Waiting for the agent to answer…</T>
          </div>
        }
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          class="flex w-full items-center justify-between px-3 py-2 text-left"
        >
          <span class="text-[10px] font-semibold uppercase tracking-wide text-green-400">
            <T>Agent answered</T>
          </span>
          <ChevronDown
            class={cn(
              "h-4 w-4 text-muted-foreground transition-transform",
              open() && "rotate-180"
            )}
          />
        </button>
        <Show when={open()}>
          <div class="px-3 pb-3 text-[13px] leading-relaxed">
            <MarkdownRenderer>{props.pair.answer!}</MarkdownRenderer>
          </div>
        </Show>
      </Show>
    </div>
  )
}
