import {
  Bot,
  Check,
  ChevronDown,
  Pause,
  Play,
  Search,
  Trash2,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  deep,
  For,
  Match,
  Switch as MatchSwitch,
  Show,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { AgentAccount, AgentStatus } from "@/api/agentAccounts"
import { msg, T, useT, Var } from "@/i18n"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  getAgentDisplayName,
  useAgentAccountsList,
  useAgentThreads,
  usePauseAgentAccount,
  useResumeAgentAccount,
  useRevokeAgentAccount,
  useSetAgentThreads,
  useUpdateAgentAccount,
} from "@/hooks/useAgentAccounts"
import { useThreadSearch } from "@/hooks/useThreads"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"

// AgentAccountsManager surfaces the user's claimed agent accounts: status,
// read-only toggle, pause/resume/revoke, and a per-agent readable-threads
// picker. It renders ABOVE the static integration docs in the Agents tab.

function formatDate(date?: Date | null): string {
  if (!date) return "—"
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(date))
}

const STATUS_VARIANT: Record<
  AgentStatus,
  "success" | "secondary" | "destructive"
> = {
  active: "success",
  paused: "secondary",
  revoked: "destructive",
}

const STATUS_LABEL: Record<AgentStatus, string> = {
  active: msg("Active"),
  paused: msg("Paused"),
  revoked: msg("Revoked"),
}

type SessionOption = { id: string; title: string }

// Exported for tests (see AgentAccountsManager.test.tsx); rendered only by
// AgentRow below.
export const ReadableThreadsPicker: Component<{
  agent: AgentAccount
  sessions?: SessionOption[]
  disabled: boolean
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const agentId = () => props.agent.id
  const threadsQuery = useAgentThreads(agentId)
  const setThreads = useSetAgentThreads()
  const [open, setOpen] = createSignal(false)
  const [filter, setFilter] = createSignal("")
  const threadOptions = useThreadSearch(filter, {
    enabled: open,
    includeEmpty: true,
  })

  const [retainedThreadIds, setRetainedThreadIds] = createStore<string[]>([])
  const [hasRetainedThreads, setHasRetainedThreads] = createSignal(false)
  let retainedScope = `${user()?.uid ?? ""}:${agentId()}`
  createEffect(
    () => ({ scope: `${user()?.uid ?? ""}:${agentId()}`, uid: user()?.uid }),
    ({ scope, uid }) => {
      if (scope !== retainedScope || !uid) {
        retainedScope = scope
        setRetainedThreadIds(reconcile([], () => undefined))
        setHasRetainedThreads(false)
      }
    }
  )
  createEffect(
    () => ({
      error: threadsQuery.error,
      data: threadsQuery.isSuccess ? deep(threadsQuery.data) : undefined,
    }),
    ({ error, data }) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setRetainedThreadIds(reconcile([], () => undefined))
        setHasRetainedThreads(false)
      } else if (data) {
        setRetainedThreadIds(reconcile(data.threadIds, () => undefined))
        setHasRetainedThreads(true)
      }
    }
  )
  const selectedIds = () => retainedThreadIds

  const selectedSet = createMemo(() => new Set(selectedIds()))

  // This picker's bounded, server-searched lane is independent of Recents.
  // Threads granted earlier but missing from the loaded pages stay visible;
  // fall back to the raw thread id as the label.
  const allOptions = createMemo<SessionOption[]>(() => {
    const sessions = [
      ...new Map(
        [...(props.sessions ?? []), ...threadOptions.sessions()].map(
          (session) => [session.id, session]
        )
      ).values(),
    ]
    const listed = new Set(sessions.map((s) => s.id))
    const extras = selectedIds()
      .filter((id) => !listed.has(id))
      .map((id) => ({ id, title: id }))
    return [...extras, ...sessions]
  })

  const filteredSessions = createMemo(() => {
    const term = filter().trim().toLowerCase()
    if (!term) return allOptions()
    return allOptions().filter((s) =>
      (s.title || t(msg("Untitled thread"))).toLowerCase().includes(term)
    )
  })

  const toggleThread = (threadId: string) => {
    // Never build a payload from a pending or errored (empty) selection — the
    // mutation is replace-all, so it would silently replace the agent's real
    // allow-list server-side (e.g. picking C while [A, B] is still loading
    // would grant only [C]). Requires query SUCCESS, defense in depth on top
    // of the pending/error UI below not rendering the options.
    if (!threadsQuery.isSuccess) return
    const next = new Set(selectedSet())
    if (next.has(threadId)) {
      next.delete(threadId)
    } else {
      next.add(threadId)
    }
    setThreads.mutate({ id: props.agent.id, threadIds: Array.from(next) })
  }

  const clearAll = () => {
    if (!threadsQuery.isSuccess) return
    if (selectedIds().length === 0) return
    setThreads.mutate({ id: props.agent.id, threadIds: [] })
  }

  // Label is driven by the live allow-list (the threads query), not the agent's
  // readScope field: selecting threads updates the grants immediately, while the
  // agents-list readScope can lag a refetch. Empty allow-list = reads every
  // thread; otherwise restricted to the N selected. (The backend keeps read_scope
  // in lockstep with this list.)
  const summary = createMemo(() => {
    if (threadsQuery.isError) return t(msg("Unavailable"))
    if (threadsQuery.isPending) return t(msg("Loading..."))
    const count = selectedIds().length
    if (count === 0) return t(msg("All threads"))
    return count === 1
      ? t(msg("1 thread"))
      : t(msg("{{count}} threads"), { count })
  })

  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger
        as={Button}
        variant="outline"
        size="sm"
        class="h-8 justify-between gap-2"
        disabled={props.disabled}
        aria-label={t(msg("Readable threads for {{name}}"), {
          name: getAgentDisplayName(props.agent),
        })}
      >
        <span class="truncate">{summary()}</span>
        <ChevronDown class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent class="w-80 p-0">
          <div class="border-b p-2">
            <div class="flex items-center justify-between gap-2 px-1 pb-2">
              <span class="text-xs font-medium text-muted-foreground">
                <T>Readable threads</T>
              </span>
              <Show when={selectedIds().length > 0}>
                <button
                  type="button"
                  class="text-xs text-muted-foreground underline-offset-2 hover:text-foreground underline hover:decoration-2"
                  onClick={clearAll}
                >
                  <T>Clear all</T>
                </button>
              </Show>
            </div>
            <div class="relative">
              <Search class="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={filter()}
                onInput={(e) => setFilter(e.currentTarget.value)}
                placeholder={t(msg("Search threads"))}
                aria-label={t(msg("Search threads"))}
                class="h-8 pl-7"
              />
            </div>
          </div>
          {/* Options are only clickable once the allow-list query SUCCEEDS —
              a selection derived from a pending/errored query reads as [],
              and the mutation is replace-all. */}
          <MatchSwitch
            fallback={
              <div
                role="listbox"
                aria-multiselectable="true"
                aria-label={t(msg("Readable threads"))}
                class="max-h-64 overflow-y-auto p-1"
              >
                <Show
                  when={filteredSessions().length > 0}
                  fallback={
                    <Show when={!threadOptions.isError()}>
                      <p class="px-2 py-6 text-center text-xs text-muted-foreground">
                        <Show
                          when={!threadOptions.isFetching()}
                          fallback={<T>Loading threads...</T>}
                        >
                          <T>No threads found.</T>
                        </Show>
                      </p>
                    </Show>
                  }
                >
                  <For each={filteredSessions()}>
                    {(session) => {
                      const checked = () => selectedSet().has(session.id)
                      return (
                        <button
                          type="button"
                          role="option"
                          aria-selected={checked() ? "true" : "false"}
                          disabled={!threadsQuery.isSuccess}
                          class="flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                          onClick={() => toggleThread(session.id)}
                        >
                          <span class="truncate">
                            {session.title || t(msg("Untitled thread"))}
                          </span>
                          <Show when={checked()}>
                            <Check class="h-4 w-4 shrink-0 text-primary" />
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                </Show>
                <Show when={threadOptions.isError()}>
                  <p class="px-2 pt-2 text-xs text-muted-foreground">
                    <T>Couldn&apos;t load threads.</T>
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => threadOptions.refetch()}
                  >
                    <T>Retry thread search</T>
                  </Button>
                </Show>
                <Show when={threadOptions.hasNextPage()}>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={threadOptions.isFetching()}
                    onClick={() => threadOptions.fetchNextPage()}
                  >
                    <T>Load more threads</T>
                  </Button>
                </Show>
              </div>
            }
          >
            <Match when={threadsQuery.isError && !hasRetainedThreads()}>
              <div class="flex flex-col items-center gap-2 px-2 py-6 text-center">
                <p class="text-xs text-muted-foreground">
                  <T>Couldn&apos;t load this agent&apos;s thread grants.</T>
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  class="h-7"
                  onClick={() => threadsQuery.refetch()}
                >
                  <T>Retry</T>
                </Button>
              </div>
            </Match>
            <Match when={threadsQuery.isPending && !hasRetainedThreads()}>
              <div
                aria-label={t(msg("Loading thread grants"))}
                class="space-y-1 p-2"
              >
                <Skeleton class="h-8 w-full" />
                <Skeleton class="h-8 w-full" />
                <Skeleton class="h-8 w-full" />
              </div>
            </Match>
          </MatchSwitch>
          <div class="border-t px-3 py-2 text-[11px] leading-4 text-muted-foreground">
            <T>
              Selecting threads restricts this agent to reading only those.
              Clear all to allow reading every thread.
            </T>
          </div>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

const AgentRow: Component<{
  agent: AgentAccount
}> = (props) => {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  const pauseMutation = usePauseAgentAccount()
  const resumeMutation = useResumeAgentAccount()
  const revokeMutation = useRevokeAgentAccount()
  const updateMutation = useUpdateAgentAccount()

  const isRevoked = () => props.agent.status === "revoked"
  const isPaused = () => props.agent.status === "paused"
  const name = () => getAgentDisplayName(props.agent)

  const handleReadonlyChange = (next: boolean) => {
    updateMutation.mutate({
      id: props.agent.id,
      input: { readonly: next },
    })
  }

  const handlePauseResume = () => {
    if (isPaused()) {
      resumeMutation.mutate(props.agent.id)
    } else {
      pauseMutation.mutate(props.agent.id)
    }
  }

  const handleRevoke = () => {
    showConfirmationDialog({
      title: t(msg("Revoke agent")),
      content: t(
        msg(
          'Are you sure you want to revoke "{{name}}"? Its credential will be disabled immediately and it will lose access to your Ditto memories. This cannot be undone.'
        ),
        { name: name() }
      ),
      confirmLabel: t(msg("Revoke")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => revokeMutation.mutate(props.agent.id),
    })
  }

  return (
    <div class="rounded-lg border bg-background/70 p-4">
      <div class="flex items-start justify-between gap-3">
        <div class="flex min-w-0 items-start gap-3">
          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-background">
            <Bot class="h-4.5 w-4.5 text-muted-foreground" />
          </span>
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="truncate text-sm font-semibold text-foreground">
                {name()}
              </span>
              <Badge variant={STATUS_VARIANT[props.agent.status]}>
                {t(STATUS_LABEL[props.agent.status])}
              </Badge>
              <Show when={props.agent.readonly}>
                <Badge variant="outline">
                  <T>Read-only</T>
                </Badge>
              </Show>
            </div>
            <p class="mt-1 text-xs text-muted-foreground">
              <T>
                Claimed <Var>{formatDate(props.agent.claimedAt)}</Var> · Last
                used <Var>{formatDate(props.agent.lastUsedAt)}</Var>
              </T>
            </p>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            class="h-8 gap-1.5"
            onClick={handlePauseResume}
            disabled={
              isRevoked() || pauseMutation.isPending || resumeMutation.isPending
            }
            aria-label={
              isPaused()
                ? t(msg("Resume {{name}}"), { name: name() })
                : t(msg("Pause {{name}}"), { name: name() })
            }
          >
            <Show
              when={isPaused()}
              fallback={
                <>
                  <Pause class="h-3.5 w-3.5" />
                  <span class="hidden sm:inline">
                    <T>Pause</T>
                  </span>
                </>
              }
            >
              <Play class="h-3.5 w-3.5" />
              <span class="hidden sm:inline">
                <T>Resume</T>
              </span>
            </Show>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            class="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
            onClick={handleRevoke}
            disabled={isRevoked() || revokeMutation.isPending}
            aria-label={`Revoke ${name()}`}
          >
            <Trash2 class="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Show when={!isRevoked()}>
        <div class="mt-4 flex flex-col gap-3 border-t pt-3 sm:flex-row sm:items-center sm:justify-between">
          <label class="flex items-center gap-2 text-sm">
            <Switch
              checked={props.agent.readonly}
              onChange={handleReadonlyChange}
              disabled={updateMutation.isPending}
              aria-label={`Read-only mode for ${name()}`}
            />
            <span class="text-foreground">Read-only</span>
            <span class="text-xs text-muted-foreground">
              Block all writes to memory
            </span>
          </label>
          <div class="flex items-center gap-2">
            <span class="text-xs text-muted-foreground">Readable threads</span>
            <ReadableThreadsPicker
              agent={props.agent}
              disabled={updateMutation.isPending}
            />
          </div>
        </div>
      </Show>
    </div>
  )
}

const AgentAccountsManager: Component = () => {
  const { user } = useAuth()
  const agentsQuery = useAgentAccountsList()

  const [agents, setAgents] = createStore<AgentAccount[]>([])
  let retainedUserID = user()?.uid
  createEffect(
    () => user()?.uid,
    (userID) => {
      if (retainedUserID !== userID || !userID) {
        retainedUserID = userID
        setAgents(reconcile([], (item) => item.id))
      }
    }
  )
  createEffect(
    () => ({
      error: agentsQuery.error,
      data: agentsQuery.isSuccess ? deep(agentsQuery.data) : undefined,
    }),
    ({ error, data }) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
        setAgents(reconcile([], (item) => item.id))
      else if (data) setAgents(reconcile(data.agents, (item) => item.id))
    }
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle>Your agents</CardTitle>
        <CardDescription>
          Manage agent accounts that can read and write your Ditto memory. Pause
          to suspend access, revoke to disable permanently, or restrict which
          threads each agent can read.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <MatchSwitch
          fallback={
            <div class="space-y-3">
              <For each={agents}>{(agent) => <AgentRow agent={agent} />}</For>
            </div>
          }
        >
          {/* Gate the error branch on "nothing to show" so a failed
              background refetch doesn't blow away an already-rendered list. */}
          <Match when={agentsQuery.isError && agents.length === 0}>
            <ErrorState
              title="Couldn't load agents"
              message="Something went wrong fetching your agents. Check your connection and try again."
              onRetry={() => agentsQuery.refetch()}
            />
          </Match>
          <Match when={agentsQuery.isPending && agents.length === 0}>
            <div class="space-y-3">
              <Skeleton class="h-24 w-full" />
              <Skeleton class="h-24 w-full" />
            </div>
          </Match>
          <Match when={agents.length === 0}>
            <div class="rounded-lg border border-dashed p-6 text-center">
              <Bot class="mx-auto h-6 w-6 text-muted-foreground" />
              <p class="mt-2 text-sm font-medium text-foreground">
                No agents yet
              </p>
              <p class="mt-1 text-xs text-muted-foreground">
                Connect an agent below to give it access to your memory.
              </p>
            </div>
          </Match>
        </MatchSwitch>
      </CardContent>
    </Card>
  )
}

export default AgentAccountsManager
