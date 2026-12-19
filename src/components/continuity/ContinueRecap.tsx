import { createEffect, createSignal, createUniqueId, For, Show } from "solid-js"
import { BookOpen, ChevronDown, Pencil, X } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import type {
  ContinuityClaim,
  ContinuityRecap,
  ContinuityView,
} from "@/lib/continuity"

export interface ContinueRecapProps {
  /** Already validated and resolved for the current readable scope. */
  recap: ContinuityRecap
  view: ContinuityView
  dismissed: boolean
  onViewChange: (view: ContinuityView) => void
  onDismiss: () => void
  onReopen: () => void
  /** Prepare a draft for review. This component never submits a message. */
  onPrepareNextStep?: (text: string) => void
  onViewRequest?: (text: string) => void
  onCorrection?: (text: string) => void
  correction?: { text: string; recordedAt: string }
  feedback?: string
  demo?: boolean
}

type EditorMode = "view" | "content"
interface LocalState {
  scope: string
  sources: boolean
  editor: EditorMode | null
  text: string
}

const quietAction =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** A view over evidence, outside the transcript. No fetching or work-state writes. */
export function ContinueRecap(props: ContinueRecapProps) {
  const t = useT()
  const id = createUniqueId()
  const scope = () =>
    JSON.stringify([
      props.recap.scope.userId,
      props.recap.scope.kgId,
      props.recap.scope.threadId,
      props.recap.id,
    ])
  const [local, setLocal] = createSignal<LocalState | null>(null)
  createEffect(
    scope,
    () => {
      setLocal(null)
    },
    { defer: true }
  )
  let reopenButton: HTMLButtonElement | undefined
  let detailButton: HTMLButtonElement | undefined
  // Never carry an open source inspector or unfinished correction into another
  // account/workspace/thread, even before a reactive effect could reset it.
  const state = (): LocalState =>
    local()?.scope === scope()
      ? local()!
      : { scope: scope(), sources: false, editor: null, text: "" }
  const update = (patch: Partial<Omit<LocalState, "scope">>) => {
    setLocal({ ...state(), ...patch, scope: scope() })
  }
  const formatTime = (value: string) =>
    new Date(value).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    })
  const showDetails = () => props.view === "details"
  const supportedClaims = (sourceId: string) => {
    const labels: string[] = []
    if (props.recap.purpose.sourceIds.includes(sourceId))
      labels.push(t(msg("Purpose")))
    if (props.recap.changed.some((claim) => claim.sourceIds.includes(sourceId)))
      labels.push(t(msg("What changed")))
    if (props.recap.stoppingPoint.sourceIds.includes(sourceId))
      labels.push(t(msg("Where we stopped")))
    if (props.recap.nextStep?.sourceIds.includes(sourceId))
      labels.push(t(msg("Next step")))
    return labels.join(", ")
  }
  const openEditor = (mode: EditorMode) => {
    update({ editor: mode, text: "" })
  }
  const applyEdit = () => {
    const text = state().text.trim()
    if (!text) return
    if (state().editor === "view") props.onViewRequest?.(text)
    else if (state().editor === "content") {
      props.onCorrection?.(text)
      update({ text: "" })
    }
  }

  const Claim = (claimProps: { label: string; claim: ContinuityClaim }) => (
    <div class="min-w-0 space-y-1">
      <dt class="text-xs font-medium text-muted-foreground">
        {claimProps.label}
        <Show when={claimProps.claim.basis === "inferred"}>
          <span>
            {" "}
            · <T>Suggested</T>
          </span>
        </Show>
      </dt>
      <dd class="m-0 text-sm leading-relaxed text-foreground wrap-anywhere">
        {claimProps.claim.text}
        <Show when={claimProps.claim.uncertainty}>
          <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
            {claimProps.claim.uncertainty}
          </p>
        </Show>
      </dd>
    </div>
  )

  return (
    <section
      aria-labelledby={`${id}-title`}
      data-continue-recap
      data-recap-revision={props.recap.revision}
      class="w-full shrink-0 border-b border-border bg-background px-4 sm:px-6"
    >
      <div class="mx-auto w-full max-w-3xl">
        <div class="flex min-h-11 items-center justify-between gap-2">
          <h2 id={`${id}-title`} class="min-w-0 text-sm font-semibold">
            <T>Where we left off</T>
          </h2>
          <Show
            when={!props.dismissed}
            fallback={
              <button
                type="button"
                ref={(element) => {
                  reopenButton = element
                }}
                class={quietAction}
                onClick={() => {
                  props.onReopen()
                  queueMicrotask(() => detailButton?.focus())
                }}
              >
                <T>Show recap</T>
              </button>
            }
          >
            <div class="flex shrink-0 items-center">
              <button
                type="button"
                ref={(element) => {
                  detailButton = element
                }}
                class={quietAction}
                data-recap-view-toggle
                aria-expanded={showDetails() ? "true" : "false"}
                aria-controls={`${id}-body`}
                onClick={() =>
                  props.onViewChange(showDetails() ? "compact" : "details")
                }
              >
                {showDetails() ? t(msg("Less detail")) : t(msg("More detail"))}
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  class={showDetails() ? "rotate-180" : ""}
                />
              </button>
              <button
                type="button"
                class={quietAction}
                aria-label={t(msg("Hide recap"))}
                onClick={() => {
                  props.onDismiss()
                  queueMicrotask(() => reopenButton?.focus())
                }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          </Show>
        </div>

        <Show when={!props.dismissed}>
          <div
            id={`${id}-body`}
            class="max-h-[40dvh] overflow-y-auto overscroll-contain pb-2"
          >
            <Show when={props.view !== "next"}>
              <p class="mb-3 text-sm leading-relaxed text-muted-foreground wrap-anywhere">
                {props.recap.purpose.text}
                <Show when={props.recap.purpose.basis === "inferred"}>
                  <span class="ml-1 text-xs">
                    (<T>Suggested purpose</T>)
                  </span>
                </Show>
              </p>
              <Show when={props.recap.purpose.uncertainty}>
                <p class="mb-3 text-xs leading-relaxed text-muted-foreground">
                  {props.recap.purpose.uncertainty}
                </p>
              </Show>
            </Show>
            <dl class="m-0 space-y-3">
              <Show when={showDetails() && props.recap.changed.length > 0}>
                <For each={props.recap.changed}>
                  {(claim) => (
                    <Claim label={t(msg("What changed"))} claim={claim} />
                  )}
                </For>
              </Show>
              <Show when={props.view !== "next"}>
                <Claim
                  label={t(msg("Where we stopped"))}
                  claim={props.recap.stoppingPoint}
                />
              </Show>
              <Show
                when={props.recap.nextStep}
                fallback={
                  <div class="space-y-1">
                    <dt class="text-xs font-medium text-muted-foreground">
                      <T>Next step</T>
                    </dt>
                    <dd class="m-0 text-sm text-muted-foreground">
                      <T>No next step is recorded.</T>
                    </dd>
                  </div>
                }
              >
                {(nextStep) => (
                  <Claim label={t(msg("Next step"))} claim={nextStep()} />
                )}
              </Show>
            </dl>

            <Show when={props.correction}>
              {(correction) => (
                <div class="mt-3 border-t border-border pt-3">
                  <p class="text-xs font-medium text-muted-foreground">
                    <T>Your correction</T>
                    <Show when={props.demo}>
                      <span>
                        {" "}
                        · <T>This demo only</T>
                      </span>
                    </Show>
                  </p>
                  <p class="mt-1 text-sm leading-relaxed wrap-anywhere">
                    {correction().text}
                  </p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    <T>Kept separate from the original sources.</T>
                  </p>
                </div>
              )}
            </Show>

            <p class="mt-3 text-xs leading-relaxed text-muted-foreground">
              <T>Sources through</T>{" "}
              <time datetime={props.recap.sourceCutoffAt}>
                {formatTime(props.recap.sourceCutoffAt)}
              </time>
              <Show when={props.recap.coverage === "partial"}>
                <span>
                  {" "}
                  · <T>Some context may be missing</T>
                </span>
              </Show>
            </p>

            <div class="mt-1 flex flex-wrap items-center gap-x-1">
              <Show when={props.onPrepareNextStep && props.recap.nextStep}>
                <Button
                  variant="link"
                  class="min-h-11 px-0 pr-3 text-sm"
                  onClick={() => {
                    const next = props.recap.nextStep
                    if (next) props.onPrepareNextStep?.(next.text)
                  }}
                >
                  <T>Prepare next message</T>
                </Button>
              </Show>
              <button
                type="button"
                class={quietAction}
                aria-expanded={state().sources ? "true" : "false"}
                aria-controls={`${id}-sources`}
                onClick={() => update({ sources: !state().sources })}
              >
                <BookOpen size={14} aria-hidden="true" />
                <T>Sources</T> ({props.recap.sources.length})
              </button>
              <Show when={props.onCorrection || props.onViewRequest}>
                <button
                  type="button"
                  class={quietAction}
                  aria-expanded={state().editor !== null ? "true" : "false"}
                  aria-controls={`${id}-editor`}
                  onClick={() =>
                    state().editor
                      ? update({ editor: null })
                      : openEditor(props.onViewRequest ? "view" : "content")
                  }
                >
                  <Pencil size={14} aria-hidden="true" />
                  <T>Adjust recap</T>
                </button>
              </Show>
            </div>

            <Show when={state().sources}>
              <div
                id={`${id}-sources`}
                class="space-y-3 border-t border-border py-3"
              >
                <p class="text-xs text-muted-foreground">
                  <T>Recap created</T>{" "}
                  <time datetime={props.recap.generatedAt}>
                    {formatTime(props.recap.generatedAt)}
                  </time>
                </p>
                <For each={props.recap.sources} keyed={(source) => source.id}>
                  {(source) => (
                    <article class="min-w-0" data-recap-source={source().id}>
                      <h3 class="text-xs font-semibold text-foreground">
                        {source().label}
                      </h3>
                      <p class="mt-1 text-xs text-muted-foreground">
                        <T>Supports</T>: {supportedClaims(source().id)}
                      </p>
                      <p class="mt-1 text-xs text-muted-foreground">
                        <time datetime={source().occurredAt}>
                          {formatTime(source().occurredAt)}
                        </time>
                        <span>
                          {" "}
                          ·{" "}
                          {source().kind === "run"
                            ? t(msg("Run record"))
                            : t(msg("Message"))}
                        </span>
                      </p>
                      <blockquote class="m-0 mt-1 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground wrap-anywhere">
                        {source().excerpt}
                      </blockquote>
                    </article>
                  )}
                </For>
              </div>
            </Show>

            <Show when={state().editor}>
              <form
                id={`${id}-editor`}
                class="space-y-3 border-t border-border py-3"
                onSubmit={(event) => {
                  event.preventDefault()
                  applyEdit()
                }}
              >
                <div
                  class="flex flex-wrap gap-1"
                  role="group"
                  aria-label={t(msg("What to adjust"))}
                >
                  <Show when={props.onViewRequest}>
                    <button
                      type="button"
                      class={[
                        quietAction,
                        state().editor === "view" &&
                          "bg-accent text-accent-foreground",
                      ]}
                      aria-pressed={
                        state().editor === "view" ? "true" : "false"
                      }
                      onClick={() => openEditor("view")}
                    >
                      <T>Change view</T>
                    </button>
                  </Show>
                  <Show when={props.onCorrection}>
                    <button
                      type="button"
                      class={[
                        quietAction,
                        state().editor === "content" &&
                          "bg-accent text-accent-foreground",
                      ]}
                      aria-pressed={
                        state().editor === "content" ? "true" : "false"
                      }
                      onClick={() => openEditor("content")}
                    >
                      <T>Correct content</T>
                    </button>
                  </Show>
                </div>
                <label for={`${id}-request`} class="block text-sm font-medium">
                  {state().editor === "view"
                    ? t(msg("How would you like to see this?"))
                    : t(msg("What should be corrected?"))}
                </label>
                <textarea
                  id={`${id}-request`}
                  rows={2}
                  maxlength={2000}
                  value={state().text}
                  onInput={(event) =>
                    update({ text: event.currentTarget.value })
                  }
                  placeholder={
                    state().editor === "view"
                      ? t(msg("For example, show only the next step"))
                      : t(msg("For example, we chose Thursday, not Friday"))
                  }
                  aria-describedby={`${id}-edit-help`}
                  class="block min-h-20 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <p
                  id={`${id}-edit-help`}
                  class="text-xs leading-relaxed text-muted-foreground"
                >
                  {state().editor === "view"
                    ? t(
                        msg(
                          "Changes the presentation only. It does not change the recorded facts."
                        )
                      )
                    : props.demo
                      ? t(
                          msg(
                            "Adds a correction to this demo only. Original messages are not changed."
                          )
                        )
                      : t(
                          msg(
                            "Your correction is kept separate from the original sources."
                          )
                        )}
                </p>
                <Button
                  type="submit"
                  variant="secondary"
                  class="min-h-11"
                  disabled={!state().text.trim()}
                >
                  {state().editor === "view"
                    ? t(msg("Preview view"))
                    : t(msg("Add correction"))}
                </Button>
              </form>
            </Show>
            <div
              role="status"
              aria-live="polite"
              aria-atomic="true"
              class="text-xs leading-relaxed text-muted-foreground"
            >
              {props.feedback}
            </div>
          </div>
        </Show>
      </div>
    </section>
  )
}
