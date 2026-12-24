import { activePersonalPRThreadId } from "@/lib/codeThreads"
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
import { useHistoryImportChat } from "./historyImportChat"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useCloseEnclosingDialog } from "@/lib/overlayMount"
import { MemoryOrb } from "@/components/chat/MemoryOrb"
import { buildMemoryResultPreview } from "./memory-result-preview"
import {
  getDisambiguationHints,
  getProvenanceBadge,
  getTemporalBadge,
  hasChronologicalTrailContext,
} from "./memoryProvenance"
import type { RetrievalInfo, SeedMemory } from "./SeedMemoriesDisplay"

/** How many recalled memories show inline as pills before "+N". */
const INLINE_PILLS = 3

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

const recallId = (address: FeedPairAddress) =>
  `${address.pairId}\0${address.revision}`

const memoryTitle = (memory: SeedMemory) =>
  buildMemoryResultPreview({ preview: memory.preview }).title

/**
 * Clean inline Memory Card showing what Ditto remembered for this reply, with
 * the glowing Memory Orb and clickable memory pills — without developer
 * retrieval-score debug bars or cross-encoder telemetry.
 */
export default function RecalledMemories(props: {
  parts: ContentV2[] | undefined
  /** True while the reply is starting/streaming (pulses the Memory Orb). */
  starting: boolean
  /**
   * A bounded-feed turn sends only how many memories it recalled
   * (`seedMemoryCount`); the list is read from `/recall` when expanded.
   */
  feedCount?: number
  feedAddress?: FeedPairAddress
}) {
  const t = useT()
  const content = createMemo(() => seedMemoriesContent(props.parts))
  const local = createMemo(() => parseRecalledMemories(content()))
  const [expanded, setExpanded] = createSignal(false)
  const listId = `recalled-memories-${createUniqueId()}`
  const feedChanged = useFeedChanged()
  const remote = createLazyRead(
    () =>
      expanded() && !local() && (props.feedCount ?? 0) > 0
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

  return (
    <Show when={data()}>
      {(recalled) => {
        const { viewMemory } = useMemoryViewer(useHistoryImportChat()?.recalled)
        const closeDialog = useCloseEnclosingDialog()
        const openMemory = (memory: SeedMemory) => {
          closeDialog()
          void viewMemory(memory.pairID)
        }
        const memories = () => recalled().memories
        const hasTrailContext = createMemo(() =>
          hasChronologicalTrailContext(memories())
        )
        const visibleMemories = () =>
          expanded()
            ? memories()
            : memories().slice(0, activePersonalPRThreadId() ? 0 : INLINE_PILLS)
        const hiddenCount = () =>
          expanded()
            ? 0
            : Math.max(0, recalled().count - visibleMemories().length)

        return (
          <div
            class="chat-memory-card not-prose"
            data-testid="recalled-memories"
            data-starting={props.starting ? "" : undefined}
          >
            <MemoryOrb
              size={44}
              pulse={props.starting}
              hold={!props.starting}
            />
            <div class="chat-memory-card-body">
              <div class="chat-memory-card-title">{t(msg("Remembered"))}</div>
              <div
                id={listId}
                class="chat-memory-card-tags"
                data-testid="recalled-memories-list"
              >
                <For each={visibleMemories()} keyed={byPairID}>
                  {(memory) => {
                    const provenance = () =>
                      getProvenanceBadge(memory(), t, { compact: true })
                    const temporal = () =>
                      getTemporalBadge(memory(), hasTrailContext(), t)
                    const disambiguations = () =>
                      getDisambiguationHints(memory(), t)
                    const isMuted = () => temporal()?.muted === true
                    return (
                      <button
                        type="button"
                        class={
                          isMuted()
                            ? "chat-memory-card-pill chat-memory-card-pill--muted"
                            : "chat-memory-card-pill"
                        }
                        data-testid="recalled-memory-pill"
                        data-match-kind={
                          provenance() ? memory().matchKind : undefined
                        }
                        data-temporal-state={
                          temporal()
                            ? (memory().temporalState ?? temporal()?.state)
                            : undefined
                        }
                        data-correction-link={temporal()?.correctionLink}
                        title={
                          [
                            provenance()?.tooltip,
                            temporal()?.tooltip,
                            ...disambiguations().map((hint) => hint.tooltip),
                          ]
                            .filter(Boolean)
                            .join(" · ") || undefined
                        }
                        onClick={() => openMemory(memory())}
                      >
                        <span class="chat-memory-card-pill-label">
                          {memoryTitle(memory())}
                        </span>
                        <Show when={provenance()}>
                          {(badge) => (
                            <span
                              class="chat-memory-card-badge"
                              data-testid="recalled-memory-provenance"
                            >
                              {badge().label}
                            </span>
                          )}
                        </Show>
                        <For each={disambiguations()}>
                          {(hint) => (
                            <span
                              class="chat-memory-card-badge chat-memory-card-badge--hint"
                              title={hint.tooltip}
                              data-testid="recalled-memory-disambiguation"
                            >
                              {hint.label}
                            </span>
                          )}
                        </For>
                        <Show when={temporal()}>
                          {(badge) => (
                            <span
                              class={
                                badge().muted
                                  ? "chat-memory-card-badge chat-memory-card-badge--temporal-muted"
                                  : "chat-memory-card-badge chat-memory-card-badge--temporal-current"
                              }
                              data-testid="recalled-memory-temporal"
                            >
                              {badge().label}
                            </span>
                          )}
                        </Show>
                      </button>
                    )
                  }}
                </For>
                <Show when={hiddenCount() > 0 || expanded()}>
                  <button
                    type="button"
                    class="chat-memory-card-pill chat-memory-card-more"
                    data-testid="recalled-memories-trigger"
                    aria-expanded={expanded() ? "true" : "false"}
                    aria-controls={listId}
                    onClick={() => setExpanded(!expanded())}
                  >
                    {expanded()
                      ? t(msg("Show fewer"))
                      : memories().length === 0
                        ? recalled().count === 1
                          ? t(msg("1 memory"))
                          : t(msg("{{count}} memories"), {
                              count: recalled().count,
                            })
                        : t(msg("+{{count}}"), { count: hiddenCount() })}
                  </button>
                </Show>
                <Show
                  when={expanded() && recalled().loading && !remote.error()}
                >
                  <span class="chat-memory-card-status" role="status">
                    {t(msg("Loading…"))}
                  </span>
                </Show>
                <Show when={expanded() && remote.error()}>
                  <span class="chat-memory-card-status" role="status">
                    {t(msg("Couldn't load memories."))}
                  </span>
                </Show>
              </div>
            </div>
          </div>
        )
      }}
    </Show>
  )
}
