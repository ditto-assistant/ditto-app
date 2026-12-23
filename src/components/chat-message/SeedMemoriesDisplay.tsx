import type { DittoAppIcon } from "@/components/shell/AppIcons"
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BrainCircuit,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  GitBranch,
  Lightbulb,
  Link2,
  MessageSquare,
  Minus,
  Repeat,
  Search,
  Sparkles,
  Target,
} from "@/components/shell/AppIcons"
import {
  Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { createStore } from "solid-js"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { msg, T, useT, Var } from "@/i18n"
import {
  buildMemoryResultPreview,
  formatMemoryDate,
} from "./memory-result-preview"
import {
  getDisambiguationHints,
  getProvenanceBadge,
  getTemporalBadge,
  hasChronologicalTrailContext,
} from "./memoryProvenance"
import type {
  DisambiguatedName,
  MemoryMatchKind,
  MemoryTemporalState,
} from "@/types/memory"

export interface SeedMemory {
  pairID: string
  parent?: string
  preview?: string
  timestamp?: string
  cosineSim?: number
  recencyScore?: number
  frequencyScore?: number
  compositeScore?: number
  // V2 per-memory signals
  recencyExp?: number
  subjectSemMatch?: number
  sessionContinuity?: number
  neighborDensity?: number
  // Cross-encoder rerank provenance (present only when the reranker reordered
  // this memory). crossEncoderScore is a 0-1 relevance; rankBefore/rankAfter are
  // 1-based positions before and after the cross-encoder fused the order.
  reranked?: boolean
  crossEncoderScore?: number
  rankBefore?: number
  rankAfter?: number
  // Which candidate arm surfaced this memory: "vector" (semantic embedding
  // search), "lexical" (full-text keyword search), or "hybrid" (both arms
  // returned it). vectorRank/lexicalRank are 1-based positions within each arm,
  // absent when that arm missed it. lexicalScore is a raw ts_rank — an ordering,
  // NOT a 0-1 relevance, so it is never rendered as a percentage.
  retrievedBy?: "vector" | "lexical" | "hybrid"
  lexicalScore?: number
  vectorRank?: number
  lexicalRank?: number
  // The matched span from the keyword arm. Matched terms are wrapped in
  // U+E000/U+E001 rather than markup, so this string is rendered by splitting on
  // those sentinels — it can never carry HTML into the DOM.
  lexicalSnippet?: string
  lexicalTerms?: number
  // Multi-hop retrieval provenance & chronological trail state (optional)
  matchKind?: MemoryMatchKind
  bridgeTerm?: string
  linkedDate?: string
  temporalState?: MemoryTemporalState
  supersededBy?: string
  correctsMemoryID?: string
  correctedByMemoryID?: string
  disambiguated_names?: DisambiguatedName[]
}

export interface RetrievalInfo {
  w1Similarity: number
  w2Recency: number
  w3Frequency: number
  predictedIntent: string
  // V2 weights
  v2Cosine?: number
  v2RecencyLinear?: number
  v2RecencyExp?: number
  v2SubjectFrequency?: number
  v2SubjectSemMatch?: number
  v2SessionContinuity?: number
  v2NeighborDensity?: number
  v2Scale?: number
  variant?: string
  // True when the in-process cross-encoder reordered the candidate pool.
  reranked?: boolean
  // True when the full-text (keyword) arm ran and was fused with the semantic
  // one. False means the pool is semantic-only — either the message had no
  // indexable terms or the keyword arm failed — so per-memory `retrievedBy`
  // must not be presented as a real comparison between arms.
  hybrid?: boolean
  // How many of the recalled memories the keyword arm surfaced.
  lexicalHits?: number
  multiHopHits?: number
}

interface SeedMemoriesDisplayProps {
  memories: SeedMemory[]
  retrieval?: RetrievalInfo
}

interface MemoryNodeData {
  pairID: string
  parent?: string
  preview?: string
  timestamp?: string
  cosineSim?: number
  recencyScore?: number
  frequencyScore?: number
  compositeScore?: number
  recencyExp?: number
  subjectSemMatch?: number
  sessionContinuity?: number
  neighborDensity?: number
  reranked?: boolean
  crossEncoderScore?: number
  rankBefore?: number
  rankAfter?: number
  retrievedBy?: "vector" | "lexical" | "hybrid"
  lexicalScore?: number
  vectorRank?: number
  lexicalRank?: number
  lexicalSnippet?: string
  lexicalTerms?: number
  matchKind?: MemoryMatchKind
  bridgeTerm?: string
  linkedDate?: string
  temporalState?: MemoryTemporalState
  supersededBy?: string
  correctsMemoryID?: string
  correctedByMemoryID?: string
  disambiguated_names?: DisambiguatedName[]
  children: string[]
}

interface MemoryNodeProps {
  pairID: string
  depth: number
  memoryMap: () => Map<string, MemoryNodeData>
  expandedNodes: Record<string, boolean>
  isLoading: (pairID: string) => boolean
  onToggleExpansion: (pairID: string) => void
  onViewMemory: (pairID: string) => void
  showScores: boolean
  isV2: boolean
  hasTrailContext: boolean
  retrieval?: RetrievalInfo
}

/** Format a 0-1 score as a percentage string */
function pct(v: number | undefined): string {
  if (v == null || v === 0) return "--"
  return `${(v * 100).toFixed(0)}%`
}

/** Small colored bar representing a 0-1 value */
function ScoreBar(props: { value: number; color: string; label: string }) {
  return (
    <div class="flex items-center gap-1.5 text-[10px] text-muted-foreground">
      <span class="w-16 text-right">{props.label}</span>
      <div class="w-12 h-1.5 bg-muted rounded-full overflow-hidden">
        <div
          class={`h-full rounded-full ${props.color}`}
          style={{ width: `${Math.min(props.value * 100, 100)}%` }}
        />
      </div>
      <span class="w-7 tabular-nums">{pct(props.value)}</span>
    </div>
  )
}

/** How far the cross-encoder moved a memory from its composite position. */
function RankMovementChip(props: { before: number; after: number }) {
  const t = useT()
  const delta = () => props.before - props.after // positive = promoted
  return (
    <Switch>
      <Match when={delta() > 0}>
        <span
          class="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-100/60 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300"
          title={
            delta() === 1
              ? t(
                  msg(
                    "Cross-encoder promoted this {{n}} spot (was #{{before}}, now #{{after}})"
                  ),
                  { n: delta(), before: props.before, after: props.after }
                )
              : t(
                  msg(
                    "Cross-encoder promoted this {{n}} spots (was #{{before}}, now #{{after}})"
                  ),
                  { n: delta(), before: props.before, after: props.after }
                )
          }
        >
          <ArrowUp size={10} />
          {delta()}
        </span>
      </Match>
      <Match when={delta() < 0}>
        <span
          class="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-rose-100/60 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300"
          title={
            -delta() === 1
              ? t(
                  msg(
                    "Cross-encoder demoted this {{n}} spot (was #{{before}}, now #{{after}})"
                  ),
                  { n: -delta(), before: props.before, after: props.after }
                )
              : t(
                  msg(
                    "Cross-encoder demoted this {{n}} spots (was #{{before}}, now #{{after}})"
                  ),
                  { n: -delta(), before: props.before, after: props.after }
                )
          }
        >
          <ArrowDown size={10} />
          {-delta()}
        </span>
      </Match>
      <Match when={true}>
        <span
          class="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
          title={t(msg("Cross-encoder kept this at #{{after}}"), {
            after: props.after,
          })}
        >
          <Minus size={10} />
          <T>held</T>
        </span>
      </Match>
    </Switch>
  )
}

/**
 * Which search found this memory. Two independent arms run per message —
 * semantic (embedding similarity) and keyword (full-text) — and their rankings
 * are fused, so "both" is a stronger signal than either alone. Ranks are shown
 * in the tooltip because the keyword score is a raw ts_rank: an ordering, not a
 * percentage.
 */
function RetrievalSourceChip(props: {
  retrievedBy: "vector" | "lexical" | "hybrid"
  vectorRank?: number
  lexicalRank?: number
}) {
  const t = useT()
  const ranks = () => {
    const parts: string[] = []
    if ((props.vectorRank ?? 0) > 0)
      parts.push(t(msg("semantic #{{rank}}"), { rank: props.vectorRank ?? 0 }))
    if ((props.lexicalRank ?? 0) > 0)
      parts.push(t(msg("keyword #{{rank}}"), { rank: props.lexicalRank ?? 0 }))
    return parts.length > 0 ? ` (${parts.join(", ")})` : ""
  }
  return (
    <Switch>
      <Match when={props.retrievedBy === "hybrid"}>
        <span
          class="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-100/70 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300"
          title={t(
            msg(
              "Both searches found this — semantic similarity and an exact keyword match{{ranks}}"
            ),
            { ranks: ranks() }
          )}
        >
          <Sparkles size={10} />
          <Search size={10} />
          <T>Both</T>
        </span>
      </Match>
      <Match when={props.retrievedBy === "lexical"}>
        <span
          class="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-cyan-100/70 dark:bg-cyan-900/30 text-cyan-700 dark:text-cyan-300"
          title={t(
            msg(
              "Keyword search found this — it matches your exact words. The semantic search missed it{{ranks}}"
            ),
            { ranks: ranks() }
          )}
        >
          <Search size={10} />
          <T>Keyword</T>
        </span>
      </Match>
      <Match when={props.retrievedBy === "vector"}>
        <span
          class="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-blue-100/60 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300"
          title={t(
            msg(
              "Semantic search found this — it means something similar, without matching your words{{ranks}}"
            ),
            { ranks: ranks() }
          )}
        >
          <Sparkles size={10} />
          <T>Semantic</T>
        </span>
      </Match>
    </Switch>
  )
}

/**
 * The matched span from the keyword search, with each matched term wrapped in
 * U+E000/U+E001. Splitting on those private-use code points and building the
 * elements here means the snippet is always rendered as text — Postgres never
 * hands us markup, and none can be injected through memory content.
 */
const HIGHLIGHT_START = "\ue000"
const HIGHLIGHT_STOP = "\ue001"

function MatchedSnippet(props: { snippet: string }) {
  const segments = () => {
    const out: Array<{ text: string; matched: boolean }> = []
    for (const chunk of props.snippet.split(HIGHLIGHT_START)) {
      const stop = chunk.indexOf(HIGHLIGHT_STOP)
      if (stop === -1) {
        out.push({ text: chunk, matched: false })
        continue
      }
      out.push({ text: chunk.slice(0, stop), matched: true })
      out.push({
        text: chunk.slice(stop + HIGHLIGHT_STOP.length),
        matched: false,
      })
    }
    return out.filter((segment) => segment.text !== "")
  }
  return (
    <span>
      <For each={segments()}>
        {(segment) =>
          segment.matched ? (
            <mark class="bg-cyan-200/70 dark:bg-cyan-700/50 text-cyan-900 dark:text-cyan-100 rounded-[2px] px-0.5">
              {segment.text}
            </mark>
          ) : (
            <span>{segment.text}</span>
          )
        }
      </For>
    </span>
  )
}

/** Colored reason pill explaining why a memory was recalled */
function ReasonTag(props: {
  icon: DittoAppIcon
  label: string
  color: string
  bgColor: string
}) {
  const Icon = props.icon
  return (
    <span
      class={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-medium ${props.color} ${props.bgColor}`}
    >
      <Icon size={9} />
      {props.label}
    </span>
  )
}

/** Compute per-memory reason tags based on weighted contributions */
function memoryReasonTags(
  node: MemoryNodeData,
  retrieval: RetrievalInfo | undefined
): Array<{
  icon: DittoAppIcon
  label: string
  color: string
  bgColor: string
}> {
  if (!retrieval?.variant || retrieval.variant !== "v2") return []

  const tags: Array<{
    icon: DittoAppIcon
    label: string
    color: string
    bgColor: string
  }> = []

  const cosineW = retrieval.v2Cosine ?? 0
  const subjSemW = retrieval.v2SubjectSemMatch ?? 0
  const recLinW = retrieval.v2RecencyLinear ?? 0
  const recExpW = retrieval.v2RecencyExp ?? 0
  const sessW = retrieval.v2SessionContinuity ?? 0
  const freqW = retrieval.v2SubjectFrequency ?? 0
  const neighW = retrieval.v2NeighborDensity ?? 0

  const meaningContrib =
    cosineW * (node.cosineSim ?? 0) + subjSemW * (node.subjectSemMatch ?? 0)
  const timingContrib =
    recLinW * (node.recencyScore ?? 0) +
    recExpW * (node.recencyExp ?? 0) +
    sessW * (node.sessionContinuity ?? 0)
  const contextContrib =
    freqW * (node.frequencyScore ?? 0) + neighW * (node.neighborDensity ?? 0)

  const total = meaningContrib + timingContrib + contextContrib
  if (total <= 0) return []
  const threshold = total * 0.15

  if (meaningContrib > threshold) {
    if (
      subjSemW * (node.subjectSemMatch ?? 0) >
      cosineW * (node.cosineSim ?? 0)
    ) {
      tags.push({
        icon: Target,
        label: msg("Topic match"),
        color: "text-blue-700 dark:text-blue-300",
        bgColor: "bg-blue-100/60 dark:bg-blue-900/30",
      })
    } else {
      tags.push({
        icon: Sparkles,
        label: msg("Similar meaning"),
        color: "text-blue-700 dark:text-blue-300",
        bgColor: "bg-blue-100/60 dark:bg-blue-900/30",
      })
    }
  }

  if (timingContrib > threshold) {
    if ((node.sessionContinuity ?? 0) > 0.5) {
      tags.push({
        icon: MessageSquare,
        label: msg("Same conversation"),
        color: "text-amber-700 dark:text-amber-300",
        bgColor: "bg-amber-100/60 dark:bg-amber-900/30",
      })
    } else {
      tags.push({
        icon: Clock,
        label: msg("Recent"),
        color: "text-amber-700 dark:text-amber-300",
        bgColor: "bg-amber-100/60 dark:bg-amber-900/30",
      })
    }
  }

  if (contextContrib > threshold) {
    if (
      neighW * (node.neighborDensity ?? 0) >
      freqW * (node.frequencyScore ?? 0)
    ) {
      tags.push({
        icon: GitBranch,
        label: msg("Topic cluster"),
        color: "text-emerald-700 dark:text-emerald-300",
        bgColor: "bg-emerald-100/60 dark:bg-emerald-900/30",
      })
    } else {
      tags.push({
        icon: Link2,
        label: msg("Connected topic"),
        color: "text-emerald-700 dark:text-emerald-300",
        bgColor: "bg-emerald-100/60 dark:bg-emerald-900/30",
      })
    }
  }

  return tags
}

// Separate component for each memory node to maintain proper SolidJS reactivity
const MemoryNode: Component<MemoryNodeProps> = (props) => {
  const t = useT()
  const node = () => props.memoryMap().get(props.pairID)
  const hasChildren = () => (node()?.children.length ?? 0) > 0
  const isNodeExpanded = () => props.expandedNodes[props.pairID] === true
  const isNodeLoading = () => props.isLoading(props.pairID)
  const hasScores = () => props.showScores && (node()?.compositeScore ?? 0) > 0
  // Only label the arm when both arms actually ran; otherwise every memory
  // would be tagged "Semantic", which says nothing.
  const sourceLabel = () =>
    props.retrieval?.hybrid ? node()?.retrievedBy : undefined
  const preview = createMemo(() =>
    buildMemoryResultPreview({ preview: node()?.preview })
  )
  const memoryDate = createMemo(() => formatMemoryDate(node()?.timestamp))

  const reasonTags = createMemo(() => {
    const n = node()
    if (!n || !props.isV2) return []
    return memoryReasonTags(n, props.retrieval)
  })
  const provenanceBadge = createMemo(() => {
    const n = node()
    return n ? getProvenanceBadge(n, t) : undefined
  })
  const temporalBadge = createMemo(() => {
    const n = node()
    return n ? getTemporalBadge(n, props.hasTrailContext, t) : undefined
  })
  const disambiguationHints = createMemo(() => {
    const n = node()
    return n ? getDisambiguationHints(n, t) : []
  })

  return (
    <Show when={node()}>
      {(nodeData) => (
        <div class={props.depth > 0 ? "ml-4 mt-2" : ""}>
          <div
            class={
              temporalBadge()?.muted
                ? "flex items-start gap-2 p-2 bg-background/40 rounded border border-border/50 hover:bg-background/70 transition-colors overflow-hidden opacity-80"
                : "flex items-start gap-2 p-2 bg-background/50 rounded border border-green-300/30 hover:bg-background/70 transition-colors overflow-hidden"
            }
          >
            <Show when={hasChildren()}>
              <button
                onClick={() => props.onToggleExpansion(props.pairID)}
                class="text-muted-foreground hover:text-foreground mt-0.5"
                aria-label={
                  isNodeExpanded()
                    ? t(msg("Collapse children"))
                    : t(msg("Expand children"))
                }
                aria-expanded={isNodeExpanded() ? "true" : "false"}
              >
                <Show
                  when={isNodeExpanded()}
                  fallback={<ChevronRight size={14} />}
                >
                  <ChevronDown size={14} />
                </Show>
              </button>
            </Show>
            <div class="flex-1 min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (isNodeLoading()) return
                  props.onViewMemory(props.pairID)
                }}
                // aria-disabled keeps keyboard focus here while the memory
                // loads, so the viewer can return focus on close.
                aria-disabled={isNodeLoading() ? "true" : undefined}
                aria-busy={isNodeLoading() ? "true" : undefined}
                class="text-sm text-blue-600 dark:text-blue-400 underline hover:decoration-2 flex items-center gap-1 aria-disabled:opacity-50 w-full text-left min-w-0"
                aria-label={t(msg("View memory details"))}
              >
                <Eye size={14} class="shrink-0" />
                <div class="flex-1 min-w-0 flex flex-col gap-0.5">
                  <div class="flex items-center gap-2">
                    <Switch>
                      <Match when={isNodeLoading()}>
                        <span>
                          <T>Loading...</T>
                        </span>
                      </Match>
                      <Match when={nodeData().preview}>
                        <span class="line-clamp-2 text-xs leading-5">
                          {preview().title}
                        </span>
                      </Match>
                      <Match when={true}>
                        <span class="text-xs">
                          <T>Past conversation</T>
                        </span>
                      </Match>
                    </Switch>
                    <Show when={hasScores()}>
                      <span class="shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300">
                        {pct(nodeData().compositeScore)}
                      </span>
                    </Show>
                    <Show
                      when={
                        nodeData().reranked &&
                        (nodeData().rankBefore ?? 0) > 0 &&
                        (nodeData().rankAfter ?? 0) > 0
                      }
                    >
                      <RankMovementChip
                        before={nodeData().rankBefore ?? 0}
                        after={nodeData().rankAfter ?? 0}
                      />
                    </Show>
                    <Show when={sourceLabel()}>
                      {(source) => (
                        <RetrievalSourceChip
                          retrievedBy={source()}
                          vectorRank={nodeData().vectorRank}
                          lexicalRank={nodeData().lexicalRank}
                        />
                      )}
                    </Show>
                    <Show when={provenanceBadge()}>
                      {(badge) => (
                        <span
                          class="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-cyan-100/70 dark:bg-cyan-900/30 text-cyan-700 dark:text-cyan-300"
                          title={badge().tooltip}
                          data-testid="seed-memory-provenance"
                        >
                          <Link2 size={10} />
                          {badge().label}
                        </span>
                      )}
                    </Show>
                    <For each={disambiguationHints()}>
                      {(hint) => (
                        <span
                          class="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-100/60 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300"
                          title={hint.tooltip}
                          data-testid="seed-memory-disambiguation"
                        >
                          {hint.label}
                        </span>
                      )}
                    </For>
                    <Show when={temporalBadge()}>
                      {(badge) => (
                        <span
                          class={
                            badge().muted
                              ? "shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
                              : "shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-100/60 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300"
                          }
                          title={badge().tooltip}
                          data-testid="seed-memory-temporal"
                          data-correction-link={badge().correctionLink}
                        >
                          <Clock size={10} />
                          {badge().label}
                        </span>
                      )}
                    </Show>
                  </div>
                  <Show when={memoryDate()}>
                    <span class="text-xs text-muted-foreground">
                      {memoryDate()}
                    </span>
                  </Show>
                </div>
              </button>
              {/* V2: Reason tags */}
              <Show when={reasonTags().length > 0}>
                <div class="mt-1 flex flex-wrap gap-1 pl-5">
                  <For each={reasonTags()}>
                    {(tag) => (
                      <ReasonTag
                        icon={tag.icon}
                        label={t(tag.label)}
                        color={tag.color}
                        bgColor={tag.bgColor}
                      />
                    )}
                  </For>
                </div>
              </Show>
              {/* Score breakdown */}
              <Show when={hasScores()}>
                <div class="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 pl-5">
                  <ScoreBar
                    value={nodeData().cosineSim ?? 0}
                    color="bg-blue-500"
                    label={t(msg("relevance"))}
                  />
                  <ScoreBar
                    value={nodeData().recencyScore ?? 0}
                    color="bg-amber-500"
                    label={t(msg("recent"))}
                  />
                  <ScoreBar
                    value={nodeData().frequencyScore ?? 0}
                    color="bg-emerald-500"
                    label={t(msg("connections"))}
                  />
                </div>
              </Show>
              {/* What the keyword search actually matched. A keyword-only
                  memory has no composite score and therefore no score bars, so
                  this line is the whole explanation for why it was recalled —
                  the matched span when we have it, the rank otherwise. */}
              <Show when={(nodeData().lexicalRank ?? 0) > 0}>
                <div class="mt-1 pl-5 flex items-start gap-1 text-[10px] text-cyan-700 dark:text-cyan-400">
                  <Search size={10} class="shrink-0 mt-[2px]" />
                  <span class="min-w-0">
                    <Show
                      when={nodeData().lexicalSnippet}
                      fallback={
                        <T>
                          Keyword match #<Var>{nodeData().lexicalRank}</Var>
                        </T>
                      }
                    >
                      {(snippet) => <MatchedSnippet snippet={snippet()} />}
                    </Show>
                    <Show when={(nodeData().lexicalTerms ?? 0) > 1}>
                      <span class="ml-1 opacity-70">
                        <T>
                          (<Var>{nodeData().lexicalTerms}</Var> terms)
                        </T>
                      </span>
                    </Show>
                  </span>
                </div>
              </Show>
              {/* Cross-encoder relevance (only when this memory was reranked) */}
              <Show
                when={
                  nodeData().reranked && (nodeData().crossEncoderScore ?? 0) > 0
                }
              >
                <div class="mt-1 pl-5">
                  <ScoreBar
                    value={nodeData().crossEncoderScore ?? 0}
                    color="bg-violet-500"
                    label={t(msg("rerank"))}
                  />
                </div>
              </Show>
            </div>
          </div>
          <Show when={hasChildren() && isNodeExpanded()}>
            <div class="mt-1">
              <For each={nodeData().children}>
                {(childID) => (
                  <MemoryNode
                    pairID={childID}
                    depth={props.depth + 1}
                    memoryMap={props.memoryMap}
                    expandedNodes={props.expandedNodes}
                    isLoading={props.isLoading}
                    onToggleExpansion={props.onToggleExpansion}
                    onViewMemory={props.onViewMemory}
                    showScores={props.showScores}
                    isV2={props.isV2}
                    hasTrailContext={props.hasTrailContext}
                    retrieval={props.retrieval}
                  />
                )}
              </For>
            </div>
          </Show>
        </div>
      )}
    </Show>
  )
}

const intentMeta: Record<string, { label: string; icon: DittoAppIcon }> = {
  semantic: { label: msg("By meaning"), icon: Sparkles },
  topic_match: { label: msg("By topic"), icon: Target },
  temporal: { label: msg("By recency"), icon: Clock },
  conversation: { label: msg("Same thread"), icon: MessageSquare },
  frequency: { label: msg("By frequency"), icon: Repeat },
  cluster: { label: msg("By topic cluster"), icon: GitBranch },
}

export function SeedMemoriesDisplay(props: SeedMemoriesDisplayProps) {
  const t = useT()
  const { viewMemory, isLoading } = useMemoryViewer()
  const [isExpanded, setIsExpanded] = createSignal(false) // Default to collapsed
  const [expandedNodes, setExpandedNodes] = createStore<
    Record<string, boolean>
  >({})

  const hasScores = createMemo(() =>
    props.memories.some((m) => (m.compositeScore ?? 0) > 0)
  )

  const isV2 = createMemo(() => props.retrieval?.variant === "v2")
  const hasTrailContext = createMemo(() =>
    hasChronologicalTrailContext(props.memories)
  )

  // Grouped weights: collapse 7 v2 weights into 3 categories
  const groupedWeights = createMemo(() => {
    const r = props.retrieval
    if (!r) return null
    if (isV2()) {
      return {
        meaning: (r.v2Cosine ?? 0) + (r.v2SubjectSemMatch ?? 0),
        timing:
          (r.v2RecencyLinear ?? 0) +
          (r.v2RecencyExp ?? 0) +
          (r.v2SessionContinuity ?? 0),
        context: (r.v2SubjectFrequency ?? 0) + (r.v2NeighborDensity ?? 0),
      }
    }
    return {
      meaning: r.w1Similarity,
      timing: r.w2Recency,
      context: r.w3Frequency,
    }
  })

  // Build parent/child tree structure
  const memoryTree = createMemo(() => {
    const memoryMap = new Map<string, MemoryNodeData>()

    // Initialize all memories
    props.memories.forEach((mem) => {
      memoryMap.set(mem.pairID, {
        pairID: mem.pairID,
        parent: mem.parent,
        preview: mem.preview,
        timestamp: mem.timestamp,
        cosineSim: mem.cosineSim,
        recencyScore: mem.recencyScore,
        frequencyScore: mem.frequencyScore,
        compositeScore: mem.compositeScore,
        recencyExp: mem.recencyExp,
        subjectSemMatch: mem.subjectSemMatch,
        sessionContinuity: mem.sessionContinuity,
        neighborDensity: mem.neighborDensity,
        reranked: mem.reranked,
        crossEncoderScore: mem.crossEncoderScore,
        rankBefore: mem.rankBefore,
        rankAfter: mem.rankAfter,
        retrievedBy: mem.retrievedBy,
        lexicalScore: mem.lexicalScore,
        vectorRank: mem.vectorRank,
        lexicalRank: mem.lexicalRank,
        lexicalSnippet: mem.lexicalSnippet,
        lexicalTerms: mem.lexicalTerms,
        matchKind: mem.matchKind,
        bridgeTerm: mem.bridgeTerm,
        linkedDate: mem.linkedDate,
        temporalState: mem.temporalState,
        supersededBy: mem.supersededBy,
        correctsMemoryID: mem.correctsMemoryID,
        correctedByMemoryID: mem.correctedByMemoryID,
        disambiguated_names: mem.disambiguated_names,
        children: [],
      })
    })

    // Build parent-child relationships
    props.memories.forEach((mem) => {
      if (mem.parent) {
        const parent = memoryMap.get(mem.parent)
        if (parent) {
          parent.children.push(mem.pairID)
        }
      }
    })

    // Get root nodes (no parent)
    const roots = Array.from(memoryMap.values()).filter((m) => !m.parent)
    return { roots, memoryMap }
  })

  const toggleNodeExpansion = (pairID: string) => {
    setExpandedNodes((nodes) => {
      nodes[pairID] = !nodes[pairID]
    })
  }

  // Create accessor for memoryMap to pass to child components
  const memoryMapAccessor = () => memoryTree().memoryMap

  return (
    <Show when={memoryTree().roots.length > 0}>
      <Collapsible open={isExpanded()} onOpenChange={setIsExpanded}>
        <div class="bg-purple-50 dark:bg-purple-950/20 rounded-md border border-purple-200 dark:border-purple-800 mb-2 overflow-hidden">
          <CollapsibleTrigger asChild>
            <div class="flex items-center gap-2 p-3 cursor-pointer hover:bg-purple-100 dark:hover:bg-purple-950/30 transition-colors">
              <BrainCircuit
                size={16}
                class="text-purple-600 dark:text-purple-400"
              />
              <div class="flex-1 flex items-center gap-2">
                <span class="text-sm font-medium text-purple-700 dark:text-purple-300">
                  <T>
                    Recalled Memories (<Var>{props.memories.length}</Var>)
                  </T>
                </span>
                <Show when={props.retrieval}>
                  {(r) => {
                    const meta = () => intentMeta[r().predictedIntent]
                    return (
                      <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-purple-200/60 dark:bg-purple-800/40 text-purple-600 dark:text-purple-300 inline-flex items-center gap-1">
                        <Show when={meta()?.icon}>
                          {(icon) => {
                            const Icon = icon()
                            return <Icon size={10} />
                          }}
                        </Show>
                        {meta()?.label ? t(meta()!.label) : r().predictedIntent}
                      </span>
                    )
                  }}
                </Show>
                <Show when={props.retrieval?.hybrid}>
                  <span
                    class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-cyan-200/70 dark:bg-cyan-800/40 text-cyan-700 dark:text-cyan-300 inline-flex items-center gap-1"
                    title={t(
                      msg(
                        "Two searches ran and were fused: semantic (meaning) and keyword (your exact words). {{count}} of these came back from the keyword search."
                      ),
                      { count: props.retrieval?.lexicalHits ?? 0 }
                    )}
                  >
                    <Search size={10} />
                    <T>Hybrid</T>
                    <Show when={(props.retrieval?.lexicalHits ?? 0) > 0}>
                      <span class="font-mono">
                        {props.retrieval?.lexicalHits}
                      </span>
                    </Show>
                  </span>
                </Show>
                <Show when={props.retrieval?.reranked}>
                  <span
                    class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-violet-200/70 dark:bg-violet-800/40 text-violet-700 dark:text-violet-300 inline-flex items-center gap-1"
                    title={t(
                      msg(
                        "A cross-encoder model re-read your message against each candidate and reordered them by relevance."
                      )
                    )}
                  >
                    <ArrowUpDown size={10} />
                    <T>Reranked</T>
                  </span>
                </Show>
              </div>
              <Show
                when={isExpanded()}
                fallback={
                  <ChevronRight
                    size={16}
                    class="text-purple-600 dark:text-purple-400"
                  />
                }
              >
                <ChevronDown
                  size={16}
                  class="text-purple-600 dark:text-purple-400"
                />
              </Show>
            </div>
          </CollapsibleTrigger>
          <CollapsibleContent class="px-3 pb-3">
            {/* Retrieval metadata — grouped weights */}
            <Show when={groupedWeights()}>
              {(gw) => (
                <div class="mb-2 px-2 py-1.5 rounded bg-purple-100/50 dark:bg-purple-900/20 border border-purple-200/50 dark:border-purple-800/50">
                  <div class="flex items-center gap-1.5 mb-1">
                    <Lightbulb
                      size={12}
                      class="text-purple-500 dark:text-purple-400"
                    />
                    <span class="text-[11px] font-medium text-purple-700 dark:text-purple-300">
                      <T>How these were ranked</T>
                    </span>
                  </div>
                  <div class="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] font-mono text-muted-foreground">
                    <span>
                      <span class="text-blue-600 dark:text-blue-400">
                        <T>relevance</T>
                      </span>{" "}
                      {(gw().meaning * 100).toFixed(0)}%
                    </span>
                    <span>
                      <span class="text-amber-600 dark:text-amber-400">
                        <T>recency</T>
                      </span>{" "}
                      {(gw().timing * 100).toFixed(0)}%
                    </span>
                    <span>
                      <span class="text-emerald-600 dark:text-emerald-400">
                        <T>connections</T>
                      </span>{" "}
                      {(gw().context * 100).toFixed(0)}%
                    </span>
                  </div>
                  <Show when={props.retrieval?.hybrid}>
                    <div class="mt-1 flex items-center gap-1 text-[10px] text-cyan-600 dark:text-cyan-400">
                      <Search size={10} class="shrink-0" />
                      <span>
                        <T>
                          Plus a keyword search over your exact words, fused
                          with the ranking above
                        </T>
                        <Show when={(props.retrieval?.lexicalHits ?? 0) > 0}>
                          {" "}
                          <T>
                            (<Var>{props.retrieval?.lexicalHits}</Var> matched)
                          </T>
                        </Show>
                      </span>
                    </div>
                  </Show>
                  <Show when={props.retrieval?.reranked}>
                    <div class="mt-1 flex items-center gap-1 text-[10px] text-violet-600 dark:text-violet-400">
                      <Sparkles size={10} class="shrink-0" />
                      <span>
                        <T>Then refined by a cross-encoder for relevance</T>
                      </span>
                    </div>
                  </Show>
                </div>
              )}
            </Show>
            <div class="space-y-1">
              <For each={memoryTree().roots}>
                {(root) => (
                  <MemoryNode
                    pairID={root.pairID}
                    depth={0}
                    memoryMap={memoryMapAccessor}
                    expandedNodes={expandedNodes}
                    isLoading={isLoading}
                    onToggleExpansion={toggleNodeExpansion}
                    onViewMemory={viewMemory}
                    showScores={hasScores()}
                    isV2={isV2()}
                    hasTrailContext={hasTrailContext()}
                    retrieval={props.retrieval}
                  />
                )}
              </For>
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>
    </Show>
  )
}
