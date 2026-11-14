import { ArrowUpRight } from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import { useFeature } from "@/hooks/useFeatures"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { msg, useT } from "@/i18n"
import {
  AMNESIA_FLAG,
  EVERYDAY_QUESTIONS,
  queueAmnesiaQuestion,
  SUBJECT_QUESTION,
  suggestedQuestions,
} from "./amnesiaModel"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"

/** Bar widths for the two-column sketch; `m` marks a remembered phrase. */
const strangerBars = [88, 72, 94, 60]
const dittoBars: Array<{ w: number; m?: boolean }> = [
  { w: 44, m: true },
  { w: 40 },
  { w: 92 },
  { w: 30 },
  { w: 52, m: true },
  { w: 70 },
]

function SplitSketch() {
  return (
    <div
      aria-hidden="true"
      class="hidden w-full max-w-[300px] shrink-0 grid-cols-2 gap-2.5 min-[720px]:grid"
    >
      <div class="rounded-2xl bg-muted/70 p-3.5">
        <div class="mb-3 h-2 w-12 rounded-full bg-foreground/15" />
        <div class="space-y-2">
          <For each={strangerBars} keyed={(w) => w}>
            {(w) => (
              <div
                class="h-2 rounded-full bg-foreground/10"
                style={{ width: `${w()}%` }}
              />
            )}
          </For>
        </div>
      </div>
      <div class="rounded-2xl border border-border bg-card p-3.5">
        <div class="mb-3 h-2 w-12 rounded-full bg-foreground/45" />
        <div class="flex flex-wrap gap-x-1.5 gap-y-2">
          <For each={dittoBars} keyed={(b) => `${b.w}${b.m ? "m" : ""}`}>
            {(b) => (
              <div
                class={
                  b().m
                    ? "h-2 rounded-full bg-foreground/45"
                    : "h-2 rounded-full bg-foreground/15"
                }
                style={{ width: `${b().w}%` }}
              />
            )}
          </For>
        </div>
        <div class="mt-3 flex gap-1.5">
          <div class="h-3 w-10 rounded-full border border-foreground/30" />
          <div class="h-3 w-8 rounded-full border border-foreground/30" />
        </div>
      </div>
    </div>
  )
}

/**
 * Home entry for Amnesia A/B. Its suggestions come from the person's own top
 * subjects, so the first try already has something to remember.
 */
export default function AmnesiaHomeCard() {
  const t = useT()
  const enabled = useFeature(AMNESIA_FLAG)
  const surfaces = useSurfaceCoordinator()
  const subjects = useTopSubjects()
  const suggestions = createMemo(() =>
    suggestedQuestions(
      subjects
        .topSubjects()
        .slice(0, 6)
        .map((s) => s.subjectText),
      {
        subject: (_text, vars) => t(SUBJECT_QUESTION, vars),
        everyday: EVERYDAY_QUESTIONS.slice(0, 1).map((q) => t(q)),
      },
      3
    )
  )
  const open = (question: string | null) => {
    queueAmnesiaQuestion(question)
    surfaces.openAmnesia()
  }

  return (
    <Show when={enabled()}>
      <section
        class="mt-9 flex flex-col gap-6 rounded-[26px] border border-border/70 bg-card/50 p-6 sm:p-7 min-[720px]:flex-row min-[720px]:items-center"
        aria-labelledby="amnesia-card-title"
        data-testid="amnesia-home-card"
      >
        <div class="min-w-0 flex-1">
          <p class="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            {t(msg("Memory A/B"))}
          </p>
          <h2
            id="amnesia-card-title"
            class="text-xl font-semibold tracking-tight"
          >
            {t(msg("See what Ditto knows that a stranger doesn't"))}
          </h2>
          <p class="mt-1.5 max-w-lg text-sm text-muted-foreground">
            {t(
              msg(
                "Ask one question and get two answers from the same model, side by side: one without memory and one with yours."
              )
            )}
          </p>
          <div class="mt-4 flex flex-wrap gap-2">
            <For each={suggestions()} keyed={(s) => s.text}>
              {(s) => (
                <button
                  type="button"
                  onClick={() => open(s().text)}
                  class={`inline-flex min-h-11 items-center rounded-[22px] border border-border bg-background/60 px-3.5 py-2 text-left text-sm transition-colors hover:bg-muted ${focus}`}
                >
                  {s().text}
                </button>
              )}
            </For>
            <button
              type="button"
              onClick={() => open(null)}
              class={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${focus}`}
            >
              {t(msg("Ask your own"))}
              <ArrowUpRight size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
        <SplitSketch />
      </section>
    </Show>
  )
}
