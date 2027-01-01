import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  snapshot,
} from "solid-js"
import type { FriendUser } from "@/api/friends"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useUserSearch } from "@/hooks/useFriends"
import type { RemoteSessionController } from "@/hooks/useRemoteSession"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { peopleSearchLimitLine } from "@/lib/errors/limitRefusal"
import { toast } from "@/lib/toast"
import { untrackedQueryData } from "@/lib/untrackedQueryData"

/**
 * The search gives no uid, or a temporary "ref:" one, for somebody the person
 * doesn't know. Access is only for people in the same organization.
 */
const hasAccountId = (person: FriendUser) =>
  person.uid !== "" && !person.uid.startsWith("ref:")

export default function RemoteSessionAccessDialog(props: {
  remote: RemoteSessionController
  sessionTitle: string
}) {
  const t = useT()
  const [term, setTerm] = createSignal("")
  const [selected, setSelected] = createSignal<FriendUser | null>(null)
  let scopeGeneration: number | undefined
  // A different account, graph or session never inherits a pending recipient.
  createEffect(
    () => props.remote.scope()?.generation,
    (generation) => {
      if (generation === scopeGeneration) return
      scopeGeneration = generation
      setTerm("")
      setSelected(null)
    }
  )
  const canManage = () =>
    props.remote.control()?.capabilities.canManageAccess === true
  const open = () => props.remote.accessOpen() && canManage()
  const search = useUserSearch(() => (open() ? term() : ""))
  const results = createMemo(() => {
    // Read the term with the cache projection so equal timestamps cannot
    // publish the previous search's results after changing the input.
    term()
    return (untrackedQueryData(search) ?? []).filter(
      (person) =>
        hasAccountId(person) && person.uid !== props.remote.scope()?.user.uid
    )
  })
  const granted = (uid: string) =>
    props.remote.grants().some((g) => g.granteeUid === uid)
  const grant = async () => {
    const person = selected()
    const scope = props.remote.scope()
    if (
      !person ||
      !scope ||
      props.remote.pending() ||
      props.remote.grantsQuery.isPending ||
      props.remote.grantsQuery.isError ||
      !canManage() ||
      granted(person.uid)
    )
      return
    try {
      await props.remote.grant(person.uid)
      if (!props.remote.isCurrent(scope)) return
      setSelected(null)
      setTerm("")
      toast.success(t(msg("Session access granted")))
    } catch (error) {
      if (props.remote.isCurrent(scope))
        notifyError(error, t, {
          operation: t(msg("Could not grant session access")),
        })
    }
  }
  const revoke = async (uid: string) => {
    const scope = props.remote.scope()
    if (!scope || props.remote.pending() || !canManage()) return
    try {
      await props.remote.revoke(uid)
      if (props.remote.isCurrent(scope))
        toast.success(t(msg("Session access revoked")))
    } catch (error) {
      if (props.remote.isCurrent(scope))
        notifyError(error, t, {
          operation: t(msg("Could not revoke session access")),
        })
    }
  }
  const name = (person: FriendUser) =>
    [person.firstName, person.lastName].filter(Boolean).join(" ") ||
    person.username ||
    person.uid
  return (
    <Dialog open={open()} onOpenChange={props.remote.setAccessOpen}>
      <DialogContent data-testid="remote-session-access-dialog">
        <DialogHeader>
          <DialogTitle>
            <T>Trusted terminal remote control</T>
          </DialogTitle>
          <DialogDescription>
            {t(msg("Session: {{name}}"), { name: props.sessionTitle })}{" "}
            <T>
              Access applies only to this session. Input may interact with
              native permission dialogs.
            </T>
          </DialogDescription>
        </DialogHeader>
        <section aria-label={t(msg("People with access"))} class="space-y-2">
          <h3 class="text-sm font-medium">
            <T>People with access</T>
          </h3>
          <Show
            when={!props.remote.grantsQuery.isPending}
            fallback={
              <p role="status">
                <T>Loading access…</T>
              </p>
            }
          >
            <Show
              when={!props.remote.grantsQuery.isError}
              fallback={
                <p role="status">
                  <T>Session access could not be loaded.</T>{" "}
                  <button
                    type="button"
                    class="min-h-11 underline"
                    onClick={() => void props.remote.grantsQuery.refetch()}
                  >
                    <T>Retry</T>
                  </button>
                </p>
              }
            >
              <Show
                when={props.remote.grants().length}
                fallback={
                  <p class="text-sm text-muted-foreground">
                    <T>No one else has access.</T>
                  </p>
                }
              >
                <ul class="space-y-2">
                  <For
                    each={props.remote.grants()}
                    keyed={(entry) => entry.granteeUid}
                  >
                    {(person) => (
                      <li class="flex min-h-11 items-center justify-between gap-3">
                        <span class="min-w-0 break-words text-sm">
                          {person().displayName || person().username}
                          <Show when={person().username}>
                            <span class="block text-xs text-muted-foreground">
                              @{person().username}
                            </span>
                          </Show>
                        </span>
                        <Button
                          variant="outline"
                          disabled={props.remote.pending()}
                          onClick={() => void revoke(person().granteeUid)}
                          aria-label={t(msg("Revoke access for {{name}}"), {
                            name: person().username || person().displayName,
                          })}
                        >
                          <T>Revoke</T>
                        </Button>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Show>
          </Show>
        </section>
        <section class="space-y-2">
          <label
            for="remote-session-person-search"
            class="block text-sm font-medium"
          >
            <T>Add a person</T>
          </label>
          <Input
            id="remote-session-person-search"
            value={term()}
            placeholder={t(msg("Search by username, name or exact email"))}
            onInput={(event) => {
              setTerm(event.currentTarget.value)
              setSelected(null)
            }}
          />
          <Show when={term().trim().length >= 2}>
            <Show
              when={!search.isPending}
              fallback={
                <p role="status">
                  <T>Searching…</T>
                </p>
              }
            >
              <Show
                when={!search.isError}
                fallback={
                  <p role="status">
                    {peopleSearchLimitLine(search.error, t) ??
                      t(msg("People could not be searched. Try again."))}
                  </p>
                }
              >
                <fieldset class="max-h-48 space-y-1 overflow-y-auto">
                  <legend class="sr-only">
                    <T>Search results</T>
                  </legend>
                  <For each={results()} keyed={(person) => person.uid}>
                    {(person) => (
                      <label class="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-left has-checked:border-primary">
                        <input
                          type="radio"
                          name="remote-session-recipient"
                          value={person().uid}
                          checked={selected()?.uid === person().uid}
                          disabled={
                            granted(person().uid) || props.remote.pending()
                          }
                          onChange={() => {
                            setSelected(snapshot(person()))
                          }}
                        />
                        <span>
                          <span class="block break-words text-sm">
                            {name(person())}
                          </span>
                          <Show when={person().username}>
                            <span class="block text-xs text-muted-foreground">
                              @{person().username}
                            </span>
                          </Show>
                        </span>
                      </label>
                    )}
                  </For>
                </fieldset>
                <Show when={!results().length}>
                  <p class="text-sm text-muted-foreground">
                    <T>No people found.</T>
                  </p>
                </Show>
              </Show>
            </Show>
          </Show>
        </section>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              props.remote.setAccessOpen(false)
            }}
          >
            <T>Done</T>
          </Button>
          <Button
            disabled={
              !selected() ||
              props.remote.pending() ||
              props.remote.grantsQuery.isPending ||
              granted(selected()!.uid) ||
              props.remote.grantsQuery.isError
            }
            onClick={() => void grant()}
          >
            <T>Grant trusted control</T>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
