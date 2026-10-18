import { Key } from "@solid-primitives/keyed"
import {
  createEffect,
  createMemo,
  createSignal,
  Match,
  Show,
  Switch,
} from "solid-js"
import { ChevronDown, ChevronRight } from "@/components/v2/V2AppIcons"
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
  formatMs,
  type NeedsYouSegment,
  segmentsOf,
  type StepsSegment,
  type StepState,
  type TextSegment,
  type Turn,
} from "../scenario"

/**
 * One line per step, Codex-style, inside a fixed-height scroll box that
 * follows the newest line while the turn runs and folds to a one-line
 * summary when it ends. Steps that need the user break out in stream order.
 */
export default function Ticker() {
  const ctx = createTurn()
  usePlayback(ctx.timeline)
  const segments = createMemo(() => segmentsOf(ctx.turn))
  return (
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
                <StepRun
                  ctx={ctx}
                  steps={(s() as StepsSegment).steps}
                  live={ctx.turn.streaming && index() === segments().length - 1}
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
  )
}

function StepRun(props: { ctx: Turn; steps: StepState[]; live: boolean }) {
  const [userOpen, setUserOpen] = createSignal<boolean | null>(null)
  const [openStep, setOpenStep] = createSignal<string | null>(null)
  const open = () => userOpen() ?? props.live
  const errors = () => props.steps.filter((s) => s.status === "error").length
  const current = () =>
    [...props.steps].reverse().find((s) => s.status === "running") ??
    props.steps.at(-1)
  const total = () => {
    const { started, finished } = props.ctx.turn
    const first = Math.min(...props.steps.map((s) => started[s.info.id] ?? 0))
    const last = Math.max(
      ...props.steps.map((s) => finished[s.info.id] ?? props.ctx.now())
    )
    return formatMs(last - first)
  }

  const [box, setBox] = createSignal<HTMLDivElement>()
  // Follow the tail while live, unless the reader scrolled up.
  createEffect(() => {
    void props.steps.length
    const el = box()
    if (!props.live || !el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    if (nearBottom || el.scrollTop === 0)
      queueMicrotask(() => (el.scrollTop = el.scrollHeight))
  })

  return (
    <div class="tc-run" data-live={props.live ? "" : undefined}>
      <button
        type="button"
        class="tc-run__head"
        aria-expanded={open()}
        onClick={() => setUserOpen(!open())}
      >
        <Show
          when={props.live}
          fallback={
            <>
              <span class="tc-run__chev">
                {open() ? (
                  <ChevronDown size={14} />
                ) : (
                  <ChevronRight size={14} />
                )}
              </span>
              <span>
                {props.steps.length} steps · {total()}
              </span>
              <Show when={errors() > 0}>
                <span class="tc-run__issue">
                  {errors()} {errors() === 1 ? "issue" : "issues"}
                </span>
              </Show>
            </>
          }
        >
          <StatusMark status="running" />
          <span class="tc-shimmer">{current()?.info.label}</span>
          <span class="tc-run__detail">{current()?.info.detail}</span>
          <span class="tc-run__count">{props.steps.length}</span>
        </Show>
      </button>
      <Show when={open()}>
        <div class="tc-run__box" ref={setBox} role="list">
          <Key each={props.steps} by={(s) => s.info.id}>
            {(item) => {
              const step = () => item()
              return (
                <div role="listitem" class="tc-line-wrap">
                  <button
                    type="button"
                    class="tc-line"
                    data-status={step().status}
                    aria-expanded={openStep() === step().info.id}
                    onClick={() =>
                      setOpenStep(
                        openStep() === step().info.id ? null : step().info.id
                      )
                    }
                  >
                    <StatusMark status={step().status} />
                    <StepIcon name={step().info.name} class="tc-line__icon" />
                    <span class="tc-line__label">{step().info.label}</span>
                    <span class="tc-line__detail">{step().info.detail}</span>
                    <span class="tc-line__time">
                      {stepDuration(
                        step(),
                        props.ctx.turn.started,
                        props.ctx.turn.finished,
                        props.ctx.now()
                      )}
                    </span>
                  </button>
                  <Show when={openStep() === step().info.id}>
                    <StepJson step={step()} />
                  </Show>
                </div>
              )
            }}
          </Key>
        </div>
      </Show>
    </div>
  )
}
