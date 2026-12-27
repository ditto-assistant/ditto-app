import { Hash, Loader2, MessageSquare } from "lucide-solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useSubjectMemories } from "@/hooks/useSubjectMemories"
import { SubjectMemoriesLoadMore } from "@/components/subjects/SubjectMemoriesLoadMore"
import { msg, T, useT } from "@/i18n"
import { ModalId, useModal } from "@/hooks/useModal"
import { subjectViewerData } from "@/hooks/useSubjectViewer"
import Modal from "./Modal"
import { displaySubjectDescription } from "@/lib/subjectDescription"

export default function SubjectModal() {
  const t = useT()
  const { viewMemory, isLoading: isMemoryLoading } = useMemoryViewer()
  const { createCloseHandler } = useModal()
  const closeModal = createCloseHandler(ModalId.subjectViewer)

  const subjectId = createMemo(() => subjectViewerData()?.id)

  const subjectMemories = useSubjectMemories(subjectId)
  const { query: memoriesQuery, memories } = subjectMemories
  const [memoryList, setMemoryList] = createSignal<HTMLUListElement>()

  return (
    <Modal
      id={ModalId.subjectViewer}
      title={t(msg("Subject"))}
      icon={<Hash class="h-5 w-5 text-primary" />}
      initialSize={{ width: 540, height: 620 }}
    >
      <Show
        when={subjectViewerData()}
        fallback={
          <div class="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
            <p class="text-sm">
              <T>This subject could not be loaded.</T>
            </p>
            <button
              type="button"
              class="text-xs text-primary underline hover:decoration-2"
              onClick={closeModal}
            >
              <T>Close</T>
            </button>
          </div>
        }
      >
        {(subject) => (
          <div class="flex h-full flex-col overflow-hidden">
            <header class="border-b border-border px-5 py-4">
              <div class="flex items-start gap-2">
                <Hash class="mt-0.5 h-4 w-4 shrink-0 text-primary/80" />
                <h2 class="font-serif text-xl font-semibold leading-tight text-foreground">
                  {subject().name}
                </h2>
              </div>
              <Show when={displaySubjectDescription(subject().description)}>
                <p class="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground/80">
                  {displaySubjectDescription(subject().description)}
                </p>
              </Show>
            </header>

            <section class="flex-1 overflow-y-auto px-5 py-4">
              <div class="mb-3 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                <T>Memories</T>
              </div>

              <Show
                when={!memoriesQuery.isPending}
                fallback={
                  <div class="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                    <Loader2 class="h-4 w-4 animate-spin" />
                    <T>Loading memories…</T>
                  </div>
                }
              >
                <Show
                  when={memories().length > 0}
                  fallback={
                    <Show
                      when={!memoriesQuery.error}
                      fallback={
                        <p class="py-6 text-sm text-destructive">
                          <T>Failed to load memories for this subject.</T>
                        </p>
                      }
                    >
                      <p class="py-6 text-sm italic text-muted-foreground">
                        <T>No memories tagged with this subject yet.</T>
                      </p>
                    </Show>
                  }
                >
                  <ul ref={setMemoryList} class="space-y-2">
                    <For each={memories()} keyed={(memory) => memory.pairId}>
                      {(memory) => (
                        <li>
                          <button
                            type="button"
                            // aria-disabled keeps keyboard focus here while
                            // the memory loads, so the viewer can return it.
                            aria-disabled={
                              isMemoryLoading(memory().pairId)
                                ? "true"
                                : undefined
                            }
                            aria-busy={
                              isMemoryLoading(memory().pairId)
                                ? "true"
                                : undefined
                            }
                            onClick={() => {
                              if (isMemoryLoading(memory().pairId)) return
                              void viewMemory(memory().pairId)
                            }}
                            class="group flex w-full flex-col gap-1 rounded-lg border border-border bg-card/30 px-3 py-2.5 text-left transition-all hover:border-primary/30 hover:bg-muted aria-disabled:cursor-wait aria-disabled:opacity-60"
                            aria-label={t(msg("View memory: {{headline}}"), {
                              headline: memory().headline,
                            })}
                          >
                            <div class="flex items-start gap-2">
                              <Show
                                when={isMemoryLoading(memory().pairId)}
                                fallback={
                                  <MessageSquare class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70 group-hover:text-primary" />
                                }
                              >
                                <Loader2 class="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
                              </Show>
                              <span class="line-clamp-2 text-sm font-medium text-foreground">
                                {memory().headline}
                              </span>
                            </div>
                            <Show when={memory().description}>
                              <p class="line-clamp-2 pl-5 text-xs text-muted-foreground">
                                {memory().description}
                              </p>
                            </Show>
                            <Show when={memory().timestampFormatted}>
                              <span class="pl-5 text-[10px] text-muted-foreground/80">
                                {memory().timestampFormatted}
                              </span>
                            </Show>
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                  <SubjectMemoriesLoadMore
                    subject={subjectMemories}
                    list={memoryList}
                  />
                </Show>
              </Show>
            </section>
          </div>
        )}
      </Show>
    </Modal>
  )
}
