import { ChevronRight } from "lucide-solid"
import { createMemo, createSignal, For, Show } from "solid-js"

import type { ContentV2 } from "@/api/getMemories"
import {
  type FeedPairAddress,
  fetchFeedRecall,
  isConversationChanged,
} from "@/api/conversationFeed"
import { createLazyRead } from "@/lib/lazyRead"
import { useFeedChanged } from "./feedChanged"
import { msg, useT } from "@/i18n"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  buildMemoryResultPreview,
  formatMemoryDate,
} from "./memory-result-preview"
import {
  type RetrievalInfo,
  type SeedMemory,
  SeedMemoriesDisplay,
} from "./SeedMemoriesDisplay"

/** How many memories a starting reply names inline before "+N". */
const INLINE_PILLS = 2

interface RecalledMemoriesData {
  memories: SeedMemory[]
  retrieval?: RetrievalInfo
}

/**
 * The memories Ditto searched for before the prompt reached the model (the
 * reply's `seed_memories` part), or undefined when it recalled none.
 */
export function recalledMemories(
  parts: ContentV2[] | undefined
): RecalledMemoriesData | undefined {
  return parseRecalledMemories(seedMemoriesContent(parts))
}

const seedMemoriesContent = (parts: ContentV2[] | undefined) =>
  parts?.find((p) => p.type === "seed_memories")?.content

function parseRecalledMemories(
  content: string | undefined
): RecalledMemoriesData | undefined {
  if (!content) return undefined
  try {
    const parsed = JSON.parse(content) as Partial<RecalledMemoriesData>
    if (!Array.isArray(parsed?.memories) || parsed.memories.length === 0) {
      return undefined
    }
    // An entry without a pair ID has nothing to open.
    const memories = parsed.memories.filter(
      (memory): memory is SeedMemory => typeof memory?.pairID === "string"
    )
    if (memories.length === 0) return undefined
    return { memories, retrieval: parsed.retrieval }
  } catch {
    return undefined
  }
}

const byPairID = (memory: SeedMemory) => memory.pairID

/** One recall read per pair revision. */
const recallId = (address: FeedPairAddress) =>
  `${address.pairId}\0${address.revision}`

const memoryTitle = (memory: SeedMemory) =>
  buildMemoryResultPreview({ preview: memory.preview }).title

/**
 * What Ditto recalled before answering. Memory search is part of getting the
 * reply ready, not a tool the agent called, so it sits at the head of the
 * reply instead of in Details. While the reply starts it names the first few
 * memories, each of which opens; on the finished reply it stays as one quiet
 * line that opens the full list.
 */
export default function RecalledMemories(props: {
  parts: ContentV2[] | undefined
  /** The reply is still starting: name the memories inline. */
  starting: boolean
  /**
   * A bounded-feed turn sends only how many memories it recalled
   * (`seedMemoryCount`); the list is read from `/recall` when the popover
   * opens, and dropped when it closes.
   */
  feedCount?: number
  feedAddress?: FeedPairAddress
}) {
  const t = useT()
  // A streaming reply hands over a new parts array on every chunk. Parse only
  // when the recall itself changes, and key rows by pair ID, so the pills keep
  // their DOM while the answer streams in underneath them.
  const content = createMemo(() => seedMemoriesContent(props.parts))
  const local = createMemo(() => parseRecalledMemories(content()))
  const [open, setOpen] = createSignal(false)
  const [showRetrieval, setShowRetrieval] = createSignal(false)
  const feedChanged = useFeedChanged()
  const remote = createLazyRead(
    () =>
      open() && !local() && (props.feedCount ?? 0) > 0
        ? props.feedAddress
        : undefined,
    recallId,
    (address, signal) => fetchFeedRecall(address, signal),
    (error, address) => {
      if (isConversationChanged(error)) feedChanged(address)
    }
  )
  const data = createMemo<
    (RecalledMemoriesData & { count: number; loading?: boolean }) | undefined
  >(() => {
    const parsed = local()
    if (parsed) return { ...parsed, count: parsed.memories.length }
    const count = props.feedCount ?? 0
    if (count <= 0) return undefined
    // A reload at a new revision keeps the old list in `value` until the new
    // one lands; only the current revision's result is shown as loaded.
    const address = props.feedAddress
    const loaded =
      address && remote.valueId() === recallId(address)
        ? remote.value()
        : undefined
    return {
      count,
      loading: !loaded,
      memories: (loaded?.seedMemories ?? []).filter(
        (memory): memory is SeedMemory => typeof memory?.pairID === "string"
      ),
      retrieval: loaded?.retrievalMetadata as RetrievalInfo | undefined,
    }
  })

  const label = (count: number) =>
    count === 1
      ? t(msg("Recalled 1 memory"))
      : t(msg("Recalled {{count}} memories"), { count })

  return (
    <Show when={data()}>
      {(recalled) => {
        // Only a reply that recalled something needs the viewer.
        const { viewMemory } = useMemoryViewer()
        const openMemory = (memory: SeedMemory) => {
          setOpen(false)
          void viewMemory(memory.pairID)
        }
        const memories = () => recalled().memories
        const rest = () => memories().length - INLINE_PILLS
        return (
          <Popover open={open()} onOpenChange={setOpen}>
            <div
              class="chat-recalled-memories"
              data-testid="recalled-memories"
              data-starting={props.starting ? "" : undefined}
            >
              <PopoverTrigger
                class="chat-recalled-memories-label"
                data-testid="recalled-memories-trigger"
              >
                {label(recalled().count)}
                <Show when={!props.starting}>
                  <ChevronRight
                    class="chat-recalled-memories-chevron"
                    aria-hidden="true"
                  />
                </Show>
              </PopoverTrigger>
              <Show when={props.starting}>
                <For each={memories().slice(0, INLINE_PILLS)} keyed={byPairID}>
                  {(memory) => (
                    <button
                      type="button"
                      class="chat-recalled-memories-pill"
                      data-testid="recalled-memory-pill"
                      onClick={() => openMemory(memory())}
                    >
                      {memoryTitle(memory())}
                    </button>
                  )}
                </For>
                <Show when={rest() > 0}>
                  <button
                    type="button"
                    class="chat-recalled-memories-pill chat-recalled-memories-more"
                    data-testid="recalled-memories-more"
                    aria-label={t(msg("Show all recalled memories"))}
                    onClick={() => setOpen(true)}
                  >
                    {t(msg("+{{count}}"), { count: rest() })}
                  </button>
                </Show>
              </Show>
            </div>
            <PopoverPortal>
              <PopoverContent
                class="chat-recalled-memories-list w-80 p-1"
                data-testid="recalled-memories-list"
              >
                <ul class="max-h-80 overflow-y-auto">
                  <Show when={recalled().loading || remote.error()}>
                    <li
                      class="px-2.5 py-2 text-xs text-muted-foreground"
                      role="status"
                    >
                      <Show
                        when={remote.error()}
                        fallback={t(msg("Loading recalled memories…"))}
                      >
                        {t(msg("Couldn't load recalled memories."))}
                      </Show>
                    </li>
                  </Show>
                  <For each={memories()} keyed={byPairID}>
                    {(memory) => (
                      <li>
                        <button
                          type="button"
                          data-testid="recalled-memory-row"
                          class="flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md px-2.5 py-2 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                          onClick={() => openMemory(memory())}
                        >
                          <span class="w-full truncate text-sm text-foreground">
                            {memoryTitle(memory())}
                          </span>
                          <Show when={formatMemoryDate(memory().timestamp)}>
                            {(date) => (
                              <span class="text-xs text-muted-foreground">
                                {date()}
                              </span>
                            )}
                          </Show>
                        </button>
                      </li>
                    )}
                  </For>
                  <li class="mt-1 border-t border-border pt-1">
                    <button
                      type="button"
                      class="w-full rounded-md px-2.5 py-2 text-left text-xs text-muted-foreground hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                      aria-expanded={showRetrieval() ? "true" : "false"}
                      onClick={() => {
                        setShowRetrieval((shown) => !shown)
                      }}
                    >
                      {t(msg("How these were picked"))}
                    </button>
                    <Show when={showRetrieval()}>
                      <div class="px-1 pb-1">
                        <SeedMemoriesDisplay
                          memories={memories()}
                          retrieval={recalled().retrieval}
                        />
                      </div>
                    </Show>
                  </li>
                </ul>
              </PopoverContent>
            </PopoverPortal>
          </Popover>
        )
      }}
    </Show>
  )
}
