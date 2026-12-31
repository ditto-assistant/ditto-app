/**
 * What a bounded v5 feed turn shows in place of the parts it did not send
 * (DITTO-2802), and the reads that fetch them on demand.
 *
 * The rule: if it is not visible, don't load it. A collapsed Details row is a
 * label and counts from the turn's `activity` summary; its rows are read from
 * `/activity` only while it is open; one row's body is read from
 * `/parts/{index}` only while that row is open. The rest of a cut answer and a
 * deferred card are read when they scroll into view. Every read here is a
 * component-local createLazyRead: aborted on collapse or unmount, never in the
 * (persisted) query cache.
 */
import { Brain, ChevronDown, ChevronRight } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  untrack,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  type FeedActivityEntry,
  type FeedActivitySummary,
  type FeedPairAddress,
  type FeedPartRead,
  type FeedSide,
  fetchFeedActivity,
  fetchFeedPart,
  fetchFeedParts,
  isConversationChanged,
  partReadBody,
} from "@/api/conversationFeed"
import type { ContentV2 } from "@/api/getMemories"
import { msg, useT } from "@/i18n"
import { personalPRActionLabel } from "./personalPRActions"
import { createLazyRead, createSeen } from "@/lib/lazyRead"
import { cn } from "@/lib/utils"
import { useFeedChanged } from "./feedChanged"
import { TraceText } from "./TraceNavigator"

type FeedPart = ContentV2 & { index?: number }

/** How a part, or a list of them, renders: the owning renderer's own path. */
export type RenderFeedParts = (parts: ContentV2[]) => JSX.Element

const addressKey = (address: FeedPairAddress) =>
  `${address.graph}\0${address.pairId}\0${address.revision}`

/** Restart reads against the new revision when one answers 409. */
function useRestartOnChange() {
  const changed = useFeedChanged()
  return (error: unknown, address: FeedPairAddress) => {
    if (isConversationChanged(error)) changed(address)
  }
}

/** Assemble a part's body from the chunks read so far. */
function withBody(read: FeedPartRead, body: string): FeedPart {
  const part = { ...read.part } as FeedPart
  if (read.body.field === "toolCall.args" && part.toolCall)
    part.toolCall = { ...part.toolCall, args: body }
  else if (
    read.body.field === "toolCallResponse.output" &&
    part.toolCallResponse
  )
    part.toolCallResponse = { ...part.toolCallResponse, output: body }
  else part.content = body
  return part
}

const kib = (bytes: number) => Math.max(1, Math.round(bytes / 1024))

// --- One part's body, chunked -------------------------------------------------

/**
 * Read one part (a tool call comes with its results). The first chunk loads
 * on mount; each later chunk only when asked, so a multi-megabyte result
 * costs what the reader actually opens.
 */
function usePartChunks(
  address: () => FeedPairAddress,
  index: () => number,
  side: () => FeedSide
) {
  const restart = useRestartOnChange()
  const [firstAttempt, setFirstAttempt] = createSignal(0)
  const first = createLazyRead(
    () => ({
      address: address(),
      index: index(),
      side: side(),
      attempt: firstAttempt(),
    }),
    (key) =>
      `${addressKey(key.address)}\0${key.side}\0${key.index}\0${key.attempt}`,
    (key, signal) =>
      fetchFeedPart(key.address, key.index, { side: key.side }, signal),
    (error, key) => restart(error, key.address)
  )
  const [chunks, setChunks] = createSignal<string[]>([])
  const [nextOffset, setNextOffset] = createSignal<number | undefined>()
  // A load attempt: the offset, and a nonce so retrying the same offset
  // after a failure is a new read rather than the same (settled) key.
  const [requested, setRequested] = createSignal<
    { offset: number; attempt: number } | undefined
  >()
  let attempts = 0
  // A new revision is new content: nothing read at the old one carries over.
  createEffect(
    () => addressKey(address()),
    () => {
      setChunks([])
      setRequested(undefined)
      setNextOffset(undefined)
    }
  )
  createEffect(first.value, (read) => {
    setChunks([])
    setRequested(undefined)
    setNextOffset(read?.body.nextOffset)
  })
  const more = createLazyRead(
    () => {
      const at = requested()
      return at === undefined
        ? undefined
        : { address: address(), index: index(), side: side(), ...at }
    },
    (key) =>
      `${addressKey(key.address)}\0${key.side}\0${key.index}\0${key.offset}\0${key.attempt}`,
    (key, signal) =>
      fetchFeedPart(
        key.address,
        key.index,
        { side: key.side, offset: key.offset },
        signal
      ),
    (error, key) => restart(error, key.address)
  )
  createEffect(more.value, (read) => {
    if (!read) return
    // Only the chunk that continues what is shown, at the shown revision.
    if (
      read.revision !== untrack(address).revision ||
      read.body.offset !== untrack(nextOffset)
    )
      return
    setChunks((list) => [...list, partReadBody(read)])
    setNextOffset(read.body.nextOffset)
    setRequested(undefined)
  })
  const part = createMemo(() => {
    const read = first.value()
    if (!read) return undefined
    return withBody(read, partReadBody(read) + chunks().join(""))
  })
  return {
    read: first.value,
    part,
    error: () => first.error() ?? more.error(),
    loading: () => first.loading() || more.loading(),
    remaining: () => {
      const read = first.value()
      const offset = nextOffset()
      return read && offset !== undefined ? read.body.totalBytes - offset : 0
    },
    loadMore: () => {
      const offset = untrack(nextOffset)
      if (offset !== undefined) setRequested({ offset, attempt: ++attempts })
    },
    /** Ask again for whichever read failed. */
    retry: () => {
      if (untrack(first.error) !== undefined) setFirstAttempt((n) => n + 1)
      else {
        const offset = untrack(nextOffset)
        if (offset !== undefined) setRequested({ offset, attempt: ++attempts })
      }
    },
  }
}

function LoadMoreButton(props: {
  remaining: number
  loading: boolean
  onClick: () => void
}) {
  const t = useT()
  return (
    <button
      type="button"
      class="min-h-9 text-xs text-muted-foreground underline underline-offset-4 disabled:opacity-50"
      disabled={props.loading}
      onClick={() => props.onClick()}
    >
      {props.loading
        ? t(msg("Loading…"))
        : t(msg("Load more ({{size}} KB left)"), {
            size: kib(props.remaining),
          })}
    </button>
  )
}

/** A part the feed sent without an index has no address to read it by. */
function Unreadable() {
  const t = useT()
  return (
    <p class="text-xs text-muted-foreground" role="status">
      {t(msg("This item can't be loaded."))}
    </p>
  )
}

function ReadFailed(props: { onRetry?: () => void }) {
  const t = useT()
  return (
    <p class="text-xs text-muted-foreground" role="status">
      {t(msg("Couldn't load this."))}
      <Show when={props.onRetry}>
        {" "}
        <button
          type="button"
          class="underline underline-offset-4"
          onClick={() => props.onRetry?.()}
        >
          {t(msg("Retry"))}
        </button>
      </Show>
    </p>
  )
}

/** The arguments and results of one tool row, or the body of a step. */
export function FeedPartDetail(props: {
  address: FeedPairAddress
  index: number
  side?: FeedSide
  renderParts: RenderFeedParts
}) {
  const t = useT()
  const read = usePartChunks(
    () => props.address,
    () => props.index,
    () => props.side ?? "output"
  )
  return (
    <div class="space-y-2 py-2" data-testid="feed-part-detail">
      <Show when={read.error()}>
        <ReadFailed onRetry={read.retry} />
      </Show>
      <Show
        when={read.part()}
        fallback={
          <Show when={read.loading()}>
            <p class="text-xs text-muted-foreground" role="status">
              {t(msg("Loading…"))}
            </p>
          </Show>
        }
      >
        {(part) => (
          <Show
            when={part().type === "tool_call" && part().toolCall}
            fallback={props.renderParts([part()])}
          >
            <h5 class="text-xs text-muted-foreground">{t(msg("Arguments"))}</h5>
            <TraceText value={part().toolCall?.args ?? ""} />
            <Show when={read.remaining() > 0}>
              <LoadMoreButton
                remaining={read.remaining()}
                loading={read.loading()}
                onClick={read.loadMore}
              />
            </Show>
            <h5 class="text-xs text-muted-foreground">{t(msg("Result"))}</h5>
            <For each={read.read()?.results ?? []}>
              {(result) => (
                <Show
                  when={!result.deferred}
                  fallback={
                    <Show
                      when={result.index !== undefined}
                      fallback={<Unreadable />}
                    >
                      <FeedPartDetail
                        address={props.address}
                        index={result.index!}
                        side={props.side}
                        renderParts={props.renderParts}
                      />
                    </Show>
                  }
                >
                  <Show
                    when={result.type === "tool_result_image"}
                    fallback={
                      <TraceText
                        value={
                          result.toolCallResponse?.output || result.content
                        }
                      />
                    }
                  >
                    {props.renderParts([result])}
                  </Show>
                </Show>
              )}
            </For>
            <Show when={!(read.read()?.results ?? []).length}>
              <p class="text-xs text-muted-foreground">
                {t(msg("No result recorded."))}
              </p>
            </Show>
            <Show when={(read.read()?.resultsMore ?? 0) > 0}>
              <p class="text-xs text-muted-foreground">
                {t(msg("{{count}} more results not shown."), {
                  count: read.read()?.resultsMore ?? 0,
                })}
              </p>
            </Show>
          </Show>
        )}
      </Show>
      <Show
        when={
          read.part() &&
          read.part()!.type !== "tool_call" &&
          read.remaining() > 0
        }
      >
        <LoadMoreButton
          remaining={read.remaining()}
          loading={read.loading()}
          onClick={read.loadMore}
        />
      </Show>
    </div>
  )
}

// --- Activity rows ---------------------------------------------------------------

function ActivityRow(props: {
  entry: FeedActivityEntry
  address: FeedPairAddress
  open: boolean
  onToggle: () => void
  toolLabel: (name: string) => string
  renderParts: RenderFeedParts
}) {
  const t = useT()
  const personalPRAction = () => personalPRActionLabel(props.entry.label)
  const label = () =>
    props.entry.type === "tool_call"
      ? personalPRAction()
        ? t(personalPRAction()!)
        : props.toolLabel(props.entry.label)
      : props.entry.type === "reasoning"
        ? t(msg("Thought process"))
        : props.entry.label
  const toolStatus = () => {
    if (props.entry.type !== "tool_call") return undefined
    if (props.entry.failed) return "error"
    return props.entry.resultCount > 0 ? "done" : "no_result"
  }
  // The v5 /activity contract intentionally omits tool result bodies while a
  // row is collapsed (DITTO-2802) and only sends `failed: true`, so failed tool
  // rows show distinct `Failed` styling until expanded to fetch `/parts/{i}`.
  const status = () => {
    const state = toolStatus()
    if (!state) return props.entry.preview
    if (state === "error") return t(msg("Failed"))
    // A collapsed row has no result, so it can't tell a finished action from a
    // card that waits. Opening it can.
    if (state === "done" && personalPRAction()) return t(msg("See result"))
    return state === "done" ? t(msg("Done")) : t(msg("No result recorded"))
  }
  return (
    <div data-testid="feed-activity-row" data-tool-status={toolStatus()}>
      <button
        type="button"
        class={cn(
          "flex min-h-10 w-full items-center gap-2 rounded-md px-1 text-left text-xs focus-visible:outline focus-visible:outline-2",
          props.entry.failed ? "hover:bg-red-500/10" : "hover:bg-muted/40"
        )}
        aria-expanded={props.open ? "true" : "false"}
        onClick={() => props.onToggle()}
      >
        <span
          class={cn(
            "h-1.5 w-1.5 shrink-0 rounded-full",
            props.entry.failed ? "bg-red-500/80" : "bg-muted-foreground/40"
          )}
          aria-hidden="true"
        />
        <span
          class={cn(
            "shrink-0 font-medium",
            props.entry.failed
              ? "text-red-700 dark:text-red-300"
              : "text-foreground"
          )}
        >
          {label()}
        </span>
        <span
          class={cn(
            "min-w-0 flex-1 truncate",
            props.entry.failed
              ? "text-red-700 dark:text-red-300"
              : "text-muted-foreground"
          )}
        >
          {status()}
        </span>
        <Show
          when={props.open}
          fallback={<ChevronRight size={14} class="shrink-0" />}
        >
          <ChevronDown size={14} class="shrink-0" />
        </Show>
      </button>
      <Show when={props.open}>
        <div class="pl-4">
          <FeedPartDetail
            address={props.address}
            index={props.entry.outputIndex}
            renderParts={props.renderParts}
          />
        </div>
      </Show>
    </div>
  )
}

const activityKeyId = (key: {
  address: FeedPairAddress
  cursor: string
  limit: number
  query: string
  attempt: number
}) =>
  `${addressKey(key.address)}\0${key.cursor}\0${key.limit}\0${key.query}\0${key.attempt}`

/** One page of `/activity`, and the request for the next when asked. */
function ActivityPage(props: {
  address: FeedPairAddress
  cursor: string
  limit: number
  query?: string
  skip: ReadonlySet<number>
  openRow: number | undefined
  setOpenRow: (index: number | undefined) => void
  toolLabel: (name: string) => string
  renderParts: RenderFeedParts
}) {
  const t = useT()
  const restart = useRestartOnChange()
  // A retry is a new read: the attempt is part of the key, as in usePartChunks.
  const [attempt, setAttempt] = createSignal(0)
  const page = createLazyRead(
    () => ({
      address: props.address,
      cursor: props.cursor,
      limit: props.limit,
      query: props.query ?? "",
      attempt: attempt(),
    }),
    activityKeyId,
    (key, signal) =>
      fetchFeedActivity(
        key.address,
        { limit: key.limit, cursor: key.cursor, query: key.query },
        signal
      ),
    (error, key) => restart(error, key.address)
  )
  // `/activity` takes no revision, so a first page can describe a newer turn
  // than the summary on screen. Reload the feed so the two agree again; the
  // new revision re-keys this read (no loop: an unchanged feed re-keys nothing).
  const changed = useFeedChanged()
  // JSX prop getters may allocate a memo: read them in the owned compute.
  createEffect(
    () => ({ loaded: page.value(), address: untrack(() => props.address) }),
    ({ loaded, address }) => {
      if (loaded?.revision && loaded.revision !== address.revision)
        changed(address)
    }
  )
  const [next, setNext] = createSignal<string | undefined>()
  // A cursor belongs to its revision and filter: a new key starts over.
  createEffect(
    () => `${addressKey(props.address)}\0${props.query ?? ""}\0${props.cursor}`,
    () => setNext(undefined)
  )
  // A read keeps its last result while a new key loads. After a filter or
  // revision change those rows, and their cursor, belong to the old key, so
  // nothing is drawn (or paged) from them until the current key has loaded.
  const current = () =>
    page.valueId() ===
    activityKeyId({
      address: props.address,
      cursor: props.cursor,
      limit: props.limit,
      query: props.query ?? "",
      attempt: attempt(),
    })
  const loaded = () => (current() ? page.value() : undefined)
  const rows = createMemo(() =>
    (loaded()?.items ?? []).filter(
      (entry) => !props.skip.has(entry.outputIndex)
    )
  )
  return (
    <>
      <Show when={page.loading() && !loaded()}>
        <p class="px-1 py-2 text-xs text-muted-foreground" role="status">
          {t(msg("Loading activity…"))}
        </p>
      </Show>
      <Show when={page.error()}>
        <ReadFailed onRetry={() => setAttempt((n) => n + 1)} />
      </Show>
      {/* Keyed by the part's index: a reread page (a new revision) keeps the
          open row, and its detail re-keys once instead of remounting. */}
      <For each={rows()} keyed={(entry) => entry.outputIndex}>
        {(entry) => (
          <ActivityRow
            entry={entry()}
            address={props.address}
            open={props.openRow === entry().outputIndex}
            onToggle={() =>
              props.setOpenRow(
                props.openRow === entry().outputIndex
                  ? undefined
                  : entry().outputIndex
              )
            }
            toolLabel={props.toolLabel}
            renderParts={props.renderParts}
          />
        )}
      </For>
      <Show when={next()}>
        {(cursor) => <ActivityPage {...props} cursor={cursor()} />}
      </Show>
      <Show when={!next() && loaded()?.nextCursor}>
        {(cursor) => (
          <button
            type="button"
            class="min-h-9 px-1 text-xs text-muted-foreground underline underline-offset-4"
            onClick={() => setNext(cursor())}
          >
            {t(msg("Show more activity"))}
          </button>
        )}
      </Show>
    </>
  )
}

/** Indices of the parts a turn already shows (their rows are skipped). */
export const keptIndices = (parts: readonly ContentV2[]): Set<number> =>
  new Set(
    parts.flatMap((part) => (part.index === undefined ? [] : [part.index]))
  )

// --- The Details row --------------------------------------------------------------

/**
 * The collapsed Details row of a feed turn, drawn from its activity summary.
 * Opening it reads `/activity?limit=20`; closing it aborts and drops the rows.
 * An answerless turn opens by default (it showed its tool rows directly), but
 * still reads only once the row is on screen.
 */
export function FeedDetails(props: {
  address: FeedPairAddress
  summary: FeedActivitySummary
  compact: boolean
  /** The answer and cards this turn already shows. */
  skip: ReadonlySet<number>
  /** Detail steps the feed did send (rare), shown above the remote rows. */
  local?: JSX.Element
  hasLocal?: boolean
  defaultOpen?: boolean
  /** Save as workflow, drawn on the row of a turn that ran two or more tools. */
  utility?: JSX.Element
  toolLabel: (name: string) => string
  renderParts: RenderFeedParts
}) {
  const t = useT()
  const [choice, setChoice] = createSignal<boolean | undefined>()
  const open = () => choice() ?? !!props.defaultOpen
  const [row, setRow] = createSignal<HTMLElement>()
  const seen = createSeen(row)
  // A reader's click reads at once; a default-open row waits to be on screen.
  const reading = () => open() && (choice() === true || seen())
  const [openRow, setOpenRow] = createSignal<number | undefined>()
  createEffect(open, (isOpen) => {
    if (!isOpen) setOpenRow(undefined)
  })
  const failed = () => props.summary.failedToolCount
  const actions = () =>
    Math.max(props.summary.toolCallCount, props.summary.toolResultCount)
  const title = () =>
    failed() > 0 && props.compact
      ? t(msg("Details · {{count}} tool issues"), { count: failed() })
      : t(msg("Details"))
  const label = () =>
    props.summary.lastToolName
      ? props.toolLabel(props.summary.lastToolName)
      : props.summary.reasoningCount
        ? t(msg("Thought process"))
        : t(msg("Activity"))
  const detail = () =>
    [
      props.summary.reasoningCount ? t(msg("reasoning")) : "",
      actions()
        ? actions() === 1
          ? t(msg("1 action"))
          : t(msg("{{count}} actions"), { count: actions() })
        : "",
      failed()
        ? failed() === 1
          ? t(msg("1 failed"))
          : t(msg("{{count}} failed"), { count: failed() })
        : "",
    ]
      .filter(Boolean)
      .join(" + ") ||
    (props.summary.total === 1
      ? t(msg("1 event"))
      : t(msg("{{count}} events"), { count: props.summary.total }))
  return (
    <div
      ref={setRow}
      class={cn("chat-activity-group overflow-hidden", {
        "chat-response-details": props.compact,
      })}
      data-chat-card="activity"
      data-testid="feed-details"
      data-feed-details-open={open() ? "true" : "false"}
    >
      <div class="chat-response-utility-row not-prose">
        <button
          type="button"
          class="chat-activity-group-trigger flex min-h-10 w-full items-center gap-2 px-1 py-1.5 text-left transition-colors hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          aria-expanded={open() ? "true" : "false"}
          onClick={() => setChoice(!open())}
        >
          <div
            class={cn(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted/35 text-muted-foreground",
              failed() > 0 && "bg-red-500/10 text-red-600 dark:text-red-400"
            )}
          >
            <Brain size={15} />
          </div>
          <div class="min-w-0 flex-1">
            <div class="flex min-w-0 items-baseline gap-2">
              <span class="shrink-0 text-xs font-medium leading-5 text-muted-foreground">
                {title()}
              </span>
              <Show when={!props.compact}>
                <span class="truncate text-xs leading-5 text-muted-foreground">
                  {label()}
                </span>
              </Show>
            </div>
            <Show when={!props.compact}>
              <div class="truncate text-[11px] leading-4 text-muted-foreground/75">
                {detail()}
              </div>
            </Show>
          </div>
          <Show
            when={open()}
            fallback={
              <ChevronRight size={15} class="shrink-0 text-muted-foreground" />
            }
          >
            <ChevronDown size={15} class="shrink-0 text-muted-foreground" />
          </Show>
        </button>
        {props.utility}
      </div>
      <Show when={open()}>
        <div
          class={cn("border-t border-border/60", {
            "chat-details-scroll": props.compact,
          })}
          role={props.compact ? "region" : undefined}
          aria-label={props.compact ? t(msg("Details")) : undefined}
          tabindex={props.compact ? 0 : undefined}
          data-testid={props.compact ? "details-scroll" : undefined}
        >
          <div class="space-y-1 px-3 py-2.5">
            <Show when={props.hasLocal}>{props.local}</Show>
            <Show when={reading()}>
              <ActivityPage
                address={props.address}
                cursor=""
                limit={20}
                skip={props.skip}
                openRow={openRow()}
                setOpenRow={setOpenRow}
                toolLabel={props.toolLabel}
                renderParts={props.renderParts}
              />
            </Show>
          </div>
        </div>
      </Show>
    </div>
  )
}

// --- Router activity browser ---------------------------------------------------------

/**
 * A Router turn with more than ten tool calls: a count until opened, then
 * `/activity?limit=25` pages with a server-side filter.
 */
export function FeedInferenceActivity(props: {
  address: FeedPairAddress
  summary: FeedActivitySummary
  skip: ReadonlySet<number>
  toolLabel: (name: string) => string
  renderParts: RenderFeedParts
}) {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const [search, setSearch] = createSignal("")
  const [query, setQuery] = createSignal("")
  const [openRow, setOpenRow] = createSignal<number | undefined>()
  // One request per pause in typing, not per keystroke.
  createEffect(search, (value) => {
    const timer = setTimeout(() => setQuery(value.trim()), 250)
    return () => clearTimeout(timer)
  })
  createEffect(open, (isOpen) => {
    if (!isOpen) setOpenRow(undefined)
  })
  return (
    <section
      aria-label={t(msg("Agent activity browser"))}
      class="border-y border-border"
      data-testid="feed-inference-activity"
    >
      <div class="flex flex-wrap items-center gap-3 py-2">
        <h3 class="text-sm font-medium">
          {t(msg("Activity ({{count}})"), { count: props.summary.total })}
        </h3>
        <button
          type="button"
          class="min-h-9 text-xs underline underline-offset-4"
          aria-expanded={open() ? "true" : "false"}
          onClick={() => setOpen(!open())}
        >
          {open() ? t(msg("Hide activity")) : t(msg("Show activity"))}
        </button>
        <Show when={open()}>
          <input
            aria-label={t(msg("Filter activity"))}
            placeholder={t(msg("Filter by tool or activity"))}
            value={search()}
            onInput={(event) => setSearch(event.currentTarget.value)}
            class="ml-auto min-h-10 min-w-0 rounded border border-border bg-background px-3 text-xs"
          />
        </Show>
      </div>
      <Show when={open()}>
        <div class="max-h-96 overflow-auto pb-2">
          <ActivityPage
            address={props.address}
            cursor=""
            limit={25}
            query={query()}
            skip={props.skip}
            openRow={openRow()}
            setOpenRow={setOpenRow}
            toolLabel={props.toolLabel}
            renderParts={props.renderParts}
          />
        </div>
      </Show>
    </section>
  )
}

// --- Earlier visible parts ---------------------------------------------------------

/** "Show N earlier items": visible parts the feed's side budget left out. */
export function FeedEarlierParts(props: {
  address: FeedPairAddress
  side: FeedSide
  more: { before: number; count: number }
  renderParts: RenderFeedParts
}) {
  const t = useT()
  const restart = useRestartOnChange()
  // 0 until asked; each click (or retry) is a new attempt, so a failed read
  // can be asked for again with the same button.
  const [attempt, setAttempt] = createSignal(0)
  const ask = () => setAttempt((n) => n + 1)
  const page = createLazyRead(
    () =>
      attempt() > 0
        ? {
            address: props.address,
            side: props.side,
            before: props.more.before,
            attempt: attempt(),
          }
        : undefined,
    (key) =>
      `${addressKey(key.address)}\0${key.side}\0${key.before}\0${key.attempt}`,
    (key, signal) =>
      fetchFeedParts(
        key.address,
        { side: key.side, before: key.before },
        signal
      ),
    (error, key) => restart(error, key.address)
  )
  return (
    <div data-testid="feed-earlier-parts">
      <Show
        when={page.value()}
        fallback={
          <button
            type="button"
            class="min-h-9 text-xs text-muted-foreground underline underline-offset-4 disabled:opacity-50"
            disabled={page.loading()}
            onClick={ask}
          >
            {page.loading()
              ? t(msg("Loading…"))
              : props.more.count === 1
                ? t(msg("Show 1 earlier item"))
                : t(msg("Show {{count}} earlier items"), {
                    count: props.more.count,
                  })}
          </button>
        }
      >
        {(loaded) => (
          <>
            <Show when={loaded().more}>
              {(more) => (
                <FeedEarlierParts
                  address={props.address}
                  side={props.side}
                  more={more()}
                  renderParts={props.renderParts}
                />
              )}
            </Show>
            {props.renderParts(loaded().parts ?? [])}
          </>
        )}
      </Show>
      <Show when={page.error()}>
        <ReadFailed onRetry={ask} />
      </Show>
    </div>
  )
}

// --- A cut answer, finished when it is on screen -------------------------------------

/** Chunks a cut text loads by itself once seen; further chunks wait for a click. */
const AUTO_TEXT_CHUNKS = 1

/**
 * The rest of a `truncated` text part. Nothing loads until its end is on
 * screen; then one chunk (up to 256 KiB) loads by itself and the remainder
 * waits for "Load more".
 */
export function FeedTextTail(props: {
  address: FeedPairAddress
  part: ContentV2
  side: FeedSide
  onText: (text: string) => void
}) {
  const t = useT()
  const restart = useRestartOnChange()
  const [marker, setMarker] = createSignal<HTMLElement>()
  const seen = createSeen(marker)
  // The chunk asked for: its offset, and a nonce so a retry is a new read.
  const [request, setRequest] = createSignal<
    { at: number; attempt: number } | undefined
  >()
  let attempts = 0
  const ask = (at: number) => setRequest({ at, attempt: ++attempts })
  const shown = () => props.part.truncated?.shownBytes ?? 0
  const [loaded, setLoaded] = createSignal<string[]>([])
  const [autoLeft, setAutoLeft] = createSignal(AUTO_TEXT_CHUNKS)
  const [remaining, setRemaining] = createSignal<number | undefined>()
  createEffect(seen, (isSeen) => {
    if (
      isSeen &&
      untrack(request) === undefined &&
      untrack(loaded).length === 0
    )
      ask(shown())
  })
  // A new revision is a new text: start again from its prefix.
  let revision = untrack(() => props.address.revision)
  createEffect(
    () => props.address.revision,
    (next) => {
      if (next === revision) return
      revision = next
      setLoaded([])
      setRemaining(undefined)
      setAutoLeft(AUTO_TEXT_CHUNKS)
      props.onText("")
      // The read is keyed by revision, so a request already at the prefix
      // re-reads by itself; asking again would only restart it.
      if (!untrack(seen)) setRequest(undefined)
      else if (untrack(request)?.at !== shown()) ask(shown())
    }
  )
  const read = createLazyRead(
    () => {
      const at = request()
      return at === undefined || props.part.index === undefined
        ? undefined
        : {
            address: props.address,
            index: props.part.index,
            side: props.side,
            ...at,
          }
    },
    (key) =>
      `${addressKey(key.address)}\0${key.side}\0${key.index}\0${key.at}\0${key.attempt}`,
    (key, signal) =>
      fetchFeedPart(
        key.address,
        key.index,
        { side: key.side, offset: key.at },
        signal
      ),
    (error, key) => restart(error, key.address)
  )
  // Read the compiled address getter while the compute still has an owner.
  createEffect(
    () => ({
      chunk: read.value(),
      revision: untrack(() => props.address.revision),
    }),
    ({ chunk, revision }) => {
      if (!chunk) return
      // Only the chunk that was asked for, at the revision on screen.
      if (
        chunk.revision !== revision ||
        chunk.body.offset !== untrack(request)?.at
      )
        return
      const next = [...untrack(loaded), partReadBody(chunk)]
      setLoaded(next)
      props.onText(next.join(""))
      const nextOffset = chunk.body.nextOffset
      setRemaining(
        nextOffset === undefined
          ? undefined
          : chunk.body.totalBytes - nextOffset
      )
      if (nextOffset !== undefined && untrack(autoLeft) > 1) {
        setAutoLeft((n) => n - 1)
        ask(nextOffset)
      }
    }
  )
  const done = () => loaded().length > 0 && remaining() === undefined
  return (
    <span
      ref={setMarker}
      data-testid="feed-text-tail"
      data-feed-tail-done={done() ? "true" : "false"}
    >
      {/* Without an index there is no part to read the rest from: say so
          rather than leave a cut reply looking whole. */}
      <Show when={props.part.index === undefined}>
        <Unreadable />
      </Show>
      <Show when={read.loading()}>
        <span class="block text-xs text-muted-foreground" role="status">
          {t(msg("Loading the rest…"))}
        </span>
      </Show>
      <Show when={read.error()}>
        <ReadFailed onRetry={() => ask(untrack(request)?.at ?? shown())} />
      </Show>
      <Show when={!read.loading() && (remaining() ?? 0) > 0}>
        <LoadMoreButton
          remaining={remaining() ?? 0}
          loading={read.loading()}
          onClick={() => {
            const total = props.part.truncated?.totalBytes ?? 0
            ask(total - (remaining() ?? 0))
          }}
        />
      </Show>
    </span>
  )
}

// --- A deferred part, loaded when it is on screen ------------------------------------

/** Chunks a deferred part may need before it can render (a card is one JSON). */
const DEFERRED_MAX_CHUNKS = 4

/**
 * A sized placeholder for a part whose body did not fit the feed. Seen, it
 * reads `/parts/{index}` (following up to four chunks, so a card is whole)
 * and hands the full part to the owning renderer.
 */
export function FeedDeferredPart(props: {
  address: FeedPairAddress
  part: ContentV2 & { deferred?: { bytes: number } }
  side: FeedSide
  render: (part: ContentV2) => JSX.Element
}) {
  const t = useT()
  const restart = useRestartOnChange()
  const [box, setBox] = createSignal<HTMLElement>()
  const seen = createSeen(box, "200px")
  // The chunk asked for, with a nonce so a retry is a new read.
  const [request, setRequest] = createSignal<
    { at: number; attempt: number } | undefined
  >()
  let attempts = 0
  const ask = (at: number) => setRequest({ at, attempt: ++attempts })
  const [chunks, setChunks] = createSignal<string[]>([])
  const [full, setFull] = createSignal<ContentV2 | undefined>()
  const [tooLarge, setTooLarge] = createSignal(false)
  let first: FeedPartRead | undefined
  createEffect(seen, (isSeen) => {
    if (isSeen && untrack(request) === undefined) ask(0)
  })
  // A new revision is a new part: assemble it from its first byte again.
  let revision = untrack(() => props.address.revision)
  createEffect(
    () => props.address.revision,
    (next) => {
      if (next === revision) return
      revision = next
      first = undefined
      setChunks([])
      setFull(undefined)
      setTooLarge(false)
      if (!untrack(seen)) setRequest(undefined)
      else if (untrack(request)?.at !== 0) ask(0)
    }
  )
  const read = createLazyRead(
    () => {
      const at = request()
      return at && props.part.index !== undefined && !full() && !tooLarge()
        ? {
            address: props.address,
            index: props.part.index,
            side: props.side,
            ...at,
          }
        : undefined
    },
    (key) =>
      `${addressKey(key.address)}\0${key.side}\0${key.index}\0${key.at}\0${key.attempt}`,
    (key, signal) =>
      fetchFeedPart(
        key.address,
        key.index,
        { side: key.side, offset: key.at },
        signal
      ),
    (error, key) => restart(error, key.address)
  )
  // Read the compiled address getter while the compute still has an owner.
  createEffect(
    () => ({
      chunk: read.value(),
      revision: untrack(() => props.address.revision),
    }),
    ({ chunk, revision }) => {
      if (!chunk) return
      // Only the chunk asked for, at the revision on screen.
      if (
        chunk.revision !== revision ||
        chunk.body.offset !== untrack(request)?.at
      )
        return
      first ??= chunk
      const list = [...untrack(chunks), partReadBody(chunk)]
      setChunks(list)
      if (chunk.body.nextOffset === undefined)
        setFull(withBody(first, list.join("")))
      else if (list.length >= DEFERRED_MAX_CHUNKS) setTooLarge(true)
      else ask(chunk.body.nextOffset)
    }
  )
  const label = () =>
    props.part.type === "tool_result" || props.part.type === "tool_result_image"
      ? t(msg("Loading result…"))
      : t(msg("Loading…"))
  return (
    <Show
      when={full()}
      fallback={
        <div
          ref={setBox}
          class="not-prose rounded-md border border-dashed border-border bg-muted/30 p-3 text-xs text-muted-foreground"
          style={{ "min-height": "3.5rem" }}
          data-testid="feed-deferred-part"
          role="status"
        >
          <Show when={props.part.index !== undefined} fallback={<Unreadable />}>
            <Show
              when={!tooLarge()}
              fallback={t(
                msg("This item is too large to show here ({{size}} KB)."),
                {
                  size: kib(props.part.deferred?.bytes ?? 0),
                }
              )}
            >
              <Show when={read.error()} fallback={label()}>
                <ReadFailed onRetry={() => ask(untrack(request)?.at ?? 0)} />
              </Show>
            </Show>
          </Show>
        </div>
      }
    >
      {(part) => props.render(part())}
    </Show>
  )
}

// --- A Router turn of an internal kind, expanded ---------------------------------------

/**
 * "Show harness request" on a feed turn of an internal kind (title, aside,
 * compaction…): the feed listed no parts for it, so the expanded view reads
 * one side's visible parts from `/parts` while it is shown.
 */
export function FeedExpandedSide(props: {
  address: FeedPairAddress
  side: FeedSide
  renderParts: RenderFeedParts
}) {
  const t = useT()
  const restart = useRestartOnChange()
  // A retry is a new read: the attempt is part of the key.
  const [attempt, setAttempt] = createSignal(0)
  const page = createLazyRead(
    () => ({ address: props.address, side: props.side, attempt: attempt() }),
    (key) => `${addressKey(key.address)}\0${key.side}\0${key.attempt}`,
    (key, signal) =>
      fetchFeedParts(key.address, { side: key.side, limit: 48 }, signal),
    (error, key) => restart(error, key.address)
  )
  return (
    <div data-testid={`feed-expanded-${props.side}`}>
      <Show when={page.loading() && !page.value()}>
        <p class="text-xs text-muted-foreground" role="status">
          {t(msg("Loading…"))}
        </p>
      </Show>
      <Show when={page.error()}>
        <ReadFailed onRetry={() => setAttempt((n) => n + 1)} />
      </Show>
      <Show when={page.value()}>
        {(loaded) => (
          <>
            <Show when={loaded().more}>
              {(more) => (
                <FeedEarlierParts
                  address={props.address}
                  side={props.side}
                  more={more()}
                  renderParts={props.renderParts}
                />
              )}
            </Show>
            {props.renderParts(loaded().parts ?? [])}
          </>
        )}
      </Show>
    </div>
  )
}
