import { useQueryClient } from "@tanstack/solid-query"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import {
  SHARE_PAGE,
  type ShareCandidate,
  shareMemories,
  type ShareOutcome,
} from "@/api/structuredMemories"
import SurfaceSkeleton from "@/components/shell/SurfaceSkeleton"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import ErrorState from "@/components/ui/ErrorState"
import {
  STRUCTURED_MEMORIES_KEY,
  useSharePreview,
  useStructuredMemories,
} from "@/hooks/useStructuredMemories"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { notifyError } from "@/lib/errors"
import { latestQueryData } from "@/lib/queryData"
import "./ShareByRepositoryDialog.css"

/**
 * Lets a space admin give public links to the memories about only the chosen
 * repositories. The admin sees each memory first, and only the ticked ones are
 * sent.
 */
export default function ShareByRepositoryDialog(props: {
  kgId: string
  /** The repository the list was filtered by, if any. */
  initialRepo: string
  onClose: () => void
}) {
  const t = useT()
  const client = useQueryClient()
  const [repos, setRepos] = createSignal<string[]>(
    props.initialRepo ? [props.initialRepo] : []
  )
  const [offset, setOffset] = createSignal(0)
  // What the person ticked or unticked. The rest follow the default.
  const [choices, setChoices] = createSignal<Record<string, boolean>>({})
  // What sharing did, which is newer than the preview.
  const [outcomes, setOutcomes] = createSignal<Record<string, ShareOutcome>>({})
  const [sharing, setSharing] = createSignal(false)

  const all = useStructuredMemories(
    () => props.kgId,
    () => ({})
  )
  const names = createMemo(() => {
    const found = (latestQueryData(all)?.repos ?? []).map((repo) => repo.name)
    return [...new Set([...found, ...repos()])].sort()
  })
  const query = useSharePreview(() => props.kgId, repos, offset)
  // A list for other repositories must never be the one approved.
  const preview = () =>
    query.isPlaceholderData ? undefined : latestQueryData(query)
  const outcome = (memory: ShareCandidate) => outcomes()[memory.id] ?? memory
  // Files are not fully scanned, so a memory with files is ticked by hand.
  const chosen = (memory: ShareCandidate) =>
    outcome(memory).status === "ready" &&
    (choices()[memory.id] ?? memory.files === 0)
  const approved = createMemo(() => (preview()?.memories ?? []).filter(chosen))

  // Only what is on screen can be approved, so ticks do not outlive their page.
  const goTo = (next: number) => {
    setOffset(next)
    setChoices({})
  }
  const toggleRepo = (name: string) => {
    if (sharing()) return
    goTo(0)
    setOutcomes({})
    setRepos((current) =>
      current.includes(name)
        ? current.filter((repo) => repo !== name)
        : [...current, name].sort()
    )
  }
  const share = async () => {
    const ids = approved().map((memory) => memory.id)
    if (sharing() || !ids.length) return
    setSharing(true)
    try {
      const { results } = await shareMemories(props.kgId, repos(), ids)
      setOutcomes((current) => ({
        ...current,
        ...Object.fromEntries(results.map((result) => [result.id, result])),
      }))
      track("memories", { action: "share_by_repository" })
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't share the memories")),
      })
    } finally {
      setSharing(false)
      // Some may be shared even when the answer was lost.
      void client.invalidateQueries({
        queryKey: [STRUCTURED_MEMORIES_KEY, "share"],
      })
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !sharing()) props.onClose()
      }}
    >
      <DialogContent class="share-repos">
        <DialogHeader>
          <DialogTitle>{t(msg("Share by repository"))}</DialogTitle>
          <DialogDescription>
            {t(
              msg(
                "Choose repositories to see the memories tagged with those and no others. Nothing is shared until you approve it."
              )
            )}
          </DialogDescription>
        </DialogHeader>
        <div
          class="share-repos__repos"
          role="group"
          aria-label={t(msg("Repositories"))}
        >
          <For each={names()}>
            {(name) => (
              <button
                type="button"
                aria-pressed={repos().includes(name) ? "true" : "false"}
                disabled={sharing()}
                onClick={() => toggleRepo(name)}
              >
                {name}
              </button>
            )}
          </For>
        </div>
        <Show when={repos().length > 0}>
          <div class="share-repos__results">
            <Switch fallback={<SurfaceSkeleton />}>
              <Match when={query.isError && !preview()}>
                <ErrorState
                  title={t(msg("Couldn't check what can be shared"))}
                  message={t(msg("Check your connection and try again."))}
                  onRetry={() => void query.refetch()}
                />
              </Match>
              <Match when={preview()?.memories.length === 0}>
                <p class="share-repos__note">
                  {t(msg("No memories are about only these repositories."))}
                </p>
              </Match>
              <Match when={preview()}>
                <ul>
                  <For each={preview()?.memories} keyed={(memory) => memory.id}>
                    {(memory) => (
                      <ShareRow
                        memory={memory()}
                        outcome={outcome(memory())}
                        checked={chosen(memory())}
                        disabled={sharing()}
                        onCheck={(checked) =>
                          setChoices((current) => ({
                            ...current,
                            [memory().id]: checked,
                          }))
                        }
                      />
                    )}
                  </For>
                </ul>
              </Match>
            </Switch>
          </div>
          <Show when={(preview()?.total ?? 0) > SHARE_PAGE}>
            <div class="share-repos__pages">
              <Button
                variant="ghost"
                disabled={sharing() || offset() === 0}
                onClick={() => goTo(offset() - SHARE_PAGE)}
              >
                {t(msg("Previous"))}
              </Button>
              <span>
                {t(msg("{{from}} to {{to}} of {{total}}"), {
                  from: offset() + 1,
                  to: offset() + (preview()?.memories.length ?? 0),
                  total: preview()?.total ?? 0,
                })}
              </span>
              <Button
                variant="ghost"
                disabled={
                  sharing() || offset() + SHARE_PAGE >= (preview()?.total ?? 0)
                }
                onClick={() => goTo(offset() + SHARE_PAGE)}
              >
                {t(msg("Next"))}
              </Button>
            </div>
            <p class="share-repos__note">
              {t(
                msg(
                  "Each page is shared on its own. Changing pages clears your ticks."
                )
              )}
            </p>
          </Show>
          <Show when={preview()?.partial}>
            <p class="share-repos__note">
              {t(
                msg(
                  "This space has more labeled memories than can be checked at once, so some may be missing."
                )
              )}
            </p>
          </Show>
          <Show when={approved().length > 0}>
            <p class="share-repos__note">
              {t(
                msg(
                  "Anyone on the internet can read a shared memory. You can turn its link off from the memory."
                )
              )}{" "}
              <Show when={preview()?.notice}>
                {t(
                  msg(
                    "This space is encrypted. Sharing keeps a readable copy of the memory and its files outside encryption until its link is turned off."
                  )
                )}
              </Show>
            </p>
          </Show>
        </Show>
        <DialogFooter>
          <Button
            variant="ghost"
            disabled={sharing()}
            onClick={() => props.onClose()}
          >
            {t(msg("Close"))}
          </Button>
          <Button
            disabled={sharing() || approved().length === 0}
            onClick={() => void share()}
          >
            {t(msg("Share publicly ({{count}})"), { count: approved().length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ShareRow(props: {
  memory: ShareCandidate
  outcome: ShareOutcome
  checked: boolean
  disabled: boolean
  onCheck: (checked: boolean) => void
}) {
  const t = useT()
  const reasons = () =>
    props.outcome.reasons.length ? `(${props.outcome.reasons.join("; ")})` : ""
  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={props.checked}
          disabled={props.disabled || props.outcome.status !== "ready"}
          onChange={(event) => props.onCheck(event.currentTarget.checked)}
        />
        <span class="share-repos__text">
          <strong>{props.memory.title}</strong>
          <span>{props.memory.preview}</span>
        </span>
      </label>
      <Switch>
        <Match when={props.outcome.status === "shared"}>
          <p>
            <Show when={props.outcome.url} fallback={t(msg("Public"))}>
              {(url) => (
                <a href={url()} target="_blank" rel="noopener noreferrer">
                  {t(msg("Open public link"))}
                </a>
              )}
            </Show>
          </p>
        </Match>
        <Match when={props.outcome.status === "blocked"}>
          <p>
            {t(msg("Not shared, because it may contain a secret."))} {reasons()}
          </p>
        </Match>
        <Match when={props.outcome.status === "unavailable"}>
          <p>
            {t(msg("Can't be shared."))} {reasons()}
          </p>
        </Match>
        <Match when={props.memory.files > 0}>
          <p>
            {t(
              msg(
                "Attached files: {{count}}. Look at them first, because images and other non-text files aren't checked for secrets."
              ),
              { count: props.memory.files }
            )}
          </p>
        </Match>
      </Switch>
    </li>
  )
}
