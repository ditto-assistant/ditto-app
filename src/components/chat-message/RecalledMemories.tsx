import { ChevronRight } from "lucide-solid"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"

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
import { useCloseEnclosingDialog } from "@/lib/overlayMount"
import {
  buildMemoryResultPreview,
  formatMemoryDate,
} from "./memory-result-preview"
import {
  type RetrievalInfo,
  SeedMemoriesDisplay,
  type SeedMemory,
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
 * line that expands the full list in place.
 */
export default function RecalledMemories(props: {
  parts: ContentV2[] | undefined
  /** The reply is still starting: name the memories inline. */
  starting: boolean
  /**
   * A bounded-feed turn sends only how many memories it recalled
   * (`seedMemoryCount`); the list is read from `/recall` when it is
   * expanded, and dropped when it collapses.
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
  const listId = `recalled-memories-${createUniqueId()}`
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
        // The viewer is its own window. Read inside a dialog (an agent
        // message's audit view), the reply closes that dialog first, or the
        // viewer opens underneath it.
        const closeDialog = useCloseEnclosingDialog()
        const openMemory = (memory: SeedMemory) => {
          closeDialog()
          void viewMemory(memory.pairID)
        }
        const memories = () => recalled().memories
        const rest = () => memories().length - INLINE_PILLS
        return (
          <div class="chat-recalled-memories-block">
            <div
              class="chat-recalled-memories"
              data-testid="recalled-memories"
              data-starting={props.starting ? "" : undefined}
            >
              <button
                type="button"
                class="chat-recalled-memories-label"
                data-testid="recalled-memories-trigger"
                aria-expanded={open() ? "true" : "false"}
                // The list is unmounted while collapsed: point at it only
                // while it exists.
                aria-controls={open() ? listId : undefined}
                onClick={() => setOpen((shown) => !shown)}
              >
                {label(recalled().count)}
                <Show when={!props.starting}>
                  <ChevronRight
                    class="chat-recalled-memories-chevron"
                    aria-hidden="true"
                  />
                </Show>
              </button>
              <Show when={props.starting && !open()}>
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
            {/* Opens in place, like Details: a floating list was clipped by
                and layered under the surfaces a reply is read in. */}
            <Show when={open()}>
              <div
                id={listId}
                class="chat-recalled-memories-list"
                data-testid="recalled-memories-list"
              >
                <Show when={recalled().loading || remote.error()}>
                  <p class="chat-recalled-memories-status" role="status">
                    <Show
                      when={remote.error()}
                      fallback={t(msg("Loading recalled memories…"))}
                    >
                      {t(msg("Couldn't load recalled memories."))}
                    </Show>
                  </p>
                </Show>
                <ul>
                  <For each={memories()} keyed={byPairID}>
                    {(memory) => (
                      <li>
                        <button
                          type="button"
                          class="chat-recalled-memory-row"
                          data-testid="recalled-memory-row"
                          onClick={() => openMemory(memory())}
                        >
                          <span class="chat-recalled-memory-title">
                            {memoryTitle(memory())}
                          </span>
                          <Show when={formatMemoryDate(memory().timestamp)}>
                            {(date) => (
                              <span class="chat-recalled-memory-date">
                                {date()}
                              </span>
                            )}
                          </Show>
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
                <Show when={!recalled().loading && memories().length > 0}>
                  <button
                    type="button"
                    class="chat-recalled-memories-why"
                    aria-expanded={showRetrieval() ? "true" : "false"}
                    onClick={() => {
                      setShowRetrieval((shown) => !shown)
                    }}
                  >
                    {t(msg("How these were picked"))}
                  </button>
                  <Show when={showRetrieval()}>
                    <SeedMemoriesDisplay
                      memories={memories()}
                      retrieval={recalled().retrieval}
                    />
                  </Show>
                </Show>
              </div>
            </Show>
          </div>
        )
      }}
    </Show>
  )
}
