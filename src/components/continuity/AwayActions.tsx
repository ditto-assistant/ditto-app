import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Workflow as WorkflowIcon,
  X,
} from "lucide-solid"
import { createSignal, For, onCleanup, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { useQueryClient } from "@tanstack/solid-query"
import { z } from "zod"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useAppLocale } from "@/i18n"
import {
  type AwayAction,
  type AwayEmail,
  type AwaySnapshot,
  type AwayUpdate,
  type AwayWorkflow,
  hasAwayRows,
} from "@/lib/awaySnapshot"
import { isSnoozed, snoozeTime } from "@/lib/awaySnooze"
import { updateCachedTurn } from "@/lib/cachedChatTurn"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { cn } from "@/lib/utils"
import { AwayApprovalRow } from "./AwayApprovalRow"
import { AwayLaterIcons, awayQuiet, AwaySnoozePicker } from "./AwayLater"
import { AwayMailRow } from "./AwayMailRow"
import { AwayReplyRow } from "./AwayReplyRow"
import { AwayRow } from "./AwayRow"
import { AwaySwipe } from "./AwaySwipe"
import { AwayUpdateText } from "./AwayUpdateText"

type Choice = "skip" | "snooze" | "restore" | "open" | "dismiss" | "expand"

type PutOff = { state?: string; snoozedUntil?: string }

/** The saved list a choice counts into. Without a target it is `actions`. */
const LISTS = {
  email: "emails",
  workflow: "workflows",
  update: "updates",
} as const
type Place = { target?: keyof typeof LISTS; index: number }

const listOf = (at: Place) => (at.target ? LISTS[at.target] : "actions")
const entryAt = (snapshot: AwaySnapshot, at: Place) =>
  snapshot[listOf(at)]?.[at.index]
const withEntry = (
  snapshot: AwaySnapshot,
  at: Place,
  change: PutOff
): AwaySnapshot => ({
  ...snapshot,
  [listOf(at)]: snapshot[listOf(at)]?.map((entry, i) =>
    i === at.index ? { ...entry, ...change } : entry
  ),
})

/** Rows shown before "Show more": a glance, not an inbox. */
const FIRST_ROWS = 5

// People first, then what an agent is held on, then what went wrong.
const ORDER = { reply: 0, email: 1, approval: 2, job: 3 }

/** Drafts shown before "Show more". Nobody is waiting on these. */
const FIRST_DRAFTS = 3

type Row = {
  key: string
  kind: keyof typeof ORDER
  /** Its place in the saved list a choice counts into. */
  index: number
  label?: string
  state?: AwayAction["state"]
  snoozedUntil?: string
}

const emailKey = (email: AwayEmail) =>
  `email:${email.account}:${email.thread}:${email.draft ?? ""}`

const workflowKey = (workflow: AwayWorkflow) =>
  `workflow:${workflow.recipeId}:${workflow.runId ?? ""}`
const updateKey = (update: AwayUpdate) => `update:${update.sessionId}`

/** What the list knows an entry by, wherever it is saved. */
function placeKey(snapshot: AwaySnapshot, { target, index }: Place): string {
  if (target === "email") return emailKey(snapshot.emails![index])
  if (target === "workflow") return workflowKey(snapshot.workflows![index])
  if (target === "update") return updateKey(snapshot.updates![index])
  return snapshot.actions[index].id
}

/** Finished work is news. Everything else waits for the person. */
const needsPerson = (item: AwayAction) => item.kind !== "job" || !!item.failed

/**
 * The "while you were away" list (docs/away-actions.md): how many things need
 * the person, one row for each, answered or decided where it stands, and what
 * else happened as quiet lines below.
 */
export default function AwayActions(props: {
  snapshot: AwaySnapshot
  pair: string
  owner: string
  onCollapse: (value: boolean) => void
}) {
  const { t, locale } = useAppLocale()
  const auth = useAuth()
  const client = useQueryClient()
  const surfaces = useSurfaceCoordinator()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal(false)
  const [local, setLocal] = createSignal<AwaySnapshot>()
  const [openRow, setOpenRow] = createSignal<string>()
  const [showAll, setShowAll] = createSignal(false)
  const [allDrafts, setAllDrafts] = createSignal(false)
  // What each row learned from its source: answered or decided already.
  const [handled, setHandled] = createSignal<Record<string, boolean>>(
    {},
    {
      ownedWrite: true,
    }
  )
  const [putAwayHere, setPutAwayHere] = createSignal<string[]>([])
  // The row being asked when to come back.
  const [snoozing, setSnoozing] = createSignal<string>()
  const data = () => local() ?? props.snapshot
  let lock = false
  // A snoozed row comes back with time, not with new data.
  const [now, setNow] = createSignal(Date.now())
  const clock = setInterval(() => setNow(Date.now()), 15_000)
  onCleanup(() => clearInterval(clock))

  // Swipes come faster than a save. Each waits for the one before it and starts
  // from what that one left.
  let latest: AwaySnapshot | undefined
  let saving: Promise<void> = Promise.resolve()
  const putAway = (
    choice: "skip" | "snooze" | "restore",
    at: Place,
    until?: Date
  ) => (saving = saving.then(() => save(choice, at, until)))

  /** For what opens or folds something: a second tap is not a second one. */
  function choose(choice: "open" | "dismiss" | "expand", at?: Place) {
    if (lock) return
    lock = true
    saving = saving
      .then(() => save(choice, at))
      .finally(() => {
        lock = false
      })
  }

  async function save(choice: Choice, at?: Place, until?: Date) {
    const owner = props.owner,
      pair = props.pair,
      snapshot = latest ?? props.snapshot,
      item = at && entryAt(snapshot, at)
    if (!owner || owner !== auth.user()?.uid || (at && !item)) return
    const key = at && placeKey(snapshot, at)
    setBusy(true)
    setError(false)
    try {
      const res = await fetchDittoAPI(
        "/api/v5/home/away-digest",
        z.object({ state: z.literal("saved") }),
        {
          method: "POST",
          expectedUserID: owner,
          body: {
            event: "choice",
            pairId: pair,
            awaySince: snapshot.awaySince,
            choice,
            index: at?.index,
            target: at?.target,
            until: until?.toISOString(),
          },
        }
      )
      if (owner !== auth.user()?.uid || pair !== props.pair) return
      if (!res.ok) {
        setError(true)
        return
      }
      const next: AwaySnapshot = at
        ? withEntry(snapshot, at, {
            state:
              choice === "skip"
                ? "skipped"
                : choice === "open"
                  ? "opened"
                  : undefined,
            snoozedUntil:
              choice === "snooze" ? until?.toISOString() : undefined,
          })
        : { ...snapshot, dismissed: choice === "dismiss" }
      if ((choice === "skip" || choice === "snooze") && key) {
        setPutAwayHere((keys) => [...keys, key])
        setOpenRow((open) => (open === key ? undefined : open))
        setSnoozing((asked) => (asked === key ? undefined : asked))
      }
      latest = next
      setLocal(next)
      updateCachedTurn(client, owner, pair, (turn) => ({
        ...turn,
        metadata: {
          ...turn.metadata,
          awayDigest: {
            ...(turn.metadata?.awayDigest as object | undefined),
            actions: next.actions,
            ...(next.emails && { emails: next.emails }),
            ...(next.workflows && { workflows: next.workflows }),
            ...(next.updates && { updates: next.updates }),
            dismissed: next.dismissed,
          },
        },
      }))
      if (!at) props.onCollapse(next.dismissed)
      const opened =
        choice === "open" && at ? next.actions[at.index] : undefined
      if (opened?.kind === "job")
        requestAgentTask({ userId: owner, kgID: "", jobId: opened.id })
      if (opened?.kind === "reply") surfaces.openThread(opened.id)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  const indexOf = (id: string) => data().actions.findIndex((a) => a.id === id)
  const indexOfEmail = (key: string) =>
    (data().emails ?? []).findIndex((email) => emailKey(email) === key)
  // Put away earlier is gone. Put away here stays as a line that undoes it.
  const visible = (row: PutOff & { key: string }) =>
    (row.state !== "skipped" && !isSnoozed(row, now())) ||
    putAwayHere().includes(row.key)
  const emailRows = (waiting: boolean) =>
    (data().emails ?? []).flatMap((email, index): Row[] =>
      !!email.waiting === waiting
        ? [
            {
              key: emailKey(email),
              kind: "email",
              index,
              label: email.label,
              state: email.state,
              snoozedUntil: email.snoozedUntil,
            },
          ]
        : []
    )
  const rows = () =>
    [
      ...data().actions.flatMap((item, index): Row[] =>
        needsPerson(item) ? [{ ...item, key: item.id, index }] : []
      ),
      ...emailRows(true),
    ]
      .filter(visible)
      .toSorted((a, b) => ORDER[a.kind] - ORDER[b.kind])
  const shownRows = () => (showAll() ? rows() : rows().slice(0, FIRST_ROWS))
  // Theirs to finish, but nobody is waiting, so these are not in the count.
  const drafts = () => emailRows(false).filter(visible)
  const shownDrafts = () =>
    allDrafts() ? drafts() : drafts().slice(0, FIRST_DRAFTS)
  const waiting = (row: Row) =>
    row.state !== "skipped" &&
    !isSnoozed(row, now()) &&
    !handled()[row.key] &&
    !(row.kind === "job" && row.state === "opened")
  const count = () => rows().filter(waiting).length
  const finished = () =>
    data().actions.filter(
      (a) => !needsPerson(a) && visible({ ...a, key: a.id })
    )
  const quiet = <T extends PutOff>(
    entries: T[] | undefined,
    keyOf: (entry: T) => string
  ) =>
    (entries ?? []).flatMap((entry, index) => {
      const key = keyOf(entry)
      return visible({ ...entry, key }) ? [{ entry, index, key }] : []
    })
  const workflows = () => quiet(data().workflows, workflowKey)
  const updates = () => quiet(data().updates, updateKey)
  const headline = () => {
    const n = count()
    if (n === 0)
      return drafts().some(waiting)
        ? t(msg("Nobody is waiting on you."))
        : t(msg("You are caught up."))
    if (n === 1) return t(msg("One thing needs you."))
    if (n === 2) return t(msg("Two things need you."))
    if (n === 3) return t(msg("Three things need you."))
    if (n === 4) return t(msg("Four things need you."))
    if (n === 5) return t(msg("Five things need you."))
    return t(msg("{{count}} things need you."), { count: n })
  }
  const agentSends = () => data().counts?.agentSends ?? 0

  const mark = (id: string, value: boolean) =>
    setHandled((all) => (!!all[id] === value ? all : { ...all, [id]: value }))
  const result = (text: string, bad = false, undo?: () => void) => (
    <div
      role="status"
      class="flex min-h-11 items-center gap-3.5 text-[15px] text-muted-foreground"
    >
      <span class="flex w-10 shrink-0 justify-center">
        <Show
          when={!bad}
          fallback={<CircleAlert class="size-[18px]" aria-hidden="true" />}
        >
          <Check
            class="size-[18px] text-emerald-600 dark:text-emerald-400"
            aria-hidden="true"
          />
        </Show>
      </span>
      <span class="min-w-0 flex-1 break-words">{text}</span>
      <Show when={undo}>
        <button
          type="button"
          class={awayQuiet}
          {...busyControlAttrs(busy())}
          onClick={() => undo?.()}
        >
          {t(msg("Undo"))}
        </button>
      </Show>
    </div>
  )

  /** What a row says once it is put away, for as long as it can be undone. */
  const putAwayLine = (item: PutOff, name: string, at: Place) =>
    result(
      item.snoozedUntil
        ? t(msg("Snoozed until {{time}}: {{name}}"), {
            time: snoozeTime(new Date(item.snoozedUntil), locale()),
            name,
          })
        : t(msg("Dismissed: {{name}}"), { name }),
      false,
      () => void putAway("restore", at)
    )

  /** A row that can be put away, and the line it leaves. */
  const swipeable = (
    key: string,
    at: () => Place,
    name: () => string,
    Content: () => JSX.Element
  ): JSX.Element => {
    const item = (): PutOff => entryAt(data(), at()) ?? {}
    const away = () => item().state === "skipped" || isSnoozed(item(), now())
    return (
      <AwaySwipe
        enabled={
          !away() && !handled()[key] && openRow() !== key && snoozing() !== key
        }
        onDismiss={() => putAway("skip", at())}
        onSnooze={() => setSnoozing(key)}
      >
        <Show when={!away()} fallback={putAwayLine(item(), name(), at())}>
          <Content />
          <Show when={snoozing() === key}>
            <AwaySnoozePicker
              name={name()}
              onCancel={() => setSnoozing(undefined)}
              onPick={(until) => {
                setSnoozing(undefined)
                void putAway("snooze", at(), until)
              }}
            />
          </Show>
        </Show>
      </AwaySwipe>
    )
  }

  // Components, and not calls in the list, so that a save on one row does not
  // build the others again: they hold what was typed, sent or asked.
  const EmailRow = (row: { id: string }): JSX.Element => {
    const key = row.id
    const email = () => data().emails![indexOfEmail(key)]
    const at = (): Place => ({ target: "email", index: indexOfEmail(key) })
    return swipeable(
      key,
      at,
      () => email().label || t(msg("Email")),
      () => (
        <AwayMailRow
          email={email()}
          owner={props.owner}
          open={openRow() === key}
          busy={busy()}
          onOpen={() => setOpenRow(key)}
          onClose={() => setOpenRow(undefined)}
          onSnooze={() => setSnoozing(key)}
          onClear={() => void putAway("skip", at())}
          onHandled={(value) => mark(key, value)}
          result={result}
        />
      )
    )
  }

  const ActionRow = (row: { id: string }): JSX.Element => {
    const id = row.id
    const item = () => data().actions[indexOf(id)]
    const at = (): Place => ({ index: indexOf(id) })
    const rowProps = {
      get item() {
        return item()
      },
      get open() {
        return openRow() === id
      },
      get busy() {
        return busy()
      },
      onOpen: () => setOpenRow(id),
      onClose: () => setOpenRow(undefined),
      onSnooze: () => setSnoozing(id),
      onClear: () => void putAway("skip", at()),
      onHandled: (value: boolean) => mark(id, value),
    }
    return swipeable(
      id,
      at,
      () =>
        item().label ||
        (item().kind === "approval"
          ? t(msg("Approval"))
          : item().kind === "job"
            ? t(msg("Job failed"))
            : t(msg("Message"))),
      () => (
        <>
          <Show when={item().kind === "reply"}>
            <AwayReplyRow
              {...rowProps}
              owner={props.owner}
              onOpenChat={() => choose("open", at())}
              result={result}
            />
          </Show>
          <Show when={item().kind === "approval"}>
            <AwayApprovalRow {...rowProps} result={result} />
          </Show>
          <Show when={item().kind === "job"}>
            <AwayRow
              avatar={
                <span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-destructive">
                  <CircleAlert class="size-5" aria-hidden="true" />
                </span>
              }
              name={item().label || t(msg("Job failed"))}
              text={
                item().state === "opened"
                  ? t(msg("Opened"))
                  : t(msg("This job failed"))
              }
              action={t(msg("Open"))}
              open={false}
              busy={busy()}
              onAction={() => choose("open", at())}
              onClose={() => {}}
              onSnooze={rowProps.onSnooze}
              onClear={rowProps.onClear}
            />
          </Show>
        </>
      )
    )
  }

  /** A quiet line: news to open, or to put away like the rows above. */
  const quietLine = (
    key: string,
    at: () => Place,
    name: () => string,
    open: () => void,
    icon: () => JSX.Element,
    text: () => JSX.Element
  ) => (
    <li class="m-0! p-0!">
      {swipeable(key, at, name, () => (
        <div class="group/quiet relative">
          <button
            type="button"
            class={cn(quietRow, "hover:bg-muted/50")}
            {...busyControlAttrs(busy())}
            onClick={() => open()}
          >
            <span class={quietIcon}>{icon()}</span>
            <span class="min-w-0 flex-1 break-words">{text()}</span>
            {chevron()}
          </button>
          <AwayLaterIcons
            // Over the arrow, once a pointer or the keyboard is on the line.
            class="absolute top-1/2 right-0 -translate-y-1/2 rounded-full bg-background md:opacity-0 md:group-focus-within/quiet:opacity-100 md:group-hover/quiet:opacity-100"
            name={name()}
            busy={busy()}
            onSnooze={() => setSnoozing(key)}
            onClear={() => void putAway("skip", at())}
          />
        </div>
      ))}
    </li>
  )

  // A summary with nothing to act on is the text above it, so all it needs is
  // a small toggle. The same toggle brings back a list that was put away.
  const bare = () => data().dismissed || !hasAwayRows(data())
  const quietRow =
    "flex min-h-11 w-full items-center gap-3.5 rounded-lg py-2 text-left text-[15px] leading-[1.45] text-muted-foreground! focus-visible:outline-2 focus-visible:outline-ring"
  const quietIcon = "flex w-10 shrink-0 justify-center"
  const chevron = () => (
    <span class="flex w-11 shrink-0 justify-center">
      <ChevronRight class="size-[18px]" aria-hidden="true" />
    </span>
  )

  return (
    <Show
      when={!bare()}
      fallback={
        <section
          class="mx-auto -mt-1 mb-2 w-full max-w-xl"
          aria-label={t(msg("While you were away"))}
          aria-busy={busy() ? "true" : "false"}
        >
          <button
            type="button"
            data-away-summary-toggle
            class="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground aria-disabled:opacity-40"
            {...busyControlAttrs(busy())}
            onClick={() => choose(data().dismissed ? "expand" : "dismiss")}
          >
            <Show
              when={data().dismissed}
              fallback={<X class="size-3.5" aria-hidden="true" />}
            >
              <ChevronDown class="size-3.5" aria-hidden="true" />
            </Show>
            {data().dismissed ? t(msg("Show summary")) : t(msg("Hide summary"))}
          </button>
          <Show when={error()}>
            <p role="alert">
              {t(msg("Couldn’t save your choice. Try again."))}
            </p>
          </Show>
        </section>
      }
    >
      <section
        class="not-prose w-full pb-1 text-foreground"
        data-away-list
        aria-label={t(msg("While you were away"))}
        aria-busy={busy() ? "true" : "false"}
      >
        <h2
          class="m-0! mt-0.5! mb-3! text-2xl leading-tight font-bold tracking-[-0.02em] md:text-[26px]"
          aria-live="polite"
        >
          {headline()}
        </h2>
        <Show when={shownRows().length > 0}>
          <ul class="m-0! list-none p-0!">
            <For each={shownRows().map((row) => row.key)}>
              {(id) => (
                <li class="m-0! border-t border-border p-0! py-3!">
                  <Show when={indexOf(id) >= 0} fallback={<EmailRow id={id} />}>
                    <ActionRow id={id} />
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={rows().length > shownRows().length}>
          <button
            type="button"
            class={cn(awayQuiet, "-ml-3")}
            onClick={() => setShowAll(true)}
          >
            {t(msg("Show {{count}} more"), {
              count: rows().length - shownRows().length,
            })}
          </button>
        </Show>
        <Show when={shownDrafts().length > 0}>
          <h3 class="m-0! mt-4! mb-2! text-base font-bold">
            {t(msg("Emails you haven’t sent"))}
          </h3>
          <ul class="m-0! list-none p-0!" data-away-drafts>
            <For each={shownDrafts().map((row) => row.key)}>
              {(key) => (
                <li class="m-0! border-t border-border p-0! py-3!">
                  <EmailRow id={key} />
                </li>
              )}
            </For>
          </ul>
          <Show when={drafts().length > shownDrafts().length}>
            <button
              type="button"
              class={cn(awayQuiet, "-ml-3")}
              onClick={() => setAllDrafts(true)}
            >
              {t(msg("Show {{count}} more"), {
                count: drafts().length - shownDrafts().length,
              })}
            </button>
          </Show>
        </Show>
        <Show
          when={
            workflows().length > 0 ||
            updates().length > 0 ||
            finished().length > 0 ||
            agentSends() > 0
          }
        >
          <ul class="m-0! list-none border-t border-border p-0! pt-1.5!">
            <For each={workflows()} keyed={(line) => line.key}>
              {(line) => {
                const workflow = () => line().entry
                return quietLine(
                  line().key,
                  () => ({ target: "workflow", index: line().index }),
                  () => workflow().name,
                  () =>
                    openWorkflowTarget({
                      recipeId: workflow().recipeId,
                      runId: workflow().runId,
                    }),
                  () => <WorkflowIcon class="size-5" aria-hidden="true" />,
                  () => (
                    <>
                      <span class="font-semibold text-foreground">
                        {workflow().name}
                      </span>{" "}
                      <Show
                        when={workflow().failing}
                        fallback={
                          <Show when={workflow().runs > 1}>
                            <span>
                              {t(msg("{{count}} runs"), {
                                count: workflow().runs,
                              })}
                            </span>
                          </Show>
                        }
                      >
                        <span class="text-destructive">
                          {(workflow().failures ?? 1) > 1
                            ? t(msg("Failed {{count}} times in a row"), {
                                count: workflow().failures ?? 1,
                              })
                            : t(msg("Failed"))}
                        </span>
                      </Show>
                      <Show when={workflow().headline}>
                        <span class="block">{workflow().headline}</span>
                      </Show>
                    </>
                  )
                )
              }}
            </For>
            <For each={updates()} keyed={(line) => line.key}>
              {(line) => {
                const update = () => line().entry
                const name = () => update().name || t(msg("Notifications"))
                return quietLine(
                  line().key,
                  () => ({ target: "update", index: line().index }),
                  name,
                  () => surfaces.openThread(update().sessionId),
                  () => (
                    <ConnectorLogo
                      provider={update().provider}
                      logoKey={update().provider}
                      size={20}
                    />
                  ),
                  () => (
                    <>
                      <span class="font-semibold text-foreground">
                        {name()}
                      </span>{" "}
                      <span>
                        {update().count === 1
                          ? t(msg("1 update"))
                          : t(msg("{{count}} updates"), {
                              count: update().count,
                            })}
                      </span>
                      <AwayUpdateText sessionId={update().sessionId} />
                    </>
                  )
                )
              }}
            </For>
            <For each={finished().map((a) => a.id)}>
              {(id) => {
                const name = () =>
                  data().actions[indexOf(id)]?.label || t(msg("Agent task"))
                return quietLine(
                  id,
                  () => ({ index: indexOf(id) }),
                  name,
                  () => choose("open", { index: indexOf(id) }),
                  () => <CircleCheck class="size-5" aria-hidden="true" />,
                  () => (
                    <>
                      <span class="font-semibold text-foreground">
                        {name()}
                      </span>
                      <span class="block">{t(msg("Job completed"))}</span>
                    </>
                  )
                )
              }}
            </For>
            <Show when={agentSends() > 0}>
              <li class={cn(quietRow, "m-0!")}>
                <span class={quietIcon}>
                  <Check class="size-5" aria-hidden="true" />
                </span>
                <span class="min-w-0 flex-1">
                  {agentSends() === 1
                    ? t(msg("Your agents sent one message for you."))
                    : t(msg("Your agents sent {{count}} messages for you."), {
                        count: agentSends(),
                      })}
                </span>
              </li>
            </Show>
          </ul>
        </Show>
        <Show when={error()}>
          <p role="alert" class="text-sm text-destructive">
            {t(msg("Couldn’t save your choice. Try again."))}
          </p>
        </Show>
      </section>
    </Show>
  )
}
