import { useHomePinnedMemories } from "@/hooks/useHomePinnedMemories"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import type { HomeMemorySearch } from "@/api/homeMemorySearch"
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import {
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  FileText,
  Image,
  Link2,
  MessageCircle,
  Pin,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  Square,
  X,
} from "lucide-solid"
import { useAuth } from "@/hooks/useAuth"
import { LiveModeButton } from "@/components/live/LiveModeDock"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useHomePinnedData } from "@/hooks/useHomePinnedData"
import type { HomeDataset } from "@/lib/homeDataRequests"
import HomeConnectedApps from "./HomeConnectedApps"
import { HomeQueryStatus } from "./HomeQueryStatus"
import { HomeAnswerText } from "./HomeAnswerText"
import { HomeAnswerMarkdown } from "./HomeAnswerMarkdown"
import { HomeDataGrid, HomeDataPanel } from "./HomeDataPanel"
import { homeDataVisualForPanel, homeEventSourceId } from "./homeDataAdapter"
import { useHomePanels } from "@/hooks/useHomePanels"
import type { HomePanel, HomeSource } from "@/lib/homePanels"
import {
  emptyHomeLayout,
  HOME_SECTIONS,
  type HomeLayout,
  type HomePinnedPanel,
  type HomeSection,
  pinHomePanel,
  readHomeLayout,
  writeHomeLayout,
} from "@/lib/homeLayout"
import { homeImageURL } from "@/lib/continueHome"
import { msg, useT } from "@/i18n"

export interface HomeVisualSource extends HomeSource {
  imageURL?: string
  fullText?: string
  open: () => void
}

function memoryVisualSources(
  search?: HomeMemorySearch | null
): HomeVisualSource[] {
  return (search?.sources ?? []).map((source) => ({
    ...source,
    // The model receives matching text; cards show the dated human summary.
    excerpt:
      source.kind === "memory" ? source.excerpt.split("\n")[0] : source.excerpt,
    imageURL: search?.images?.find((image) => image.sourceId === source.id)
      ?.url,
    fullText: search?.externalMemories?.find(
      (entry) => `memory:external:${entry.id}` === source.id
    )?.content,
    open: () => {
      const image = search?.images?.find(
        (image) => image.sourceId === source.id
      )
      const memory = search?.memories.find((entry) =>
        image ? entry.id === image.memoryId : `memory:${entry.id}` === source.id
      )
      if (memory) setPendingMemory(memory)
    },
  }))
}

const button =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full px-3 text-sm transition-colors hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
const palettes = {
  list: { background: "oklch(93% 0.035 155)", color: "oklch(30% 0.065 165)" },
  gallery: { background: "oklch(94% 0.035 45)", color: "oklch(32% 0.07 35)" },
  calendar: { background: "oklch(94% 0.035 85)", color: "oklch(31% 0.06 65)" },
  timeline: {
    background: "oklch(94% 0.035 155)",
    color: "oklch(30% 0.065 165)",
  },
  line: { background: "oklch(95% 0.025 250)", color: "oklch(31% 0.065 255)" },
  area: { background: "oklch(95% 0.025 250)", color: "oklch(31% 0.065 255)" },
  bar: { background: "oklch(94% 0.03 290)", color: "oklch(31% 0.065 285)" },
  scatter: { background: "oklch(94% 0.03 290)", color: "oklch(31% 0.065 285)" },
  stats: { background: "oklch(94% 0.035 45)", color: "oklch(32% 0.07 35)" },
  brief: { background: "oklch(94% 0.03 290)", color: "oklch(31% 0.065 285)" },
}

function SourceIcon(props: { kind: HomeSource["kind"] }) {
  if (props.kind === "link") return <Link2 size={18} />
  return (
    <Show
      when={props.kind === "image"}
      fallback={
        <Show
          when={props.kind === "world"}
          fallback={
            <Show
              when={props.kind === "conversation"}
              fallback={<FileText size={18} />}
            >
              <MessageCircle size={18} />
            </Show>
          }
        >
          <Sprout size={18} />
        </Show>
      }
    >
      <Image size={18} />
    </Show>
  )
}

function SourceImage(props: { source: HomeVisualSource; contain?: boolean }) {
  const [failed, setFailed] = createSignal(false)
  createEffect(
    () => props.source.imageURL,
    () => {
      setFailed(false)
    }
  )
  return (
    <Show
      when={homeImageURL(props.source.imageURL ?? "") && !failed()}
      fallback={
        <div class="flex h-full min-h-24 items-center justify-center bg-current/5">
          <SourceIcon kind={props.source.kind} />
        </div>
      }
    >
      <img
        src={homeImageURL(props.source.imageURL ?? "")}
        alt={props.source.title}
        class={`h-full w-full ${props.contain ? "object-contain" : "object-cover"}`}
        loading="lazy"
        referrerpolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    </Show>
  )
}

function Panel(props: {
  panel: HomePanel
  sources: HomeVisualSource[]
  pinned: boolean
  datasets?: HomeDataset[]
  dataLoading?: boolean
  dataError?: string | null
  onRefresh?: () => void
  onPin?: () => void
  onRemove?: () => void
  onMove?: () => void
}) {
  const t = useT()
  const dataLayout = () =>
    !["list", "gallery", "brief"].includes(props.panel.layout)
  const dataset = () =>
    props.datasets?.find((entry) => props.panel.sourceIds.includes(entry.id))
  const visual = createMemo(() =>
    homeDataVisualForPanel(props.panel, props.datasets ?? [])
  )
  const [sourceDetail, setSourceDetail] = createSignal<string | null>(null)
  const windowDate = (value?: string) =>
    value
      ? new Intl.DateTimeFormat(undefined, {
          timeZone: dataset()?.timezone,
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(value))
      : ""
  const sourceEvent = () => {
    const data = dataset()
    return data?.status === "ready" && data.kind === "calendar"
      ? data.events.find(
          (event) => homeEventSourceId(data.id, event.id) === sourceDetail()
        )
      : undefined
  }
  const eventLink = () => {
    try {
      const url = new URL(sourceEvent()?.sourceUrl ?? "")
      return url.protocol === "https:" &&
        ["calendar.google.com", "www.google.com"].includes(url.hostname)
        ? url.href
        : undefined
    } catch {
      return undefined
    }
  }
  const [expandedSource, setExpandedSource] = createSignal<string | null>(null)
  const rows = createMemo(() =>
    props.panel.sourceIds.map((id) => ({
      id,
      source: props.sources.find((source) => source.id === id),
    }))
  )
  return (
    <article
      class="h-full min-w-0 overflow-hidden rounded-[24px] p-5 sm:p-6"
      style={{
        ...palettes[props.panel.layout],
        // These pastel surfaces need their own tokens in either app theme.
        "--foreground": palettes[props.panel.layout].color,
        "--card-foreground": palettes[props.panel.layout].color,
        "--card": palettes[props.panel.layout].background,
        "--primary": palettes[props.panel.layout].color,
        "--primary-foreground": palettes[props.panel.layout].background,
        "--muted-foreground": "oklch(44% 0.025 260)",
        "--muted": "oklch(89% 0.02 250)",
        "--border": "oklch(78% 0.02 250)",
        "--chart-1": "oklch(43% 0.16 255)",
        "--chart-2": "oklch(44% 0.13 165)",
        "--chart-3": "oklch(47% 0.16 40)",
        "--chart-4": "oklch(45% 0.15 300)",
      }}
      data-home-panel={props.panel.layout}
    >
      <header class="mb-3 flex items-start justify-between gap-3">
        <div>
          <p class="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] opacity-65">
            {props.panel.layout === "gallery"
              ? t(msg("Visual collection"))
              : props.panel.layout === "brief"
                ? t(msg("Your brief"))
                : t(msg("Focused view"))}
          </p>
          <h3 class="text-lg font-semibold leading-snug tracking-tight">
            {props.panel.title}
          </h3>
        </div>
        <div class="flex shrink-0 items-center">
          <Show when={props.onRefresh}>
            <button
              type="button"
              class={button}
              onClick={props.onRefresh}
              disabled={props.dataLoading}
              aria-label={t(msg("Refresh {{title}}"), {
                title: props.panel.title,
              })}
            >
              <RefreshCw
                size={15}
                class={props.dataLoading ? "animate-spin" : ""}
              />
            </button>
          </Show>
          <Show when={props.onMove}>
            <button
              class={button}
              type="button"
              onClick={props.onMove}
              aria-label={t(msg("Move {{title}} earlier"), {
                title: props.panel.title,
              })}
            >
              <ArrowUp size={15} />
            </button>
          </Show>
          <Show
            when={props.onRemove}
            fallback={
              <button
                type="button"
                class={button}
                disabled={props.pinned}
                onClick={props.onPin}
                aria-label={
                  props.pinned
                    ? t(msg("Pinned {{title}}"), { title: props.panel.title })
                    : t(msg("Pin {{title}}"), { title: props.panel.title })
                }
              >
                <Show when={props.pinned} fallback={<Pin size={16} />}>
                  <Check size={16} />
                </Show>
              </button>
            }
          >
            <button
              type="button"
              class={button}
              onClick={props.onRemove}
              aria-label={t(msg("Unpin {{title}}"), {
                title: props.panel.title,
              })}
            >
              <X size={16} />
            </button>
          </Show>
        </div>
      </header>
      <Show when={props.panel.body}>
        <div class="mb-4 opacity-85">
          <HomeAnswerMarkdown text={props.panel.body!} />
        </div>
      </Show>
      <Show
        when={dataLayout()}
        fallback={
          <div
            class={
              props.panel.layout === "gallery"
                ? rows().length === 1
                  ? "grid grid-cols-1 gap-3"
                  : rows().length === 2
                    ? "grid grid-cols-2 gap-3"
                    : "grid grid-cols-2 gap-3 sm:grid-cols-3"
                : "divide-y divide-current/10"
            }
          >
            <For each={rows()} keyed={(row) => row.id}>
              {(row) => (
                <Show
                  when={row().source}
                  fallback={
                    <p class="py-3 text-xs opacity-70">
                      {props.dataLoading
                        ? t(msg("Refreshing this view…"))
                        : (props.dataError ??
                          t(
                            msg(
                              "This source is not in the current results. Refresh this view to check again."
                            )
                          ))}
                    </p>
                  }
                >
                  <button
                    type="button"
                    onClick={() =>
                      row().source?.fullText
                        ? setExpandedSource(
                            expandedSource() === row().id ? null : row().id
                          )
                        : row().source?.open()
                    }
                    aria-expanded={
                      row().source?.fullText
                        ? expandedSource() === row().id
                          ? "true"
                          : "false"
                        : undefined
                    }
                    class={`group w-full overflow-hidden rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current ${props.panel.layout === "gallery" ? "bg-white/40" : "flex items-start gap-3 py-3 hover:opacity-75"}`}
                  >
                    <Show
                      when={props.panel.layout === "gallery"}
                      fallback={
                        <span class="mt-1 opacity-60">
                          <SourceIcon kind={row().source!.kind} />
                        </span>
                      }
                    >
                      <div class="aspect-[4/3] max-h-[28rem]">
                        <SourceImage
                          source={row().source!}
                          contain={rows().length === 1}
                        />
                      </div>
                    </Show>
                    <span
                      class={`block min-w-0 flex-1 ${props.panel.layout === "gallery" ? "p-3" : ""}`}
                    >
                      <span class="mb-1 block text-[10px] uppercase tracking-wide opacity-60">
                        {row().source!.kind}
                      </span>
                      <span class="block break-words text-sm font-medium leading-snug">
                        {row().source!.title}
                      </span>
                      <Show when={props.panel.layout !== "gallery"}>
                        <span
                          class={`mt-1 text-xs leading-relaxed opacity-70 ${expandedSource() === row().id ? "block whitespace-pre-wrap" : "line-clamp-2"}`}
                        >
                          {expandedSource() === row().id
                            ? row().source!.fullText
                            : row().source!.excerpt}
                        </span>
                      </Show>
                    </span>
                    <Show when={props.panel.layout !== "gallery"}>
                      <ArrowUpRight
                        size={15}
                        class="mt-1 shrink-0 opacity-60"
                      />
                    </Show>
                  </button>
                </Show>
              )}
            </For>
          </div>
        }
      >
        <Show
          when={visual()}
          fallback={
            <p
              role="status"
              class="rounded-xl bg-white/30 p-4 text-sm leading-relaxed"
            >
              {props.dataLoading
                ? t(msg("Refreshing this view…"))
                : (props.dataError ??
                  (dataset()?.status === "unavailable"
                    ? (
                        dataset() as Extract<
                          HomeDataset,
                          { status: "unavailable" }
                        >
                      ).message
                    : t(
                        msg(
                          "This view has no available data. Refresh it to try again."
                        )
                      )))}
            </p>
          }
        >
          <HomeDataPanel
            data={visual()!}
            embedded
            timeZone={dataset()?.timezone}
            onOpenSource={setSourceDetail}
          />
          <Show
            when={
              dataset()?.status === "ready" &&
              dataset()?.kind === "memory_stats" &&
              (
                dataset() as Extract<
                  HomeDataset,
                  { kind: "memory_stats"; status: "ready" }
                >
              ).projectionUnavailable
            }
          >
            <p class="mt-3 text-xs leading-relaxed opacity-75">
              {
                (
                  dataset() as Extract<
                    HomeDataset,
                    { kind: "memory_stats"; status: "ready" }
                  >
                ).projectionUnavailable
              }
            </p>
          </Show>
          <Show when={sourceDetail()}>
            <div
              class="mt-4 rounded-xl border border-current/15 bg-white/35 p-4 text-xs leading-relaxed"
              role="status"
            >
              <div class="flex items-start justify-between gap-2">
                <strong>
                  {sourceEvent()?.title ??
                    t(msg("Source: recorded memory pairs"))}
                </strong>
                <button
                  class={button}
                  type="button"
                  onClick={() => setSourceDetail(null)}
                  aria-label={t(msg("Close source details"))}
                >
                  <X size={14} />
                </button>
              </div>
              <p>
                {t(msg("Window"))}: {windowDate(dataset()?.from)} –{" "}
                {windowDate(dataset()?.to)} · {dataset()?.timezone}
              </p>
              <p>
                {dataset()?.kind === "calendar"
                  ? t(msg("Read from your connected Google Calendar."))
                  : t(
                      msg(
                        "Counts saved memory pairs in this space. This does not measure productivity or completed work."
                      )
                    )}
              </p>
              <Show when={eventLink()}>
                <a
                  href={eventLink()}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="mt-2 inline-flex min-h-11 items-center gap-2 underline"
                >
                  {t(msg("Open in Google Calendar"))}
                  <ArrowUpRight size={14} />
                </a>
              </Show>
            </div>
          </Show>
        </Show>
      </Show>
      <Show when={props.pinned}>
        <p class="mt-4 text-[10px] opacity-60">
          {dataLayout()
            ? t(msg("Saved date window · refresh to check the latest data"))
            : t(msg("Pinned snapshot · sources open their current version"))}
        </p>
      </Show>
    </article>
  )
}

function PinnedPanel(props: {
  panel: HomePinnedPanel
  graphId: string
  sources: HomeVisualSource[]
  onRemove: () => void
  onMove?: () => void
}) {
  const auth = useAuth()
  const data = useHomePinnedData({
    user: auth.user,
    graphId: () => props.graphId,
    panel: () => props.panel,
  })
  const memories = useHomePinnedMemories({
    user: auth.user,
    graphId: () => props.graphId,
    panel: () => props.panel,
  })
  return (
    <Panel
      panel={props.panel}
      sources={[...props.sources, ...memoryVisualSources(memories.result())]}
      pinned
      datasets={data.datasets()}
      dataLoading={data.loading() || memories.loading()}
      dataError={data.error() || memories.error()}
      onRefresh={
        props.panel.memorySearch
          ? memories.refresh
          : props.panel.dataRequests?.length
            ? data.refresh
            : undefined
      }
      onRemove={props.onRemove}
      onMove={props.onMove}
    />
  )
}

/** Mounted once per account + workspace by ContinueHome's keyed scope. */
export function HomeChatWorkspace(props: {
  scope: string
  graphId: string
  sources: HomeVisualSource[]
  loading: boolean
  onFilter: (ids: string[] | null) => void
  onHidden: (sections: HomeSection[]) => void
  onConnectCalendar?: () => void
  onFocusChange?: (focused: boolean) => void
}) {
  const t = useT()
  const auth = useAuth()
  const assistant = useHomePanels({
    scopeKey: () => props.scope,
    graphId: () => props.graphId,
    timezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    user: auth.user,
    sources: () =>
      props.sources.map(
        ({ imageURL: _image, open: _open, ...source }) => source
      ),
  })
  // A reload or a return to Home brings the last conversation back
  // (DITTO-2146): open in the answer view with the question in the box, as it
  // was, instead of an empty Home. An interrupted question comes back unsent.
  // Read once, as initial values: setup may not write signals.
  const restoredAtMount = assistant.restored()
  const restoredDraft = restoredAtMount
    ? (assistant.interrupted() ??
      assistant
        .messages()
        .filter((message) => message.role === "user")
        .at(-1)?.content ??
      "")
    : ""
  let input: HTMLTextAreaElement | undefined
  let composer: HTMLElement | undefined
  let focusFrame: number | undefined
  let motion: Animation | undefined
  const [focused, setFocused] = createSignal(restoredAtMount)
  const focusComposer = () => {
    if (focusFrame !== undefined) cancelAnimationFrame(focusFrame)
    focusFrame = requestAnimationFrame(() => {
      focusFrame = undefined
      if (input?.isConnected) input.focus({ preventScroll: true })
    })
  }
  const changeView = (next: boolean) => {
    motion?.cancel()
    const before = composer?.getBoundingClientRect()
    setFocused(next)
    props.onFocusChange?.(next)
    // Keep the same composer node while changing its layout. Only its transform
    // animates; the dashboard and the surrounding app shell stay mounted.
    flush()
    for (
      let parent = composer?.parentElement;
      parent;
      parent = parent.parentElement
    ) {
      if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) {
        parent.scrollTop = 0
        break
      }
    }
    const after = composer?.getBoundingClientRect()
    if (
      before &&
      after &&
      composer?.animate &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      motion = composer.animate(
        [
          { transform: `translateY(${before.top - after.top}px)` },
          { transform: "translateY(0)" },
        ],
        { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
      )
    }
  }
  onCleanup(() => {
    if (focusFrame !== undefined) cancelAnimationFrame(focusFrame)
    motion?.cancel()
    props.onFocusChange?.(false)
  })
  const [draft, setDraft] = createSignal(restoredDraft)
  createEffect(
    () => props.scope,
    (_scope, previous) => {
      if (previous !== undefined) {
        setDraft("")
        setFocused(false)
        props.onFocusChange?.(false)
      }
    }
  )
  const [storageError, setStorageError] = createSignal(false)
  let initial: HomeLayout
  try {
    initial = readHomeLayout(localStorage, props.scope)
  } catch {
    initial = emptyHomeLayout()
  }
  const [layout, setLayout] = createSignal(initial)
  createEffect(
    () => layout().hidden,
    (hidden) => {
      props.onHidden(hidden)
    }
  )
  const [filtered, setFiltered] = createSignal(
    !!(restoredAtMount && assistant.result()?.filter)
  )
  // The parent's view state is not ours to write during setup; tell it once,
  // from an effect.
  createEffect(
    () => restoredAtMount,
    (restored) => {
      if (!restored) return
      props.onFocusChange?.(true)
      const filter = untrack(() => assistant.result()?.filter)
      if (filter) props.onFilter(filter.sourceIds)
    }
  )
  createEffect(assistant.result, (plan) => {
    if (!plan) {
      props.onFilter(null)
      setFiltered(false)
    }
  })
  const update = (next: HomeLayout) => {
    setLayout(next)
    try {
      setStorageError(!writeHomeLayout(localStorage, props.scope, next))
    } catch {
      setStorageError(true)
    }
  }
  const samePanel = (a: HomePanel, b: HomePanel) =>
    a.title === b.title &&
    a.layout === b.layout &&
    (a.body === b.body || a.sourceIds.some((id) => id.startsWith("memory:"))) &&
    JSON.stringify(a.sourceIds) === JSON.stringify(b.sourceIds)
  const submit = async (text = draft()) => {
    if (!text.trim() || assistant.busy() || props.loading) return
    setDraft(text)
    if (!focused()) changeView(true)
    const plan = await assistant.submit(text)
    if (!plan) return
    props.onFilter(plan.filter?.sourceIds ?? null)
    setFiltered(plan.filter !== null)
  }
  const reset = () => {
    assistant.reset()
    setDraft("")
    props.onFilter(null)
    setFiltered(false)
    changeView(false)
    focusComposer()
  }
  const sectionLabel = (section: HomeSection) =>
    ({
      conversation: t(msg("Conversations")),
      activity: t(msg("Agent activity")),
      world: t(msg("Memory themes")),
      image: t(msg("Photos")),
      document: t(msg("On your desk")),
      link: t(msg("Links")),
    })[section]
  const examples = [
    t(msg("What needs my attention?")),
    t(msg("Show my photos")),
    t(msg("Make me a catch-up brief")),
  ]

  return (
    <div
      class={
        focused() && !filtered() ? "mb-8 min-h-[calc(100dvh-120px)]" : "mb-8"
      }
      data-home-chat
      data-home-focused={focused()}
    >
      <section
        ref={(element) => {
          composer = element
        }}
        class={
          focused()
            ? "sticky top-0 z-20 rounded-2xl border border-primary/15 bg-card p-2 shadow-sm sm:p-3"
            : "rounded-[26px] border border-primary/15 bg-card p-4 shadow-sm sm:p-6"
        }
        aria-label={t(msg("Chat with your Home"))}
      >
        <div
          class={
            focused()
              ? "hidden"
              : "mb-4 flex items-center justify-between gap-2"
          }
        >
          <div class="flex items-center gap-2 text-sm font-medium">
            <Sparkles size={17} class="text-primary" />
            {t(msg("Make room for what matters"))}
          </div>
          <details class="relative">
            <summary
              class={`${button} cursor-pointer list-none`}
              aria-label={t(msg("Customize Home"))}
            >
              <SlidersHorizontal size={16} />
              <span class="hidden sm:inline">{t(msg("Customize"))}</span>
              <ChevronDown size={13} />
            </summary>
            <div class="absolute right-0 z-20 mt-2 w-64 rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-xl">
              <p class="mb-2 text-sm font-semibold">{t(msg("On your Home"))}</p>
              <For each={HOME_SECTIONS}>
                {(section) => (
                  <label class="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm">
                    <span>{sectionLabel(section)}</span>
                    <input
                      type="checkbox"
                      checked={!layout().hidden.includes(section)}
                      onChange={(event) =>
                        update({
                          ...layout(),
                          hidden: event.currentTarget.checked
                            ? layout().hidden.filter((item) => item !== section)
                            : [...layout().hidden, section],
                        })
                      }
                      class="h-4 w-4 accent-primary"
                    />
                  </label>
                )}
              </For>
              <p class="mt-3 text-xs leading-relaxed text-muted-foreground">
                {t(
                  msg(
                    "Pins and layout are saved on this device, for this space."
                  )
                )}
              </p>
            </div>
          </details>
        </div>
        <form
          class={focused() ? "flex items-center gap-2" : ""}
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <Show when={focused()}>
            <button
              type="button"
              class={`${button} shrink-0 px-2`}
              onClick={reset}
              aria-label={t(msg("Back to Home"))}
              title={t(msg("Back to Home"))}
            >
              <ArrowLeft size={18} />
              <span class="hidden sm:inline">{t(msg("Home"))}</span>
            </button>
          </Show>
          <label for="home-chat-input" class="sr-only">
            {t(msg("Ask Ditto about your Home"))}
          </label>
          <textarea
            ref={(element) => {
              input = element
            }}
            id="home-chat-input"
            value={draft()}
            onInput={(event) => setDraft(event.currentTarget.value)}
            placeholder={t(msg("Ask anything. Shape what you see."))}
            rows={focused() ? 1 : 2}
            maxlength={4000}
            class="block min-w-0 w-full flex-1 resize-none bg-transparent text-base leading-relaxed outline-none placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-primary/50 rounded-lg"
            onKeyDown={(event) => {
              if (event.key === "Escape" && focused() && !event.isComposing) {
                event.preventDefault()
                reset()
                return
              }
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.isComposing
              ) {
                event.preventDefault()
                void submit()
              }
            }}
          />
          <div
            class={
              focused()
                ? "flex shrink-0 items-center"
                : "mt-3 flex items-end justify-end gap-3"
            }
          >
            <div class="flex shrink-0 items-center gap-1">
              <LiveModeButton placement="composer" class="min-h-11 min-w-11" />
              <Show
                when={assistant.busy()}
                fallback={
                  <button
                    type="submit"
                    class={`${button} bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40`}
                    disabled={!draft().trim() || props.loading}
                    aria-label={t(msg("Send to Home"))}
                  >
                    <ArrowUp size={18} />
                  </button>
                }
              >
                <button
                  class={button}
                  type="button"
                  onClick={assistant.stop}
                  aria-label={t(msg("Stop Home response"))}
                >
                  <Square size={17} />
                </button>
              </Show>
            </div>
          </div>
        </form>
        <div
          class={
            focused()
              ? "hidden"
              : "mt-4 flex gap-1 overflow-x-auto border-t border-border/60 pt-3 sm:flex-wrap"
          }
        >
          <For each={examples}>
            {(example) => (
              <button
                type="button"
                class={`${button} shrink-0 whitespace-nowrap text-xs text-muted-foreground disabled:opacity-40`}
                disabled={assistant.busy() || props.loading || !!draft().trim()}
                onClick={() => void submit(example)}
              >
                {example}
                <ArrowUpRight size={12} />
              </button>
            )}
          </For>
        </div>
      </section>
      <Show when={props.onConnectCalendar}>
        <div class={focused() ? "hidden" : "mt-4"}>
          <HomeConnectedApps
            onOpenApps={() => props.onConnectCalendar?.()}
            personalScope={
              !props.graphId ||
              props.graphId === "main" ||
              props.graphId === `user_memories_${auth.user()?.uid}`
            }
          />
        </div>
      </Show>
      <Show when={assistant.error()}>
        <p
          role="alert"
          class="mt-3 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {assistant.error()}
        </p>
      </Show>
      <Show when={storageError()}>
        <p role="alert" class="mt-3 text-sm text-destructive">
          {t(
            msg(
              "Your browser could not save this layout. It will last for this visit only."
            )
          )}
        </p>
      </Show>
      <Show when={assistant.busy()}>
        <HomeQueryStatus progress={assistant.progress()} />
      </Show>
      <Show when={assistant.result()}>
        <section
          class="mt-6 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 duration-200"
          aria-label={t(msg("Home response"))}
          aria-live="polite"
        >
          <div class="mb-4 flex items-start justify-between gap-3">
            <div class="min-w-0 flex-1">
              <p
                class={
                  focused() ? "hidden" : "mb-2 text-xs text-muted-foreground"
                }
              >
                {
                  assistant
                    .messages()
                    .filter((message) => message.role === "user")
                    .at(-1)?.content
                }
              </p>
              <p
                class={[
                  "max-w-[70ch] whitespace-pre-wrap break-words text-sm leading-relaxed [overflow-wrap:anywhere]",
                  {
                    hidden: assistant
                      .result()!
                      .panels.some(
                        (panel) => panel.body === assistant.result()!.message
                      ),
                  },
                ]}
              >
                <HomeAnswerText text={assistant.result()!.message} />
              </p>
              <Show when={assistant.result()?.memorySearch}>
                <p class="mt-2 text-xs text-muted-foreground">
                  {t(msg("Saved memories · {{count}} related results"), {
                    count: assistant.result()!.memorySearch!.sources.length,
                  })}
                  <Show
                    when={assistant.result()!.memorySearch!.media !== "images"}
                  >
                    {" · "}
                    {t(msg("Current status may have changed"))}
                  </Show>
                </p>
              </Show>
              <Show
                when={
                  props.onConnectCalendar &&
                  assistant
                    .result()!
                    .datasets.some(
                      (dataset) =>
                        dataset.status === "unavailable" &&
                        (dataset.action === "connect_calendar" ||
                          dataset.action === "choose_calendar")
                    )
                }
              >
                <button
                  type="button"
                  class={`${button} mt-2 bg-muted`}
                  onClick={props.onConnectCalendar}
                >
                  {t(msg("Calendar connections"))}
                  <ArrowUpRight size={14} />
                </button>
              </Show>
            </div>
            <button
              type="button"
              class={button}
              onClick={reset}
              aria-label={t(msg("Clear Home response and filters"))}
            >
              <X size={17} />
            </button>
          </div>
          <HomeDataGrid
            layouts={assistant.result()!.panels.map((panel) => panel.layout)}
          >
            <For each={assistant.result()!.panels} keyed={(panel) => panel.id}>
              {(panel) => (
                <Panel
                  panel={panel()}
                  sources={[
                    ...props.sources,
                    ...memoryVisualSources(assistant.result()?.memorySearch),
                  ]}
                  datasets={assistant.result()!.datasets}
                  pinned={layout().pins.some((pin) => samePanel(pin, panel()))}
                  onPin={() =>
                    update(
                      pinHomePanel(layout(), {
                        ...panel(),
                        id: crypto.randomUUID(),
                        ...(assistant.result()?.memorySearch &&
                        panel().sourceIds.some((id) => id.startsWith("memory:"))
                          ? {
                              body: undefined,
                              memorySearch: {
                                query: assistant.result()!.memorySearch!.query,
                                media: assistant.result()!.memorySearch!.media,
                                additionalQueries:
                                  assistant.result()!.memorySearch!
                                    .additionalQueries,
                                window:
                                  assistant.result()!.memorySearch!.window,
                                rollingWindowMs:
                                  assistant.result()!.memorySearch!
                                    .rollingWindowMs,
                                backend: getAPIBaseURL(),
                              },
                            }
                          : {}),
                        ...(assistant
                          .result()!
                          .datasets.some((entry) =>
                            panel().sourceIds.includes(entry.id)
                          )
                          ? {
                              dataBackend: getAPIBaseURL(),
                              dataRequests: assistant
                                .result()!
                                .datasets.filter((entry) =>
                                  panel().sourceIds.includes(entry.id)
                                )
                                .map((entry) => ({
                                  sourceId: entry.id,
                                  request: entry.request,
                                })),
                            }
                          : {}),
                      })
                    )
                  }
                />
              )}
            </For>
          </HomeDataGrid>
          <Show when={layout().pins.length >= 12}>
            <p class="mt-2 text-xs text-muted-foreground">
              {t(msg("You have 12 pinned views. Unpin one to make room."))}
            </p>
          </Show>
        </section>
      </Show>
      <Show when={layout().pins.length}>
        <section
          class={focused() ? "hidden" : "mt-8"}
          aria-label={t(msg("Pinned to your Home"))}
        >
          <div class="mb-4 flex items-baseline justify-between gap-3">
            <h2 class="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <Pin size={16} />
              {t(msg("Kept close"))}
            </h2>
            <span class="text-[11px] text-muted-foreground">
              {t(msg("Saved on this device"))}
            </span>
          </div>
          <HomeDataGrid layouts={layout().pins.map((panel) => panel.layout)}>
            <For each={layout().pins} keyed={(panel) => panel.id}>
              {(panel, index) => (
                <PinnedPanel
                  panel={panel()}
                  graphId={props.graphId}
                  sources={props.sources}
                  onRemove={() => {
                    focusComposer()
                    update({
                      ...layout(),
                      pins: layout().pins.filter(
                        (pin) => pin.id !== panel().id
                      ),
                    })
                  }}
                  onMove={
                    index() > 0
                      ? () => {
                          const pins = [...layout().pins]
                          const i = pins.findIndex(
                            (pin) => pin.id === panel().id
                          )
                          ;[pins[i - 1], pins[i]] = [pins[i], pins[i - 1]]
                          update({ ...layout(), pins })
                          focusComposer()
                        }
                      : undefined
                  }
                />
              )}
            </For>
          </HomeDataGrid>
        </section>
      </Show>
      <Show when={filtered()}>
        <div class="mt-6 flex items-center justify-between gap-3 rounded-xl bg-muted/60 px-4">
          <p class="text-xs text-muted-foreground">
            {t(msg("Your Home below is focused on this response."))}
          </p>
          <button type="button" class={button} onClick={reset}>
            {t(msg("Show everything"))}
          </button>
        </div>
      </Show>
    </div>
  )
}
