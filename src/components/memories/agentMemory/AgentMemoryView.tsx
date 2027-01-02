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
import type {
  AgentMemoryGroup,
  AgentMemoryItem,
  AgentMemoryTopic,
} from "@/api/agentMemory"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAgentMemories, useAgentMemory } from "@/hooks/useAgentMemory"
import { msg, useAppLocale, useT } from "@/i18n"
import { latestQueryData, queryData } from "@/lib/queryData"
import { moveFocusFromPressed } from "@/lib/restoreFocusIfDropped"
import {
  dotRadius,
  layoutTopics,
  MAX_GROUPS,
  placeGroups,
  visibleLinks,
} from "./topicMap"
import { preventRepeatedEnter } from "./AgentMemoryRow"
import "./AgentMemory.css"

/** Topics drawn in one group. Search reaches the rest. */
const GROUP_TOPICS = 12
const GROUP_TOPICS_SPLIT = 20
const SEARCH_DELAY_MS = 250
/** Wide enough to keep an open group's map beside its memories. */
const SPLIT_WIDTH = 760

/**
 * What one agent has learned in its chats: groups of topics that come up
 * together, how the topics in each connect, the memories behind them, and one
 * search over all of it.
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
  /** The open group, by its biggest topic. */
  const [groupId, setGroupId] = createSignal<string>()
  const [topicId, setTopicId] = createSignal<string>()
  /** The topic opened from the search, which Back returns to. */
  let foundTopicId: string | undefined
  const [query, setQuery] = createSignal("")
  const [settledQuery, setSettledQuery] = createSignal("")
  let searchInput: HTMLInputElement | undefined
  let backButton: HTMLButtonElement | undefined

  const overviewQuery = useAgentMemory(() => props.agentId, kgId)
  const overview = () => latestQueryData(overviewQuery)
  const topics = () => overview()?.topics ?? []
  const topicsById = createMemo(
    () => new Map(topics().map((item) => [item.id, item]))
  )
  const groups = createMemo(() =>
    (overview()?.groups ?? []).slice(0, MAX_GROUPS)
  )
  const group = createMemo(() => {
    const id = groupId()
    return groups().find((item) => item.topicIds[0] === id)
  })
  const topic = () => topicsById().get(topicId() ?? "")
  const groupName = (item: AgentMemoryGroup) =>
    item.name || t(msg("Other subjects"))
  const searching = () => query().trim() !== ""
  const split = () => rootSize().width >= SPLIT_WIDTH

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

  const bubbles = createMemo(() => {
    const { width, height } = cloudSize()
    return placeGroups(
      groups().map((item) => item.count),
      width,
      height
    )
  })

  const focusBack = () =>
    queueMicrotask(() => backButton?.focus({ preventScroll: true }))
  focusBack()
  const openGroup = (next: AgentMemoryGroup) => {
    setGroupId(next.topicIds[0])
    setTopicId(undefined)
    focusBack()
  }
  const openTopic = (next: AgentMemoryTopic) => {
    const home = groups().find((item) => item.topicIds.includes(next.id))
    if (!home) return
    setGroupId(home.topicIds[0])
    setTopicId(next.id)
    foundTopicId = next.id
    focusBack()
  }
  const goBack = () => {
    const id = groupId()
    if (!group() || !id) {
      props.onBack()
      return
    }
    setGroupId(undefined)
    setTopicId(undefined)
    const opener =
      searching() && foundTopicId
        ? `[data-topic-id="${CSS.escape(foundTopicId)}"]`
        : `[data-group-id="${CSS.escape(id)}"]`
    queueMicrotask(() =>
      (root()?.querySelector<HTMLElement>(opener) ?? backButton)?.focus({
        preventScroll: true,
      })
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
          <button
            type="button"
            data-topic-id={item.id}
            onKeyDown={preventRepeatedEnter}
            onClick={() => openTopic(item)}
          >
            {item.name}
          </button>
        )}
      </For>
    </div>
  )

  const GroupDetail = (detail: { group: AgentMemoryGroup }) => (
    <>
      <GroupMap
        group={detail.group}
        topics={topicsById()}
        limit={split() ? GROUP_TOPICS_SPLIT : GROUP_TOPICS}
        selected={topicId()}
        label={(item) => `${item.name}, ${count(item.count)}`}
        onSelect={(id) => setTopicId(id === topicId() ? undefined : id)}
      />
      {/* A list of its own for each choice: one query moved back to an answer
          it already has keeps showing the list before it. */}
      <Show when={topicId() ?? detail.group.topicIds.join()} keyed>
        {(ids) => <MemoryList subjectIds={ids.split(",")} />}
      </Show>
    </>
  )

  const MemoryList = (chosen: { subjectIds: readonly string[] }) => {
    const listQuery = useAgentMemories(
      () => props.agentId,
      kgId,
      () => ({ subjectIds: chosen.subjectIds })
    )
    let listHeading: HTMLHeadingElement | undefined
    const list = () => queryData(listQuery)
    const total = () => topic()?.count ?? group()?.count ?? 0
    return (
      <section class="agent-memory__detail">
        <div class="agent-memory__detail-title">
          <h3
            ref={(element) => {
              listHeading = element
            }}
            tabindex={-1}
          >
            {topic()?.name ?? t(msg("Memories"))}
          </h3>
          <p>
            {(list()?.memories.length ?? total()) < total()
              ? t(msg("Latest {{shown}} of {{count}} memories"), {
                  shown: list()?.memories.length ?? 0,
                  count: total(),
                })
              : count(total())}
          </p>
        </div>
        <Show when={topic()?.description}>
          {(text) => <p class="agent-memory__description">{text()}</p>}
        </Show>
        <Show
          when={list()}
          fallback={
            <Status
              failed={listQuery.isError}
              onRetry={(event) => {
                // Retry disappears while the list reloads. A held Enter must
                // not activate the first memory or navigate back.
                if (document.activeElement === event.currentTarget)
                  moveFocusFromPressed(event, { field: listHeading })
                void listQuery.refetch()
              }}
            />
          }
        >
          {(data) => <MemoryItems memories={data().memories} />}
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
          onKeyDown={preventRepeatedEnter}
          onClick={goBack}
        >
          <ArrowLeft size={18} aria-hidden="true" />
        </button>
        <h2 class={{ "agent-memory__overview-title": !group() }}>
          <Show
            when={group()}
            fallback={t(msg("{{name}}'s memory"), { name: props.name })}
          >
            {(open) => groupName(open())}
          </Show>
        </h2>
        <Show when={props.onToggleExpanded}>
          <button
            type="button"
            class="agent-memory__icon-button"
            aria-label={
              props.expanded ? t(msg("Exit full view")) : t(msg("Expand"))
            }
            onKeyDown={preventRepeatedEnter}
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
              <Show
                when={group()}
                fallback={
                  <div class="agent-memory__main">
                    <label class="agent-memory__search">
                      <Search size={16} aria-hidden="true" />
                      <input
                        ref={(element) => {
                          searchInput = element
                        }}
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
                                onRetry={(event) => {
                                  if (
                                    document.activeElement ===
                                    event.currentTarget
                                  )
                                    moveFocusFromPressed(event, {
                                      field: searchInput,
                                    })
                                  void searchQuery.refetch()
                                }}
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
                        <For each={groups()}>
                          {(item, index) => (
                            <Show when={bubbles()[index()]}>
                              {(bubble) => (
                                <button
                                  type="button"
                                  class="agent-memory__bubble"
                                  data-group-id={item.topicIds[0]}
                                  aria-label={`${groupName(item)}, ${count(item.count)}`}
                                  style={{
                                    left: `${bubble().x - bubble().r}px`,
                                    top: `${bubble().y - bubble().r}px`,
                                    width: `${bubble().r * 2}px`,
                                  }}
                                  onKeyDown={preventRepeatedEnter}
                                  onClick={() => openGroup(item)}
                                >
                                  <GroupPreview
                                    group={item}
                                    topics={topicsById()}
                                    named={index() === 0 && bubble().r > 120}
                                  />
                                  <span>{groupName(item)}</span>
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
                }
              >
                {(open) => <GroupDetail group={open()} />}
              </Show>
            </div>
          </Show>
        )}
      </Show>
    </section>
  )
}

type TopicsById = ReadonlyMap<string, AgentMemoryTopic>

/** The topics of a group that are drawn, and the links between them. */
function drawnTopics(
  group: AgentMemoryGroup,
  topics: TopicsById,
  limit: number,
  selected?: string
) {
  const ids = group.topicIds.filter(
    (id, index) => topics.has(id) && (index < limit || id === selected)
  )
  const items = ids.flatMap((id) => topics.get(id) ?? [])
  return {
    ids,
    items,
    links: visibleLinks(ids, group.links),
    max: items[0]?.count ?? 1,
  }
}

const PREVIEW_SIZE = 200
const PREVIEW_CELL = 36
const PREVIEW_DOT = 10
const PREVIEW_NAMES = 3

/** A small picture of a group: a dot for each topic and the links between. */
function GroupPreview(props: {
  group: AgentMemoryGroup
  topics: TopicsById
  /** Name the biggest topics too. */
  named: boolean
}) {
  const map = createMemo(() => {
    const drawn = drawnTopics(props.group, props.topics, GROUP_TOPICS)
    const at = layoutTopics(drawn.ids, drawn.links, {
      width: PREVIEW_SIZE,
      height: PREVIEW_SIZE,
      cell: { width: PREVIEW_CELL, height: PREVIEW_CELL },
      round: true,
    })
    return { ...drawn, at }
  })
  return (
    <svg viewBox={`0 0 ${PREVIEW_SIZE} ${PREVIEW_SIZE}`} aria-hidden="true">
      <For each={map().links}>
        {(link) => (
          <line
            x1={map().at.get(link.a)?.x}
            y1={map().at.get(link.a)?.y}
            x2={map().at.get(link.b)?.x}
            y2={map().at.get(link.b)?.y}
            stroke-width={1.2}
          />
        )}
      </For>
      <For each={map().items}>
        {(item, index) => (
          <>
            <circle
              cx={map().at.get(item.id)?.x}
              cy={map().at.get(item.id)?.y}
              r={dotRadius(item.count, map().max, PREVIEW_DOT)}
            />
            <Show when={props.named && index() < PREVIEW_NAMES}>
              <text
                x={map().at.get(item.id)?.x}
                y={(map().at.get(item.id)?.y ?? 0) + PREVIEW_DOT + 8}
              >
                {shorten(item.name)}
              </text>
            </Show>
          </>
        )}
      </For>
    </svg>
  )
}

function shorten(name: string) {
  return name.length > 18 ? `${name.slice(0, 17).trimEnd()}…` : name
}

/** An open group: every topic named, and tapping one follows its links. */
function GroupMap(props: {
  group: AgentMemoryGroup
  topics: TopicsById
  limit: number
  selected: string | undefined
  label: (topic: AgentMemoryTopic) => string
  onSelect: (id: string) => void
}) {
  const [box, setBox] = createSignal<HTMLDivElement>()
  const size = createElementSize(box)
  // Kept apart from the layout, so selecting a drawn topic moves nothing.
  const beyond = createMemo(() => {
    const id = props.selected
    return id && props.group.topicIds.indexOf(id) >= props.limit
      ? id
      : undefined
  })
  const map = createMemo(() => {
    const { width, height } = size()
    const roomy = width > 600
    const drawn = drawnTopics(props.group, props.topics, props.limit, beyond())
    const at = layoutTopics(drawn.ids, drawn.links, {
      width,
      height,
      cell: roomy ? { width: 124, height: 76 } : { width: 88, height: 58 },
    })
    return { ...drawn, at, dot: roomy ? 24 : 14 }
  })
  const near = createMemo(() => {
    const id = props.selected
    if (!id) return undefined
    const ids = new Set([id])
    for (const { a, b } of map().links)
      if (a === id || b === id) ids.add(a).add(b)
    return ids
  })
  return (
    <div class="agent-memory__map" ref={setBox}>
      <svg aria-hidden="true">
        <For each={map().links}>
          {(link) => (
            <line
              class={{
                "is-faded":
                  !!props.selected &&
                  link.a !== props.selected &&
                  link.b !== props.selected,
              }}
              x1={map().at.get(link.a)?.x}
              y1={map().at.get(link.a)?.y}
              x2={map().at.get(link.b)?.x}
              y2={map().at.get(link.b)?.y}
              stroke-width={1 + Math.min(3, Math.round(link.count / 3))}
            />
          )}
        </For>
      </svg>
      <For each={map().items}>
        {(item) => (
          <Show when={map().at.get(item.id)}>
            {(point) => {
              const r = () => dotRadius(item.count, map().max, map().dot)
              return (
                <button
                  type="button"
                  class={[
                    "agent-memory__dot",
                    { "is-faded": near()?.has(item.id) === false },
                  ]}
                  aria-label={props.label(item)}
                  aria-pressed={props.selected === item.id ? "true" : "false"}
                  style={{
                    left: `${point().x}px`,
                    top: `${point().y - r()}px`,
                    "--agent-memory-dot": `${r() * 2}px`,
                  }}
                  onKeyDown={preventRepeatedEnter}
                  onClick={() => props.onSelect(item.id)}
                >
                  <i aria-hidden="true" />
                  <span>{item.name}</span>
                </button>
              )
            }}
          </Show>
        )}
      </For>
    </div>
  )
}

function Status(props: {
  failed: boolean
  onRetry: (event: MouseEvent) => void
}) {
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
        <button type="button" onClick={(event) => props.onRetry(event)}>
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
              <summary onKeyDown={preventRepeatedEnter}>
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
