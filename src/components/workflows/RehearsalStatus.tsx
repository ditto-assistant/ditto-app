import { AlertTriangle, Check, CircleMinus, Loader2, X } from "lucide-solid"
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
import type { InputType } from "@/api/recipes"
import { Input } from "@/components/ui/input"
import type { RehearsalPhase } from "@/hooks/useWorkflowRehearsal"
import { msg, T, useT } from "@/i18n"
import { movesWhatIsUnderPointer } from "@/lib/doubleClick"
import { plainText } from "@/lib/plainText"
import { cn } from "@/lib/utils"
import { outputPreview } from "../recipes/runPresentation"
import {
  ActionRow,
  fieldControl,
  fieldStack,
  helperText,
  TextAction,
} from "./WorkflowActions"
import { andList, heldSentence } from "./workflowRehearsal"

/** What the line reports about: the try of the draft that is on screen. */
export interface RehearsalView {
  status: RecipeRehearsal["status"]
  summary: string
  // The steps of the try being reported, for "Show what happened".
  steps: RehearsalStep[]
}

/** A needed input with no usual value: a try can't start without one. */
export interface TryNeed {
  name: string
  label: string
  type: InputType
  /** What the person typed for this try. */
  value: string
}

export interface RehearsalStatusProps {
  phase: RehearsalPhase
  /** The settled try being reported, if any. */
  view?: RehearsalView
  /** What the try held back (sent nothing, posted nothing). */
  held?: RecipeRehearsal["held"]
  /** What a try can't cover, in the backend's own sentences. */
  limits?: string[]
  /** The draft changed since it was tried. */
  stale: boolean
  /** A fix Ditto offers. Nothing changes until the person takes it. */
  fix?: { note: string; changes: string[] }
  /** The fix the person took, with a way back. */
  fixUsed?: { note: string }
  /** Ditto looked for a fix and has none ("Couldn't fix it automatically."). */
  fixNote?: string
  /**
   * The first try, when the try being reported is the fix's (the person took
   * the fix). Its steps are shown when the backend sent them.
   */
  firstTry?: { summary: string; steps?: RehearsalStep[] }
  /**
   * The try of the fix on offer: what Ditto's changed draft did when it was
   * tried. The line above then reports the first try, of the draft on screen.
   */
  fixTry?: { summary: string; steps: RehearsalStep[] }
  onUseFix?: () => void
  onUndoFix?: () => void
  /** The draft can be tried as it stands. */
  canTry: boolean
  /** The workflow is complete enough to offer a try at all. */
  offerTry: boolean
  /** Needed inputs a try has to be given a value for. */
  needs?: TryNeed[]
  onNeed?: (name: string, value: string) => void
  onTry: () => void
  /** Stop waiting on the try in progress. */
  onCancel: () => void
}

const warningText = "text-[var(--app-warning,var(--foreground))]"

/**
 * One calm line near the top of the editor about trying the workflow once.
 *
 * A try never starts by itself: it runs real reads on a workflow the person
 * hasn't agreed to yet, so it waits for a tap on "Try it once", which says
 * what it does and that it is free. While it runs it says nothing is posted
 * or sent, and can be cancelled. Then what came of it: every try opens to the
 * steps it ran ("Show what happened"), and so does the first try while a fix
 * is on offer, so the person can see why it fell short before taking the fix;
 * anything it held back (posting, sending) and anything it couldn't cover are
 * said plainly; a fix Ditto has is offered with what it would change, and is
 * only applied on "Use fix". Renders
 * nothing when trying is unavailable, or on a workflow that isn't complete.
 */
export const RehearsalStatus: Component<RehearsalStatusProps> = (props) => {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const detailsId = createUniqueId()
  const needsId = createUniqueId()
  const shortOf = () =>
    props.view?.status === "partial" || props.view?.status === "failed"
  const held = () => heldSentence(props.held ?? [], t)
  // "Show what happened" is there for every try that has steps to show: the
  // one being reported, the first try before it, and the try of a fix on
  // offer. A try that worked opens too.
  const viewSteps = () => props.view?.steps ?? []
  const firstSteps = () => props.firstTry?.steps ?? []
  const fixSteps = () => props.fixTry?.steps ?? []
  const canExplain = () =>
    viewSteps().length + firstSteps().length + fixSteps().length > 0
  const summary = () =>
    props.view?.summary.trim() ||
    (shortOf() ? t(msg("it didn't work fully")) : t(msg("it worked")))
  const needs = () => props.needs ?? []
  const needNames = () =>
    andList(
      needs().map((n) => n.label),
      t
    )
  const tryAgain = () => (
    // "Cancel" can take its place.
    <TextAction
      ref={movesWhatIsUnderPointer}
      disabled={!props.canTry}
      onClick={() => props.onTry()}
    >
      <T>Try again</T>
    </TextAction>
  )
  // A needed input with no usual value: why the try waits, and a small field
  // to give it one. Used for the try only; the workflow keeps no usual value.
  const needFields = () => (
    <Show when={needs().length}>
      <div class="flex flex-col gap-2" data-rehearsal-needs>
        <p id={needsId} class="text-sm text-muted-foreground">
          {t(
            msg(
              "A try needs a value for {{inputs}}. It's used for this try only."
            ),
            { inputs: needNames() }
          )}
        </p>
        <div class="flex flex-wrap gap-3">
          {/* By position, not by value: typing must keep the field. */}
          <For keyed={false} each={needs()}>
            {(need) => (
              <label
                class={cn(fieldStack, "w-full max-w-64")}
                data-rehearsal-need={need().name}
              >
                <span class={helperText}>{need().label}</span>
                <Show
                  when={need().type !== "boolean"}
                  fallback={
                    <select
                      data-slot="input"
                      class={fieldControl}
                      value={need().value}
                      onChange={(e) =>
                        props.onNeed?.(need().name, e.currentTarget.value)
                      }
                    >
                      <option class="bg-background text-foreground" value="">
                        {t(msg("Choose"))}
                      </option>
                      <option
                        class="bg-background text-foreground"
                        value="true"
                      >
                        {t(msg("Yes"))}
                      </option>
                      <option
                        class="bg-background text-foreground"
                        value="false"
                      >
                        {t(msg("No"))}
                      </option>
                    </select>
                  }
                >
                  <Input
                    value={need().value}
                    inputmode={need().type === "number" ? "decimal" : undefined}
                    placeholder={
                      need().type === "array"
                        ? t(msg("e.g. design, research"))
                        : undefined
                    }
                    class="min-h-11 md:min-h-9"
                    onInput={(e) =>
                      props.onNeed?.(need().name, e.currentTarget.value)
                    }
                  />
                </Show>
              </label>
            )}
          </For>
        </div>
      </div>
    </Show>
  )
  // A start that didn't happen, or a wait that was given up: one sentence,
  // and Try again where trying again can help.
  const notice = (
    state: "error" | "limit" | "busy" | "timeout",
    text: string,
    retry: boolean
  ) => (
    <p
      class="text-sm text-muted-foreground"
      role="status"
      data-rehearsal={state}
    >
      {text}
      <Show when={retry}>
        {" "}
        <span class="ml-1">{tryAgain()}</span>
      </Show>
    </p>
  )

  return (
    <Switch>
      <Match when={props.phase === "trying"}>
        <p
          class="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
          role="status"
          data-rehearsal="trying"
        >
          <Loader2
            size={14}
            class="shrink-0 motion-safe:animate-spin"
            aria-hidden="true"
          />
          <span>
            <T>Trying it once… nothing is posted or sent.</T>
          </span>
          <TextAction class="ml-1" onClick={() => props.onCancel()}>
            <T>Cancel</T>
          </TextAction>
        </p>
      </Match>
      <Match when={props.phase === "error"}>
        {notice("error", t(msg("Couldn't try it this time.")), true)}
      </Match>
      <Match when={props.phase === "limit"}>
        {notice(
          "limit",
          t(msg("You've used today's tries. You can still create it.")),
          false
        )}
      </Match>
      <Match when={props.phase === "busy"}>
        {notice(
          "busy",
          t(
            msg(
              "Two tries are already running. Wait for one to finish, then try again."
            )
          ),
          true
        )}
      </Match>
      <Match when={props.phase === "timeout"}>
        {notice(
          "timeout",
          t(
            msg(
              "The try took more than 2 minutes, so we stopped waiting. You can still create it."
            )
          ),
          true
        )}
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
            <span class={["min-w-0", { "text-muted-foreground": props.stale }]}>
              {props.stale
                ? t(msg("Tried it before your changes: {{summary}}"), {
                    summary: summary(),
                  })
                : t(msg("Tried it: {{summary}}"), { summary: summary() })}
            </span>
          </p>
          {/* A fix on offer: what it is and what it changes. Nothing moves
              until "Use fix". */}
          <Show when={!props.stale && props.fix}>
            {(fix) => (
              <div class="ml-[23px] flex flex-col gap-1" data-rehearsal-fix>
                <p class="text-sm">
                  {t(msg("Ditto has a fix: {{note}}"), { note: fix().note })}{" "}
                  <TextAction class="ml-1" onClick={() => props.onUseFix?.()}>
                    <T>Use fix</T>
                  </TextAction>
                </p>
                <Show when={fix().changes.length}>
                  <ul
                    class="flex list-disc flex-col gap-0.5 pl-4 text-sm text-muted-foreground"
                    aria-label={t(msg("What the fix changes"))}
                  >
                    <For each={fix().changes}>
                      {(change) => <li class="break-words">{change}</li>}
                    </For>
                  </ul>
                </Show>
              </div>
            )}
          </Show>
          <Show when={props.fixUsed}>
            {(used) => (
              <p class="ml-[23px] text-sm" data-rehearsal-fix-used>
                {t(msg("Using Ditto's fix: {{note}}"), { note: used().note })}{" "}
                <TextAction class="ml-1" onClick={() => props.onUndoFix?.()}>
                  <T>Undo</T>
                </TextAction>
              </p>
            )}
          </Show>
          <Show when={!props.fix && !props.fixUsed && props.fixNote}>
            <p
              class="ml-[23px] text-sm text-muted-foreground"
              data-rehearsal-fix-note
            >
              {props.fixNote}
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
          <For each={props.limits ?? []}>
            {(limit) => (
              <p
                class="ml-[23px] break-words text-sm text-muted-foreground"
                data-rehearsal-limit
              >
                {limit}
              </p>
            )}
          </For>
          {/* What to do about it, on a line of its own. */}
          <Show when={canExplain() || props.stale || shortOf()}>
            <Show when={props.stale || shortOf()}>
              <div class="ml-[23px]">{needFields()}</div>
            </Show>
            <ActionRow class="ml-[23px] gap-x-4">
              <Show when={canExplain()}>
                <TextAction
                  disclosure
                  open={open()}
                  aria-expanded={open() ? "true" : "false"}
                  aria-controls={detailsId}
                  onClick={() => setOpen(!open())}
                >
                  <Show when={open()} fallback={<T>Show what happened</T>}>
                    <T>Hide what happened</T>
                  </Show>
                </TextAction>
              </Show>
              <Show when={props.stale || shortOf()}>{tryAgain()}</Show>
            </ActionRow>
          </Show>
          <Show when={open() && canExplain()}>
            <div
              id={detailsId}
              class="ml-[23px] flex flex-col gap-3 border-l border-border pl-3 text-xs"
              data-rehearsal-details
            >
              {/* The fix was taken: the try reported is the fix's, and this
                  is the one before it. */}
              <Show when={props.firstTry}>
                {(first) => (
                  <TriedSteps
                    label={t(msg("First try: {{summary}}"), {
                      summary: first().summary,
                    })}
                    steps={firstSteps()}
                  />
                )}
              </Show>
              {/* With a fix on offer the try reported is the first one, so it
                  is named to tell it from the fix's. */}
              <Show when={viewSteps().length > 0}>
                <TriedSteps
                  label={
                    props.fixTry
                      ? t(msg("First try: {{summary}}"), { summary: summary() })
                      : undefined
                  }
                  steps={viewSteps()}
                />
              </Show>
              <Show when={props.fixTry}>
                {(fixed) => (
                  <TriedSteps
                    label={t(msg("With Ditto's fix: {{summary}}"), {
                      summary:
                        fixed().summary.trim() ||
                        t(msg("it didn't work fully")),
                    })}
                    steps={fixSteps()}
                  />
                )}
              </Show>
            </div>
          </Show>
        </div>
      </Match>
      <Match when={props.phase === "idle" && props.offerTry}>
        <div class="flex flex-col gap-2" data-rehearsal="idle">
          <p class="text-sm text-muted-foreground">
            <TextAction
              class="mr-1"
              disabled={!props.canTry}
              aria-describedby={needs().length ? needsId : undefined}
              ref={movesWhatIsUnderPointer}
              onClick={() => props.onTry()}
            >
              <T>Try it once</T>
            </TextAction>{" "}
            <span>
              <T>Runs it now without posting or sending anything. Free.</T>
            </span>
          </p>
          {needFields()}
        </div>
      </Match>
    </Switch>
  )
}

/** One try's steps, under a line saying which try it was. */
const TriedSteps: Component<{ label?: string; steps: RehearsalStep[] }> = (
  props
) => (
  <div class="flex flex-col gap-1.5" data-rehearsal-try>
    <Show when={props.label}>
      <p class="break-words text-muted-foreground">{props.label}</p>
    </Show>
    <Show when={props.steps.length > 0}>
      <ol class="flex flex-col gap-1.5">
        <For each={props.steps}>{(step) => <TriedStep step={step} />}</For>
      </ol>
    </Show>
  </div>
)

const TriedStep: Component<{ step: RehearsalStep }> = (props) => {
  const t = useT()
  const word = () =>
    props.step.status === "failed"
      ? t(msg("Failed"))
      : props.step.status === "skipped"
        ? t(msg("Skipped"))
        : t(msg("Done"))
  const why = () => props.step.failureReason?.trim() || props.step.error
  // What the step came back with, in plain words: its answer when it reads
  // as one, else what was counted in it. Never the raw JSON or markdown.
  const preview = () =>
    outputPreview(props.step.outputPreview, 200) ||
    props.step.facts
      // A fact can itself be the first words of raw JSON, or a bare "done":
      // those say nothing, so they are dropped like the preview above.
      .map((f) => {
        const text = outputPreview(f.text, 80)
        return text && f.key ? `${plainText(f.key, 40)}: ${text}` : text
      })
      .filter(Boolean)
      .join(" · ")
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
      {/* Why it failed: the backend's plain sentence when the step carries
          one, else the error it reported. */}
      <Show when={why()}>
        <span class={`break-words ${warningText}`}>{why()}</span>
      </Show>
      <Show when={!why() && preview()}>
        <span class="line-clamp-2 break-words text-muted-foreground">
          {preview()}
        </span>
      </Show>
      <Show when={!why() && !preview() && props.step.status !== "failed"}>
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
