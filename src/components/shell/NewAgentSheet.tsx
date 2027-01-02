import { removesListItem } from "@/lib/doubleClick"
import "./StudioAgentDetails.css"
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { toast } from "@/lib/toast"
import type { ThoughtTrainSeedItem } from "@/api/sessions"
import { BrandIcon } from "@/components/shell/Brand"
import { PixelAvatarPicker } from "@/components/agents/PixelAvatarPicker"
import {
  type PixelColor,
  pixelLookFor,
  type PixelShape,
} from "@/components/shell/PixelAvatar"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useCreateChatAgent } from "@/hooks/useChatAgents"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import {
  createNoteEdits,
  createNoteItem,
  ignoreHeldEscape,
  noteItemText,
  onNoteEscape,
} from "@/components/threads/noteEdits"
import {
  ignoreHeldEnter,
  moveFocusFromPressed,
} from "@/lib/restoreFocusIfDropped"
import { isComposingKey } from "@/lib/isComposingKey"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { track } from "@/lib/analytics"
import { isRequestTimeout } from "@/lib/requestDeadline"
import { msg, T, useT } from "@/i18n"

/**
 * V2's "New agent" sheet — the V2-native counterpart to main's
 * NewThreadModal. An agent owns a main chat and any additional chats.
 * Seeded agents use the legacy atomic session+agent creation endpoint until
 * the first-class agent endpoint supports thought-train seed items.
 *
 * Same capability as main (name + subject/memory/note seeding), rebuilt in the
 * V2 command-sheet language: monochrome, type distinguished by glyph rather
 * than by the amber/purple/blue coding main uses.
 */
export default function NewAgentSheet(props: {
  onClose: () => void
  onCreated?: () => void
}) {
  const t = useT()
  const { createThread, registerThreadMetadata } = useThreads()
  const createAgent = useCreateChatAgent()
  const kgID = useActiveGraphKgID()
  const { user } = useAuth()
  let mounted = true
  onCleanup(() => {
    mounted = false
  })
  const surfaces = useSurfaceCoordinator()
  const [contextOpen, setContextOpen] = createSignal(false)
  const topSubjectsResult = useTopSubjects({ enabled: contextOpen })
  const search = useUnifiedMemorySearch()

  const [title, setTitle] = createSignal("")
  const [purpose, setPurpose] = createSignal("")
  const [instructions, setInstructions] = createSignal("")
  const [avatarColor, setAvatarColor] = createSignal<PixelColor | undefined>(
    undefined
  )
  const [avatarShape, setAvatarShape] = createSignal<PixelShape | undefined>(
    undefined
  )
  const fallbackLook = createMemo(() =>
    pixelLookFor({
      id: "",
      kind: "chat",
      name: title().trim() || t(msg("New Ditto")),
      description: purpose().trim(),
    })
  )
  const effectiveColor = () => avatarColor() ?? fallbackLook().color
  const effectiveShape = () => avatarShape() ?? fallbackLook().shape
  const [subjects, setSubjects] = createSignal<ThoughtTrainSeedItem[]>([])
  const [memories, setMemories] = createSignal<ThoughtTrainSeedItem[]>([])
  const [notes, setNotes] = createSignal<ThoughtTrainSeedItem[]>([])
  const [noteText, setNoteText] = createSignal("")
  const noteEdits = createNoteEdits()
  const [searchTerm, setSearchTerm] = createSignal("")
  const [isSaving, setIsSaving] = createSignal(false)

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let panelRef: HTMLDivElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let nameRef: HTMLInputElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let searchRef: HTMLInputElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let noteRef: HTMLInputElement | undefined

  const seedItems = createMemo<ThoughtTrainSeedItem[]>(() => [
    ...subjects(),
    ...memories(),
    ...notes(),
    ...(instructions().trim()
      ? [
          {
            type: "note" as const,
            referenceId: "ditto-instructions",
            label: "Instructions",
            content: instructions().trim(),
          },
        ]
      : []),
  ])
  const hasSeeds = () => seedItems().length > 0

  // Debounced search, matching main's 300ms / 2-character threshold.
  createEffect(searchTerm, (term) => {
    if (term.length < 2) {
      search.clear()
      return
    }
    const id = setTimeout(() => search.search(term), 300)
    return () => clearTimeout(id)
  })

  // A chip's Remove button leaves with its chip, so hand focus to the matching
  // suggestion, or to the search field when it isn't listed.
  const moveFocusFromRemovedChip = (
    event: MouseEvent,
    referenceId: string
  ): void => {
    const suggestions = panelRef?.querySelectorAll<HTMLElement>(
      "[data-suggestion-id]"
    )
    moveFocusFromPressed(event, {
      control: Array.from(suggestions ?? []).find(
        (el) => el.dataset.suggestionId === referenceId
      ),
      field: searchRef,
    })
  }

  // Suggestions are toggles: pressing one again takes it back out, and the
  // pressed button stays enabled so it keeps keyboard focus.
  const toggleSubject = (id: string, label: string): void => {
    setSubjects((prev) =>
      prev.some((item) => item.referenceId === id)
        ? prev.filter((item) => item.referenceId !== id)
        : [...prev, { type: "subject", referenceId: id, label }]
    )
  }

  const toggleMemory = (id: string, label: string): void => {
    setMemories((prev) =>
      prev.some((item) => item.referenceId === id)
        ? prev.filter((item) => item.referenceId !== id)
        : [...prev, { type: "memory", referenceId: id, label }]
    )
  }

  const addNote = (): void => {
    const text = noteText().trim()
    if (!text) return
    setNotes((prev) => [...prev, createNoteItem(text)])
    setNoteText("")
  }

  const noteControl = <T extends HTMLElement>(id: string, selector: string) =>
    panelRef
      ?.querySelector(`[data-note-id="${CSS.escape(id)}"]`)
      ?.querySelector<T>(selector)
  const editNote = (item: ThoughtTrainSeedItem): void => {
    noteEdits.start(item)
    flush()
    const field = noteControl<HTMLInputElement>(item.referenceId, "input")
    field?.focus()
    field?.setSelectionRange(field.value.length, field.value.length)
  }
  // False when one of them has nothing written; its field then has focus.
  const finishNotes = (items: readonly ThoughtTrainSeedItem[]): boolean => {
    const result = noteEdits.finish(items)
    if ("blankId" in result) {
      setContextOpen(true)
      flush()
      noteControl(result.blankId, "input")?.focus()
      return false
    }
    if (result.notes.size > 0)
      setNotes((prev) =>
        prev.map((item) => result.notes.get(item.referenceId) ?? item)
      )
    flush()
    return true
  }
  const finishNote = (item: ThoughtTrainSeedItem): void => {
    if (finishNotes([item]))
      noteControl(item.referenceId, "[data-note-edit]")?.focus()
  }
  const cancelNote = (item: ThoughtTrainSeedItem): void => {
    noteEdits.cancel(item.referenceId)
    flush()
    noteControl(item.referenceId, "[data-note-edit]")?.focus()
  }

  const memoryLabel = (id: string): string => {
    const detail = search.pairDetails[id]
    const subjectText = detail?.subjects
      ?.map((subject) => subject.subjectText)
      .slice(0, 4)
      .join(" · ")
    return subjectText || detail?.description?.trim() || "Memory"
  }

  const create = async (): Promise<void> => {
    if (isSaving()) return
    const kg = kgID()
    const uid = user()?.uid
    if (kg === undefined || !uid) {
      toast.error("Wait for this memory to finish loading")
      return
    }
    if (!finishNotes(notes())) return
    const stillCurrent = () => mounted && kgID() === kg && user()?.uid === uid
    setIsSaving(true)
    const name = title().trim() || t(msg("New Ditto"))
    try {
      const pickedAvatar =
        avatarColor() || avatarShape()
          ? { color: effectiveColor(), shape: effectiveShape() }
          : undefined
      let session
      if (hasSeeds() || purpose().trim()) {
        // Backend POST /api/v3/sessions atomically persists metadata.avatar
        // onto chat_agents.metadata->'avatar' in the same transaction.
        session = await createThread({
          title: name,
          thoughtTrainItems: seedItems(),
          ...(purpose().trim() || pickedAvatar
            ? {
                metadata: {
                  ...(purpose().trim()
                    ? { description: purpose().trim() }
                    : {}),
                  ...(pickedAvatar ? { avatar: pickedAvatar } : {}),
                },
              }
            : {}),
          welcome: true,
        })
      } else {
        const agent = await createAgent.mutate({
          name,
          kg,
          ...(pickedAvatar ? { avatar: pickedAvatar } : {}),
          welcome: true,
        })
        session = synthesizeAgentMainThread(agent)
        if (stillCurrent()) registerThreadMetadata(session, [agent])
      }
      if (!stillCurrent()) return
      track("threads", {
        action: "create",
        context: hasSeeds() ? "seeded" : "empty",
      })
      toast.success(t(msg("Ditto created")))
      // Land the user in the agent they just made, same as main.
      surfaces.openThread(session.id)
      props.onClose()
      props.onCreated?.()
    } catch (error) {
      if (isRequestTimeout(error)) {
        // It may exist already; creating it again could make two.
        toast.error(
          t(
            msg(
              "Creating {{name}} is taking too long. It may still appear in your agents, so check there before creating it again."
            ),
            { name }
          ),
          { duration: 12_000 }
        )
        return
      }
      toast.error(t(msg("Failed to create Ditto")))
    } finally {
      setIsSaving(false)
    }
  }

  const handleNameKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Enter" || event.shiftKey) return
    event.preventDefault()
    void create()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent
        hideCloseButton
        ref={panelRef}
        id="v2-new-agent-sheet"
        class="agent-sheet top-drawer-dialog"
        data-modal-z-index="131"
        aria-labelledby="v2-new-agent-title"
        tabindex="-1"
      >
        <header>
          <div>
            <h2 id="v2-new-agent-title">{t(msg("New Ditto"))}</h2>
            <p>
              <T>Give your Ditto a focus. Its conversations stay together.</T>
            </p>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            aria-label={t(msg("Close"))}
          >
            <BrandIcon name="plus" class="create-close-icon" />
          </button>
        </header>

        <div class="agent-body">
          <div class="agent-field">
            <PixelAvatarPicker
              color={effectiveColor()}
              shape={effectiveShape()}
              previewSize={76}
              disabled={isSaving()}
              onColorChange={(nextColor) => setAvatarColor(nextColor)}
              onShapeChange={(nextShape) => setAvatarShape(nextShape)}
            />
          </div>

          <label class="agent-field">
            <span>{t(msg("Ditto name"))}</span>
            <input
              ref={nameRef}
              type="text"
              value={title()}
              placeholder={t(msg("Resume research, launch planning..."))}
              onInput={(event) => setTitle(event.currentTarget.value)}
              onKeyDown={handleNameKeyDown}
              data-testid="v2-new-agent-name"
            />
          </label>

          <label class="agent-field">
            <span>
              <T>Purpose</T>
            </span>
            <textarea
              rows="2"
              value={purpose()}
              placeholder={t(msg("What should this Ditto help with?"))}
              onInput={(event) => setPurpose(event.currentTarget.value)}
            />
          </label>
          <label class="agent-field">
            <span>
              <T>Instructions</T>
            </span>
            <textarea
              rows="3"
              value={instructions()}
              placeholder={t(msg("How should it approach the work?"))}
              onInput={(event) => setInstructions(event.currentTarget.value)}
            />
          </label>
          <details
            class="agent-context-disclosure"
            open={contextOpen()}
            onToggle={(event) => setContextOpen(event.currentTarget.open)}
          >
            <summary>
              <BrandIcon name="plus" />
              <T>Add knowledge and context</T>
            </summary>
            <section class="agent-section" aria-label={t(msg("Add context"))}>
              <p class="agent-section-title">{t(msg("Context"))}</p>
              <p class="agent-section-hint">
                <T>
                  Optional. Give your Ditto subjects, memories, or notes it
                  should already know.
                </T>
              </p>

              <Show when={hasSeeds()}>
                <ul class="agent-chips" aria-label={t(msg("Selected context"))}>
                  <For each={subjects()}>
                    {(item, index) => (
                      <li class="agent-chip">
                        <BrandIcon name="subject" />
                        <span>{item.label}</span>
                        <button
                          ref={removesListItem}
                          type="button"
                          onClick={(event) => {
                            moveFocusFromRemovedChip(event, item.referenceId)
                            setSubjects((prev) =>
                              prev.filter((_, i) => i !== index())
                            )
                          }}
                          aria-label={`Remove subject ${item.label}`}
                        >
                          <BrandIcon name="close" />
                        </button>
                      </li>
                    )}
                  </For>
                  <For each={memories()}>
                    {(item, index) => (
                      <li class="agent-chip">
                        <BrandIcon name="graph" />
                        <span>{item.label}</span>
                        <button
                          ref={removesListItem}
                          type="button"
                          onClick={(event) => {
                            moveFocusFromRemovedChip(event, item.referenceId)
                            setMemories((prev) =>
                              prev.filter((_, i) => i !== index())
                            )
                          }}
                          aria-label={`Remove memory ${item.label}`}
                        >
                          <BrandIcon name="close" />
                        </button>
                      </li>
                    )}
                  </For>
                  <For each={notes()}>
                    {(item, index) => {
                      const id = item.referenceId
                      return (
                        <Show
                          when={noteEdits.text(id) !== undefined}
                          fallback={
                            <li
                              class="agent-chip"
                              data-note-id={id}
                              onKeyDown={(event) => {
                                ignoreHeldEnter(event)
                                ignoreHeldEscape(event)
                              }}
                            >
                              <BrandIcon name="doc" />
                              <span>{item.label}</span>
                              <button
                                type="button"
                                data-note-edit
                                onClick={() => editNote(item)}
                                aria-label={t(msg("Edit note {{label}}"), {
                                  label: item.label,
                                })}
                              >
                                <BrandIcon name="edit" />
                              </button>
                              <button
                                ref={removesListItem}
                                type="button"
                                onClick={(event) => {
                                  moveFocusFromPressed(event, {
                                    field: noteRef,
                                  })
                                  setNotes((prev) =>
                                    prev.filter((_, i) => i !== index())
                                  )
                                }}
                                aria-label={t(msg("Remove note {{label}}"), {
                                  label: item.label,
                                })}
                              >
                                <BrandIcon name="close" />
                              </button>
                            </li>
                          }
                        >
                          <li
                            class="agent-note is-editing"
                            data-note-id={id}
                            onKeyDown={(event) =>
                              onNoteEscape(event, () => cancelNote(item))
                            }
                          >
                            <input
                              type="text"
                              value={noteEdits.text(id) ?? ""}
                              aria-label={t(msg("Edit note {{label}}"), {
                                label: noteItemText(item),
                              })}
                              aria-invalid={
                                noteEdits.isRefused(id) ? "true" : undefined
                              }
                              aria-describedby={
                                noteEdits.isRefused(id)
                                  ? `agent-note-${id}-error`
                                  : undefined
                              }
                              onInput={(event) =>
                                noteEdits.set(id, event.currentTarget.value)
                              }
                              onKeyDown={(event) => {
                                if (
                                  event.key !== "Enter" ||
                                  isComposingKey(event)
                                )
                                  return
                                event.preventDefault()
                                if (!event.repeat) finishNote(item)
                              }}
                            />
                            <button
                              type="button"
                              aria-label={t(msg("Cancel edit"))}
                              onClick={() => cancelNote(item)}
                            >
                              <T>Cancel</T>
                            </button>
                            <button
                              type="button"
                              onClick={() => finishNote(item)}
                            >
                              <T>Done</T>
                            </button>
                            <Show when={noteEdits.isRefused(id)}>
                              <p
                                id={`agent-note-${id}-error`}
                                role="alert"
                                class="agent-note-error"
                              >
                                <T>
                                  Write something, or cancel to keep the note as
                                  it was.
                                </T>
                              </p>
                            </Show>
                          </li>
                        </Show>
                      )
                    }}
                  </For>
                </ul>
              </Show>

              <div class="agent-search">
                <BrandIcon name="search" />
                <input
                  ref={searchRef}
                  type="search"
                  value={searchTerm()}
                  placeholder={t(msg("Search subjects or memories"))}
                  onInput={(event) => setSearchTerm(event.currentTarget.value)}
                  aria-label={t(msg("Search subjects or memories"))}
                  data-testid="v2-new-agent-search"
                />
              </div>

              <Show when={searchTerm().length < 2}>
                <Show
                  when={topSubjectsResult.topSubjects().length > 0}
                  fallback={
                    <p class="agent-empty">
                      Add context now or come back to it later.
                    </p>
                  }
                >
                  <p class="agent-group-label">{t(msg("Your top subjects"))}</p>
                  <div class="agent-options">
                    <For each={topSubjectsResult.topSubjects()}>
                      {(subject) => (
                        <button
                          type="button"
                          class="agent-option"
                          aria-pressed={
                            subjects().some(
                              (item) => item.referenceId === subject.id
                            )
                              ? "true"
                              : "false"
                          }
                          data-suggestion-id={subject.id}
                          onClick={() =>
                            toggleSubject(subject.id, subject.subjectText)
                          }
                        >
                          <BrandIcon name="subject" />
                          <span>{subject.subjectText}</span>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </Show>

              <Show when={searchTerm().length >= 2}>
                <Show
                  when={!search.isSearching}
                  fallback={<p class="agent-empty">{t(msg("Searching…"))}</p>}
                >
                  <Show
                    when={
                      search.subjects.length > 0 || search.memories.length > 0
                    }
                    fallback={
                      <p class="agent-empty">
                        No subjects or memories match “{searchTerm()}”.
                      </p>
                    }
                  >
                    <Show when={search.subjects.length > 0}>
                      <p class="agent-group-label">{t(msg("Subjects"))}</p>
                      <div class="agent-options">
                        <For each={search.subjects}>
                          {(subject) => (
                            <button
                              type="button"
                              class="agent-option"
                              aria-pressed={
                                subjects().some(
                                  (item) => item.referenceId === subject.id
                                )
                                  ? "true"
                                  : "false"
                              }
                              data-suggestion-id={subject.id}
                              onClick={() =>
                                toggleSubject(subject.id, subject.subjectText)
                              }
                            >
                              <BrandIcon name="subject" />
                              <span>{subject.subjectText}</span>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                    <Show when={search.memories.length > 0}>
                      <p class="agent-group-label">{t(msg("Memories"))}</p>
                      <div class="agent-options is-stacked">
                        <For each={search.memories}>
                          {(memory) => (
                            <button
                              type="button"
                              class="agent-option"
                              aria-pressed={
                                memories().some(
                                  (item) => item.referenceId === memory.id
                                )
                                  ? "true"
                                  : "false"
                              }
                              data-suggestion-id={memory.id}
                              onClick={() =>
                                toggleMemory(memory.id, memoryLabel(memory.id))
                              }
                            >
                              <BrandIcon name="graph" />
                              <span>{memoryLabel(memory.id)}</span>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </Show>
                </Show>
              </Show>

              <div class="agent-note">
                <input
                  ref={noteRef}
                  type="text"
                  value={noteText()}
                  placeholder={t(msg("Add a note…"))}
                  aria-label={t(msg("Add a note"))}
                  onInput={(event) => setNoteText(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return
                    event.preventDefault()
                    addNote()
                  }}
                />
                <button
                  type="button"
                  onClick={(event) => {
                    // Adding clears the note, which disables this button.
                    moveFocusFromPressed(event, { field: noteRef })
                    addNote()
                  }}
                  disabled={!noteText().trim()}
                >
                  Add
                </button>
              </div>
            </section>
          </details>
        </div>

        <footer class="agent-footer">
          <button type="button" class="agent-quiet" onClick={props.onClose}>
            Cancel
          </button>
          <button
            type="button"
            class="agent-primary"
            onClick={() => void create()}
            disabled={isSaving()}
            data-testid="v2-new-agent-submit"
          >
            {isSaving() ? t(msg("Creating…")) : t(msg("Create Ditto"))}
          </button>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
