import { Loader2, Search, Send, UserRound } from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  type AgentTransfer,
  type ChatAgent,
  chatAgentDisplayName,
} from "@/api/chatAgents"
import { type FriendUser, searchUsers } from "@/api/friends"
import { accountDetail, accountLabel } from "@/components/AccountIdentity"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPinnedActions,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAuth } from "@/hooks/useAuth"
import {
  useAgentTransfer,
  useCancelAgentTransfer,
  useCreateAgentTransfer,
} from "@/hooks/useChatAgents"
import { msg, T, useT, Var } from "@/i18n"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { peopleSearchLimitLine } from "@/lib/errors/limitRefusal"
import { queryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"
import { isComposingKey } from "@/lib/isComposingKey"

// A failed request can re-enable either action before keyup.
function preventRepeatSubmit(event: KeyboardEvent) {
  if (event.key !== "Enter" || !event.repeat) return
  if (!isComposingKey(event)) event.preventDefault()
}

/** A chosen recipient: a handle from search, or one of the user's own accounts. */
interface Recipient {
  /** What the backend receives: "@handle" or "uid:<uid>". */
  target: string
  label: string
}

const SEARCH_MIN_CHARS = 2
const SEARCH_DEBOUNCE_MS = 250

/**
 * "Transfer to another account…": offers an agent to another user, picked by
 * handle search or from the accounts signed in to this app's account
 * switcher. Nothing changes until they accept in their Ditto account; while the
 * offer is pending the dialog shows it with a Cancel button.
 */
export const TransferAgentDialog: Component<{
  agent: ChatAgent
  displayName?: string
  /** The agent's current graph ("" = personal main). */
  currentKgID: string
  open: boolean
  onOpenChange: (open: boolean) => void
}> = (props) => {
  const t = useT()
  const kg = () => props.currentKgID || undefined
  const pendingQuery = useAgentTransfer(() => props.agent.id, kg)
  const create = useCreateAgentTransfer()
  const cancel = useCancelAgentTransfer()
  const auth = useAuth()
  const failure = createDialogFailure(() => props.open && props.agent.id)
  const [query, setQuery] = createSignal("")
  const [results, setResults] = createSignal<FriendUser[]>([])
  const [searching, setSearching] = createSignal(false)
  /** Why the search shows nobody. */
  const [searchNotice, setSearchNotice] = createSignal<string>()
  const [recipient, setRecipient] = createSignal<Recipient | null>(null)

  // Handle search, debounced; an "@" prefix is stripped so users can paste a
  // handle as written. Emails are deliberately not searched.
  createEffect(
    () => ({ text: query().trim(), chosen: recipient() }),
    ({ text, chosen }) => {
      const term = text.replace(/^@/, "")
      setSearchNotice(undefined)
      if (chosen && (chosen.label === text || `@${chosen.label}` === text)) {
        setSearching(false)
        return
      }
      if (term.length < SEARCH_MIN_CHARS || term.includes("@")) {
        setResults([])
        setSearching(false)
        return
      }
      setResults([])
      setSearching(true)
      let cancelled = false
      const timer = setTimeout(async () => {
        try {
          const users = await searchUsers(term)
          if (cancelled) return
          const found = users.filter((u) => u.username)
          setResults(found)
          if (found.length === 0) {
            setSearchNotice(
              t(
                msg(
                  "No one found. Check the handle, or send to it if you know it's right."
                )
              )
            )
          }
        } catch (error) {
          if (!cancelled) {
            setResults([])
            setSearchNotice(
              peopleSearchLimitLine(error, t) ??
                t(
                  msg(
                    "Couldn't search for people. You can still enter a full handle and send."
                  )
                )
            )
          }
        } finally {
          if (!cancelled) setSearching(false)
        }
      }, SEARCH_DEBOUNCE_MS)
      return () => {
        cancelled = true
        clearTimeout(timer)
      }
    }
  )

  const pickHandle = (user: FriendUser) => {
    if (create.isPending) return
    failure.clear()
    const handle = user.username ?? ""
    setRecipient({ target: `@${handle}`, label: handle })
    setQuery(`@${handle}`)
    setResults([])
  }
  // The user's other signed-in accounts (account switcher), minus the current one.
  const otherAccounts = createMemo(() =>
    auth.accountSessions().filter((account) => account.uid !== auth.user()?.uid)
  )
  const pickAccount = (uid: string, label: string) => {
    if (create.isPending) return
    failure.clear()
    setRecipient({ target: `uid:${uid}`, label })
    setQuery(label)
    setResults([])
  }
  // Typing a full handle without picking from the list still works.
  const effectiveTarget = (): string => {
    const chosen = recipient()
    if (
      chosen &&
      (query().trim() === chosen.label || query().trim() === `@${chosen.label}`)
    ) {
      return chosen.target
    }
    const typed = query().trim().replace(/^@/, "")
    return typed && !typed.includes("@") ? `@${typed}` : ""
  }

  const agentName = () =>
    props.displayName ||
    chatAgentDisplayName(props.agent, t(msg("Ditto")), t(msg("Untitled agent")))
  const pending = createMemo<AgentTransfer | null>(
    () => queryData(pendingQuery) ?? null
  )

  // A cached empty result is not authoritative during a refetch.
  const ready = () => pendingQuery.isSuccess && !pendingQuery.isFetching
  const send = () => {
    const value = effectiveTarget()
    if (!ready() || pending() || !value || create.isPending) return
    const failed = failure.begin()
    create
      .mutate({ agentId: props.agent.id, input: { target: value }, kg: kg() })
      .then((transfer) => {
        setQuery("")
        setRecipient(null)
        failed.done(
          t(msg("Transfer sent to @{{username}}"), {
            username: transfer.targetUsername || t(msg("the account")),
          })
        )
      })
      .catch((error) => {
        failed(error, { operation: t(msg("Failed to send transfer")) })
      })
  }
  const cancelPending = () => {
    if (!ready() || !pending() || cancel.isPending) return
    const failed = failure.begin()
    cancel
      .mutate({ agentId: props.agent.id, kg: kg() })
      .then(() => failed.done(t(msg("Transfer cancelled"))))
      .catch((error) => {
        failed(error, { operation: t(msg("Failed to cancel transfer")) })
      })
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>
              Transfer <Var>{agentName()}</Var> to another account
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>
              The recipient approves the transfer in their Ditto account;
              nothing changes until they do. On approval the agent, its threads,
              memories, sessions and connections move into their personal Space
              and you lose access to it.
            </T>
          </DialogDescription>
        </DialogHeader>

        <Switch
          fallback={
            <div class="space-y-3">
              <div class="space-y-2">
                <Label for={`transfer-agent-${props.agent.id}`}>
                  <T>Recipient</T>
                </Label>
                <div class="relative">
                  <Search class="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id={`transfer-agent-${props.agent.id}`}
                    class="pl-8"
                    autocomplete="off"
                    placeholder={t(msg("Search by @handle"))}
                    value={query()}
                    readonly={create.isPending}
                    onInput={(e) => {
                      if (create.isPending) return
                      failure.clear()
                      setQuery(e.currentTarget.value)
                      setRecipient(null)
                    }}
                    onKeyDown={(e) => {
                      if (isComposingKey(e)) return
                      if (e.key === "Enter") {
                        e.preventDefault()
                        if (e.repeat || searching()) return
                        const first = results()[0]
                        if (first && !recipient()) pickHandle(first)
                        else send()
                      }
                    }}
                    aria-autocomplete="list"
                    aria-expanded={results().length > 0 ? "true" : "false"}
                    aria-controls={`transfer-agent-results-${props.agent.id}`}
                  />
                  <Show when={searching()}>
                    <Loader2 class="absolute top-1/2 right-2.5 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                  </Show>
                </div>
                {/* Stays mounted so that each new message is announced. */}
                <p
                  role="status"
                  class="text-sm text-muted-foreground empty:hidden"
                >
                  {searchNotice()}
                </p>
                <Show when={results().length > 0}>
                  <ul
                    id={`transfer-agent-results-${props.agent.id}`}
                    role="listbox"
                    class="max-h-48 overflow-y-auto rounded-md border border-border bg-popover p-1 text-sm shadow-sm"
                  >
                    <For each={results()}>
                      {(user) => (
                        <li role="option" aria-selected={false}>
                          <button
                            type="button"
                            class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                            {...busyControlAttrs(create.isPending)}
                            onClick={() => pickHandle(user)}
                          >
                            <UserRound class="h-4 w-4 shrink-0 text-muted-foreground" />
                            <span class="flex min-w-0 flex-wrap items-center gap-x-2">
                              <span class="min-w-0 font-medium [overflow-wrap:anywhere]">
                                @{user.username}
                              </span>
                              <Show
                                when={
                                  [user.firstName, user.lastName].filter(
                                    Boolean
                                  ).length > 0
                                }
                              >
                                <span class="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
                                  {[user.firstName, user.lastName]
                                    .filter(Boolean)
                                    .join(" ")}
                                </span>
                              </Show>
                            </span>
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </div>
              <Show when={otherAccounts().length > 0}>
                <div class="space-y-1.5">
                  <p class="text-xs font-medium text-muted-foreground">
                    <T>Your other accounts</T>
                  </p>
                  <div class="flex flex-wrap gap-1.5">
                    <For each={otherAccounts()}>
                      {(account) => {
                        // Accounts often share a name, and the wrong one
                        // would get the agent and its memories.
                        const name = t(accountLabel(account))
                        const detail = accountDetail(account)
                        const label = detail ? `${name} (${detail})` : name
                        const active = () =>
                          recipient()?.target === `uid:${account.uid}`
                        return (
                          <button
                            type="button"
                            class={cn(
                              "inline-flex max-w-full items-center gap-1.5 rounded-2xl border px-2.5 py-1 text-left text-xs transition-colors hover:bg-accent",
                              active()
                                ? "border-primary bg-primary/10 text-foreground"
                                : "border-border text-muted-foreground"
                            )}
                            aria-pressed={active() ? "true" : "false"}
                            {...busyControlAttrs(create.isPending)}
                            onClick={() => pickAccount(account.uid, label)}
                          >
                            <UserRound class="h-3.5 w-3.5 shrink-0" />
                            <span class="min-w-0 [overflow-wrap:anywhere]">
                              {label}
                            </span>
                          </button>
                        )
                      }}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          }
        >
          <Match when={pendingQuery.isError && !pendingQuery.isFetching}>
            <p role="alert" class="text-sm">
              <T>Couldn't load this request.</T>
            </p>
            <Button
              class="justify-self-start"
              variant="outline"
              onKeyDown={preventRepeatSubmit}
              onClick={() => void pendingQuery.refetch()}
            >
              <T>Retry</T>
            </Button>
          </Match>
          <Match when={!ready()}>
            <p role="status" class="text-sm text-muted-foreground">
              <T>Loading…</T>
            </p>
          </Match>
          <Match when={pending()}>
            {(transfer) => (
              <div role="status" class="feedback-callout space-y-1">
                <p class="font-medium [overflow-wrap:anywhere]">
                  <T>
                    Waiting for @
                    <Var>
                      {transfer().targetUsername || t(msg("the recipient"))}
                    </Var>{" "}
                    to accept
                  </T>
                </p>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Expires{" "}
                    <Var>
                      {new Date(transfer().expiresAt).toLocaleDateString()}
                    </Var>
                  </T>
                </p>
              </div>
            )}
          </Match>
        </Switch>

        <DialogPinnedActions>
          <DialogFailure failure={failure.current()} />
          <DialogFooter class="gap-2">
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              <T>Close</T>
            </Button>
            <Show when={ready() && !pending()}>
              <Button
                disabled={!effectiveTarget() || create.isPending}
                onKeyDown={preventRepeatSubmit}
                onClick={send}
              >
                <Send class="h-4 w-4" />
                <Show when={create.isPending} fallback={<T>Send transfer</T>}>
                  <T>Sending…</T>
                </Show>
              </Button>
            </Show>
            <Show when={ready() && pending()}>
              <Button
                variant="outline"
                disabled={cancel.isPending}
                onKeyDown={preventRepeatSubmit}
                onClick={cancelPending}
              >
                <Show when={cancel.isPending} fallback={<T>Cancel transfer</T>}>
                  <T>Cancelling…</T>
                </Show>
              </Button>
            </Show>
          </DialogFooter>
        </DialogPinnedActions>
      </DialogContent>
    </Dialog>
  )
}

export default TransferAgentDialog
