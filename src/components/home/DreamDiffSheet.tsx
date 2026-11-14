import {
  createMemo,
  createSignal,
  createStore,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  Archive,
  Check,
  CircleHelp,
  ExternalLink,
  GitMerge,
  Moon,
  Pin,
  Undo2,
} from "lucide-solid"
import {
  decideDreamDiffItem,
  type DreamDiffChangeset,
  type DreamDiffDecision,
  type DreamDiffItem,
  type DreamDiffKind,
} from "@/api/dreamDiff"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { cn } from "@/lib/utils"
import {
  decidedCount,
  type DiffLine,
  diffLines,
  diffSign,
  KIND_ORDER,
  monthName,
  shortDate,
} from "./dreamDiffModel"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
const primaryButton = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 ${focus}`
const quietButton = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-border px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50 ${focus}`

/** Diff semantics are the one place this surface uses color (DESIGN.md). */
const retireTint =
  "bg-[color-mix(in_oklch,var(--app-danger)_9%,transparent)] text-foreground"
const keepTint =
  "bg-[color-mix(in_oklch,var(--app-positive)_11%,transparent)] text-foreground"

const kindIcon = (kind: DreamDiffKind) =>
  kind === "merge"
    ? GitMerge
    : kind === "contradiction"
      ? CircleHelp
      : kind === "stale"
        ? Archive
        : Pin

type Filter = "all" | DreamDiffKind

export function DreamDiffSheet(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  changeset: DreamDiffChangeset
  graphId?: string
  onDecided: (item: DreamDiffItem) => void
}) {
  const t = useT()
  const [filter, setFilter] = createSignal<Filter>("all")

  const kindLabel = (kind: DreamDiffKind) =>
    kind === "merge"
      ? t(msg("Merge"))
      : kind === "contradiction"
        ? t(msg("Contradiction"))
        : kind === "stale"
          ? t(msg("Stale"))
          : t(msg("Preference"))

  const filterLabel = (kind: Filter) =>
    kind === "all"
      ? t(msg("All"))
      : kind === "merge"
        ? t(msg("Merges"))
        : kind === "contradiction"
          ? t(msg("Contradictions"))
          : kind === "stale"
            ? t(msg("Stale"))
            : t(msg("Preferences"))

  const total = () => props.changeset.items.length
  const decided = () => decidedCount(props.changeset)
  const visibleItems = createMemo(() =>
    props.changeset.items.filter(
      (item) => filter() === "all" || item.kind === filter()
    )
  )
  const countFor = (kind: Filter) =>
    kind === "all"
      ? total()
      : props.changeset.items.filter((item) => item.kind === kind).length

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        data-testid="dream-diff-sheet"
        class="max-h-[min(92dvh,900px)] grid-cols-[minmax(0,1fr)] gap-0 overflow-y-auto p-0 sm:max-w-2xl"
      >
        <div class="sticky top-0 z-10 border-b border-border bg-card/95 px-5 pb-4 pt-5 backdrop-blur sm:px-6">
          <DialogHeader class="gap-1 pr-10 text-left">
            <p class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Moon size={14} aria-hidden="true" />
              {t(msg("Night shift"))}
              <span aria-hidden="true">·</span>
              {shortDate(props.changeset.createdAt)}
            </p>
            <DialogTitle class="text-xl font-semibold tracking-[-0.025em]">
              {t(msg("Memory changeset"))}
            </DialogTitle>
            <DialogDescription>
              {t(
                msg(
                  "Ditto read {{count}} of your memories and proposes {{total}} changes. Nothing changes until you decide."
                ),
                { count: props.changeset.sampled, total: total() }
              )}
            </DialogDescription>
          </DialogHeader>

          {/* One segment per change: filled once decided. */}
          <div
            class="mt-4 flex gap-1"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total()}
            aria-valuenow={decided()}
            aria-label={t(msg("{{done}} of {{total}} decided"), {
              done: decided(),
              total: total(),
            })}
          >
            <For each={props.changeset.items} keyed={(item) => item.id}>
              {(item) => (
                <span
                  class={cn(
                    "h-1.5 flex-1 rounded-full transition-colors duration-200",
                    item().status === "accepted"
                      ? "bg-foreground"
                      : item().status === "dismissed"
                        ? "bg-muted-foreground/45"
                        : "bg-border"
                  )}
                />
              )}
            </For>
          </div>
          <div class="mt-2 flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span class="tabular-nums" data-testid="dream-diff-progress">
              {t(msg("{{done}} of {{total}} decided"), {
                done: decided(),
                total: total(),
              })}
            </span>
            <span class="hidden sm:inline">
              {t(
                msg(
                  "Merging or retiring deletes the extra memory. Dismissing changes nothing."
                )
              )}
            </span>
          </div>

          <div
            class="-mx-1 mt-3 flex gap-1.5 overflow-x-auto px-1 pb-0.5"
            role="tablist"
            aria-label={t(msg("Filter changes"))}
          >
            <For
              each={["all", ...KIND_ORDER].filter(
                (kind) => countFor(kind as Filter) > 0
              )}
              keyed={(kind) => kind}
            >
              {(kind) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter() === kind() ? "true" : "false"}
                  onClick={() => setFilter(kind() as Filter)}
                  class={cn(
                    "inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold transition-colors",
                    focus,
                    filter() === kind()
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  )}
                >
                  {filterLabel(kind() as Filter)}
                  <span class="tabular-nums opacity-70">
                    {countFor(kind() as Filter)}
                  </span>
                </button>
              )}
            </For>
          </div>
        </div>

        <ol class="grid gap-3 px-3 py-4 sm:px-5">
          <For each={visibleItems()} keyed={(item) => item.id}>
            {(item) => (
              <li>
                <Hunk
                  item={item()}
                  graphId={props.graphId}
                  kindLabel={kindLabel(item().kind)}
                  onDecided={props.onDecided}
                />
              </li>
            )}
          </For>
        </ol>

        <Show when={total() > 0 && decided() === total()}>
          <div
            class="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 duration-200 mx-5 mb-6 flex items-center gap-3 rounded-[16px] border border-border bg-muted/40 px-4 py-3 text-sm"
            role="status"
            data-testid="dream-diff-done"
          >
            <span class="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
              <Check size={16} aria-hidden="true" />
            </span>
            <span>
              {t(
                msg(
                  "All caught up. Your memory is tidier than it was last night."
                )
              )}
            </span>
          </div>
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function Hunk(props: {
  item: DreamDiffItem
  graphId?: string
  kindLabel: string
  onDecided: (item: DreamDiffItem) => void
}) {
  const t = useT()
  const viewer = useMemoryViewer()
  const [state, setState] = createStore({ busy: "" as "" | DreamDiffDecision })
  // A contradiction's choice: which memory is current. Starts at the model's
  // guess (the newer one).
  const [choice, setChoice] = createSignal<string | undefined>(undefined)
  const keep = () => choice() ?? props.item.keepPairID
  const pending = () => props.item.status === "pending"
  const lines = () => diffLines(props.item, keep())
  const Icon = () => {
    const Component = kindIcon(props.item.kind)
    return <Component size={15} aria-hidden="true" />
  }

  const decide = async (decision: DreamDiffDecision) => {
    if (state.busy) return
    setState((draft) => {
      draft.busy = decision
    })
    try {
      const item = await decideDreamDiffItem(
        props.item.id,
        decision,
        props.graphId,
        decision === "accept" && props.item.kind === "contradiction"
          ? keep()
          : undefined
      )
      props.onDecided(item)
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't apply that change")) })
    } finally {
      setState((draft) => {
        draft.busy = ""
      })
    }
  }

  const keptSource = () =>
    props.item.sources.find((source) => source.pairID === keep())
  const otherSource = () =>
    props.item.sources.find((source) => source.pairID !== keep())

  const outcome = () => {
    const item = props.item
    if (item.status === "dismissed") {
      return item.kind === "merge"
        ? t(msg("Kept both. Nothing changed."))
        : item.kind === "contradiction"
          ? t(msg("Both stay. Nothing changed."))
          : item.kind === "stale"
            ? t(msg("Kept. Nothing changed."))
            : t(msg("Dismissed. Nothing changed."))
    }
    switch (item.kind) {
      case "merge":
        return item.retired === 1
          ? t(msg("Merged. 1 copy retired."))
          : t(msg("Merged. {{count}} copies retired."), {
              count: item.retired,
            })
      case "contradiction":
        return t(msg("Updated. The {{month}} memory is current."), {
          month: monthName(keptSource()?.at),
        })
      case "stale":
        return t(msg("Retired."))
      default:
        return t(msg("Recorded as a standing preference."))
    }
  }

  return (
    <article
      data-testid="dream-diff-hunk"
      data-kind={props.item.kind}
      data-status={props.item.status}
      class={cn(
        "rounded-[20px] border border-border bg-card transition-[opacity,background-color] duration-200",
        !pending() && "bg-muted/25"
      )}
    >
      <header class="flex items-start gap-3 px-4 pb-2 pt-4">
        <span
          class={cn(
            "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground transition-colors",
            !pending() && "bg-primary text-primary-foreground"
          )}
        >
          <Show
            when={pending()}
            fallback={<Check size={15} aria-hidden="true" />}
          >
            <Icon />
          </Show>
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-xs font-medium text-muted-foreground">
            {props.kindLabel}
          </p>
          <h3 class="text-[15px] font-semibold leading-5 tracking-[-0.01em]">
            {props.item.title}
          </h3>
          <Show when={pending()}>
            <p class="mt-1 text-sm text-muted-foreground">
              {props.item.question || props.item.detail}
            </p>
          </Show>
        </div>
      </header>

      <div
        class={cn(
          "mx-3 mb-3 overflow-hidden rounded-[14px] border border-border text-sm leading-5",
          !pending() && "opacity-75"
        )}
      >
        <For each={lines()} keyed={(line) => line.pairID}>
          {(line) => (
            <DiffRow
              line={line()}
              decided={props.item.status === "accepted"}
              choosable={pending() && props.item.kind === "contradiction"}
              onChoose={() => setChoice(line().pairID)}
              onOpen={() =>
                void viewer.viewMemory(line().pairID, props.graphId)
              }
            />
          )}
        </For>
        <Show when={props.item.kind === "promote" && props.item.proposal}>
          <div
            class={cn(
              "flex gap-2 border-t border-border px-3 py-2",
              keepTint,
              props.item.status === "dismissed" && "line-through opacity-60"
            )}
          >
            <span
              class="w-3 shrink-0 font-mono text-[var(--app-positive)]"
              aria-hidden="true"
            >
              +
            </span>
            <span class="min-w-0 flex-1 text-sm">
              <span class="sr-only">{t(msg("New standing preference:"))} </span>
              {props.item.proposal}
            </span>
          </div>
        </Show>
      </div>

      <div class="px-4 pb-4">
        <Switch>
          <Match when={!pending()}>
            <p
              class="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 duration-200 flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Show
                when={props.item.status === "accepted"}
                fallback={<Undo2 size={14} aria-hidden="true" />}
              >
                <Check size={14} aria-hidden="true" />
              </Show>
              {outcome()}
            </p>
          </Match>
          <Match when={props.item.kind === "contradiction"}>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                class={primaryButton}
                disabled={!!state.busy}
                onClick={() => void decide("accept")}
              >
                <Check size={15} aria-hidden="true" />
                {t(msg("{{month}} is current"), {
                  month: monthName(keptSource()?.at),
                })}
              </button>
              <button
                type="button"
                class={quietButton}
                disabled={!!state.busy}
                onClick={() => setChoice(otherSource()?.pairID)}
              >
                {t(msg("No, {{month}}"), {
                  month: monthName(otherSource()?.at),
                })}
              </button>
              <button
                type="button"
                class={`${quietButton} border-transparent text-muted-foreground`}
                disabled={!!state.busy}
                onClick={() => void decide("dismiss")}
              >
                {t(msg("Both are true"))}
              </button>
            </div>
          </Match>
          <Match when={true}>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                class={primaryButton}
                disabled={!!state.busy}
                onClick={() => void decide("accept")}
              >
                <Check size={15} aria-hidden="true" />
                {props.item.kind === "merge"
                  ? t(msg("Merge"))
                  : props.item.kind === "stale"
                    ? t(msg("Retire"))
                    : t(msg("Keep as preference"))}
              </button>
              <button
                type="button"
                class={quietButton}
                disabled={!!state.busy}
                onClick={() => void decide("dismiss")}
              >
                <Undo2 size={15} aria-hidden="true" />
                {props.item.kind === "merge"
                  ? t(msg("Keep both"))
                  : props.item.kind === "stale"
                    ? t(msg("Still true"))
                    : t(msg("Dismiss"))}
              </button>
            </div>
          </Match>
        </Switch>
      </div>
    </article>
  )
}

function DiffRow(props: {
  line: DiffLine
  decided: boolean
  choosable: boolean
  onChoose: () => void
  onOpen: () => void
}) {
  const t = useT()
  const roleLabel = () =>
    props.line.role === "retire"
      ? t(msg("Retire"))
      : props.line.role === "keep"
        ? t(msg("Keep"))
        : t(msg("Source"))
  const struck = () =>
    props.line.role === "retire" && (props.decided || props.line.missing)
  return (
    <div
      data-testid="dream-diff-line"
      data-role={props.line.role}
      class={cn(
        "flex items-start gap-2 border-b border-border px-3 py-2 transition-colors duration-200 last:border-b-0",
        props.line.role === "retire"
          ? retireTint
          : props.line.role === "keep"
            ? keepTint
            : "bg-transparent"
      )}
    >
      <span
        aria-hidden="true"
        class={cn(
          "w-3 shrink-0 select-none font-mono",
          props.line.role === "retire"
            ? "text-[var(--app-danger)]"
            : props.line.role === "keep"
              ? "text-[var(--app-positive)]"
              : "text-muted-foreground"
        )}
      >
        {diffSign(props.line.role)}
      </span>
      <Show
        when={props.choosable}
        fallback={
          <span
            class={cn(
              "min-w-0 flex-1 text-sm transition-opacity duration-200",
              struck() && "text-muted-foreground line-through opacity-70"
            )}
          >
            <span class="sr-only">{roleLabel()}: </span>
            {props.line.text || t(msg("Memory removed"))}
          </span>
        }
      >
        <button
          type="button"
          aria-pressed={props.line.role === "keep" ? "true" : "false"}
          onClick={() => props.onChoose()}
          class={`min-w-0 flex-1 rounded text-left text-sm ${focus}`}
        >
          <span class="sr-only">
            {props.line.role === "keep"
              ? t(msg("Current:"))
              : t(msg("Mark as current:"))}{" "}
          </span>
          {props.line.text}
        </button>
      </Show>
      <span class="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
        <span class="font-mono tabular-nums">{shortDate(props.line.at)}</span>
        <Show when={!props.line.missing}>
          <button
            type="button"
            onClick={() => props.onOpen()}
            class={`-my-2 -mr-2 grid size-9 place-items-center rounded-full hover:bg-muted hover:text-foreground ${focus}`}
            aria-label={t(msg("Open the memory from {{date}}"), {
              date: shortDate(props.line.at),
            })}
          >
            <ExternalLink size={13} aria-hidden="true" />
          </button>
        </Show>
      </span>
    </div>
  )
}
