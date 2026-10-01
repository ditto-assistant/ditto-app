import {
  AlertTriangle,
  Check,
  ChevronDown,
  CircleMinus,
  Loader2,
  X,
} from "lucide-solid"
import {
  type Component,
  createSignal,
  createUniqueId,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import type { RecipeRehearsal, RehearsalStep } from "@/api/recipeRehearsals"
import type { RehearsalPhase } from "@/hooks/useWorkflowRehearsal"
import { msg, T, useT } from "@/i18n"
import { heldSentence } from "./workflowRehearsal"

/** What the line reports about: the try, or (after Undo fix) its first try. */
export interface RehearsalView {
  status: RecipeRehearsal["status"]
  summary: string
  // The steps of the try being reported, for "See what happened".
  steps: RehearsalStep[]
}

export interface RehearsalStatusProps {
  phase: RehearsalPhase
  /** The settled try being reported, if any. */
  view?: RehearsalView
  /** What the try held back (sent nothing, posted nothing). */
  held?: RecipeRehearsal["held"]
  /** The draft changed since it was tried. */
  stale: boolean
  /** A repair Ditto applied to the draft, with Undo. */
  fixNote?: string
  /** The first try, when a repair followed it. */
  firstTry?: { summary: string }
  onUndoFix?: () => void
  /** The draft can be tried as it stands. */
  canTry: boolean
  /** Offer "Try it once" before any try (the plain editor). */
  offerTry: boolean
  onTry: () => void
}

const linkClass =
  "relative min-h-0! min-w-0! font-medium text-primary underline decoration-[color-mix(in_oklch,currentColor_35%,transparent)] underline-offset-[3px] hover:decoration-current focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 rounded-sm after:absolute after:-inset-x-2 after:-inset-y-3.5 after:content-[''] disabled:text-muted-foreground disabled:no-underline"

const warningText = "text-[var(--v2-warning,var(--foreground))]"

/**
 * One calm line near the top of the editor about trying the workflow once:
 * "Trying it once…", then what came of it. A try that fell short opens to the
 * steps it ran; anything it held back (posting, sending) is said plainly; a
 * repair Ditto made is named, with Undo. Renders nothing when trying is
 * unavailable, or before a try on a draft that can't be tried yet.
 */
export const RehearsalStatus: Component<RehearsalStatusProps> = (props) => {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const detailsId = createUniqueId()
  const shortOf = () =>
    props.view?.status === "partial" || props.view?.status === "failed"
  const held = () => heldSentence(props.held ?? [], t)
  const canExplain = () => shortOf() && (props.view?.steps.length ?? 0) > 0
  const summary = () =>
    props.view?.summary.trim() ||
    (shortOf() ? t(msg("it didn't work fully")) : t(msg("it worked")))
  const tryAgain = () => (
    <button
      type="button"
      class={linkClass}
      disabled={!props.canTry}
      onClick={() => props.onTry()}
    >
      <T>Try again</T>
    </button>
  )

  return (
    <Switch>
      <Match when={props.phase === "trying"}>
        <p
          class="flex items-center gap-2 text-sm text-muted-foreground"
          role="status"
          data-rehearsal="trying"
        >
          <Loader2
            size={14}
            class="shrink-0 motion-safe:animate-spin"
            aria-hidden="true"
          />
          <T>Trying it once…</T>
        </p>
      </Match>
      <Match when={props.phase === "error"}>
        <p
          class="text-sm text-muted-foreground"
          role="status"
          data-rehearsal="error"
        >
          <T>Couldn't try it this time.</T> {tryAgain()}
        </p>
      </Match>
      <Match when={props.phase === "done" && props.view}>
        <div class="flex flex-col gap-1" data-rehearsal={props.view!.status}>
          <p class="flex items-start gap-2 text-sm" role="status">
            <Show
              when={shortOf()}
              fallback={
                <Check
                  size={15}
                  class="mt-0.5 shrink-0 text-[var(--status-positive,var(--foreground))]"
                  aria-hidden="true"
                />
              }
            >
              <AlertTriangle
                size={15}
                class={`mt-0.5 shrink-0 ${warningText}`}
                aria-hidden="true"
              />
            </Show>
            <span
              class="min-w-0"
              classList={{ "text-muted-foreground": props.stale }}
            >
              {props.stale
                ? t(msg("Tried it before your changes: {{summary}}"), {
                    summary: summary(),
                  })
                : t(msg("Tried it: {{summary}}"), { summary: summary() })}
            </span>
          </p>
          <Show when={props.fixNote}>
            <p class="ml-[23px] text-sm" data-rehearsal-fix>
              {t(msg("Ditto fixed it: {{note}}"), {
                note: props.fixNote ?? "",
              })}{" "}
              <button
                type="button"
                class={linkClass}
                onClick={() => props.onUndoFix?.()}
              >
                <T>Undo fix</T>
              </button>
            </p>
          </Show>
          <Show when={held()}>
            <p
              class="ml-[23px] text-sm text-muted-foreground"
              data-rehearsal-held
            >
              {held()}
            </p>
          </Show>
          {/* What to do about it, on a line of its own. */}
          <Show when={canExplain() || props.stale || shortOf()}>
            <p class="ml-[23px] flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <Show when={canExplain()}>
                <button
                  type="button"
                  class={linkClass}
                  aria-expanded={open()}
                  aria-controls={detailsId}
                  onClick={() => setOpen(!open())}
                >
                  <T>See what happened</T>
                  <ChevronDown
                    size={13}
                    aria-hidden="true"
                    class="ml-0.5 inline align-[-2px] transition-transform motion-reduce:transition-none"
                    classList={{ "rotate-180": open() }}
                  />
                </button>
              </Show>
              <Show when={props.stale || shortOf()}>{tryAgain()}</Show>
            </p>
          </Show>
          <Show when={open() && canExplain()}>
            <ol
              id={detailsId}
              class="ml-[23px] flex flex-col gap-1.5 border-l border-border pl-3 text-xs"
            >
              <Show when={props.firstTry}>
                {(first) => (
                  <li class="text-muted-foreground">
                    {t(msg("First try: {{summary}}"), {
                      summary: first().summary,
                    })}
                  </li>
                )}
              </Show>
              <For each={props.view!.steps}>
                {(step) => <TriedStep step={step} />}
              </For>
            </ol>
          </Show>
        </div>
      </Match>
      <Match when={props.phase === "idle" && props.offerTry}>
        <p class="text-sm text-muted-foreground" data-rehearsal="idle">
          <button
            type="button"
            class={linkClass}
            disabled={!props.canTry}
            onClick={() => props.onTry()}
          >
            <T>Try it once</T>
          </button>{" "}
          <span>
            <T>Runs it now without posting or sending anything.</T>
          </span>
        </p>
      </Match>
    </Switch>
  )
}

const TriedStep: Component<{ step: RehearsalStep }> = (props) => {
  const t = useT()
  const word = () =>
    props.step.status === "failed"
      ? t(msg("Failed"))
      : props.step.status === "skipped"
        ? t(msg("Skipped"))
        : t(msg("Done"))
  return (
    <li class="flex flex-col gap-0.5">
      <span class="flex items-center gap-1.5 font-medium text-foreground">
        <Switch
          fallback={<Check size={12} class="shrink-0" aria-hidden="true" />}
        >
          <Match when={props.step.status === "failed"}>
            <X size={12} class={`shrink-0 ${warningText}`} aria-hidden="true" />
          </Match>
          <Match when={props.step.status === "skipped"}>
            <CircleMinus
              size={12}
              class="shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          </Match>
        </Switch>
        <span class="min-w-0 break-words">{props.step.name}</span>
        <span class="sr-only">{word()}</span>
      </span>
      <Show when={props.step.error}>
        <span class={`break-words ${warningText}`}>{props.step.error}</span>
      </Show>
      <Show when={!props.step.error && props.step.outputPreview}>
        <span class="line-clamp-2 break-words text-muted-foreground">
          {props.step.outputPreview}
        </span>
      </Show>
      <Show
        when={
          !props.step.error &&
          !props.step.outputPreview &&
          props.step.status !== "failed"
        }
      >
        <span class="text-muted-foreground">
          {props.step.status === "skipped" ? (
            <T>Skipped</T>
          ) : (
            <T>Found nothing</T>
          )}
        </span>
      </Show>
    </li>
  )
}
