import { useQuery } from "@tanstack/solid-query"
import { Hash, Loader2, MessageSquare } from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import { getComprehensivePairDetails, getPairIdsBySubjectId } from "@/api/kg"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useAuth } from "@/hooks/useAuth"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { subjectViewerData } from "@/hooks/useSubjectViewer"
import Modal from "./Modal"

const FIVE_MINUTES_MS = 5 * 60 * 1000
const MEMORY_LIMIT = 25
const HEADLINE_MAX_LEN = 100

// Schema fallback for null titles — strip and derive a real headline instead.
const TITLE_FALLBACK = "Memory Pair"

interface SubjectMemoryItem {
  pairId: string
  headline: string
  /** Description is only rendered when distinct from the headline. */
  description: string
  timestamp: string | null
  timestampFormatted: string
}

function truncate(text: string, max = HEADLINE_MAX_LEN): string {
  const trimmed = text.trim()
  return trimmed.length > max ? trimmed.slice(0, max) + "…" : trimmed
}

/** Build a meaningful first-line label for a memory pair.
 *  Backend titles are often null (rendered "Memory Pair" by the schema
 *  transform), so we prefer a preview of the user's prompt when no real
 *  title exists. */
function getMemoryHeadline(detail: {
  title: string
  description: string
  input?: unknown
}): string {
  const title = detail.title.trim()
  if (title && title !== TITLE_FALLBACK) return title

  const input = detail.input as
    | Array<{ type?: string; content?: string }>
    | undefined
  const textPart = input?.find(
    (part) =>
      part?.type === "text" &&
      typeof part.content === "string" &&
      part.content.trim().length > 0
  )
  if (textPart?.content) return truncate(textPart.content)

  const description = detail.description.trim()
  if (description) return truncate(description)

  return "Untitled memory"
}

export default function SubjectModal() {
  const { user } = useAuth()
  const { viewMemory, isLoading: isMemoryLoading } = useMemoryViewer()
  const { createCloseHandler } = useModal()
  const closeModal = createCloseHandler(ModalId.subjectViewer)

  const subjectId = createMemo(() => subjectViewerData()?.id)

  const memoriesQuery = useQuery<SubjectMemoryItem[]>(() => ({
    queryKey: [
      "subject-memories",
      user()?.uid ?? "anon",
      activeGraphAlias(),
      subjectId() ?? "",
    ],
    queryFn: async () => {
      const id = subjectId()
      if (!id) return []
      const kg = activeGraphAlias()
      const pairsResult = await getPairIdsBySubjectId(id, kg)
      if ("err" in pairsResult) throw pairsResult.err
      const pairIds = pairsResult.ok.pairIds.slice(0, MEMORY_LIMIT)
      if (pairIds.length === 0) return []
      const detailsResult = await getComprehensivePairDetails({
        pairIDs: pairIds,
        kg,
      })
      if ("err" in detailsResult) throw detailsResult.err
      return Object.entries(detailsResult.ok)
        .map(([pairId, d]) => {
          const headline = getMemoryHeadline(d)
          const description = d.description.trim()
          return {
            pairId,
            headline,
            // Suppress the second line when it would just repeat the headline.
            description: description === headline ? "" : description,
            timestamp: d.timestamp,
            timestampFormatted: d.timestampFormatted,
          }
        })
        .sort(
          (a, b) =>
            new Date(b.timestamp ?? 0).getTime() -
            new Date(a.timestamp ?? 0).getTime()
        )
    },
    enabled: !!user()?.uid && !!subjectId(),
    staleTime: FIVE_MINUTES_MS,
  }))

  return (
    <Modal
      id={ModalId.subjectViewer}
      title="Subject"
      icon={<Hash class="h-5 w-5 text-primary" />}
      initialSize={{ width: 540, height: 620 }}
    >
      <Show
        when={subjectViewerData()}
        fallback={
          <div class="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
            <p class="text-sm">This subject could not be loaded.</p>
            <button
              type="button"
              class="text-xs text-primary hover:underline"
              onClick={closeModal}
            >
              Close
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
              <Show when={subject().description}>
                <p class="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground/80">
                  {subject().description}
                </p>
              </Show>
            </header>

            <section class="flex-1 overflow-y-auto px-5 py-4">
              <div class="mb-3 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Memories
              </div>

              <Show
                when={!memoriesQuery.isLoading}
                fallback={
                  <div class="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                    <Loader2 class="h-4 w-4 animate-spin" />
                    Loading memories…
                  </div>
                }
              >
                <Show
                  when={memoriesQuery.data && memoriesQuery.data.length > 0}
                  fallback={
                    <Show
                      when={!memoriesQuery.error}
                      fallback={
                        <p class="py-6 text-sm text-destructive">
                          Failed to load memories for this subject.
                        </p>
                      }
                    >
                      <p class="py-6 text-sm italic text-muted-foreground">
                        No memories tagged with this subject yet.
                      </p>
                    </Show>
                  }
                >
                  <ul class="space-y-2">
                    <For each={memoriesQuery.data}>
                      {(memory) => (
                        <li>
                          <button
                            type="button"
                            disabled={isMemoryLoading(memory.pairId)}
                            onClick={() => viewMemory(memory.pairId)}
                            class="group flex w-full flex-col gap-1 rounded-lg border border-border bg-card/30 px-3 py-2.5 text-left transition-all hover:border-primary/30 hover:bg-muted disabled:cursor-wait disabled:opacity-60"
                            aria-label={`View memory: ${memory.headline}`}
                          >
                            <div class="flex items-start gap-2">
                              <Show
                                when={isMemoryLoading(memory.pairId)}
                                fallback={
                                  <MessageSquare class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70 group-hover:text-primary" />
                                }
                              >
                                <Loader2 class="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
                              </Show>
                              <span class="line-clamp-2 text-sm font-medium text-foreground">
                                {memory.headline}
                              </span>
                            </div>
                            <Show when={memory.description}>
                              <p class="line-clamp-2 pl-5 text-xs text-muted-foreground">
                                {memory.description}
                              </p>
                            </Show>
                            <Show when={memory.timestampFormatted}>
                              <span class="pl-5 text-[10px] text-muted-foreground/80">
                                {memory.timestampFormatted}
                              </span>
                            </Show>
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </Show>
            </section>
          </div>
        )}
      </Show>
    </Modal>
  )
}
