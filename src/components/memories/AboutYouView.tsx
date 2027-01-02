import { removesListItem } from "@/lib/doubleClick"
import {
  Check,
  History,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
  UserRound,
  X,
} from "lucide-solid"
import {
  type Component,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { isComposingKey } from "@/lib/isComposingKey"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { toast } from "@/lib/toast"
import {
  FACT_ENTITY_SELF,
  type MemoryFact,
  type MemoryFactPast,
  type MemoryFactTopic,
} from "@/api/memoryFacts"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { PrivateRecall } from "./PrivateRecall"
import { SovereignFactsUnlock } from "./SovereignFactsUnlock"
import {
  type MemoryFactsController,
  useMemoryFacts,
} from "@/hooks/useMemoryFacts"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { msg, T, type TranslateFn, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { notifyError } from "@/lib/errors"

/** Topic headings in the person's language; the server label is the fallback. */
const TOPIC_LABELS: Record<string, string> = {
  name: msg("Names"),
  home: msg("Home"),
  employer: msg("Work"),
  occupation: msg("Role"),
  birthday: msg("Birthdays"),
  pronouns: msg("Pronouns"),
  language: msg("Language"),
  diet: msg("Diet"),
  relationship_status: msg("Relationship"),
  preference: msg("Preferences"),
  health: msg("Health"),
  hobby: msg("Hobbies"),
}

const topicLabel = (t: TranslateFn, topic: MemoryFactTopic): string => {
  const known = TOPIC_LABELS[topic.key]
  return known ? t(known) : topic.label
}

/**
 * "daughter" → "Daughter"; the person themselves has no label. Two of a kind
 * are told apart by name in the label ("cat nala", "cat duchess"); beside the
 * value that name is said twice, so it is left off: "Cat · Nala".
 */
const entityLabel = (entity: string, value = ""): string => {
  if (entity === FACT_ENTITY_SELF || entity === "") return ""
  const name = value.trim()
  // Compared over the label's own last characters, so a name whose case
  // folding changes its length can never cut the label short.
  const at = entity.length - name.length
  const named =
    name !== "" &&
    at > 1 &&
    entity[at - 1] === " " &&
    entity.slice(at).toLowerCase() === name.toLowerCase()
  const kind = named ? entity.slice(0, at).trim() : entity
  return kind.charAt(0).toUpperCase() + kind.slice(1)
}

const formatMonth = (iso: string): string => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, { year: "numeric", month: "short" })
}

const formatDay = (iso: string): string => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
}

/**
 * Past this many facts the page is long enough that finding "Health" means
 * scrolling past everything above it, so the topics get shortcuts.
 */
const TOPIC_SHORTCUTS_FROM = 15

const topicSectionId = (key: string) => `about-you-topic-${key}`

interface FactGroup {
  topic: MemoryFactTopic
  facts: MemoryFact[]
  /** What the topic's facts held before, newest first. */
  past: MemoryFactPast[]
}

// Focus may move between the trigger and editor while Enter is still held.
function preventRepeatEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat) event.preventDefault()
}

/**
 * About you: what Ditto knows about the person right now, grouped by topic.
 * Each fact says when they said it and links to the memory it came from; they
 * can correct it, remove it, or add one themselves. Sovereign facts are
 * available only in the unlocked view and never enter cloud chat context.
 */
const AboutYouView: Component = () => {
  const facts = useMemoryFacts()
  // Discard drafts and editing ids on lock or account/protection changes.
  return (
    <Show when={facts.scope() + String(facts.locked())} keyed>
      {(_scope) => <FactsBody facts={facts} />}
    </Show>
  )
}

const FactsBody: Component<{ facts: MemoryFactsController }> = ({ facts }) => {
  const t = useT()
  const memoryViewer = useMemoryViewer()
  const [syncing, setSyncing] = createSignal(false)
  const sync = async () => {
    if (syncing()) return
    setSyncing(true)
    try {
      await facts.sync()
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't sync encrypted facts")),
      })
    } finally {
      setSyncing(false)
    }
  }
  let addButton: HTMLButtonElement | undefined
  let addValue: HTMLInputElement | undefined
  const [adding, setAdding] = createSignal(false)
  const closeAdd = () => {
    setAdding(false)
    scheduleRestoreFocusIfDropped(() => addButton)
  }
  const [editingId, setEditingId] = createSignal<string | null>(null)
  // All rows share one editor. A pending save must not close a newer edit.
  const [rowBusy, setRowBusy] = createSignal(false)

  const groups = createMemo<FactGroup[]>(() => {
    const list = facts.list()
    if (!list) return []
    return list.topics
      .map((topic) => ({
        topic,
        facts: list.facts.filter((fact) => fact.topic === topic.key),
        // A list saved in the browser before history existed has no `past`:
        // the persisted query cache is not re-validated against the schema.
        past: (list.past ?? []).filter((past) => past.topic === topic.key),
      }))
      .filter((group) => group.facts.length > 0 || group.past.length > 0)
  })
  const showShortcuts = () =>
    groups().length > 2 &&
    (facts.list()?.facts.length ?? 0) >= TOPIC_SHORTCUTS_FROM
  const topics = () => facts.list()?.topics ?? []
  const topicFor = (key: string) => topics().find((topic) => topic.key === key)

  const undoToasts = new Set<ReturnType<typeof toast>>()
  let mounted = true
  onCleanup(() => {
    mounted = false
    for (const id of undoToasts) toast.dismiss(id)
  })
  const undoRemove = async (removalId: string) => {
    try {
      await facts.undoRemove(removalId)
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't put that back")) })
    }
  }

  const remove = async (fact: MemoryFact) => {
    setRowBusy(true)
    try {
      const removalId = await facts.remove(fact.id)
      track("memories", { action: "fact_remove" })
      if (!mounted) return
      const scope = facts.scope()
      const toastId = toast(
        facts.sovereign()
          ? t(msg("Removed from your vault."))
          : t(msg("Removed. Ditto won't use this any more.")),
        {
          action: removalId
            ? {
                label: t(msg("Undo")),
                onClick: () => {
                  if (mounted && scope === facts.scope())
                    void undoRemove(removalId)
                },
              }
            : undefined,
        }
      )
      if (facts.sovereign()) undoToasts.add(toastId)
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't remove that")) })
    } finally {
      setRowBusy(false)
    }
  }

  const correct = async (
    fact: MemoryFact,
    next: string,
    onSaved: () => void
  ) => {
    setRowBusy(true)
    try {
      const input = { topic: fact.topic, entity: fact.entity, value: next }
      if (facts.sovereign()) await facts.save(input, fact.id)
      else await facts.save(input)
      onSaved()
      track("memories", { action: "fact_correct" })
      setEditingId(null)
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't save that")) })
      setRowBusy(false)
      return
    }
    try {
      // A topic that holds several values added the new one beside the old,
      // so the old one is taken away, and only after the new one is safely
      // saved: a failed save must leave the fact as it was.
      // Unless the save already replaced it: a change of case alone matches
      // the same fact, and the old id is then no longer in the list.
      if (
        !facts.sovereign() &&
        topicFor(fact.topic)?.multiple &&
        facts.list()?.facts.some((current) => current.id === fact.id)
      )
        await facts.remove(fact.id)
    } catch (error) {
      // The new value is in; say so, and that the old one is still listed.
      notifyError(error, t, {
        operation: t(
          msg("Saved the new value, but couldn't remove the old one")
        ),
      })
    } finally {
      setRowBusy(false)
    }
  }

  return (
    <div class="h-full overflow-y-auto" data-testid="about-you">
      <div class="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-5">
        <Switch>
          <Match when={facts.flagKnown() && !facts.enabled()}>
            <p class="py-10 text-center text-sm text-muted-foreground">
              <T>This isn't available on your account yet.</T>
            </p>
          </Match>
          <Match when={facts.failed()}>
            <ErrorState
              title={t(msg("Couldn't load what Ditto knows about you"))}
              message={t(msg("Check your connection and try again."))}
              onRetry={facts.refetch}
            />
          </Match>
          <Match when={facts.loading()}>
            <div
              role="status"
              aria-label={t(msg("Loading what Ditto knows about you"))}
              class="flex flex-col gap-3"
            >
              <For each={[0, 1, 2, 3]}>
                {() => (
                  <div class="h-14 w-full animate-pulse rounded-lg bg-muted" />
                )}
              </For>
            </div>
          </Match>
          <Match when={facts.locked()}>
            <SovereignFactsUnlock unlock={facts.unlock} />
          </Match>
          <Match when={facts.list()}>
            <Show when={facts.recall?.()} keyed>
              {(session) => <PrivateRecall session={session} />}
            </Show>
            <div class="flex flex-wrap items-start justify-between gap-3">
              <p class="min-w-40 flex-1 text-sm leading-relaxed text-muted-foreground">
                <Show
                  when={facts.sovereign()}
                  fallback={
                    <T>
                      This is what Ditto knows about you right now, and it uses
                      it in every chat. Correct anything that's wrong, or remove
                      it.
                    </T>
                  }
                >
                  <T>
                    Your devices sync these facts in encrypted form. In private
                    chat, this device picks the few excerpts that fit your
                    question and shares only those with the model.
                  </T>
                </Show>
              </p>
              <Show when={facts.sovereign()}>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={syncing()}
                  onClick={() => void sync()}
                >
                  <T>Sync</T>
                </Button>
                <Button variant="outline" size="sm" onClick={facts.lock}>
                  <T>Lock</T>
                </Button>
              </Show>
              <Show when={!adding()}>
                <Button
                  size="sm"
                  class="shrink-0"
                  ref={(el) => {
                    addButton = el
                  }}
                  onKeyDown={preventRepeatEnter}
                  onClick={() => {
                    setAdding(true)
                    // A facts refresh can remount the form while saving.
                    // Only opening it should move focus to the input.
                    queueMicrotask(() => addValue?.focus())
                  }}
                >
                  <Plus />
                  <T>Add</T>
                </Button>
              </Show>
            </div>

            <Show when={facts.list()?.historyPending}>
              <p
                role="status"
                data-testid="about-you-history-pending"
                class="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground"
              >
                <LoaderCircle class="h-4 w-4 shrink-0 animate-spin" />
                <T>
                  Ditto is reading your earlier conversations. What it finds
                  will show up here in a few minutes.
                </T>
              </p>
            </Show>

            <Show when={adding()}>
              <AddFactForm
                topics={topics()}
                valueRef={(el) => {
                  addValue = el
                }}
                onCancel={closeAdd}
                onSave={async (input) => {
                  try {
                    await facts.save(input)
                    track("memories", { action: "fact_add" })
                    closeAdd()
                  } catch (error) {
                    notifyError(error, t, {
                      operation: t(msg("Couldn't save that")),
                    })
                  }
                }}
              />
            </Show>

            <Show
              when={groups().length > 0}
              fallback={
                <Show when={!adding()}>
                  <div class="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-6 py-10 text-center">
                    <div class="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <UserRound class="h-6 w-6" />
                    </div>
                    <p class="max-w-sm text-sm text-muted-foreground">
                      <Show
                        when={facts.sovereign()}
                        fallback={
                          <T>
                            Nothing here yet. As you chat, Ditto notes lasting
                            things about you, like where you live or what you
                            prefer. You can also add them yourself.
                          </T>
                        }
                      >
                        <T>Add your first encrypted fact.</T>
                      </Show>
                    </p>
                  </div>
                </Show>
              }
            >
              <Show when={showShortcuts()}>
                <nav
                  aria-label={t(msg("Jump to a topic"))}
                  class="flex flex-wrap gap-1.5"
                >
                  <For each={groups()}>
                    {(group) => (
                      <button
                        type="button"
                        class="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                        onClick={() =>
                          document
                            .getElementById(topicSectionId(group.topic.key))
                            ?.scrollIntoView({
                              behavior: "smooth",
                              block: "start",
                            })
                        }
                      >
                        {topicLabel(t, group.topic)}
                        <span class="text-muted-foreground">
                          {group.facts.length + group.past.length}
                        </span>
                      </button>
                    )}
                  </For>
                </nav>
              </Show>
              <For each={groups()}>
                {(group) => (
                  <section
                    id={topicSectionId(group.topic.key)}
                    class="scroll-mt-4"
                    aria-label={topicLabel(t, group.topic)}
                  >
                    <h2 class="mb-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {topicLabel(t, group.topic)}
                    </h2>
                    <ul class="divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-card empty:hidden">
                      <For each={group.facts}>
                        {(fact) => (
                          <FactRow
                            fact={fact}
                            editing={editingId() === fact.id}
                            busy={rowBusy()}
                            openingSource={
                              !!fact.sourceMemoryId &&
                              memoryViewer.isLoading(fact.sourceMemoryId)
                            }
                            onEdit={() => setEditingId(fact.id)}
                            onCancelEdit={() => setEditingId(null)}
                            onSave={(value, onSaved) =>
                              void correct(fact, value, onSaved)
                            }
                            onRemove={() => void remove(fact)}
                            onViewSource={() => {
                              // The id is the memory's own, in the
                              // person's main memory whatever graph is open.
                              if (fact.sourceMemoryId)
                                void memoryViewer.viewMemory(
                                  fact.sourceMemoryId,
                                  ""
                                )
                            }}
                          />
                        )}
                      </For>
                    </ul>
                    <Show when={group.past.length > 0}>
                      <PastFacts past={group.past} />
                    </Show>
                  </section>
                )}
              </For>
            </Show>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

const FactRow: Component<{
  fact: MemoryFact
  editing: boolean
  busy: boolean
  openingSource: boolean
  onEdit: () => void
  onCancelEdit: () => void
  onSave: (value: string, onSaved: () => void) => void
  onRemove: () => void
  onViewSource: () => void
}> = (props) => {
  const t = useT()
  let correctButton: HTMLButtonElement | undefined
  // Keep edits with this fact while another row has the shared editor.
  // The keyed scope and fact rows discard drafts on lock or replacement.
  const [edit, setEdit] = createSignal<string | undefined>(undefined)
  const draft = () => edit() ?? props.fact.value
  const resetDraft = () => setEdit(undefined)
  const cancelEdit = () => {
    resetDraft()
    props.onCancelEdit()
    scheduleRestoreFocusIfDropped(() => correctButton)
  }
  const about = () => entityLabel(props.fact.entity, props.fact.value)
  const described = () =>
    about() ? `${about()}: ${props.fact.value}` : props.fact.value

  return (
    <li class="flex min-h-14 items-center gap-3 px-3 py-2.5">
      <Show
        when={props.editing}
        fallback={
          <>
            <div class="min-w-0 flex-1">
              <p class="break-words text-sm text-foreground">
                <Show when={about()}>
                  <span class="mr-1.5 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                    {about()}
                  </span>
                </Show>
                <span class="font-medium">{props.fact.value}</span>
              </p>
              <p class="mt-0.5 text-xs text-muted-foreground">
                <Show
                  when={props.fact.origin === "extracted"}
                  fallback={t(msg("You added this on {{date}}"), {
                    date: formatDay(props.fact.since),
                  })}
                >
                  <Show
                    when={props.fact.firstSaid}
                    fallback={t(msg("You said this on {{date}}"), {
                      date: formatDay(props.fact.since),
                    })}
                  >
                    {(first) =>
                      t(
                        msg(
                          "You first said this on {{first}}, most recently on {{date}}"
                        ),
                        {
                          first: formatDay(first()),
                          date: formatDay(props.fact.since),
                        }
                      )
                    }
                  </Show>
                  <Show when={props.fact.sourceMemoryId}>
                    {" · "}
                    <button
                      type="button"
                      class="underline underline-offset-2 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-60"
                      disabled={props.openingSource}
                      onClick={props.onViewSource}
                    >
                      <T>See the memory</T>
                    </button>
                  </Show>
                </Show>
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              disabled={props.busy}
              ref={(el) => {
                correctButton = el
              }}
              aria-label={t(msg("Correct: {{fact}}"), { fact: described() })}
              title={t(msg("Correct"))}
              onKeyDown={preventRepeatEnter}
              onClick={props.onEdit}
            >
              <Pencil />
            </Button>
            <Button
              ref={removesListItem}
              variant="ghost"
              size="icon"
              disabled={props.busy}
              aria-label={t(msg("Remove: {{fact}}"), { fact: described() })}
              title={t(msg("Remove"))}
              onClick={props.onRemove}
            >
              <Trash2 />
            </Button>
          </>
        }
      >
        <form
          class="flex w-full items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (props.busy) return
            const next = draft().trim()
            if (!next || next === props.fact.value) cancelEdit()
            else props.onSave(next, resetDraft)
          }}
        >
          <Show when={about()}>
            <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
              {about()}
            </span>
          </Show>
          <Input
            // Selected, so typing replaces the old value: this is a correction.
            ref={(el) =>
              queueMicrotask(() => {
                el.focus()
                el.select()
              })
            }
            value={draft()}
            readonly={props.busy}
            maxlength={200}
            aria-label={t(msg("Corrected value"))}
            onInput={(event) => setEdit(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (isComposingKey(event)) return
              preventRepeatEnter(event)
              if (!props.busy && event.key === "Escape") cancelEdit()
            }}
          />
          <Button
            type="submit"
            size="icon"
            disabled={props.busy || !draft().trim()}
            aria-label={t(msg("Save"))}
            title={t(msg("Save"))}
          >
            <Check />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={props.busy}
            aria-label={t(msg("Cancel"))}
            title={t(msg("Cancel"))}
            onClick={cancelEdit}
          >
            <X />
          </Button>
        </form>
      </Show>
    </li>
  )
}

const AddFactForm: Component<{
  topics: MemoryFactTopic[]
  valueRef: (el: HTMLInputElement) => void
  onCancel: () => void
  onSave: (input: {
    topic: string
    entity: string
    value: string
  }) => Promise<void>
}> = (props) => {
  const t = useT()
  const [topic, setTopic] = createSignal(props.topics[0]?.key ?? "")
  const [entity, setEntity] = createSignal("")
  const [value, setValue] = createSignal("")
  const [saving, setSaving] = createSignal(false)

  return (
    <form
      class="flex flex-col gap-3 rounded-lg border border-border bg-card p-3"
      aria-label={t(msg("Add something about you"))}
      onSubmit={(event) => {
        event.preventDefault()
        if (!value().trim() || saving()) return
        setSaving(true)
        void props
          .onSave({ topic: topic(), entity: entity().trim(), value: value() })
          .finally(() => setSaving(false))
      }}
    >
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          <T>Topic</T>
          <select
            class="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            value={topic()}
            disabled={saving()}
            onChange={(event) => setTopic(event.currentTarget.value)}
          >
            <For each={props.topics}>
              {(option) => (
                <option value={option.key}>{topicLabel(t, option)}</option>
              )}
            </For>
          </select>
        </label>
        <label class="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          <T>Who or what it's about</T>
          <Input
            value={entity()}
            readonly={saving()}
            maxlength={60}
            placeholder={t(msg("Me (or: my daughter, my dog, coffee)"))}
            onInput={(event) => setEntity(event.currentTarget.value)}
          />
        </label>
      </div>
      <label class="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
        <T>What Ditto should know</T>
        <Input
          ref={(el) => props.valueRef(el)}
          value={value()}
          readonly={saving()}
          maxlength={200}
          placeholder={t(msg("For example: Denver"))}
          onInput={(event) => setValue(event.currentTarget.value)}
        />
      </label>
      <div class="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={saving()}
          onClick={props.onCancel}
        >
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="sm" disabled={saving() || !value().trim()}>
          <T>Save</T>
        </Button>
      </div>
    </form>
  )
}

export default AboutYouView

/**
 * What a topic's facts held before: where the person lived before they
 * moved, a hobby they gave up. Quieter than the facts above it, with the
 * stretch of time each held, so it reads as history and never as now.
 */
const PastFacts: Component<{ past: MemoryFactPast[] }> = (props) => {
  const t = useT()
  return (
    <div class="mt-2 px-1" data-testid="about-you-past">
      <p class="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <History class="h-3.5 w-3.5" aria-hidden="true" />
        <T>Before</T>
      </p>
      <ul class="flex flex-col gap-1">
        <For each={props.past}>
          {(past) => {
            const about = entityLabel(past.entity, past.value)
            const range = t(msg("{{from}} to {{until}}"), {
              from: formatMonth(past.from),
              until: formatMonth(past.until),
            })
            return (
              <li class="flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
                <Show when={about}>
                  <span class="rounded bg-muted/60 px-1.5 py-0.5">{about}</span>
                </Show>
                <span class="text-foreground/70">{past.value}</span>
                <span>
                  {past.how === "ended"
                    ? t(msg("{{range}}, then ended"), { range })
                    : t(msg("{{range}}, then changed"), { range })}
                </span>
              </li>
            )
          }}
        </For>
      </ul>
    </div>
  )
}
