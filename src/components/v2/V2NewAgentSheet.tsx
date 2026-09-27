import "./V2StudioAgentDetails.css"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Portal } from "solid-js/web"
import { toast } from "sonner-solid"
import type { ThoughtTrainSeedItem } from "@/api/sessions"
import { V2Icon } from "@/components/v2/V2Brand"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useCreateChatAgent } from "@/hooks/useChatAgents"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { track } from "@/lib/analytics"
import { msg, T, useT } from "@/i18n"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"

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
export default function V2NewAgentSheet(props: {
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
  const topSubjectsResult = useTopSubjects()
  const search = useUnifiedMemorySearch()

  const [title, setTitle] = createSignal("")
  const [purpose, setPurpose] = createSignal("")
  const [instructions, setInstructions] = createSignal("")
  const [subjects, setSubjects] = createSignal<ThoughtTrainSeedItem[]>([])
  const [memories, setMemories] = createSignal<ThoughtTrainSeedItem[]>([])
  const [notes, setNotes] = createSignal<ThoughtTrainSeedItem[]>([])
  const [noteText, setNoteText] = createSignal("")
  const [searchTerm, setSearchTerm] = createSignal("")
  const [isSaving, setIsSaving] = createSignal(false)

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let panelRef: HTMLDivElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let nameRef: HTMLInputElement | undefined

  onMount(() => {
    if (!panelRef) return
    const release = activateModalFocusTrap({
      modalElement: panelRef,
      onClose: props.onClose,
    })
    onCleanup(release)
    requestAnimationFrame(() => nameRef?.focus({ preventScroll: true }))
  })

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
  createEffect(() => {
    const term = searchTerm()
    if (term.length < 2) {
      search.clear()
      return
    }
    const id = setTimeout(() => search.search(term), 300)
    onCleanup(() => clearTimeout(id))
  })

  const addSubject = (id: string, label: string): void => {
    if (subjects().some((item) => item.referenceId === id)) return
    setSubjects((prev) => [
      ...prev,
      { type: "subject", referenceId: id, label },
    ])
  }

  const addMemory = (id: string, label: string): void => {
    if (memories().some((item) => item.referenceId === id)) return
    setMemories((prev) => [...prev, { type: "memory", referenceId: id, label }])
  }

  const addNote = (): void => {
    const text = noteText().trim()
    if (!text) return
    setNotes((prev) => [
      ...prev,
      {
        type: "note",
        referenceId: crypto.randomUUID(),
        label: text.slice(0, 50),
        content: text,
      },
    ])
    setNoteText("")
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
    const stillCurrent = () => mounted && kgID() === kg && user()?.uid === uid
    setIsSaving(true)
    try {
      const name = title().trim() || t(msg("New Ditto"))
      const session =
        hasSeeds() || purpose().trim()
          ? await createThread({
              title: name,
              thoughtTrainItems: seedItems(),
              ...(purpose().trim()
                ? { metadata: { description: purpose().trim() } }
                : {}),
            })
          : await (async () => {
              const agent = await createAgent.mutateAsync({ name, kg })
              const main = synthesizeAgentMainThread(agent)
              if (stillCurrent()) registerThreadMetadata(main, [agent])
              return main
            })()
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
    } catch {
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
    <Portal mount={getInteractiveOverlayRoot()}>
      <div class="v2-create-overlay v2-portal-scope">
        <button
          type="button"
          class="v2-create-scrim"
          onClick={props.onClose}
          aria-label={t(msg("Close New Ditto sheet"))}
        />
        <div
          ref={panelRef}
          id="v2-new-agent-sheet"
          class="v2-agent-sheet"
          role="dialog"
          data-modal-root="true"
          data-modal-z-index="131"
          aria-modal="true"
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
              <V2Icon name="plus" class="v2-create-close-icon" />
            </button>
          </header>

          <div class="v2-agent-body">
            <label class="v2-agent-field">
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

            <label class="v2-agent-field">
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
            <label class="v2-agent-field">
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
            <details class="v2-agent-context-disclosure">
              <summary>
                <V2Icon name="plus" />
                <T>Add knowledge and context</T>
              </summary>
              <section
                class="v2-agent-section"
                aria-label={t(msg("Add context"))}
              >
                <p class="v2-agent-section-title">{t(msg("Context"))}</p>
                <p class="v2-agent-section-hint">
                  <T>
                    Optional. Give your Ditto subjects, memories, or notes it
                    should already know.
                  </T>
                </p>

                <Show when={hasSeeds()}>
                  <ul
                    class="v2-agent-chips"
                    aria-label={t(msg("Selected context"))}
                  >
                    <For each={subjects()}>
                      {(item, index) => (
                        <li class="v2-agent-chip">
                          <V2Icon name="subject" />
                          <span>{item.label}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setSubjects((prev) =>
                                prev.filter((_, i) => i !== index())
                              )
                            }
                            aria-label={`Remove subject ${item.label}`}
                          >
                            <V2Icon name="close" />
                          </button>
                        </li>
                      )}
                    </For>
                    <For each={memories()}>
                      {(item, index) => (
                        <li class="v2-agent-chip">
                          <V2Icon name="graph" />
                          <span>{item.label}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setMemories((prev) =>
                                prev.filter((_, i) => i !== index())
                              )
                            }
                            aria-label={`Remove memory ${item.label}`}
                          >
                            <V2Icon name="close" />
                          </button>
                        </li>
                      )}
                    </For>
                    <For each={notes()}>
                      {(item, index) => (
                        <li class="v2-agent-chip">
                          <V2Icon name="doc" />
                          <span>{item.label}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setNotes((prev) =>
                                prev.filter((_, i) => i !== index())
                              )
                            }
                            aria-label={`Remove note ${item.label}`}
                          >
                            <V2Icon name="close" />
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>

                <div class="v2-agent-search">
                  <V2Icon name="search" />
                  <input
                    type="search"
                    value={searchTerm()}
                    placeholder={t(msg("Search subjects or memories"))}
                    onInput={(event) =>
                      setSearchTerm(event.currentTarget.value)
                    }
                    aria-label={t(msg("Search subjects or memories"))}
                    data-testid="v2-new-agent-search"
                  />
                </div>

                <Show when={searchTerm().length < 2}>
                  <Show
                    when={topSubjectsResult.topSubjects().length > 0}
                    fallback={
                      <p class="v2-agent-empty">
                        Add context now or come back to it later.
                      </p>
                    }
                  >
                    <p class="v2-agent-group-label">
                      {t(msg("Your top subjects"))}
                    </p>
                    <div class="v2-agent-options">
                      <For each={topSubjectsResult.topSubjects()}>
                        {(subject) => (
                          <button
                            type="button"
                            class="v2-agent-option"
                            disabled={subjects().some(
                              (item) => item.referenceId === subject.id
                            )}
                            onClick={() =>
                              addSubject(subject.id, subject.subjectText)
                            }
                          >
                            <V2Icon name="subject" />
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
                    fallback={
                      <p class="v2-agent-empty">{t(msg("Searching…"))}</p>
                    }
                  >
                    <Show
                      when={
                        search.subjects.length > 0 || search.memories.length > 0
                      }
                      fallback={
                        <p class="v2-agent-empty">
                          No subjects or memories match “{searchTerm()}”.
                        </p>
                      }
                    >
                      <Show when={search.subjects.length > 0}>
                        <p class="v2-agent-group-label">{t(msg("Subjects"))}</p>
                        <div class="v2-agent-options">
                          <For each={search.subjects}>
                            {(subject) => (
                              <button
                                type="button"
                                class="v2-agent-option"
                                disabled={subjects().some(
                                  (item) => item.referenceId === subject.id
                                )}
                                onClick={() =>
                                  addSubject(subject.id, subject.subjectText)
                                }
                              >
                                <V2Icon name="subject" />
                                <span>{subject.subjectText}</span>
                              </button>
                            )}
                          </For>
                        </div>
                      </Show>
                      <Show when={search.memories.length > 0}>
                        <p class="v2-agent-group-label">{t(msg("Memories"))}</p>
                        <div class="v2-agent-options is-stacked">
                          <For each={search.memories}>
                            {(memory) => (
                              <button
                                type="button"
                                class="v2-agent-option"
                                disabled={memories().some(
                                  (item) => item.referenceId === memory.id
                                )}
                                onClick={() =>
                                  addMemory(memory.id, memoryLabel(memory.id))
                                }
                              >
                                <V2Icon name="graph" />
                                <span>{memoryLabel(memory.id)}</span>
                              </button>
                            )}
                          </For>
                        </div>
                      </Show>
                    </Show>
                  </Show>
                </Show>

                <div class="v2-agent-note">
                  <input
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
                    onClick={addNote}
                    disabled={!noteText().trim()}
                  >
                    Add
                  </button>
                </div>
              </section>
            </details>
          </div>

          <footer class="v2-agent-footer">
            <button
              type="button"
              class="v2-agent-quiet"
              onClick={props.onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              class="v2-agent-primary"
              onClick={() => void create()}
              disabled={isSaving()}
              data-testid="v2-new-agent-submit"
            >
              {isSaving() ? t(msg("Creating…")) : t(msg("Create Ditto"))}
            </button>
          </footer>
        </div>
      </div>
    </Portal>
  )
}
