import { Key } from "@solid-primitives/keyed"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { AlertCircle, Code2 } from "@/components/v2/V2AppIcons"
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

/**
 * Steps are ranked by how much they matter to the reader. Research collapses
 * into a sentence of counted chips; failures and code get their own line
 * with a plain-language note; approvals are full cards in order. A Trace
 * switch at the end opens every call and its JSON for technical readers.
 */
export default function Tiers() {
  const ctx = createTurn()
  usePlayback(ctx.timeline)
  const segments = createMemo(() => segmentsOf(ctx.turn))
  const [trace, setTrace] = createSignal(false)
  const all = createMemo(() => stepsSoFar(ctx.turn))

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
                <TieredRun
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
      <Show when={all().length > 0}>
        <div class="tc-trace">
          <button
            type="button"
            class="tc-trace__toggle"
            aria-expanded={trace()}
            onClick={() => setTrace(!trace())}
          >
            <Code2 size={13} /> Trace · {all().length} calls
          </button>
          <Show when={trace()}>
            <div class="tc-trace__log" role="log">
              <For each={all()}>
                {(step, i) => (
                  <details class="tc-trace__row">
                    <summary>
                      <span class="tc-trace__n">{i() + 1}</span>
                      <StatusMark status={step.status} />
                      <code>{step.info.name}</code>
                      <span class="tc-line__detail">{step.info.detail}</span>
                      <span class="tc-line__time">
                        {stepDuration(
                          step,
                          ctx.turn.started,
                          ctx.turn.finished,
                          ctx.now()
                        )}
                      </span>
                    </summary>
                    <StepJson step={step} />
                  </details>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </TurnFrame>
  )
}

/** Plain-language facet for a quiet step, so the run reads as a sentence. */
const facetOf = (step: StepState) => {
  switch (step.info.name) {
    case "search_web":
      return { key: "web", one: "Searched the web", many: "Searched the web" }
    case "read_links":
      return { key: "read", one: "read a page", many: "read pages" }
    case "search_memories":
      return { key: "mem", one: "checked memories", many: "checked memories" }
    case "discover_capabilities":
      return {
        key: "caps",
        one: "looked up Ditto plans",
        many: "looked up Ditto plans",
      }
    case "github__search_issues":
      return {
        key: "gh",
        one: "checked GitHub issues",
        many: "checked GitHub issues",
      }
    case "browser_screenshot":
      return { key: "shot", one: "took a screenshot", many: "took screenshots" }
    default:
      return {
        key: step.info.name,
        one: step.info.label,
        many: step.info.label,
      }
  }
}

const noteFor = (step: StepState) => {
  if (step.status === "error") {
    const raw = step.result?.toolCallResponse?.output ?? ""
    let message = "failed"
    try {
      message = JSON.parse(raw).message ?? message
    } catch {
      // Keep the generic note.
    }
    return `Couldn't read ${step.info.detail} (${message.replace(/ from .*/, "")}); used another source.`
  }
  if (step.info.name === "run_code")
    return `Ran a script to ${step.info.detail}.`
  return `${step.info.label}: ${step.info.detail}`
}

function TieredRun(props: { ctx: Turn; steps: StepState[]; live: boolean }) {
  const [openFacet, setOpenFacet] = createSignal<string | null>(null)
  const quiet = () =>
    props.steps.filter((s) => s.info.tier === "quiet" && s.status !== "error")
  const notable = () =>
    props.steps.filter((s) => s.info.tier === "notable" || s.status === "error")
  const facets = createMemo(() => {
    const map = new Map<string, { label: string; steps: StepState[] }>()
    for (const s of quiet()) {
      const f = facetOf(s)
      const entry = map.get(f.key) ?? { label: f.one, steps: [] }
      entry.steps.push(s)
      entry.label = entry.steps.length > 1 ? f.many : f.one
      map.set(f.key, entry)
    }
    // The chips read as one sentence, so only the first one is capitalised.
    return [...map.entries()].map(([key, v], i) => ({
      key,
      ...v,
      label:
        i === 0
          ? v.label[0].toUpperCase() + v.label.slice(1)
          : v.label.toLowerCase(),
    }))
  })
  const running = () => props.steps.find((s) => s.status === "running")
  const openSteps = () =>
    facets().find((f) => f.key === openFacet())?.steps ?? []

  return (
    <div class="tc-tiers">
      <p class="tc-facets">
        <Show when={props.live && running()}>
          {(step) => (
            <span class="tc-facet tc-facet--live">
              <StatusMark status="running" />
              <span class="tc-shimmer">
                {step().info.label} · {step().info.detail}
              </span>
            </span>
          )}
        </Show>
        <Key each={facets()} by="key">
          {(facet) => (
            <button
              type="button"
              class="tc-facet"
              aria-expanded={openFacet() === facet().key}
              onClick={() =>
                setOpenFacet(openFacet() === facet().key ? null : facet().key)
              }
            >
              <StepIcon name={facet().steps[0].info.name} />
              {facet().label}
              <Show when={facet().steps.length > 1}>
                <span class="tc-facet__n">×{facet().steps.length}</span>
              </Show>
            </button>
          )}
        </Key>
      </p>
      <Show when={openSteps().length > 0}>
        <div class="tc-run__box tc-run__box--short" role="list">
          <For each={openSteps()}>
            {(step) => (
              <details class="tc-trace__row" role="listitem">
                <summary>
                  <StatusMark status={step.status} />
                  <span class="tc-line__label">{step.info.detail}</span>
                  <span class="tc-line__time">
                    {stepDuration(
                      step,
                      props.ctx.turn.started,
                      props.ctx.turn.finished,
                      props.ctx.now()
                    )}
                  </span>
                </summary>
                <StepJson step={step} />
              </details>
            )}
          </For>
        </div>
      </Show>
      <For each={notable()}>
        {(step) => (
          <details class="tc-notable" data-status={step.status}>
            <summary>
              <Show
                when={step.status === "error"}
                fallback={<StatusMark status={step.status} />}
              >
                <AlertCircle size={14} class="tc-notable__warn" />
              </Show>
              <span>{noteFor(step)}</span>
            </summary>
            <StepJson step={step} />
          </details>
        )}
      </For>
    </div>
  )
}
