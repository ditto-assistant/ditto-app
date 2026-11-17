import { useHomePinnedMemories } from "@/hooks/useHomePinnedMemories"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import type { HomeMemorySearch } from "@/api/homeMemorySearch"
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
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
  Sprout,
  Square,
  X,
} from "lucide-solid"
import { useAuth } from "@/hooks/useAuth"
import {
  chatHeldForConsent,
  useChatHeldForConsent,
  useTermsSendState,
} from "@/components/onboarding/conversationalOnboardingState"
import TermsReadHint from "@/components/onboarding/TermsReadHint"
import { LiveModeButton } from "@/components/live/LiveModeDock"
import { BrandIcon } from "@/components/shell/Brand"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useHomePinnedData } from "@/hooks/useHomePinnedData"
import type { HomeDataset } from "@/lib/homeDataRequests"
import HomeConnectedApps from "./HomeConnectedApps"
import { HomeQueryStatus } from "./HomeQueryStatus"
import { HomeContinueInChat } from "./HomeContinueInChat"
import { HomeAnswerText } from "./HomeAnswerText"
import { HomeAnswerMarkdown } from "./HomeAnswerMarkdown"
import { HomeDataGrid, HomeDataPanel } from "./HomeDataPanel"
import { homeDataVisualForPanel, homeEventSourceId } from "./homeDataAdapter"
import { useHomePanels } from "@/hooks/useHomePanels"
import type { HomePanel, HomePanelsResult, HomeSource } from "@/lib/homePanels"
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
import { awayDigestHoldsFocus, awayDigestPending } from "@/lib/awayDigest"
import { AwayDigestTurn } from "./AwayDigestTurn"
import { cn } from "@/lib/utils"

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

/**
 * The chat composer's look, without its send logic (src/components/
 * SendMessage.tsx and the `.composer-form-body` rules in shell/app.css): a
 * 28px pill on the surface, one-pixel line that darkens on focus, and round
 * 48px controls on the raised tone. Fallbacks keep it legible outside the V2
 * shell's tokens.
 */
const composerPill =
  "relative flex w-full items-end gap-1 rounded-[28px] border border-[var(--app-line,var(--border))] bg-[var(--app-surface,var(--card))] p-1 shadow-[0_8px_24px_oklch(18%_0.006_265/8%)] transition-[border-color] duration-200 focus-within:border-[color-mix(in_oklch,var(--app-ink,var(--foreground))_42%,var(--app-line,var(--border)))]"
const composerControl =
  "inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed"
const sendControl = `${composerControl} bg-[var(--app-raised,var(--muted))] text-[var(--app-ink,var(--foreground))] disabled:text-[var(--app-muted,var(--muted-foreground))]`
const stopControl = `${composerControl} bg-[var(--app-danger,var(--destructive))] text-[var(--app-danger-ink,var(--destructive-foreground))]`
/** Matches the FLIP the composer has always used; transform only. */
const DOCK_MS = 280

const reducedMotion = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
/** A mouse or trackpad: focusing the field will not raise a soft keyboard. */
const finePointer = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(pointer: fine)").matches

/** One answered turn: Ditto's note and the cards it chose, each pinnable. */
function TurnAnswer(props: {
  result: HomePanelsResult
  sources: HomeVisualSource[]
  pins: HomePinnedPanel[]
  samePanel: (a: HomePanel, b: HomePanel) => boolean
  onPin: (panel: HomePanel, result: HomePanelsResult) => void
  onConnectCalendar?: () => void
}) {
  const t = useT()
  const sources = createMemo(() => [
    ...props.sources,
    ...memoryVisualSources(props.result.memorySearch),
  ])
  return (
    <section class="mt-4" aria-label={t(msg("Home response"))}>
      <p
        class={[
          "mb-4 max-w-[70ch] whitespace-pre-wrap break-words text-[15px] leading-relaxed [overflow-wrap:anywhere]",
          {
            hidden: props.result.panels.some(
              (panel) => panel.body === props.result.message
            ),
          },
        ]}
      >
        <HomeAnswerText text={props.result.message} />
      </p>
      <Show when={props.result.memorySearch}>
        <p class="mb-3 text-xs text-muted-foreground">
          {t(msg("Saved memories · {{count}} related results"), {
            count: props.result.memorySearch!.sources.length,
          })}
          <Show when={props.result.memorySearch!.media !== "images"}>
            {" · "}
            {t(msg("Current status may have changed"))}
          </Show>
        </p>
      </Show>
      <Show
        when={
          props.onConnectCalendar &&
          props.result.datasets.some(
            (dataset) =>
              dataset.status === "unavailable" &&
              (dataset.action === "connect_calendar" ||
                dataset.action === "choose_calendar")
          )
        }
      >
        <button
          type="button"
          class={`${button} mb-3 bg-muted`}
          onClick={props.onConnectCalendar}
        >
          {t(msg("Calendar connections"))}
          <ArrowUpRight size={14} />
        </button>
      </Show>
      <HomeDataGrid layouts={props.result.panels.map((panel) => panel.layout)}>
        <For each={props.result.panels} keyed={(panel) => panel.id}>
          {(panel) => (
            <Panel
              panel={panel()}
              sources={sources()}
              datasets={props.result.datasets}
              pinned={props.pins.some((pin) => props.samePanel(pin, panel()))}
              onPin={() => props.onPin(panel(), props.result)}
            />
          )}
        </For>
      </HomeDataGrid>
    </section>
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
  /**
   * True while the composer is docked to the bottom with the thread above it
   * (DITTO-2801). ContinueHome hides the dashboard and lays the page out as a
   * column so the docked composer can stay at the bottom of the scroll area.
   */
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
  // A reload or a return to Home brings the thread back (DITTO-2146): open
  // docked, with the answers above the composer, instead of an empty Home. An
  // interrupted question comes back unsent, in the box.
  // Read once, as initial values: setup may not write signals.
  const restoredAtMount = assistant.restored()
  const dockedAtMount = restoredAtMount && assistant.turns().length > 0
  const restoredDraft = restoredAtMount ? (assistant.interrupted() ?? "") : ""
  let input: HTMLTextAreaElement | undefined
  let composer: HTMLElement | undefined
  let thread: HTMLOListElement | undefined
  let focusFrame: number | undefined
  let motion: Animation | undefined
  /** Centered above the dashboard, or docked under the thread. */
  const [docked, setDocked] = createSignal(dockedAtMount)
  const focusComposer = () => {
    if (focusFrame !== undefined) cancelAnimationFrame(focusFrame)
    focusFrame = requestAnimationFrame(() => {
      focusFrame = undefined
      if (input?.isConnected) input.focus({ preventScroll: true })
    })
  }
  const scrollParent = () => {
    for (
      let parent = composer?.parentElement;
      parent;
      parent = parent.parentElement
    ) {
      if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
    }
    return null
  }
  /**
   * Moves the SAME composer node between the centered and docked layouts.
   * Only its transform animates (FLIP); the dashboard and the surrounding app
   * shell stay mounted.
   */
  const changeView = (next: boolean) => {
    motion?.cancel()
    const before = composer?.getBoundingClientRect()
    setDocked(next)
    props.onFocusChange?.(next)
    flush()
    const scroller = scrollParent()
    if (scroller) scroller.scrollTop = 0
    const after = composer?.getBoundingClientRect()
    if (before && after && composer?.animate && !reducedMotion()) {
      motion = composer.animate(
        [
          { transform: `translateY(${before.top - after.top}px)` },
          { transform: "translateY(0)" },
        ],
        { duration: DOCK_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
      )
    }
  }
  /** Bring a follow-up's question to the top of the thread's view. */
  const revealLatestTurn = () => {
    const latest = thread?.lastElementChild as HTMLElement | null | undefined
    latest?.scrollIntoView?.({
      block: "start",
      behavior: reducedMotion() ? "auto" : "smooth",
    })
  }
  onCleanup(() => {
    if (focusFrame !== undefined) cancelAnimationFrame(focusFrame)
    motion?.cancel()
    props.onFocusChange?.(false)
  })
  const [draft, setDraft] = createSignal(restoredDraft)
  // A question asked before the Terms are accepted waits in the box, with a
  // line saying why (DITTO-2776); typing again, or the hold lifting (the
  // Terms accepted), clears it. A Terms read that failed has its own line.
  const [consentHint, setConsentHint] = createSignal(false)
  const consentHeld = useChatHeldForConsent()
  const termsState = useTermsSendState()
  createEffect(consentHeld, (held) => {
    if (!held) setConsentHint(false)
  })
  useAutoResizeTextarea(() => input ?? null, { value: draft, maxHeight: 200 })
  // The composer is the page's primary action: take focus where that cannot
  // raise a soft keyboard over the dashboard. When Ditto is about to speak
  // first, or just did (DITTO-2887), its turn is the primary thing on the
  // page: wait for the open, and take focus only if Ditto said nothing.
  const holdsFocus = () => awayDigestHoldsFocus(auth.user()?.uid)
  let launchFocusPending = true
  const cancelLaunchFocus = () => {
    launchFocusPending = false
  }
  onSettled(() => {
    if (!finePointer()) return
    if (!holdsFocus()) {
      launchFocusPending = false
      focusComposer()
      return
    }
    document.addEventListener("pointerdown", cancelLaunchFocus, true)
    document.addEventListener("keydown", cancelLaunchFocus, true)
    return () => {
      document.removeEventListener("pointerdown", cancelLaunchFocus, true)
      document.removeEventListener("keydown", cancelLaunchFocus, true)
    }
  })
  createEffect(
    () => awayDigestPending(auth.user()?.uid),
    (pending, wasPending) => {
      if (pending || !wasPending || !launchFocusPending) return
      launchFocusPending = false
      // The open settled. Focus only if Ditto did not speak and nothing else
      // took focus meanwhile.
      if (
        finePointer() &&
        !holdsFocus() &&
        (!document.activeElement || document.activeElement === document.body)
      )
        focusComposer()
    }
  )
  createEffect(
    () => props.scope,
    (_scope, previous) => {
      if (previous !== undefined) {
        setDraft("")
        setDocked(false)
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
    !!(dockedAtMount && assistant.result()?.filter)
  )
  // The parent's view state is not ours to write during setup; tell it once,
  // from an effect.
  createEffect(
    () => dockedAtMount,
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
  const pin = (panel: HomePanel, result: HomePanelsResult) =>
    update(
      pinHomePanel(layout(), {
        ...panel,
        id: crypto.randomUUID(),
        ...(result.memorySearch &&
        panel.sourceIds.some((id) => id.startsWith("memory:"))
          ? {
              body: undefined,
              memorySearch: {
                query: result.memorySearch.query,
                media: result.memorySearch.media,
                additionalQueries: result.memorySearch.additionalQueries,
                window: result.memorySearch.window,
                rollingWindowMs: result.memorySearch.rollingWindowMs,
                backend: getAPIBaseURL(),
              },
            }
          : {}),
        ...(result.datasets.some((entry) => panel.sourceIds.includes(entry.id))
          ? {
              dataBackend: getAPIBaseURL(),
              dataRequests: result.datasets
                .filter((entry) => panel.sourceIds.includes(entry.id))
                .map((entry) => ({
                  sourceId: entry.id,
                  request: entry.request,
                })),
            }
          : {}),
      })
    )
  const submit = async (text = draft()) => {
    const question = text.trim()
    if (!question || assistant.busy() || props.loading) return
    // Nothing is asked before the person agrees to the Terms (DITTO-2776).
    // The question stays (an example chip's goes into the box) and the
    // composer says why, in place: never a toast over the consent card.
    if (chatHeldForConsent(auth.user()?.uid)) {
      if (!untrack(draft).trim()) setDraft(question)
      setConsentHint(true)
      return
    }
    setConsentHint(false)
    const followUp = docked()
    if (!followUp) changeView(true)
    // The box is ready for the next question as soon as this one is sent.
    setDraft("")
    const answer = assistant.submit(question)
    // submit() paints the pending turn before its first await. A refused
    // follow-up adds none, so leave the thread where it is.
    if (followUp && assistant.turns().at(-1)?.status === "pending")
      revealLatestTurn()
    if (document.activeElement !== input && finePointer()) focusComposer()
    const plan = await answer
    flush()
    if (!plan) {
      // A refused or failed question goes back in the box, unless something
      // new was typed meanwhile. Stop is deliberate and leaves it in the thread.
      if (assistant.error() && !untrack(draft).trim()) setDraft(question)
      // Nothing was asked (signed out, too long): back to the centered box,
      // where the reason is shown.
      if (!assistant.turns().length && docked()) changeView(false)
      return
    }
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
  const latestTurn = () => assistant.turns().at(-1)
  // Answered turns as plain text for the agent handoff: the short message plus
  // each card's title and body (data cards contribute their title only).
  const handoffTurns = createMemo(() =>
    assistant
      .turns()
      .filter((turn) => turn.status === "done" && turn.result)
      .map((turn) => ({
        question: turn.question,
        answer: [
          // The view hides a message that repeats a card body; so does this.
          turn.result!.panels.some(
            (panel) => panel.body === turn.result!.message
          )
            ? ""
            : turn.result!.message,
          ...turn.result!.panels.map((panel) =>
            [panel.title, panel.body].filter(Boolean).join("\n")
          ),
        ]
          .filter(Boolean)
          .join("\n\n"),
      }))
  )
  /** The latest failure belongs to its turn; other errors stand alone. */
  const errorInThread = () =>
    docked() && latestTurn()?.status === "error" && !!assistant.error()
  /** Read to screen readers when an answer arrives in this visit. */
  const announcement = () => {
    const last = latestTurn()
    return last?.status === "done" && last.result && !assistant.restored()
      ? t(msg("Ditto answered: {{answer}}"), { answer: last.result.message })
      : ""
  }

  return (
    <div
      class={docked() ? "contents" : "mb-8"}
      data-home-chat
      data-home-focused={docked()}
    >
      <section
        ref={(element) => {
          composer = element
        }}
        class={
          docked()
            ? "sticky bottom-0 z-20 order-last mt-auto w-full bg-linear-to-t from-background from-75% to-transparent pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-6 [body.kb-open_&]:pb-2"
            : // A new chat leads the page (DITTO-2922): wider than the cards'
              // reading column, with room above and below it.
              "mx-auto mb-[clamp(2rem,7vh,4.5rem)] mt-6 w-full max-w-[760px] sm:mt-8"
        }
        data-home-composer={docked() ? "docked" : "centered"}
        aria-label={t(msg("Chat with your Home"))}
      >
        <form
          class={cn(
            composerPill,
            "mx-auto",
            docked()
              ? "max-w-[720px]"
              : "max-w-[760px] rounded-[32px] p-1.5 shadow-[0_22px_56px_-18px_oklch(18%_0.006_265/26%),0_2px_6px_oklch(18%_0.006_265/6%)]"
          )}
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <label for="home-chat-input" class="sr-only">
            {t(msg("Ask Ditto about your Home"))}
          </label>
          <textarea
            ref={(element) => {
              input = element
            }}
            id="home-chat-input"
            // The pill's border is the focus indicator, as in the chat
            // composer; the shell's textarea focus ring and outline would
            // draw a box inside it.
            style={{ "box-shadow": "none", outline: "none" }}
            value={draft()}
            onInput={(event) => {
              setDraft(event.currentTarget.value)
              setConsentHint(false)
            }}
            placeholder={
              docked()
                ? t(msg("Ask a follow-up"))
                : t(msg("Ask Ditto anything — answers appear as cards"))
            }
            rows={1}
            maxlength={4000}
            class={`block min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-4 py-3 text-base leading-6 outline-none [field-sizing:content] placeholder:text-[var(--app-muted,var(--muted-foreground))] max-h-[200px] ${docked() ? "min-h-12" : "min-h-[88px] sm:min-h-[104px] sm:px-5 sm:pt-4 sm:text-[17px]"}`}
            onKeyDown={(event) => {
              // Escape leaves the thread and clears it, so it never throws
              // away a follow-up that is still being typed.
              if (
                event.key === "Escape" &&
                docked() &&
                !event.isComposing &&
                !draft().trim()
              ) {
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
          <div class="flex shrink-0 items-center gap-1">
            <LiveModeButton
              placement="composer"
              class="h-12 w-12 rounded-full"
            />
            <Show
              when={assistant.busy()}
              fallback={
                <button
                  type="submit"
                  class={sendControl}
                  disabled={!draft().trim() || props.loading}
                  aria-label={t(msg("Send to Home"))}
                >
                  <BrandIcon name="send" />
                </button>
              }
            >
              <button
                class={stopControl}
                type="button"
                onClick={assistant.stop}
                aria-label={t(msg("Stop Home response"))}
              >
                <Square size={18} />
              </button>
            </Show>
          </div>
        </form>
        <Show when={termsState() === "error"}>
          <TermsReadHint class="mx-auto mt-2 max-w-[720px] px-2 text-sm text-muted-foreground" />
        </Show>
        <Show when={consentHint() && termsState() !== "error"}>
          <p
            role="status"
            data-testid="home-consent-hint"
            class="mx-auto mt-2 max-w-[720px] px-2 text-sm text-muted-foreground"
          >
            {t(
              msg("Agree to the Terms to start. Your question will wait here.")
            )}
          </p>
        </Show>
        <div
          class={
            docked()
              ? "hidden"
              : // Phones scroll the prompts in one row; wider screens wrap
                // the prompts and Customize as one centered group, so no
                // width clips either edge (DITTO-2922).
                "mt-4 flex items-center gap-2 sm:flex-wrap sm:justify-center sm:gap-1.5"
          }
          data-home-prompts
        >
          <div class="flex min-w-0 flex-1 gap-1.5 overflow-x-auto max-sm:[mask-image:linear-gradient(to_right,#000_82%,transparent)] sm:contents">
            <For each={examples}>
              {(example) => (
                <button
                  type="button"
                  class="inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--app-line,var(--border))] px-3.5 text-[13px] text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-40"
                  disabled={
                    assistant.busy() || props.loading || !!draft().trim()
                  }
                  onClick={() => void submit(example)}
                >
                  {example}
                  <ArrowUpRight size={12} aria-hidden="true" />
                </button>
              )}
            </For>
          </div>
          <details class="relative shrink-0">
            <summary
              class={`${button} cursor-pointer list-none text-muted-foreground`}
              aria-label={t(msg("Customize Home"))}
            >
              <SlidersHorizontal size={16} />
              <span class="hidden sm:inline">{t(msg("Customize"))}</span>
              <ChevronDown size={13} />
            </summary>
            <div class="absolute right-0 z-30 mt-2 w-64 rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-xl">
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
      </section>
      {/* Ditto's own first word (DITTO-2887) opens the dashboard below the
          new chat rather than pushing the composer down. */}
      <Show when={!docked()}>
        <AwayDigestTurn />
      </Show>
      <Show when={docked()}>
        <section
          class="mx-auto w-full max-w-[960px]"
          aria-label={t(msg("Home conversation"))}
          data-home-thread
        >
          <div class="sticky top-0 z-10 -mx-2 mb-2 flex items-center bg-background/95 px-2 py-1 backdrop-blur-sm">
            <button
              type="button"
              class={`${button} -ml-3 text-muted-foreground hover:text-foreground`}
              onClick={reset}
              aria-label={t(msg("Back to Home"))}
              title={t(msg("Back to Home"))}
            >
              <ArrowLeft size={18} />
              <span>{t(msg("Home"))}</span>
            </button>
          </div>
          <ol
            ref={(element) => {
              thread = element
            }}
            class="flex flex-col gap-10"
          >
            <For each={assistant.turns()} keyed={(turn) => turn.id}>
              {(turn) => (
                <li
                  class="scroll-mt-16"
                  data-home-turn={turn().id}
                  data-home-turn-status={turn().status}
                >
                  <div class="flex justify-end">
                    <p class="max-w-[min(85%,36rem)] whitespace-pre-wrap break-words rounded-[20px] rounded-br-md bg-[var(--app-message-sent,var(--muted))] px-4 py-2.5 text-[15px] leading-relaxed text-[var(--app-message-sent-ink,var(--foreground))] [overflow-wrap:anywhere]">
                      {turn().question}
                    </p>
                  </div>
                  <Switch>
                    <Match when={turn().status === "pending"}>
                      <HomeQueryStatus progress={assistant.progress()} />
                    </Match>
                    <Match when={turn().status === "stopped"}>
                      <p class="mt-3 text-xs text-muted-foreground">
                        {t(msg("Stopped. Ask again whenever you're ready."))}
                      </p>
                    </Match>
                    <Match when={turn().status === "error"}>
                      <Show
                        when={turn().id === latestTurn()?.id && errorInThread()}
                        fallback={
                          <p class="mt-3 text-xs text-muted-foreground">
                            {t(msg("Ditto couldn't answer this one."))}
                          </p>
                        }
                      >
                        <p
                          role="alert"
                          class="mt-3 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
                        >
                          {assistant.error()}
                        </p>
                      </Show>
                    </Match>
                    <Match when={turn().result}>
                      {(result) => (
                        <TurnAnswer
                          result={result()}
                          sources={props.sources}
                          pins={layout().pins}
                          samePanel={samePanel}
                          onPin={pin}
                          onConnectCalendar={props.onConnectCalendar}
                        />
                      )}
                    </Match>
                  </Switch>
                </li>
              )}
            </For>
          </ol>
          {/* "Continue with an agent" sits under the latest turn and hands the
              answered turns to a new agent chat as a draft (never sent). */}
          <div data-home-thread-actions class="mt-4 empty:hidden">
            <Show when={handoffTurns().length}>
              <HomeContinueInChat
                turns={handoffTurns()}
                graphId={props.graphId}
                disabled={assistant.busy()}
              />
            </Show>
          </div>
          <Show when={layout().pins.length >= 12}>
            <p class="mt-2 text-xs text-muted-foreground">
              {t(msg("You have 12 pinned views. Unpin one to make room."))}
            </p>
          </Show>
          <p class="sr-only" role="status" aria-live="polite">
            {announcement()}
          </p>
        </section>
      </Show>
      <Show when={props.onConnectCalendar}>
        <div class={docked() ? "hidden" : "mt-4"}>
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
      <Show when={assistant.error() && !errorInThread()}>
        <p
          role="alert"
          class={`mt-3 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive ${docked() ? "mx-auto w-full max-w-[960px]" : "mx-auto max-w-[720px]"}`}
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
      <Show when={layout().pins.length}>
        <section
          class={docked() ? "hidden" : "mt-8"}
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
        <div class="mx-auto mt-6 flex w-full max-w-[960px] items-center justify-between gap-3 rounded-xl bg-muted/60 px-4">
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
