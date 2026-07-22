import {
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { PixelWaterGrid } from "@/components/brand"
import { V2Glyph } from "@/components/v2/V2Brand"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import {
  requestAgentTasks,
  requestMainAgent,
  requestSearch,
} from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"

const V2_TOUR_STEPS = [
  {
    eyebrow: "01 · Prompt",
    title: "Start with the work, not setup",
    body: "Type naturally. The composer brings the active model and memory controls into view only when they matter.",
  },
  {
    eyebrow: "02 · Recall",
    title: "Pull earlier context forward",
    body: "Search the real memories and files already connected to this workspace instead of rebuilding context in every chat.",
  },
  {
    eyebrow: "03 · Work",
    title: "Follow the work in one place",
    body: "Open the real task surface to see longer-running work without duplicating it in the conversation.",
  },
] as const

const TOUR_PROMPT = "Help me plan the next steps for what I am working on."

export default function V2HomeSurface() {
  const { count: runningJobCount } = useRunningJobCount()
  const isDesktop = useMediaQuery("(min-width: 960px)")

  return (
    <section class="v2-home-surface" aria-label="Chats home">
      <Show when={!isDesktop()}>
        <Suspense
          fallback={<div class="v2-workspace-skeleton" aria-hidden="true" />}
        >
          <V2WorkspaceStrip />
        </Suspense>
      </Show>

      <Show when={runningJobCount() > 0} fallback={<V2ThreadEmptyState />}>
        <button type="button" class="v2-whats-next" onClick={requestAgentTasks}>
          <span>What’s next</span>
          <strong>
            {runningJobCount()}{" "}
            {runningJobCount() === 1 ? "task is" : "tasks are"} in progress
          </strong>
          <small>
            Open the real task queue without leaving this workspace behind.
          </small>
        </button>
      </Show>
    </section>
  )
}

export function V2ThreadEmptyState() {
  const compose = useComposeContext()
  const [step, setStep] = createSignal(0)
  const [isDismissed, setIsDismissed] = createSignal(false)
  const currentStep = createMemo(() => V2_TOUR_STEPS[step()])

  const runStepAction = () => {
    switch (step()) {
      case 0:
        compose.setMessage(TOUR_PROMPT)
        requestMainAgent()
        requestAnimationFrame(() => compose.focusMainInput())
        return
      case 1:
        requestSearch()
        return
      default:
        requestAgentTasks()
    }
  }

  const actionLabel = () => {
    switch (step()) {
      case 0:
        return "Use this prompt"
      case 1:
        return "Open search"
      default:
        return "Open tasks"
    }
  }

  return (
    <section class="v2-thread-zero" aria-label="Start a conversation">
      <Show
        when={!isDismissed()}
        fallback={
          <div class="v2-thread-zero-compact">
            <PixelWaterGrid class="v2-idle-wave-grid" />
            <div class="v2-thread-zero-copy">
              <V2Glyph />
              <h2>What should Ditto work on?</h2>
              <p>
                Your conversation will appear here after you send the first
                message.
              </p>
              <button
                type="button"
                class="v2-tour-text-action"
                onClick={() => setIsDismissed(false)}
              >
                Show the product tour
              </button>
            </div>
          </div>
        }
      >
        <div class="v2-product-tour">
          <div class="v2-tour-copy" aria-live="polite">
            <div class="v2-tour-copy-topline">
              <span>{currentStep().eyebrow}</span>
              <button
                type="button"
                class="v2-tour-text-action"
                onClick={() => setIsDismissed(true)}
              >
                Skip tour
              </button>
            </div>
            <V2Glyph />
            <h2>{currentStep().title}</h2>
            <p>{currentStep().body}</p>
          </div>

          <div class="v2-tour-stage" data-step={step()}>
            <Switch>
              <Match when={step() === 0}>
                <div class="v2-tour-layer v2-tour-layer-back">
                  <span>Context</span>
                  <strong>Memory when it matters</strong>
                </div>
                <div class="v2-tour-layer v2-tour-layer-middle">
                  <span>Model</span>
                  <strong>Reasoning · Auto</strong>
                </div>
                <div class="v2-tour-layer v2-tour-layer-front">
                  <span>Composer</span>
                  <p>{TOUR_PROMPT}</p>
                  <div class="v2-tour-preview-chips" aria-hidden="true">
                    <span>Recall on</span>
                    <span>Model · Auto</span>
                  </div>
                  <button type="button" onClick={runStepAction}>
                    {actionLabel()}
                  </button>
                </div>
              </Match>

              <Match when={step() === 1}>
                <div class="v2-tour-layer v2-tour-layer-back">
                  <span>Files</span>
                  <strong>Workspace context</strong>
                </div>
                <div class="v2-tour-layer v2-tour-layer-middle">
                  <span>Memories</span>
                  <strong>What Ditto already knows</strong>
                </div>
                <div class="v2-tour-layer v2-tour-layer-front">
                  <span>Search</span>
                  <p>
                    Find the useful thread across memories, files, and chats.
                  </p>
                  <div class="v2-tour-search-preview" aria-hidden="true">
                    <i />
                    <span>Search your workspace</span>
                  </div>
                  <button type="button" onClick={runStepAction}>
                    {actionLabel()}
                  </button>
                </div>
              </Match>

              <Match when={step() === 2}>
                <div class="v2-tour-layer v2-tour-layer-back">
                  <span>Queued</span>
                  <strong>Waiting for its turn</strong>
                </div>
                <div class="v2-tour-layer v2-tour-layer-middle">
                  <span>Working</span>
                  <strong>Progress stays visible</strong>
                </div>
                <div class="v2-tour-layer v2-tour-layer-front">
                  <span>Tasks</span>
                  <p>
                    Keep longer-running work visible without copying it into
                    chat.
                  </p>
                  <div class="v2-tour-task-preview" aria-hidden="true">
                    <span>Prompt</span>
                    <i />
                    <span>Work</span>
                    <i />
                    <span>Result</span>
                  </div>
                  <button type="button" onClick={runStepAction}>
                    {actionLabel()}
                  </button>
                </div>
              </Match>
            </Switch>
          </div>

          <nav class="v2-tour-navigation" aria-label="Product tour steps">
            <button
              type="button"
              class="v2-tour-nav-button"
              disabled={step() === 0}
              onClick={() => setStep((value) => Math.max(0, value - 1))}
            >
              Back
            </button>
            <div class="v2-tour-dots">
              <For each={V2_TOUR_STEPS}>
                {(_, index) => (
                  <button
                    type="button"
                    aria-label={`Go to step ${index() + 1}`}
                    aria-current={step() === index() ? "step" : undefined}
                    onClick={() => setStep(index())}
                  />
                )}
              </For>
            </div>
            <button
              type="button"
              class="v2-tour-nav-button v2-tour-nav-primary"
              onClick={() => {
                if (step() === V2_TOUR_STEPS.length - 1) {
                  setIsDismissed(true)
                  return
                }
                setStep((value) => value + 1)
              }}
            >
              {step() === V2_TOUR_STEPS.length - 1 ? "Done" : "Continue"}
            </button>
          </nav>
        </div>
      </Show>
    </section>
  )
}
