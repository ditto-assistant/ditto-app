import {
  ArrowLeft,
  ChevronDown,
  Lock,
  Maximize2,
  Minimize2,
  Search,
  X,
} from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { AgentMemoryItem, AgentMemoryTopic } from "@/api/agentMemory"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAgentMemories, useAgentMemory } from "@/hooks/useAgentMemory"
import { msg, useAppLocale, useT } from "@/i18n"
import { latestQueryData, queryData } from "@/lib/queryData"
import { packBubbles } from "./packBubbles"
import "./AgentMemory.css"

const CLOUD_TOPICS = 12
const SEARCH_DELAY_MS = 250
/** Wide enough to keep the cloud beside an open topic. */
const SPLIT_WIDTH = 760

/**
 * What one agent has learned in its chats: a cloud of topics, the memories in
 * each, and one search over all of it.
 */
export default function AgentMemoryView(props: {
  agentId: string
  name: string
  /** The agent's own colour. */
  color: string
  expanded?: boolean
  onToggleExpanded?: () => void
  onBack: () => void
  onClose: () => void
}) {
  const t = useT()
  const kgId = useActiveGraphKgID()
  const [root, setRoot] = createSignal<HTMLElement>()
  const [cloud, setCloud] = createSignal<HTMLDivElement>()
  const rootSize = createElementSize(root)
  const cloudSize = createElementSize(cloud)
  const [topicId, setTopicId] = createSignal<string>()
  const [query, setQuery] = createSignal("")
  const [settledQuery, setSettledQuery] = createSignal("")
  let backButton: HTMLButtonElement | undefined

  const overviewQuery = useAgentMemory(() => props.agentId, kgId)
  const overview = () => latestQueryData(overviewQuery)
  const topics = () => overview()?.topics ?? []
  // A related topic can be outside the overview's top topics.
  const [relatedTopic, setRelatedTopic] = createSignal<AgentMemoryTopic>()
  const topic = createMemo(() => {
    const id = topicId()
    if (!id) return undefined
    const related = relatedTopic()
    return (
      topics().find((item) => item.id === id) ??
      (related?.id === id ? related : undefined)
    )
  })
  const searching = () => query().trim() !== ""
  const split = () => rootSize().width >= SPLIT_WIDTH

  const topicQuery = useAgentMemories(
    () => props.agentId,
    kgId,
    () => ({ subjectId: topicId() })
  )
  const searchQuery = useAgentMemories(
    () => props.agentId,
    kgId,
    () => ({ q: settledQuery() })
  )
  createEffect(
    () => query().trim(),
    (text) => {
      const timer = window.setTimeout(
        () => setSettledQuery(text),
        text ? SEARCH_DELAY_MS : 0
      )
      return () => window.clearTimeout(timer)
    }
  )
  const matchingTopics = createMemo(() => {
    const words = query().toLowerCase().split(/\s+/).filter(Boolean)
    return topics()
      .filter((item) =>
        words.every((word) => item.name.toLowerCase().includes(word))
      )
      .slice(0, 6)
  })
  const searchPending = () =>
    settledQuery() !== query().trim() || searchQuery.isPending

  const shown = createMemo(() => topics().slice(0, CLOUD_TOPICS))
  const bubbles = createMemo(() => {
    const { width, height } = cloudSize()
    return packBubbles(
      shown().map((item) => item.count),
      width,
      height
    )
  })

  const focusBack = () =>
    queueMicrotask(() => backButton?.focus({ preventScroll: true }))
  focusBack()
  const openTopic = (next: AgentMemoryTopic) => {
    setRelatedTopic(next)
    setTopicId(next.id)
    if (!split()) focusBack()
  }
  const goBack = () => {
    const id = topicId()
    if (!id) {
      props.onBack()
      return
    }
    setTopicId(undefined)
    queueMicrotask(() =>
      (
        root()?.querySelector<HTMLElement>(
          `[data-topic-id="${CSS.escape(id)}"]`
        ) ?? backButton
      )?.focus({ preventScroll: true })
    )
  }
  const count = (total: number) =>
    total === 1
      ? t(msg("1 memory"))
      : t(msg("{{count}} memories"), { count: total })

  const TopicChips = (chips: { topics: AgentMemoryTopic[] }) => (
    <div class="agent-memory__chips">
      <For each={chips.topics}>
        {(item) => (
          <button type="button" onClick={() => openTopic(item)}>
            {item.name}
          </button>
        )}
      </For>
    </div>
  )

  const TopicDetail = (detail: { topic: AgentMemoryTopic }) => {
    const list = () => queryData(topicQuery)
    return (
      <section class="agent-memory__topic" aria-label={detail.topic.name}>
        <Show when={split()}>
          <h3>{detail.topic.name}</h3>
        </Show>
        <p class="agent-memory__meta">
          {(list()?.memories.length ?? detail.topic.count) < detail.topic.count
            ? t(msg("Latest {{shown}} of {{count}} memories"), {
                shown: list()?.memories.length ?? 0,
                count: detail.topic.count,
              })
            : count(detail.topic.count)}
        </p>
        <Show when={detail.topic.description}>
          <p class="agent-memory__description">{detail.topic.description}</p>
        </Show>
        <Show
          when={list()}
          fallback={
            <Status
              failed={topicQuery.isError}
              onRetry={() => void topicQuery.refetch()}
            />
          }
        >
          {(data) => (
            <>
              <MemoryItems memories={data().memories} />
              <Show when={data().related.length > 0}>
                <h4>{t(msg("Often comes up with"))}</h4>
                <TopicChips topics={data().related} />
              </Show>
            </>
          )}
        </Show>
      </section>
    )
  }

  return (
    <section
      ref={setRoot}
      class={["agent-memory", { "is-split": split() }]}
      style={{ "--agent-memory-color": props.color }}
      aria-label={t(msg("{{name}}'s memory"), { name: props.name })}
      data-testid="agent-memory"
    >
      <header class="agent-memory__header">
        <button
          type="button"
          class="agent-memory__icon-button"
          ref={(element) => {
            backButton = element
          }}
          aria-label={t(msg("Back"))}
          onClick={goBack}
        >
          <ArrowLeft size={18} aria-hidden="true" />
        </button>
        <h2>
          {(!split() && topic()?.name) ||
            t(msg("{{name}}'s memory"), { name: props.name })}
        </h2>
        <Show when={props.onToggleExpanded}>
          <button
            type="button"
            class="agent-memory__icon-button"
            aria-label={
              props.expanded ? t(msg("Exit full view")) : t(msg("Expand"))
            }
            onClick={() => props.onToggleExpanded?.()}
          >
            {props.expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </Show>
        <button
          type="button"
          class="agent-memory__icon-button"
          aria-label={t(msg("Close chat details"))}
          onClick={() => props.onClose()}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <Show
        when={overview()}
        fallback={
          <Status
            failed={overviewQuery.isError}
            onRetry={() => void overviewQuery.refetch()}
          />
        }
      >
        {(data) => (
          <Show
            when={data().total > 0}
            fallback={
              <div class="agent-memory__empty">
                <strong>{t(msg("Nothing here yet"))}</strong>
                <p>
                  {t(msg("What you tell {{name}} from now on shows up here."), {
                    name: props.name,
                  })}
                </p>
              </div>
            }
          >
            <div class="agent-memory__columns">
              <Show when={split() || !topic()}>
                <div class="agent-memory__main">
                  <label class="agent-memory__search">
                    <Search size={16} aria-hidden="true" />
                    <input
                      class="directory-search-input"
                      type="search"
                      value={query()}
                      maxlength={100}
                      aria-label={t(msg("Search what it remembers"))}
                      placeholder={t(msg("Search what it remembers"))}
                      onInput={(event) => setQuery(event.currentTarget.value)}
                    />
                  </label>
                  <Show
                    when={!searching()}
                    fallback={
                      <div class="agent-memory__results">
                        <Show when={matchingTopics().length > 0}>
                          <TopicChips topics={matchingTopics()} />
                        </Show>
                        <Show
                          when={!searchPending() && queryData(searchQuery)}
                          fallback={
                            <Status
                              failed={!searchPending() && searchQuery.isError}
                              onRetry={() => void searchQuery.refetch()}
                            />
                          }
                        >
                          {(found) => (
                            <>
                              <MemoryItems memories={found().memories} />
                              <Show
                                when={
                                  !found().memories.length &&
                                  !matchingTopics().length
                                }
                              >
                                <p class="agent-memory__note" role="status">
                                  {t(
                                    msg(
                                      "{{name}} doesn't remember anything about that."
                                    ),
                                    { name: props.name }
                                  )}
                                </p>
                              </Show>
                              <Show when={found().partial}>
                                <p class="agent-memory__note">
                                  {t(
                                    msg("Only recent memories were searched.")
                                  )}
                                </p>
                              </Show>
                            </>
                          )}
                        </Show>
                      </div>
                    }
                  >
                    <div class="agent-memory__cloud" ref={setCloud}>
                      <For each={shown()}>
                        {(item, index) => (
                          <Show when={bubbles()[index()]}>
                            {(bubble) => (
                              <button
                                type="button"
                                class="agent-memory__bubble"
                                data-topic-id={item.id}
                                aria-label={`${item.name}, ${count(item.count)}`}
                                aria-pressed={
                                  topicId() === item.id ? "true" : "false"
                                }
                                style={bubbleStyle(
                                  bubble(),
                                  item.count / shown()[0].count
                                )}
                                onClick={() => openTopic(item)}
                              >
                                <span>{item.name}</span>
                                <Show when={bubble().r > 38}>
                                  <small>{item.count}</small>
                                </Show>
                              </button>
                            )}
                          </Show>
                        )}
                      </For>
                    </div>
                    <p class="agent-memory__note">
                      {count(data().total)}
                      <Show when={data().privateTotal > 0}>
                        {" · "}
                        {t(msg("{{count}} private"), {
                          count: data().privateTotal,
                        })}
                      </Show>
                    </p>
                  </Show>
                </div>
              </Show>
              <Show when={topic()}>
                {(open) => <TopicDetail topic={open()} />}
              </Show>
            </div>
          </Show>
        )}
      </Show>
    </section>
  )
}

function bubbleStyle(
  bubble: { x: number; y: number; r: number },
  share: number
): JSX.CSSProperties {
  const { x, y, r } = bubble
  return {
    left: `${x - r}px`,
    top: `${y - r}px`,
    width: `${r * 2}px`,
    height: `${r * 2}px`,
    "font-size": `${r > 90 ? 20 : r > 62 ? 16 : r > 46 ? 14 : 12}px`,
    "--agent-memory-tint": `${Math.round(13 + 31 * share)}%`,
  }
}

function Status(props: { failed: boolean; onRetry: () => void }) {
  const t = useT()
  return (
    <Show
      when={props.failed}
      fallback={
        <p class="agent-memory__note" role="status">
          {t(msg("Loading…"))}
        </p>
      }
    >
      <p class="agent-memory__note" role="alert">
        {t(msg("Couldn't load this."))}{" "}
        <button type="button" onClick={() => props.onRetry()}>
          {t(msg("Try again"))}
        </button>
      </p>
    </Show>
  )
}

function MemoryItems(props: { memories: AgentMemoryItem[] }) {
  const t = useT()
  const { locale } = useAppLocale()
  const day = (date: Date) =>
    date.toLocaleDateString(locale(), {
      month: "short",
      day: "numeric",
      year:
        date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    })
  return (
    <ul class="agent-memory__items">
      <For each={props.memories}>
        {(memory) => (
          <li>
            <details>
              <summary>
                <span>{memory.title}</span>
                <Show when={memory.private}>
                  <span class="agent-memory__private">
                    <Lock size={13} aria-hidden="true" />
                    <span class="sr-only">{t(msg("Private"))}</span>
                  </span>
                </Show>
                <time datetime={memory.timestamp.toISOString()}>
                  {day(memory.timestamp)}
                </time>
                <ChevronDown size={14} aria-hidden="true" />
              </summary>
              <p>{memory.text}</p>
            </details>
          </li>
        )}
      </For>
    </ul>
  )
}

function createElementSize(element: () => HTMLElement | undefined) {
  const [size, setSize] = createSignal({ width: 0, height: 0 })
  createEffect(element, (target) => {
    if (!target) return
    const measure = () =>
      setSize((last) => {
        const next = { width: target.clientWidth, height: target.clientHeight }
        return last.width === next.width && last.height === next.height
          ? last
          : next
      })
    measure()
    if (typeof ResizeObserver !== "function") return
    const observer = new ResizeObserver(measure)
    observer.observe(target)
    return () => observer.disconnect()
  })
  return size
}
