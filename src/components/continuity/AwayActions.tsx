import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Workflow as WorkflowIcon,
  X,
} from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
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
  hasAwayRows,
} from "@/lib/awaySnapshot"
import { updateCachedTurn } from "@/lib/cachedChatTurn"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { cn } from "@/lib/utils"
import { AwayApprovalRow } from "./AwayApprovalRow"
import { AwayMailRow } from "./AwayMailRow"
import { AwayReplyRow } from "./AwayReplyRow"
import { awayQuiet, AwayRow } from "./AwayRow"
import { AwayUpdateText } from "./AwayUpdateText"

type Choice = "skip" | "restore" | "open" | "dismiss" | "expand"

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
}

const emailKey = (email: AwayEmail) =>
  `email:${email.account}:${email.thread}:${email.draft ?? ""}`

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
  const { t } = useAppLocale()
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
  // Skipped here, so it can still be undone. One skipped earlier is gone.
  const [skippedHere, setSkippedHere] = createSignal<string[]>([])
  const data = () => local() ?? props.snapshot
  let lock = false

  async function choose(choice: Choice, i?: number, target?: "email") {
    const owner = props.owner,
      pair = props.pair,
      snapshot = data(),
      email = i === undefined || !target ? undefined : snapshot.emails?.[i],
      item = i === undefined || target ? undefined : snapshot.actions[i],
      key = email ? emailKey(email) : item?.id
    if (lock || !owner || owner !== auth.user()?.uid) return
    lock = true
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
            index: i,
            target,
          },
        }
      )
      if (owner !== auth.user()?.uid || pair !== props.pair) return
      if (!res.ok) {
        setError(true)
        return
      }
      const next: AwaySnapshot = { ...snapshot, actions: [...snapshot.actions] }
      if (i === undefined) {
        next.dismissed = choice === "dismiss"
      } else if (email) {
        next.emails = [...(snapshot.emails ?? [])]
        next.emails[i] = {
          ...email,
          state: choice === "skip" ? "skipped" : undefined,
        }
      } else if (item) {
        next.actions[i] = {
          ...item,
          state:
            choice === "skip"
              ? "skipped"
              : choice === "open"
                ? "opened"
                : undefined,
        }
      }
      if (choice === "skip" && key) {
        setSkippedHere((keys) => [...keys, key])
        setOpenRow((open) => (open === key ? undefined : open))
      }
      setLocal(next)
      updateCachedTurn(client, owner, pair, (turn) => ({
        ...turn,
        metadata: {
          ...turn.metadata,
          awayDigest: {
            ...(turn.metadata?.awayDigest as object | undefined),
            actions: next.actions,
            ...(next.emails && { emails: next.emails }),
            dismissed: next.dismissed,
          },
        },
      }))
      if (i === undefined) props.onCollapse(next.dismissed)
      if (choice === "open" && item) {
        if (item.kind === "job")
          requestAgentTask({ userId: owner, kgID: "", jobId: item.id })
        if (item.kind === "reply") surfaces.openThread(item.id)
      }
    } catch {
      setError(true)
    } finally {
      lock = false
      setBusy(false)
    }
  }

  const indexOf = (id: string) => data().actions.findIndex((a) => a.id === id)
  const indexOfEmail = (key: string) =>
    (data().emails ?? []).findIndex((email) => emailKey(email) === key)
  const visible = (row: Row) =>
    row.state !== "skipped" || skippedHere().includes(row.key)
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
    !handled()[row.key] &&
    !(row.kind === "job" && row.state === "opened")
  const count = () => rows().filter(waiting).length
  const finished = () => data().actions.filter((a) => !needsPerson(a))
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

  const skippedLine = (label: string | undefined, undo: () => void) =>
    result(
      label ? t(msg("Skipped: {{name}}"), { name: label }) : t(msg("Skipped")),
      false,
      undo
    )

  const renderEmail = (key: string): JSX.Element => {
    const email = () => data().emails![indexOfEmail(key)]
    return (
      <Show
        when={email().state !== "skipped"}
        fallback={skippedLine(
          email().label,
          () => void choose("restore", indexOfEmail(key), "email")
        )}
      >
        <AwayMailRow
          email={email()}
          owner={props.owner}
          open={openRow() === key}
          busy={busy()}
          onOpen={() => setOpenRow(key)}
          onClose={() => setOpenRow(undefined)}
          onClear={() => void choose("skip", indexOfEmail(key), "email")}
          onHandled={(value) => mark(key, value)}
          result={result}
        />
      </Show>
    )
  }

  const renderRow = (id: string): JSX.Element => {
    if (indexOf(id) < 0) return renderEmail(id)
    const item = () => data().actions[indexOf(id)]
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
      onClear: () => void choose("skip", indexOf(id)),
      onHandled: (value: boolean) => mark(id, value),
    }
    return (
      <Show
        when={item().state !== "skipped"}
        fallback={skippedLine(
          item().label,
          () => void choose("restore", indexOf(id))
        )}
      >
        <Show when={item().kind === "reply"}>
          <AwayReplyRow
            {...rowProps}
            owner={props.owner}
            onOpenChat={() => void choose("open", indexOf(id))}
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
            onAction={() => void choose("open", indexOf(id))}
            onClose={() => {}}
            onClear={rowProps.onClear}
          />
        </Show>
      </Show>
    )
  }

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
            onClick={() => void choose(data().dismissed ? "expand" : "dismiss")}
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
                  {renderRow(id)}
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
                  {renderEmail(key)}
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
            (data().workflows?.length ?? 0) > 0 ||
            (data().updates?.length ?? 0) > 0 ||
            finished().length > 0 ||
            agentSends() > 0
          }
        >
          <ul class="m-0! list-none border-t border-border p-0! pt-1.5!">
            <For each={data().workflows ?? []}>
              {(workflow) => (
                <li class="m-0! p-0!">
                  <button
                    type="button"
                    class={cn(quietRow, "hover:bg-muted/50")}
                    onClick={() =>
                      openWorkflowTarget({
                        recipeId: workflow.recipeId,
                        runId: workflow.runId,
                      })
                    }
                  >
                    <span class={quietIcon}>
                      <WorkflowIcon class="size-5" aria-hidden="true" />
                    </span>
                    <span class="min-w-0 flex-1 break-words">
                      <span class="font-semibold text-foreground">
                        {workflow.name}
                      </span>{" "}
                      <Show
                        when={workflow.failing}
                        fallback={
                          <Show when={workflow.runs > 1}>
                            <span>
                              {t(msg("{{count}} runs"), {
                                count: workflow.runs,
                              })}
                            </span>
                          </Show>
                        }
                      >
                        <span class="text-destructive">
                          {(workflow.failures ?? 1) > 1
                            ? t(msg("Failed {{count}} times in a row"), {
                                count: workflow.failures ?? 1,
                              })
                            : t(msg("Failed"))}
                        </span>
                      </Show>
                      <Show when={workflow.headline}>
                        <span class="block">{workflow.headline}</span>
                      </Show>
                    </span>
                    {chevron()}
                  </button>
                </li>
              )}
            </For>
            <For each={data().updates ?? []}>
              {(update) => (
                <li class="m-0! p-0!">
                  <button
                    type="button"
                    class={cn(quietRow, "hover:bg-muted/50")}
                    onClick={() => surfaces.openThread(update.sessionId)}
                  >
                    <span class={quietIcon}>
                      <ConnectorLogo
                        provider={update.provider}
                        logoKey={update.provider}
                        size={20}
                      />
                    </span>
                    <span class="min-w-0 flex-1 break-words">
                      <span class="font-semibold text-foreground">
                        {update.name || t(msg("Notifications"))}
                      </span>{" "}
                      <span>
                        {update.count === 1
                          ? t(msg("1 update"))
                          : t(msg("{{count}} updates"), {
                              count: update.count,
                            })}
                      </span>
                      <AwayUpdateText sessionId={update.sessionId} />
                    </span>
                    {chevron()}
                  </button>
                </li>
              )}
            </For>
            <For each={finished().map((a) => a.id)}>
              {(id) => (
                <li class="m-0! p-0!">
                  <button
                    type="button"
                    class={cn(quietRow, "hover:bg-muted/50")}
                    {...busyControlAttrs(busy())}
                    onClick={() => void choose("open", indexOf(id))}
                  >
                    <span class={quietIcon}>
                      <CircleCheck class="size-5" aria-hidden="true" />
                    </span>
                    <span class="min-w-0 flex-1 break-words">
                      <span class="font-semibold text-foreground">
                        {data().actions[indexOf(id)]?.label ||
                          t(msg("Agent task"))}
                      </span>
                      <span class="block">{t(msg("Job completed"))}</span>
                    </span>
                    {chevron()}
                  </button>
                </li>
              )}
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
