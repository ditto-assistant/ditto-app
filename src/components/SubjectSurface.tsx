import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import { useQuery } from "@tanstack/solid-query"
import { ArrowLeft, Hash, Loader2, MessageSquare, Search } from "lucide-solid"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { getComprehensivePairDetails, getPairIdsBySubjectId } from "@/api/kg"
import { useAuth } from "@/hooks/useAuth"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import {
  type ActiveSubjectData,
  activeSubjectData,
  requestMainAgent,
  requestSubjectView,
} from "@/hooks/useHomeScreen"
import { cn } from "@/lib/utils"

const FIVE_MINUTES_MS = 5 * 60 * 1000
const MEMORY_LIMIT = 25
const HEADLINE_MAX_LEN = 100
const TITLE_FALLBACK = "Memory Pair"

interface SubjectMemoryItem {
  pairId: string
  headline: string
  description: string
  timestamp: string | null
  timestampFormatted: string
}

function truncate(text: string, max = HEADLINE_MAX_LEN): string {
  const trimmed = text.trim()
  return trimmed.length > max ? trimmed.slice(0, max) + "…" : trimmed
}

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

/**
 * Full-page subject browser surface.
 * When no subject is selected, shows the browsable list of all subjects.
 * When a subject is selected, shows its linked memories.
 */
const SubjectSurface: Component = () => {
  const subject = activeSubjectData
  const isDetailView = createMemo(() => {
    const s = subject()
    return s != null && s.id !== ""
  })

  return (
    <section
      class="main-surface-shell"
      aria-label="Subjects"
      data-main-surface="subject"
    >
      <Show when={isDetailView()} fallback={<SubjectBrowser />}>
        <SubjectDetail subject={subject()!} />
      </Show>
    </section>
  )
}

export default SubjectSurface

// ---------------------------------------------------------------------------
// Subject Browser — paginated list of all subjects
// ---------------------------------------------------------------------------

const SubjectBrowser: Component = () => {
  const topSubjects = useTopSubjects()
  const [filterText, setFilterText] = createSignal("")

  const filteredSubjects = createMemo(() => {
    const term = filterText().trim().toLowerCase()
    if (!term) return topSubjects.subjects()
    return topSubjects
      .subjects()
      .filter((s) => s.subjectText.toLowerCase().includes(term))
  })

  return (
    <>
      <div class="main-surface-header">
        <div class="flex items-center gap-3 min-w-0">
          <Button
            variant="ghost"
            size="icon"
            class="h-9 w-9 rounded-full md:hidden"
            onClick={requestMainAgent}
            aria-label="Back to chat"
            title="Back to chat"
          >
            <ArrowLeft class="h-4 w-4 text-primary" />
          </Button>
          <Hash class="h-5 w-5 text-primary" />
          <div class="min-w-0">
            <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Knowledge Graph
            </p>
            <h1 class="truncate font-serif text-xl font-bold text-foreground">
              Subjects
              <Show when={topSubjects.totalCount() > 0}>
                <span class="ml-2 text-base font-normal text-muted-foreground">
                  ({topSubjects.totalCount()})
                </span>
              </Show>
            </h1>
          </div>
        </div>
      </div>

      <div class="main-surface-body">
        <div class="mx-auto w-full max-w-2xl px-4 py-4">
          {/* Search filter */}
          <div class="relative mb-4">
            <Search class="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Filter subjects..."
              value={filterText()}
              onInput={(e) => setFilterText(e.currentTarget.value)}
              class={cn(
                "w-full rounded-lg border border-border bg-background py-2 pl-9 pr-3 text-sm",
                "placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/35"
              )}
              aria-label="Filter subjects"
            />
          </div>

          <Show
            when={!topSubjects.isLoading()}
            fallback={
              <div class="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                <Loader2 class="h-4 w-4 animate-spin" />
                Loading subjects…
              </div>
            }
          >
            <Show
              when={filteredSubjects().length > 0}
              fallback={
                <div class="py-12 text-center text-sm text-muted-foreground">
                  {filterText().trim()
                    ? "No subjects match your filter"
                    : "No subjects yet. Start chatting to build your knowledge graph."}
                </div>
              }
            >
              <ul class="space-y-1.5" role="list">
                <For each={filteredSubjects()}>
                  {(subject) => (
                    <li>
                      <button
                        type="button"
                        onClick={() =>
                          requestSubjectView({
                            id: subject.id,
                            name: subject.subjectText,
                            description: subject.description,
                            pairCount: subject.pairCount,
                          })
                        }
                        class={cn(
                          "group flex w-full items-center gap-3 rounded-lg border border-border bg-card/30 px-4 py-3",
                          "text-left transition-all hover:border-primary/30 hover:bg-muted"
                        )}
                        aria-label={`View subject: ${subject.subjectText}`}
                      >
                        <Hash class="h-4 w-4 shrink-0 text-primary/70 group-hover:text-primary" />
                        <div class="flex-1 min-w-0">
                          <div class="text-sm font-medium text-foreground truncate">
                            {subject.subjectText}
                          </div>
                          <Show when={subject.description}>
                            <p class="mt-0.5 text-xs text-muted-foreground line-clamp-1">
                              {subject.description}
                            </p>
                          </Show>
                        </div>
                        <Show when={subject.pairCount != null}>
                          <Badge
                            variant="secondary"
                            class="shrink-0 text-[10px] px-1.5 py-0 h-5"
                          >
                            {subject.pairCount}
                          </Badge>
                        </Show>
                      </button>
                    </li>
                  )}
                </For>
              </ul>

              <Show when={topSubjects.hasNextPage()}>
                <div class="flex justify-center pt-4">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => topSubjects.fetchNextPage()}
                    disabled={topSubjects.isFetchingNextPage()}
                  >
                    <Show
                      when={!topSubjects.isFetchingNextPage()}
                      fallback={
                        <>
                          <Loader2 class="h-3.5 w-3.5 animate-spin mr-2" />
                          Loading…
                        </>
                      }
                    >
                      Load more
                    </Show>
                  </Button>
                </div>
              </Show>
            </Show>
          </Show>
        </div>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Subject Detail — shows all memories for a single subject
// ---------------------------------------------------------------------------

const SubjectDetail: Component<{ subject: ActiveSubjectData }> = (props) => {
  const { user } = useAuth()
  const { viewMemory, isLoading: isMemoryLoading } = useMemoryViewer()

  const memoriesQuery = useQuery<SubjectMemoryItem[]>(() => ({
    queryKey: ["subject-memories", user()?.uid ?? "anon", props.subject.id],
    queryFn: async () => {
      const pairsResult = await getPairIdsBySubjectId(props.subject.id)
      if ("err" in pairsResult) throw pairsResult.err
      const pairIds = pairsResult.ok.pairIds.slice(0, MEMORY_LIMIT)
      if (pairIds.length === 0) return []
      const detailsResult = await getComprehensivePairDetails({
        pairIDs: pairIds,
      })
      if ("err" in detailsResult) throw detailsResult.err
      return Object.entries(detailsResult.ok)
        .map(([pairId, d]) => {
          const headline = getMemoryHeadline(d)
          const description = d.description.trim()
          return {
            pairId,
            headline,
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
    enabled: !!user()?.uid && !!props.subject.id,
    staleTime: FIVE_MINUTES_MS,
  }))

  return (
    <>
      <div class="main-surface-header">
        <div class="flex items-center gap-3 min-w-0">
          <Button
            variant="ghost"
            size="icon"
            class="h-9 w-9 rounded-full"
            onClick={() => requestSubjectView({ id: "", name: "" })}
            aria-label="Back to subjects"
            title="Back to subjects"
          >
            <ArrowLeft class="h-4 w-4 text-primary" />
          </Button>
          <Hash class="h-5 w-5 text-primary" />
          <div class="min-w-0">
            <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Subject
            </p>
            <h1 class="truncate font-serif text-xl font-bold text-foreground">
              {props.subject.name}
            </h1>
          </div>
        </div>
      </div>

      <div class="main-surface-body">
        <div class="mx-auto w-full max-w-2xl px-4 py-4">
          <Show when={props.subject.description}>
            <p class="mb-4 whitespace-pre-wrap text-sm leading-relaxed text-foreground/80">
              {props.subject.description}
            </p>
          </Show>

          <div class="mb-3 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Memories
            <Show when={memoriesQuery.data?.length}>
              {" "}
              ({memoriesQuery.data!.length})
            </Show>
          </div>

          <Show
            when={!memoriesQuery.isLoading}
            fallback={
              <div class="flex items-center gap-2 py-8 text-sm text-muted-foreground">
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
                    <p class="py-8 text-sm text-destructive">
                      Failed to load memories for this subject.
                    </p>
                  }
                >
                  <p class="py-8 text-sm italic text-muted-foreground">
                    No memories tagged with this subject yet.
                  </p>
                </Show>
              }
            >
              <ul class="space-y-2" role="list">
                <For each={memoriesQuery.data}>
                  {(memory) => (
                    <li>
                      <button
                        type="button"
                        disabled={isMemoryLoading(memory.pairId)}
                        onClick={() => viewMemory(memory.pairId)}
                        class={cn(
                          "group flex w-full flex-col gap-1 rounded-lg border border-border bg-card/30 px-4 py-3",
                          "text-left transition-all hover:border-primary/30 hover:bg-muted",
                          "disabled:cursor-wait disabled:opacity-60"
                        )}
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
                          <p class="line-clamp-2 pl-5.5 text-xs text-muted-foreground">
                            {memory.description}
                          </p>
                        </Show>
                        <Show when={memory.timestampFormatted}>
                          <span class="pl-5.5 text-[10px] text-muted-foreground/80">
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
        </div>
      </div>
    </>
  )
}
