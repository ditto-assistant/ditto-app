import { Key } from "@solid-primitives/keyed"
import {
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { ArrowLeft, ChevronRight } from "@/components/v2/V2AppIcons"
import { usePlayback } from "../../../define"
import {
  AnswerText,
  NeedsYouCard,
  StatusMark,
  stepDuration,
  StepIcon,
  StepJson,
  TurnFrame,
} from "../components/shared"
import {
  createTurn,
  type NeedsYouSegment,
  segmentsOf,
  type StepsSegment,
  stepsSoFar,
  type StepState,
  type TextSegment,
  type Turn,
} from "../scenario"

/** Where the reader is zoomed to. Each level replaces the one above it. */
type Focus =
  | { level: "chat" }
  | { level: "turn"; phase?: string }
  | { level: "step"; id: string }

/**
 * The transcript keeps one quiet line per phase. Clicking zooms in: the
 * phase becomes the page, then a single step becomes the page, with
 * breadcrumbs (and Esc) to zoom back out. Everything else gets out of the way.
 */
export default function Zoom() {
  const ctx = createTurn()
  usePlayback(ctx.timeline)
  const [focus, setFocus] = createSignal<Focus>({ level: "chat" })
  const segments = createMemo(() => segmentsOf(ctx.turn))
  const all = createMemo(() => stepsSoFar(ctx.turn))

  const out = () => {
    const f = focus()
    if (f.level === "step") {
      const step = all().find((s) => s.info.id === f.id)
      setFocus({ level: "turn", phase: step?.info.phase })
    } else if (f.level === "turn") setFocus({ level: "chat" })
  }
  onMount(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && out()
    addEventListener("keydown", onKey)
    onCleanup(() => removeEventListener("keydown", onKey))
  })

  return (
    <div class="tc-zoom" data-level={focus().level}>
      <div
        class="tc-zoom__layer tc-zoom__chat"
        inert={focus().level !== "chat"}
      >
        <TurnFrame>
          <Key each={segments()} by="key">
            {(segment, index) => (
              <Switch>
                <Match when={segment().kind === "text" && segment()}>
                  {(s) => (
                    <AnswerText
                      part={(s() as TextSegment).part}
                      key={segment().key}
                    />
                  )}
                </Match>
                <Match when={segment().kind === "steps" && segment()}>
                  {(s) => (
                    <PhaseLines
                      ctx={ctx}
                      steps={(s() as StepsSegment).steps}
                      live={
                        ctx.turn.streaming && index() === segments().length - 1
                      }
                      onOpen={(phase) => setFocus({ level: "turn", phase })}
                    />
                  )}
                </Match>
                <Match when={segment().kind === "needs-you" && segment()}>
                  {(s) => <NeedsYouCard step={(s() as NeedsYouSegment).step} />}
                </Match>
              </Switch>
            )}
          </Key>
        </TurnFrame>
      </div>

      <Show when={focus().level !== "chat"}>
        <div
          class="tc-zoom__layer tc-zoom__focus"
          role="dialog"
          aria-label="Steps"
        >
          <nav class="tc-crumbs" aria-label="Zoom level">
            <button type="button" onClick={out} aria-label="Zoom out">
              <ArrowLeft size={14} />
            </button>
            <button type="button" onClick={() => setFocus({ level: "chat" })}>
              Chat
            </button>
            <ChevronRight size={12} />
            <button
              type="button"
              aria-current={focus().level === "turn" ? "page" : undefined}
              onClick={() => {
                const f = focus()
                const step =
                  f.level === "step"
                    ? all().find((s) => s.info.id === f.id)
                    : undefined
                setFocus({ level: "turn", phase: step?.info.phase })
              }}
            >
              This turn · {all().length} steps
            </button>
            <Show when={focus().level === "step"}>
              <ChevronRight size={12} />
              <span aria-current="page">
                {(() => {
                  const f = focus()
                  const s =
                    f.level === "step"
                      ? all().find((x) => x.info.id === f.id)
                      : undefined
                  return s ? `${s.info.label} · ${s.info.detail}` : ""
                })()}
              </span>
            </Show>
          </nav>

          <Show when={focus().level === "turn"}>
            <TurnOutline
              ctx={ctx}
              steps={all()}
              highlight={(focus() as { phase?: string }).phase}
              onStep={(id) => setFocus({ level: "step", id })}
            />
          </Show>
          <Show
            when={(() => {
              const f = focus()
              return f.level === "step"
                ? all().find((s) => s.info.id === f.id)
                : undefined
            })()}
            keyed
          >
            {(step) => (
              <StepPage
                ctx={ctx}
                step={step}
                steps={all()}
                onStep={(id) => setFocus({ level: "step", id })}
              />
            )}
          </Show>
        </div>
      </Show>
    </div>
  )
}

/** Consecutive steps in one run, folded to a line per agent phase. */
function PhaseLines(props: {
  ctx: Turn
  steps: StepState[]
  live: boolean
  onOpen: (phase: string) => void
}) {
  const phases = createMemo(() => {
    const groups: { phase: string; steps: StepState[] }[] = []
    for (const step of props.steps) {
      const last = groups.at(-1)
      if (last?.phase === step.info.phase) last.steps.push(step)
      else groups.push({ phase: step.info.phase, steps: [step] })
    }
    return groups
  })
  return (
    <div class="tc-phases">
      <Key each={phases()} by="phase">
        {(group, i) => {
          const running = () =>
            props.live &&
            i() === phases().length - 1 &&
            group().steps.some((s) => s.status === "running")
          const errors = () =>
            group().steps.filter((s) => s.status === "error").length
          const latest = () => group().steps.at(-1)!
          return (
            <button
              type="button"
              class="tc-phase"
              data-running={running() ? "" : undefined}
              onClick={() => props.onOpen(group().phase)}
            >
              <StatusMark status={running() ? "running" : "done"} />
              <span class={running() ? "tc-shimmer" : undefined}>
                {group().phase}
              </span>
              <span class="tc-phase__meta">
                <Show
                  when={running()}
                  fallback={
                    <>
                      {group().steps.length}{" "}
                      {group().steps.length === 1 ? "step" : "steps"}
                      <Show when={errors() > 0}> · {errors()} failed</Show>
                    </>
                  }
                >
                  {latest().info.label.toLowerCase()} · {latest().info.detail}
                </Show>
              </span>
              <span class="tc-phase__zoom" aria-hidden="true">
                <ChevronRight size={14} />
              </span>
            </button>
          )
        }}
      </Key>
    </div>
  )
}

function TurnOutline(props: {
  ctx: Turn
  steps: StepState[]
  highlight?: string
  onStep: (id: string) => void
}) {
  const phases = createMemo(() => {
    const map = new Map<string, StepState[]>()
    for (const s of props.steps)
      map.set(s.info.phase, [...(map.get(s.info.phase) ?? []), s])
    return [...map.entries()]
  })
  return (
    <div class="tc-outline">
      <For each={phases()}>
        {([phase, steps]) => (
          <section
            class="tc-outline__phase"
            data-highlight={phase === props.highlight ? "" : undefined}
            ref={(el) =>
              phase === props.highlight &&
              queueMicrotask(() => el.scrollIntoView({ block: "center" }))
            }
          >
            <h3>{phase}</h3>
            <ul>
              <For each={steps}>
                {(step) => (
                  <li>
                    <button
                      type="button"
                      class="tc-line"
                      data-status={step.status}
                      onClick={() => props.onStep(step.info.id)}
                    >
                      <StatusMark status={step.status} />
                      <StepIcon name={step.info.name} class="tc-line__icon" />
                      <span class="tc-line__label">{step.info.label}</span>
                      <span class="tc-line__detail">{step.info.detail}</span>
                      <span class="tc-line__time">
                        {stepDuration(
                          step,
                          props.ctx.turn.started,
                          props.ctx.turn.finished,
                          props.ctx.now()
                        )}
                      </span>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </section>
        )}
      </For>
    </div>
  )
}

function StepPage(props: {
  ctx: Turn
  step: StepState
  steps: StepState[]
  onStep: (id: string) => void
}) {
  const index = () =>
    props.steps.findIndex((s) => s.info.id === props.step.info.id)
  const prev = () => props.steps[index() - 1]
  const next = () => props.steps[index() + 1]
  return (
    <article class="tc-steppage">
      <header>
        <StepIcon name={props.step.info.name} class="tc-steppage__icon" />
        <div>
          <h2>{props.step.info.label}</h2>
          <p>
            {props.step.info.detail} · {props.step.info.phase} ·{" "}
            {stepDuration(
              props.step,
              props.ctx.turn.started,
              props.ctx.turn.finished,
              props.ctx.now()
            )}
          </p>
        </div>
        <StatusMark status={props.step.status} />
      </header>
      <StepJson step={props.step} tall />
      <footer>
        <button
          type="button"
          disabled={!prev()}
          onClick={() => prev() && props.onStep(prev()!.info.id)}
        >
          ← {prev()?.info.label ?? "First step"}
        </button>
        <span>
          {index() + 1} of {props.steps.length}
        </span>
        <button
          type="button"
          disabled={!next()}
          onClick={() => next() && props.onStep(next()!.info.id)}
        >
          {next()?.info.label ?? "Last step"} →
        </button>
      </footer>
    </article>
  )
}
