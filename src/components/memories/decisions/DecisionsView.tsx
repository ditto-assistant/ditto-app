import { useQueryClient } from "@tanstack/solid-query"
import { Globe, Pencil } from "lucide-solid"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import {
  MEMORY_KINDS,
  type MemoryKind,
  type MemoryLabelsPatch,
  type StructuredMemory,
  updateMemoryLabels,
} from "@/api/structuredMemories"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { ThemedSelect } from "@/components/ui/themed-select"
import UnavailableSpaceState from "@/components/files/UnavailableSpaceState"
import SurfaceSkeleton from "@/components/shell/SurfaceSkeleton"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import {
  STRUCTURED_MEMORIES_KEY,
  useStructuredMemories,
} from "@/hooks/useStructuredMemories"
import { msg, type TranslateFn, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { notifyError } from "@/lib/errors"
import { latestQueryData } from "@/lib/queryData"
import ShareByRepositoryDialog from "./ShareByRepositoryDialog"
import "./DecisionsView.css"

const KIND_LABELS: Record<MemoryKind, string> = {
  decision: msg("Decision"),
  constraint: msg("Constraint"),
  standing_rule: msg("Standing rule"),
  plan: msg("Planned work"),
  outcome: msg("Outcome"),
  note: msg("General note"),
}

const ANY = ""
/** The server flags a decision to agents from this importance up. */
const IMPORTANT_FROM = 8
const IMPORTANCE_LEVELS = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]

/** "owner/name" is shown as "name": a space's repositories share an owner. */
export const repoName = (repo: string) => repo.slice(repo.indexOf("/") + 1)

/** "Ada", "Ada with Claude Code", or just the agent for a deleted account. */
function authorLabel(t: TranslateFn, memory: StructuredMemory): string {
  const agent = memory.agent || memory.harness
  if (!memory.author.name) return agent || t(msg("Unknown"))
  if (!agent) return memory.author.name
  return t(msg("{{person}} with {{agent}}"), {
    person: memory.author.name,
    agent,
  })
}

/**
 * A space's decisions, constraints and other labeled memories, most important
 * first. Everything an agent saves without a label stays out of here.
 */
export default function DecisionsView() {
  const graph = useActiveGraphState()
  const kgId = useActiveGraphKgID()
  return (
    <Show
      when={graph().status !== "missing"}
      fallback={<UnavailableSpaceState />}
    >
      {/* Another space has other people and repositories, so its filters and
      open editor start over. */}
      <Show when={kgId()} keyed fallback={<SurfaceSkeleton />}>
        {(id) => (
          <SpaceDecisions
            kgId={id}
            canShare={!!graph().canAdminister && graph().canWrite}
          />
        )}
      </Show>
    </Show>
  )
}

function SpaceDecisions(props: { kgId: string; canShare: boolean }) {
  const t = useT()
  const [sharing, setSharing] = createSignal(false)
  const [kind, setKind] = createSignal<MemoryKind | typeof ANY>(ANY)
  const [repo, setRepo] = createSignal(ANY)
  const [author, setAuthor] = createSignal(ANY)
  // Kept for when the other filters leave this person nothing to list.
  const [authorName, setAuthorName] = createSignal("")
  const [importance, setImportance] = createSignal(ANY)
  const [editing, setEditing] = createSignal<string | null>(null)
  const query = useStructuredMemories(
    () => props.kgId,
    () => ({
      kind: kind() || undefined,
      repo: repo() || undefined,
      author: author() || undefined,
      minImportance: Number(importance()) || undefined,
    })
  )
  const list = () => latestQueryData(query)
  const filtered = () => !!(kind() || repo() || author() || importance())
  const clear = () => {
    setKind(ANY)
    setRepo(ANY)
    setAuthor(ANY)
    setImportance(ANY)
  }

  // A chosen filter stays in its menu when nothing matches it any more.
  const repoOptions = createMemo(() => {
    const names = (list()?.repos ?? []).map((entry) => entry.name)
    if (repo() && !names.includes(repo())) names.push(repo())
    return [
      { value: ANY, label: t(msg("All repositories")) },
      ...names.map((name) => ({ value: name, label: repoName(name) })),
    ]
  })
  const authorOptions = createMemo(() => {
    const people = (list()?.authors ?? []).map((person) => ({
      value: person.uid,
      label: person.name || t(msg("Unknown")),
    }))
    if (author() && !people.some((person) => person.value === author()))
      people.push({
        value: author(),
        label: authorName() || t(msg("Unknown")),
      })
    return [{ value: ANY, label: t(msg("Everyone")) }, ...people]
  })

  return (
    <div class="decisions" data-testid="decisions">
      <div class="decisions__filters">
        <div
          class="decisions__kinds"
          role="group"
          aria-label={t(msg("Filter by kind"))}
        >
          <button
            type="button"
            aria-pressed={kind() === ANY ? "true" : "false"}
            onClick={() => setKind(ANY)}
          >
            {t(msg("All"))}
          </button>
          <For each={MEMORY_KINDS}>
            {(value) => (
              <button
                type="button"
                aria-pressed={kind() === value ? "true" : "false"}
                onClick={() => {
                  setKind(value)
                  track("memories", { action: "filter_decisions" })
                }}
              >
                {t(KIND_LABELS[value])}
              </button>
            )}
          </For>
        </div>
        <div class="decisions__selects">
          <ThemedSelect
            aria-label={t(msg("Repository"))}
            value={repo()}
            options={repoOptions()}
            onChange={setRepo}
          />
          <ThemedSelect
            aria-label={t(msg("Author"))}
            value={author()}
            options={authorOptions()}
            onChange={(uid) => {
              setAuthorName(
                list()?.authors.find((person) => person.uid === uid)?.name ?? ""
              )
              setAuthor(uid)
            }}
          />
          <ThemedSelect
            aria-label={t(msg("Importance"))}
            value={importance()}
            options={[
              { value: ANY, label: t(msg("Any importance")) },
              ...IMPORTANCE_LEVELS.map((level) => ({
                value: String(level),
                label:
                  level === 10
                    ? t(msg("Importance 10"))
                    : t(msg("Importance {{level}} or more"), { level }),
              })),
            ]}
            onChange={setImportance}
          />
        </div>
      </div>
      <Show when={props.canShare && !!list()?.repos.length}>
        <div class="decisions__share">
          <Button
            variant="outline"
            onClick={() => {
              setSharing(true)
              track("memories", { action: "open_share_by_repository" })
            }}
          >
            <Globe size={16} aria-hidden="true" />
            {t(msg("Share by repository"))}
          </Button>
        </div>
      </Show>
      <Show when={sharing()}>
        <ShareByRepositoryDialog
          kgId={props.kgId}
          initialRepo={repo()}
          onClose={() => setSharing(false)}
        />
      </Show>
      <Switch fallback={<SurfaceSkeleton />}>
        <Match when={query.isError && !list()}>
          <ErrorState
            title={t(msg("Couldn't load decisions"))}
            message={t(msg("Check your connection and try again."))}
            onRetry={() => void query.refetch()}
          />
        </Match>
        <Match when={list()?.memories.length === 0}>
          <div class="decisions__empty">
            <Show
              when={filtered()}
              fallback={
                <>
                  <h2>{t(msg("No decisions yet"))}</h2>
                  <p>
                    {t(
                      msg(
                        "Ask Ditto or your coding agent to save a decision here, with why it was made. Agents see important ones before they change what they cover."
                      )
                    )}
                  </p>
                </>
              }
            >
              <h2>{t(msg("Nothing matches these filters"))}</h2>
              <Button variant="outline" onClick={clear}>
                {t(msg("Clear filters"))}
              </Button>
            </Show>
          </div>
        </Match>
        <Match when={list()}>
          {(data) => (
            <>
              <ul class="decisions__list">
                <For each={data().memories} keyed={(memory) => memory.id}>
                  {(memory) => (
                    <DecisionRow
                      memory={memory()}
                      kgId={props.kgId}
                      editing={editing() === memory().id}
                      onEdit={(open) => setEditing(open ? memory().id : null)}
                      onRepo={setRepo}
                    />
                  )}
                </For>
              </ul>
              <Show
                when={data().partial || data().total > data().memories.length}
              >
                <p class="decisions__more">
                  {t(
                    msg(
                      "Only the most important ones are shown. Use the filters to find others."
                    )
                  )}
                </p>
              </Show>
            </>
          )}
        </Match>
      </Switch>
    </div>
  )
}

function DecisionRow(props: {
  memory: StructuredMemory
  kgId: string
  editing: boolean
  onEdit: (open: boolean) => void
  onRepo: (repo: string) => void
}) {
  const t = useT()
  const viewer = useMemoryViewer()
  let editButton: HTMLButtonElement | undefined
  const close = () => {
    props.onEdit(false)
    queueMicrotask(() => editButton?.focus())
  }
  return (
    <li class="decisions__row">
      <span
        class="decisions__importance"
        data-important={
          props.memory.importance >= IMPORTANT_FROM ? "" : undefined
        }
        role="img"
        aria-label={
          props.memory.importance
            ? t(msg("Importance {{level}} of 10"), {
                level: props.memory.importance,
              })
            : t(msg("No importance set"))
        }
        title={
          props.memory.importance
            ? t(msg("Importance {{level}} of 10"), {
                level: props.memory.importance,
              })
            : t(msg("No importance set"))
        }
      >
        {props.memory.importance || "–"}
      </span>
      <div class="decisions__body">
        <button
          type="button"
          class="decisions__open"
          {...busyControlAttrs(viewer.isLoading(props.memory.id))}
          onClick={() => {
            if (!viewer.isLoading(props.memory.id))
              void viewer.viewMemory(props.memory.id)
          }}
        >
          <strong>{props.memory.title}</strong>
          <Show when={props.memory.preview !== props.memory.title}>
            <span>{props.memory.preview}</span>
          </Show>
        </button>
        <div class="decisions__meta">
          <span>{t(KIND_LABELS[props.memory.kind])}</span>
          <span>{authorLabel(t, props.memory)}</span>
          <time datetime={props.memory.timestamp.toISOString()}>
            {props.memory.timestamp.toLocaleDateString(undefined, {
              year: "numeric",
              month: "short",
              day: "numeric",
            })}
          </time>
          <For each={props.memory.repos}>
            {(repo) => (
              <button
                type="button"
                class="decisions__repo"
                title={repo}
                aria-label={t(msg("Show only {{repo}}"), { repo })}
                onClick={() => props.onRepo(repo)}
              >
                {repoName(repo)}
              </button>
            )}
          </For>
        </div>
        <Show when={props.editing}>
          <LabelEditor
            memory={props.memory}
            kgId={props.kgId}
            onClose={close}
          />
        </Show>
      </div>
      <Show when={props.memory.canEdit}>
        <button
          ref={(element) => {
            editButton = element
          }}
          type="button"
          class="decisions__edit"
          aria-expanded={props.editing ? "true" : "false"}
          aria-label={t(msg("Edit labels for {{title}}"), {
            title: props.memory.title,
          })}
          title={t(msg("Edit labels"))}
          onClick={() => props.onEdit(!props.editing)}
        >
          <Pencil size={16} aria-hidden="true" />
        </button>
      </Show>
    </li>
  )
}

function LabelEditor(props: {
  memory: StructuredMemory
  kgId: string
  onClose: () => void
}) {
  const t = useT()
  const client = useQueryClient()
  // The draft starts from the saved labels and is the person's from then on.
  const [kind, setKind] = createSignal<MemoryKind>(props.memory.kind)
  const [level, setLevel] = createSignal(String(props.memory.importance))
  const [repos, setRepos] = createSignal(props.memory.repos.join(", "))
  const [saving, setSaving] = createSignal(false)
  const save = async (event: SubmitEvent) => {
    event.preventDefault()
    if (saving()) return
    // Only what changed: a kind this build does not know is shown as a note
    // and must not be saved as one, and a teammate may be editing the rest.
    const patch: MemoryLabelsPatch = {}
    if (kind() !== props.memory.kind) patch.kind = kind()
    if (Number(level()) !== props.memory.importance)
      patch.importance = Number(level())
    if (repos() !== props.memory.repos.join(", "))
      patch.repos = repos()
        .split(/[\s,]+/)
        .filter(Boolean)
    if (Object.keys(patch).length === 0) {
      props.onClose()
      return
    }
    setSaving(true)
    try {
      await updateMemoryLabels(props.memory.id, props.kgId, patch)
      track("memories", { action: "edit_decision" })
      await client.invalidateQueries({ queryKey: [STRUCTURED_MEMORIES_KEY] })
      props.onClose()
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't save the labels")) })
    } finally {
      setSaving(false)
    }
  }
  return (
    <form
      class="decisions__editor"
      onSubmit={(event) => void save(event)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) props.onClose()
      }}
    >
      <ThemedSelect
        aria-label={t(msg("Kind"))}
        value={kind()}
        options={MEMORY_KINDS.map((value) => ({
          value,
          label: t(KIND_LABELS[value]),
        }))}
        onChange={setKind}
      />
      <ThemedSelect
        aria-label={t(msg("Importance"))}
        value={level()}
        options={[
          ...IMPORTANCE_LEVELS.map((value) => ({
            value: String(value),
            label: t(msg("Importance {{level}}"), { level: value }),
          })),
          { value: "0", label: t(msg("No importance")) },
        ]}
        onChange={setLevel}
      />
      <label>
        {t(msg("Repositories, as owner/name"))}
        <Input
          value={repos()}
          onInput={(event) => setRepos(event.currentTarget.value)}
        />
      </label>
      <div class="decisions__editor-actions">
        <Button type="button" variant="ghost" onClick={props.onClose}>
          {t(msg("Cancel"))}
        </Button>
        <Button type="submit" disabled={saving()}>
          {t(msg("Save"))}
        </Button>
      </div>
    </form>
  )
}
