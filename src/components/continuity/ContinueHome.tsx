import {
  createEffect,
  createMemo,
  createSignal,
  Errored,
  For,
  lazy,
  Loading,
  Show,
} from "solid-js"
import {
  ArrowDown,
  ArrowUpRight,
  Check,
  CircleHelp,
  FileText,
  Image,
  MessageCircle,
  RefreshCw,
  Sparkles,
  Sprout,
} from "lucide-solid"
import type { RecentArtifact } from "@/api/agentArtifacts"
import { inferenceHarnessLabel } from "@/api/sessions"
import { useContinueHome } from "@/hooks/useContinueHome"
import { HomeLinks } from "@/components/continuity/HomeLinks"
import { useHomeLinks } from "@/hooks/useHomeLinks"
import {
  homeLinkHref,
  homeLinkImage,
  homeLinkProviderName,
  homeLinkSourceName,
  homeLinkTitle,
  uniqueHomeLinks,
} from "@/lib/homeLinks"
import { queryData } from "@/lib/queryData"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import {
  useActiveArchivedSpaceLookup,
  useRestoreSpace,
} from "@/hooks/useSpaceArchive"
import { archivedSpaceLabel } from "@/api/spaceArchive"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { requestSubjectView } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  homeActivity,
  type HomeActivity,
  homeExcerpt,
  homeImageURL,
} from "@/lib/continueHome"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { HomeChatWorkspace, type HomeVisualSource } from "./HomeChatWorkspace"
import type { HomeSection } from "@/lib/homeLayout"
import { HOME_SOURCE_LIMIT } from "@/lib/homePanels"

import { homeChatPreviewEnabled } from "@/lib/homeChatPreview"

// The month card loads after Home's resume content and never holds it up:
// its own chunk, its own boundary, queries that never suspend.
const WeekHomeCard = lazy(() => import("@/components/week/WeekHomeCard"))
const MonthCard = lazy(() => import("@/components/home/MonthCard"))
const RoastHomeCard = lazy(() => import("@/components/home/RoastHomeCard"))
const DreamDiffCard = lazy(() => import("@/components/home/DreamDiffCard"))

const palettes = [
  {
    ink: "oklch(34% 0.075 165)",
    paper: "oklch(89% 0.065 155)",
    accent: "oklch(66% 0.12 155)",
  },
  {
    ink: "oklch(37% 0.09 35)",
    paper: "oklch(91% 0.065 45)",
    accent: "oklch(72% 0.14 40)",
  },
  {
    ink: "oklch(36% 0.09 285)",
    paper: "oklch(91% 0.045 290)",
    accent: "oklch(70% 0.12 285)",
  },
  {
    ink: "oklch(38% 0.08 85)",
    paper: "oklch(93% 0.08 90)",
    accent: "oklch(77% 0.13 85)",
  },
]
const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
const quietButton = `inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${focus}`
const stamp = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

/** A scope change disposes all local selections before showing another space. */
export default function ContinueHome() {
  const auth = useAuth()
  const graph = useActiveGraphState()
  const scope = () =>
    auth.user()?.uid && graph().ready
      ? [JSON.stringify([auth.user()!.uid, graph().kgID])]
      : []
  return (
    <Show
      when={graph().ready}
      fallback={
        <Show when={graph().status === "missing"} fallback={<HomeSkeleton />}>
          <MissingSpaceNotice />
        </Show>
      }
    >
      <For each={scope()} keyed={(key) => key}>
        {() => <ContinueHomeContent />}
      </For>
    </Show>
  )
}

/**
 * The selected Space is not in the user's Space list. An archived Space says
 * so, and its managers get Restore right here. When the archived list could not
 * be loaded the notice says so and offers to try again, rather than calling a
 * restorable Space unavailable, and while it is still loading Home shows its
 * loading skeleton. Anything else stays the generic "unavailable" (which also
 * covers Spaces the user cannot reach).
 */
function MissingSpaceNotice() {
  const t = useT()
  const lookup = useActiveArchivedSpaceLookup()
  const restore = useRestoreSpace()
  return (
    <Show
      when={lookup.space()}
      fallback={
        <Show
          when={lookup.failed()}
          fallback={
            <Show when={!lookup.checking()} fallback={<HomeSkeleton />}>
              <p role="status" class="p-8 text-muted-foreground">
                {t(
                  msg(
                    "This space is unavailable. Choose another space above to see your home."
                  )
                )}
              </p>
            </Show>
          }
        >
          <div role="alert" class="space-y-3 p-8">
            <p class="text-muted-foreground">
              {t(
                msg(
                  "Couldn't check whether this Space is archived. Try again, or choose another space above."
                )
              )}
            </p>
            <button
              type="button"
              class={quietButton}
              onClick={() => lookup.retry()}
            >
              <RefreshCw class="h-4 w-4" aria-hidden="true" />
              {t(msg("Try again"))}
            </button>
          </div>
        </Show>
      }
    >
      {(space) => (
        <div class="space-y-3 p-8">
          <div role="status" class="space-y-3">
            <p class="font-medium">
              {t(msg("{{label}} is archived"), {
                label: archivedSpaceLabel(space()),
              })}
            </p>
            <p class="text-sm text-muted-foreground">
              {space().canRestore
                ? t(
                    msg(
                      "Everything in it is kept, read-only. Restore it to work in it again, or choose another space above."
                    )
                  )
                : t(
                    msg(
                      "Everything in it is kept, read-only. Its owner or an organization admin can restore it. Choose another space above."
                    )
                  )}
            </p>
          </div>
          <Show when={space().canRestore}>
            <button
              type="button"
              class={quietButton}
              disabled={restore.isPending}
              onClick={() =>
                void restore
                  .mutate({
                    appID: space().appID,
                    label: archivedSpaceLabel(space()),
                    // This view is that Space; follow it if restore moves it.
                    alias: activeGraphAlias(),
                  })
                  .catch(() => undefined)
              }
            >
              <RefreshCw class="h-4 w-4" aria-hidden="true" />
              {t(msg("Restore Space"))}
            </button>
          </Show>
        </div>
      )}
    </Show>
  )
}

function HomeSkeleton() {
  const t = useT()
  return (
    <div
      class="w-full space-y-7 px-6 py-10"
      role="status"
      aria-label={t(msg("Loading your home"))}
    >
      <div class="h-9 w-52 animate-pulse rounded-xl bg-muted" />
      <div class="grid gap-5 md:grid-cols-2">
        <div class="h-64 animate-pulse rounded-3xl bg-muted" />
        <div class="h-64 animate-pulse rounded-3xl bg-muted" />
      </div>
    </div>
  )
}

/** Decorative cover art; never presented as a relationship or personal evidence. */
function WorldArt(props: { variant: number; class?: string }) {
  return (
    <svg
      viewBox="0 0 320 200"
      class={props.class}
      aria-hidden="true"
      fill="none"
    >
      <Show
        when={props.variant % 2 === 0}
        fallback={
          <g stroke="currentColor" stroke-width="1.4">
            <For each={[0, 1, 2, 3, 4, 5, 6]}>
              {(i) => (
                <path
                  d={`M${30 + i * 17} 182 C${-10 + i * 14} 65, ${150 + i * 12} 12, ${250 + i * 9} 45 C${160 + i * 7} 75, ${280 - i * 8} 150, ${110 + i * 14} 178`}
                  opacity={0.16 + i * 0.075}
                />
              )}
            </For>
            <circle
              cx="240"
              cy="58"
              r="22"
              fill="currentColor"
              fill-opacity=".15"
              stroke="none"
            />
          </g>
        }
      >
        <g
          transform="translate(166 105)"
          stroke="currentColor"
          stroke-width="1.4"
        >
          <For each={[0, 30, 60, 90, 120, 150]}>
            {(angle) => (
              <ellipse
                rx="94"
                ry="38"
                transform={`rotate(${angle})`}
                opacity=".5"
              />
            )}
          </For>
          <circle r="16" fill="currentColor" stroke="none" />
          <circle cx="99" cy="-55" r="7" fill="currentColor" stroke="none" />
        </g>
      </Show>
    </svg>
  )
}

function FileImage(props: { file: RecentArtifact; class?: string }) {
  const t = useT()
  const [failed, setFailed] = createSignal(false)
  const url = () =>
    homeImageURL(
      props.file.previewURL || props.file.fileURL || props.file.downloadURL
    )
  createEffect(url, () => {
    setFailed(false)
  })
  return (
    <Show
      when={url() && !failed()}
      fallback={
        <div
          class={cn(
            "flex h-full w-full items-center justify-center bg-muted text-muted-foreground",
            props.class
          )}
        >
          <Image size={32} aria-hidden="true" />
          <span class="sr-only">{t(msg("Image preview unavailable"))}</span>
        </div>
      }
    >
      <img
        src={url()}
        alt={
          props.file.title ||
          props.file.originalFilename ||
          t(msg("Saved image"))
        }
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        class={props.class}
        onError={() => setFailed(true)}
      />
    </Show>
  )
}

export function ContinueHomeContent() {
  const t = useT()
  const rawHome = useContinueHome()
  const [chatFocused, setChatFocused] = createSignal(false)
  const [sourceFilter, setSourceFilter] = createSignal<string[] | null>(null)
  const [hiddenSections, setHiddenSections] = createSignal<HomeSection[]>([])
  const includes = (kind: HomeSection, id: string) =>
    sourceFilter() === null || sourceFilter()!.includes(`${kind}:${id}`)
  const home = {
    ...rawHome,
    threads: () =>
      rawHome.threads().filter((item) => includes("conversation", item.id)),
    jobs: () => rawHome.jobs().filter((item) => includes("activity", item.id)),
    worlds: () => rawHome.worlds().filter((item) => includes("world", item.id)),
    images: () => rawHome.images().filter((item) => includes("image", item.id)),
    documents: () =>
      rawHome.documents().filter((item) => includes("document", item.id)),
  }
  const homeLinks = useHomeLinks()
  // Recent and missed are disjoint by construction on the server; dedupe
  // anyway, since a duplicate source id fails the whole Home snapshot.
  const allLinks = () => uniqueHomeLinks(queryData(homeLinks.query))
  // Counted from the snapshot, not the feed: a link left out of the source
  // budget cannot be cited, so it must not keep the section visible while an
  // answer filters Home.
  const linkCount = () =>
    sources().filter(
      (source) =>
        source.kind === "link" &&
        includes("link", source.id.slice("link:".length))
    ).length
  const visible = (kind: HomeSection, count: number) =>
    !hiddenSections().includes(kind) && (sourceFilter() === null || count > 0)
  const auth = useAuth()
  const surfaces = useSurfaceCoordinator()
  const viewer = useArtifactViewer()
  const [refreshing, setRefreshing] = createSignal(false)
  const [activityView, setActivityView] = createSignal<HomeActivity | null>(
    null
  )
  const attention = () =>
    home.jobs().filter((job) => homeActivity(job.status) === "attention")
  const view = () =>
    activityView() ??
    (attention().length
      ? "attention"
      : sourceFilter() !== null &&
          !home.jobs().some((job) => homeActivity(job.status) === "finished") &&
          home.jobs().some((job) => homeActivity(job.status) === "working")
        ? "working"
        : "finished")

  const activity = createMemo(() =>
    home
      .jobs()
      .filter((job) => homeActivity(job.status) === view())
      .slice(0, 1)
  )
  const recent = () => home.threads()[0]
  const openFile = (file: RecentArtifact) =>
    viewer.viewArtifact(file.id, file.agentId)
  // Links an answer can cite and filter to. Opening one behaves like the
  // row's anchor: a new tab, no referrer, and the open is recorded. They are
  // the lowest-priority sources: a Home snapshot holds at most
  // HOME_SOURCE_LIMIT, so links only fill the room the others leave.
  const linkSources = (budget: number): HomeVisualSource[] =>
    budget <= 0
      ? []
      : allLinks()
          .flatMap((item): HomeVisualSource[] => {
            const href = homeLinkHref(item)
            if (!href) return []
            const who =
              !item.fromSelf && item.senderName
                ? ` · from ${item.senderName} in ${homeLinkSourceName(item.source)}`
                : ` · in ${homeLinkSourceName(item.source)}`
            return [
              {
                id: `link:${item.id}`,
                kind: "link" as const,
                title: homeExcerpt(homeLinkTitle(item), 159),
                excerpt: homeExcerpt(
                  `Link · ${homeLinkProviderName(item)}${who} · ${item.lastSeenAt}${item.ref ? ` · ${item.ref}` : ""}`,
                  1000
                ),
                imageURL: homeLinkImage(item),
                open: () => {
                  window.open(href, "_blank", "noopener,noreferrer")
                  homeLinks.opened(item.id)
                },
              },
            ]
          })
          .slice(0, budget)
  const sources = createMemo<HomeVisualSource[]>(() => {
    const base: HomeVisualSource[] = [
      ...rawHome.threads().map((item) => ({
        id: `conversation:${item.id}`,
        kind: "conversation" as const,
        title: homeExcerpt(item.title ?? "", 159),
        excerpt: "Recent conversation",
        open: () => surfaces.openThread(item.id),
      })),
      ...rawHome.worlds().map((item) => ({
        id: `world:${item.id}`,
        kind: "world" as const,
        title: homeExcerpt(item.subjectText, 159),
        excerpt: homeExcerpt(item.description ?? "", 1000),
        open: () =>
          requestSubjectView({
            id: item.id,
            name: item.subjectText,
            description: item.description,
            pairCount: item.pairCount,
          }),
      })),
      ...rawHome.images().map((item) => ({
        id: `image:${item.id}`,
        kind: "image" as const,
        title: homeExcerpt(
          item.title || item.originalFilename || item.path,
          159
        ),
        excerpt: `Saved image · ${item.updatedAt || item.createdAt}`,
        imageURL: item.previewURL || item.fileURL || item.downloadURL,
        open: () => openFile(item),
      })),
      ...rawHome.documents().map((item) => ({
        id: `document:${item.id}`,
        kind: "document" as const,
        title: homeExcerpt(
          item.title || item.originalFilename || item.path,
          159
        ),
        excerpt: `Saved file · ${item.updatedAt || item.createdAt}`,
        open: () => openFile(item),
      })),
      ...rawHome
        .jobs()
        .slice(0, 30)
        .map((item) => ({
          id: `activity:${item.id}`,
          kind: "activity" as const,
          title: homeExcerpt(item.prompt, 159),
          excerpt: homeExcerpt(item.output || item.prompt, 1000),
          status: homeActivity(item.status)!,
          open: () => {
            const user = auth.user()
            if (!user) return
            requestAgentTask({
              jobId: item.id,
              userId: user.uid,
              kgID: home.graph().kgID,
            })
          },
        })),
    ]
    // The snapshot schema refuses more than HOME_SOURCE_LIMIT sources, so the
    // base is capped too (a busy space can exceed it on its own), and links
    // fill only what is left.
    const capped = base.slice(0, HOME_SOURCE_LIMIT)
    return [...capped, ...linkSources(HOME_SOURCE_LIMIT - capped.length)]
  })
  const refresh = async () => {
    if (refreshing()) return
    setRefreshing(true)
    try {
      await home.refresh()
    } finally {
      setRefreshing(false)
    }
  }
  const filters = [
    { id: "attention", label: () => t(msg("Needs you")) },
    { id: "finished", label: () => t(msg("Finished")) },
    { id: "working", label: () => t(msg("Working")) },
  ] as const

  return (
    <section
      aria-label={t(msg("Your home"))}
      data-continue-home
      class={cn(
        "mx-auto w-full px-4 pb-20 pt-5 text-foreground sm:px-7 lg:px-9 lg:pt-6",
        !homeChatPreviewEnabled && "max-w-[1180px]",
        // The Home chat thread (DITTO-2801): a column at least as tall as the
        // scroll area, so the docked composer rests at its bottom edge.
        chatFocused() && "flex min-h-full flex-col pb-0"
      )}
      data-home-view={chatFocused() ? "thread" : "dashboard"}
    >
      <header
        hidden={chatFocused()}
        class={
          chatFocused()
            ? "hidden"
            : "mb-5 flex items-start justify-between gap-3"
        }
      >
        <div>
          <p class="mb-2 flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground">
            <span class="h-1.5 w-1.5 rounded-full bg-primary" />
            {home.graph().label}
          </p>
          <h1 class="text-[28px] font-semibold tracking-[-0.035em] sm:text-[34px]">
            {home.name()
              ? t(msg("Welcome, {{name}}."), { name: home.name() })
              : t(msg("Welcome"))}
          </h1>
          <p class="mt-2 text-sm text-muted-foreground">
            {t(msg("A place for everything taking shape."))}
          </p>
          {/* Without Home chat, a full chat is the page's way to talk to Ditto. */}
          <Show when={!homeChatPreviewEnabled}>
            <button
              type="button"
              onClick={() => surfaces.openNewChat()}
              class={`mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 ${focus}`}
            >
              <MessageCircle size={17} aria-hidden="true" />
              {t(msg("Chat with Ditto"))}
            </button>
          </Show>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          {/* The Home composer is the primary action; a full chat is the
              quiet way out to the regular chat surface. */}
          <Show when={homeChatPreviewEnabled}>
            <button
              type="button"
              onClick={() => surfaces.openNewChat()}
              class={`${quietButton} min-w-11 justify-center border border-border`}
              aria-label={t(msg("Open a full chat"))}
            >
              <MessageCircle size={16} aria-hidden="true" />
              <span class="hidden sm:inline">{t(msg("Open a full chat"))}</span>
            </button>
          </Show>
          <button
            type="button"
            class={quietButton}
            onClick={refresh}
            disabled={refreshing()}
            aria-label={t(msg("Refresh your home"))}
          >
            <RefreshCw size={16} class={refreshing() ? "animate-spin" : ""} />
            <span class="hidden sm:inline">{t(msg("Refresh"))}</span>
          </button>
        </div>
      </header>

      <Show when={homeChatPreviewEnabled}>
        <HomeChatWorkspace
          scope={JSON.stringify([auth.user()?.uid, home.graph().kgID])}
          graphId={home.graph().kgID}
          onConnectCalendar={() => surfaces.openSettings("apps")}
          sources={sources()}
          loading={
            rawHome.threadsPending() ||
            rawHome.worldsPending() ||
            rawHome.imagesPending() ||
            rawHome.documentsPending() ||
            rawHome.jobsPending()
          }
          onFilter={(ids) => {
            setSourceFilter(ids)
            setActivityView(null)
          }}
          onHidden={setHiddenSections}
          onFocusChange={setChatFocused}
        />
      </Show>

      <div
        hidden={chatFocused() && sourceFilter() === null}
        class={chatFocused() && sourceFilter() === null ? "hidden" : ""}
        data-home-dashboard
      >
        <Show
          when={
            sourceFilter() !== null &&
            sources().filter((source) => sourceFilter()!.includes(source.id))
              .length === 0
          }
        >
          <p class="mb-5 rounded-2xl bg-muted p-5 text-sm text-muted-foreground">
            {t(
              msg(
                "No matches in the recent content on your Home. Try another request or show everything."
              )
            )}
          </p>
        </Show>

        <Show when={home.errors().length > 0}>
          <div
            role="status"
            class="mb-5 rounded-xl border border-border bg-muted/50 px-4 py-3 text-sm"
          >
            {t(
              msg(
                "Some of your home couldn’t refresh. Your saved content is still available."
              )
            )}{" "}
            <button
              type="button"
              class={`min-h-11 underline underline-offset-4 ${focus}`}
              onClick={refresh}
            >
              {t(msg("Try again"))}
            </button>
          </div>
        </Show>

        {/* Dream Diff: the night shift's proposed memory changes. Its own
            chunk and boundary, so a failure drops only the card. */}
        <Show when={home.graph().ready && sourceFilter() === null}>
          <Errored
            fallback={(error) => {
              console.warn("[home] dream diff card unavailable", error())
              return null
            }}
          >
            <Loading fallback={null}>
              <DreamDiffCard graphId={home.graph().kgID || undefined} />
            </Loading>
          </Errored>
        </Show>

        <div
          class={`grid grid-cols-1 items-stretch gap-5 ${visible("conversation", home.threads().length) && visible("activity", home.jobs().length) ? "min-[850px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]" : ""}`}
        >
          <section
            class="relative flex min-h-[285px] flex-col overflow-hidden rounded-[26px] p-6 sm:p-8"
            style={{
              background: palettes[0].paper,
              color: palettes[0].ink,
              display: visible("conversation", home.threads().length)
                ? undefined
                : "none",
            }}
            aria-label={t(msg("Pick up where you left off"))}
          >
            <WorldArt
              variant={0}
              class="pointer-events-none absolute -right-12 -top-6 h-56 w-72 opacity-40"
            />
            <p class="relative flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em]">
              <MessageCircle size={15} />
              {t(msg("Pick up the thread"))}
            </p>
            <Show
              when={!home.threadsPending()}
              fallback={
                <div class="relative mt-8 h-20 w-3/4 animate-pulse rounded-xl bg-current/10" />
              }
            >
              <Show
                when={recent()}
                fallback={
                  <>
                    <h2 class="relative mt-9 max-w-[16ch] text-[28px] font-medium leading-tight tracking-tight">
                      {t(msg("Room for your next idea."))}
                    </h2>
                    <p class="relative mt-3 max-w-[35ch] text-sm opacity-80">
                      {t(
                        msg(
                          "Start a conversation. Your thoughts, files and ongoing work will find a place here."
                        )
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={() => surfaces.openNewChat()}
                      style={{ color: "oklch(97% 0.008 85)" }}
                      class={`relative mt-6 inline-flex min-h-11 items-center gap-2 self-start rounded-full bg-[oklch(34%_0.075_165)] px-5 text-sm font-medium text-[oklch(97%_0.008_85)] ${focus}`}
                    >
                      {t(msg("Talk to Ditto"))}
                      <ArrowUpRight size={16} />
                    </button>
                  </>
                }
              >
                {(thread) => (
                  <>
                    <h2 class="relative mt-9 max-w-[20ch] text-[26px] font-medium leading-[1.18] tracking-tight sm:text-[30px]">
                      {homeExcerpt(thread().title, 95)}
                    </h2>
                    <p class="relative mt-3 text-xs opacity-75">
                      {inferenceHarnessLabel(
                        thread().metadata?.inference?.harness
                      ) || t(msg("Conversation"))}{" "}
                      · {stamp(thread().lastActivityAt || thread().updatedAt)}
                    </p>
                    <button
                      type="button"
                      onClick={() => surfaces.openThread(thread().id)}
                      style={{ color: "oklch(97% 0.008 85)" }}
                      class={`relative mt-6 inline-flex min-h-11 items-center gap-2 self-start rounded-full bg-[oklch(34%_0.075_165)] px-5 text-sm font-medium text-[oklch(97%_0.008_85)] ${focus}`}
                    >
                      {t(msg("Continue conversation"))}
                      <ArrowUpRight size={16} />
                    </button>
                  </>
                )}
              </Show>
            </Show>
          </section>

          <section
            class="flex min-h-[285px] min-w-0 flex-col rounded-[26px] border border-border/70 bg-card/50 p-5 sm:p-6"
            aria-label={t(msg("Agent activity"))}
            style={{
              display: visible("activity", home.jobs().length)
                ? undefined
                : "none",
            }}
          >
            <div class="mb-5 flex items-center justify-between gap-3">
              <h2 class="flex items-center gap-2 text-base font-semibold">
                <Sparkles size={17} class="text-primary" />
                {t(msg("From your agents"))}
              </h2>
              <button
                type="button"
                onClick={() => surfaces.openAgentTasks()}
                class={`min-h-11 text-xs text-muted-foreground hover:text-foreground ${focus}`}
              >
                {t(msg("All tasks"))}
                <span aria-hidden="true">↗</span>
              </button>
            </div>
            <div
              class="mb-2 flex gap-1 border-b border-border"
              role="group"
              aria-label={t(msg("Filter agent activity"))}
            >
              <For each={filters}>
                {(filter) => (
                  <button
                    type="button"
                    aria-pressed={view() === filter.id ? "true" : "false"}
                    onClick={() => setActivityView(filter.id)}
                    class={cn(
                      "min-h-11 rounded-t-lg px-3 text-xs font-medium transition-colors",
                      focus,
                      view() === filter.id
                        ? "border-b-2 border-primary text-foreground"
                        : "text-muted-foreground hover:bg-muted"
                    )}
                  >
                    {filter.label()}
                    <Show
                      when={filter.id === "attention" && attention().length}
                    >
                      <span class="ml-1.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-primary">
                        {attention().length}
                      </span>
                    </Show>
                  </button>
                )}
              </For>
            </div>
            <Show
              when={!home.jobsPending()}
              fallback={
                <div
                  role="status"
                  class="mt-5 h-24 animate-pulse rounded-xl bg-muted"
                  aria-label={t(msg("Loading task activity"))}
                />
              }
            >
              <Show
                when={activity().length}
                fallback={
                  <div class="flex flex-1 items-center gap-4 py-7">
                    <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <Check size={20} />
                    </span>
                    <div>
                      <p class="text-sm font-medium">
                        {home.errors().includes("task activity")
                          ? t(msg("Task activity couldn’t load"))
                          : view() === "attention"
                            ? t(msg("No tasks waiting on you"))
                            : view() === "finished"
                              ? t(msg("Your next finish will land here"))
                              : t(msg("Nothing running right now"))}
                      </p>
                      <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {view() === "finished"
                          ? t(
                              msg(
                                "Completed task results will appear with a link to the work."
                              )
                            )
                          : t(
                              msg("Based on the tasks available in this space.")
                            )}
                      </p>
                    </div>
                  </div>
                }
              >
                <div class="divide-y divide-border/70">
                  <For each={activity()} keyed={(job) => job.id}>
                    {(job) => (
                      <button
                        type="button"
                        class={`group flex w-full items-start gap-3 py-4 text-left ${focus}`}
                        onClick={() =>
                          requestAgentTask({
                            jobId: job().id,
                            userId: auth.user()!.uid,
                            kgID: home.graph().kgID,
                          })
                        }
                      >
                        <span
                          class={cn(
                            "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                            view() === "attention"
                              ? "bg-[oklch(91%_0.065_45)] text-[oklch(37%_0.09_35)]"
                              : "bg-primary/10 text-primary"
                          )}
                        >
                          <Show
                            when={view() === "attention"}
                            fallback={<Check size={15} />}
                          >
                            <CircleHelp size={15} />
                          </Show>
                        </span>
                        <span class="min-w-0 flex-1">
                          <span class="block text-sm font-medium leading-snug group-hover:underline">
                            {homeExcerpt(job().title || job().prompt, 70)}
                          </span>
                          <span class="mt-1 block line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                            {homeExcerpt(
                              job().status === "failed"
                                ? t(
                                    msg(
                                      "Task failed. Open the task for details."
                                    )
                                  )
                                : job().status === "awaiting_approval"
                                  ? t(
                                      msg("Waiting for your approval to start.")
                                    )
                                  : job().output ||
                                    (view() === "working"
                                      ? t(msg("Work is in progress."))
                                      : t(
                                          msg(
                                            "Task completed. Open to inspect the result."
                                          )
                                        )),
                              90
                            )}
                          </span>
                          <span class="mt-2 block text-[11px] text-muted-foreground">
                            {inferenceHarnessLabel(
                              job().harness ?? undefined
                            ) || "Ditto"}{" "}
                            ·{" "}
                            {job().status === "failed"
                              ? t(msg("Failed"))
                              : job().status === "awaiting_approval"
                                ? t(msg("Approval requested"))
                                : view() === "finished"
                                  ? t(msg("Completed"))
                                  : t(msg("In progress"))}{" "}
                            · {stamp(job().updatedAt)}
                          </span>
                        </span>
                        <ArrowUpRight
                          size={14}
                          class="mt-1 shrink-0 text-muted-foreground"
                        />
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </section>
        </div>

        <section
          class="mt-9"
          aria-labelledby="continue-worlds-title"
          style={{
            display: visible("world", home.worlds().length)
              ? undefined
              : "none",
          }}
        >
          <div class="mb-4 flex items-end justify-between gap-4">
            <div>
              <h2
                id="continue-worlds-title"
                class="text-xl font-semibold tracking-tight"
              >
                {t(msg("Your little worlds"))}
              </h2>
              <p class="mt-1 text-xs text-muted-foreground">
                {t(
                  msg("Themes taking shape in your memory. They can overlap.")
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => surfaces.openMemories("map")}
              class={quietButton}
            >
              {t(msg("Explore"))}
              <ArrowUpRight size={15} />
            </button>
          </div>
          <Show
            when={!home.worldsPending()}
            fallback={
              <div class="grid grid-cols-2 gap-4">
                <For each={[0, 1]}>
                  {() => (
                    <div class="h-56 animate-pulse rounded-3xl bg-muted" />
                  )}
                </For>
              </div>
            }
          >
            <Show
              when={home.worlds().length}
              fallback={
                <div class="flex items-center gap-5 rounded-3xl bg-muted/60 p-6">
                  <Sprout size={36} class="shrink-0 text-primary" />
                  <div>
                    <h3 class="font-medium">
                      {home.errors().includes("memory themes")
                        ? t(msg("Memory themes couldn’t load"))
                        : t(msg("Give your ideas a little room to grow."))}
                    </h3>
                    <p class="mt-1 max-w-lg text-sm text-muted-foreground">
                      {home.errors().includes("memory themes")
                        ? t(
                            msg(
                              "Refresh to try again, or open Memories to browse your saved sources."
                            )
                          )
                        : t(
                            msg(
                              "As you save memories and talk to Ditto, related themes appear here. You can explore what each one is built from."
                            )
                          )}
                    </p>
                    <button
                      type="button"
                      class={quietButton}
                      onClick={() => surfaces.openMemories("subjects")}
                    >
                      {t(msg("Open your memories"))}
                      <ArrowUpRight size={15} />
                    </button>
                  </div>
                </div>
              }
            >
              <div class="grid grid-cols-1 gap-4 min-[520px]:grid-cols-2 min-[1100px]:grid-cols-3">
                <For each={home.worlds()} keyed={(world) => world.id}>
                  {(world, index) => {
                    const palette = () => palettes[index() % palettes.length]
                    return (
                      <button
                        type="button"
                        class={cn(
                          `group overflow-hidden rounded-[22px] text-left transition-transform duration-200 motion-reduce:transform-none hover:-translate-y-1 ${focus}`,
                          index() === 0 &&
                            "min-[1100px]:col-span-2 min-[1100px]:row-span-3 min-[1100px]:flex min-[1100px]:flex-col"
                        )}
                        style={{
                          background: palette().paper,
                          color: palette().ink,
                        }}
                        onClick={() =>
                          requestSubjectView({
                            id: world().id,
                            name: world().subjectText,
                            description: world().description,
                            pairCount: world().pairCount,
                          })
                        }
                      >
                        <div
                          class={cn(
                            "relative overflow-hidden",
                            index() === 0 ? "h-36 min-[1100px]:h-52" : "h-10"
                          )}
                        >
                          <WorldArt
                            variant={index()}
                            class={cn(
                              "absolute opacity-70",
                              index() === 0
                                ? "-right-1 -top-5 h-64 w-96"
                                : "-right-12 -top-10 h-36 w-52"
                            )}
                          />
                          <span class="absolute bottom-0 left-5 text-[10px] font-semibold uppercase tracking-[0.12em]">
                            {t(msg("Memory theme"))}
                          </span>
                        </div>
                        <div
                          class={cn(
                            "flex flex-col px-5 pb-5 pt-3",
                            index() === 0 && "min-h-36 flex-1"
                          )}
                        >
                          <h3
                            class={cn(
                              "line-clamp-2 font-semibold leading-tight tracking-tight",
                              index() === 0 ? "text-2xl" : "text-base"
                            )}
                          >
                            {world().subjectText}
                          </h3>
                          <p
                            class={cn(
                              "mt-2 line-clamp-2 text-xs leading-relaxed opacity-80",
                              index() !== 0 && "min-[1100px]:hidden"
                            )}
                          >
                            {world().description
                              ? homeExcerpt(world().description!, 150)
                              : t(
                                  msg(
                                    "Explore the conversations and memories connected to this theme."
                                  )
                                )}
                          </p>
                          <span
                            class={cn(
                              "mt-auto flex items-center justify-between text-[11px] font-medium",
                              index() === 0 ? "pt-4" : "pt-2"
                            )}
                          >
                            {world().pairCount !== undefined
                              ? t(msg("{{count}} linked memories"), {
                                  count: world().pairCount!,
                                })
                              : t(msg("View source memories"))}
                            <ArrowUpRight size={15} />
                          </span>
                        </div>
                      </button>
                    )
                  }}
                </For>
              </div>
            </Show>
          </Show>
        </section>

        {/* Play with your memory: Week in Chords and Roast with receipts share
            one row on wide screens and stack on phones. Each card keeps its own
            flag, chunk and boundary; a lone card fills the row. */}
        <div
          class="mt-9 flex flex-wrap items-stretch gap-5 empty:hidden [&>section]:mt-0 [&>section]:min-w-[min(100%,340px)] [&>section]:flex-1"
          data-testid="home-memory-play-row"
        >
          {/* Your Week in Chords: the active graph's last seven days as music.
              Flag-gated inside the card; hidden while a Home question filters
              the sources. */}
          <Show when={home.graph().ready && sourceFilter() === null}>
            <Errored
              fallback={(error) => {
                console.warn("[home] week card unavailable", error())
                return null
              }}
            >
              <Loading fallback={null}>
                <WeekHomeCard />
              </Loading>
            </Errored>
          </Show>

          {/* Roast with receipts reads the person's own memories: personal
              Main only, and its own chunk and boundary like the month card. */}
          <Show
            when={
              home.graph().ready &&
              !home.graph().kgID &&
              sourceFilter() === null
            }
          >
            <Errored
              fallback={(error) => {
                console.warn("[home] roast card unavailable", error())
                return null
              }}
            >
              <Loading fallback={null}>
                <RoastHomeCard />
              </Loading>
            </Errored>
          </Show>
        </div>

        {/* Personal Main only: credit spend is the person's, not a shared
            space's. Hidden while a Home question filters the sources. */}
        <Show
          when={
            home.graph().ready && !home.graph().kgID && sourceFilter() === null
          }
        >
          {/* A failed chunk or render drops only the card, never Home. */}
          <Errored
            fallback={(error) => {
              console.warn("[home] month card unavailable", error())
              return null
            }}
          >
            <Loading fallback={null}>
              <MonthCard />
            </Loading>
          </Errored>
        </Show>

        <div
          class={`mt-9 grid grid-cols-1 gap-8 ${visible("image", home.images().length) && visible("document", home.documents().length) ? "min-[850px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]" : ""}`}
        >
          <section
            class="min-w-0"
            aria-labelledby="continue-images-title"
            style={{
              display: visible("image", home.images().length)
                ? undefined
                : "none",
            }}
          >
            <div class="mb-4 flex items-center justify-between">
              <h2
                id="continue-images-title"
                class="text-xl font-semibold tracking-tight"
              >
                {t(msg("A visual memory"))}
              </h2>
              <span class="text-xs text-muted-foreground">
                {t(msg("From your images"))}
              </span>
            </div>
            <Show
              when={!home.imagesPending()}
              fallback={<div class="h-60 animate-pulse rounded-3xl bg-muted" />}
            >
              <Show
                when={home.images().length}
                fallback={
                  <div class="flex h-60 flex-col items-center justify-center rounded-3xl bg-muted/50 px-8 text-center">
                    <Image size={32} class="mb-4 text-primary" />
                    <p class="text-sm font-medium">
                      {home.errors().includes("photos")
                        ? t(msg("Photos couldn’t load"))
                        : t(msg("More than words"))}
                    </p>
                    <p class="mt-2 max-w-xs text-xs leading-relaxed text-muted-foreground">
                      {home.errors().includes("photos")
                        ? t(
                            msg(
                              "Refresh to try again, or open Files to browse your saved images."
                            )
                          )
                        : t(
                            msg(
                              "Photos, sketches and images you save to Ditto will appear here."
                            )
                          )}
                    </p>
                    <button
                      type="button"
                      class={quietButton}
                      onClick={() => surfaces.openFiles({ view: "recents" })}
                    >
                      {t(msg("Open files"))}
                      <ArrowUpRight size={15} />
                    </button>
                  </div>
                }
              >
                <div class="grid grid-cols-3 gap-2">
                  <For
                    each={home.images().slice(0, 3)}
                    keyed={(file) => file.id}
                  >
                    {(file, index) => (
                      <button
                        type="button"
                        class={cn(
                          "group relative overflow-hidden rounded-2xl bg-muted",
                          focus,
                          index() === 0
                            ? "col-span-2 row-span-2 min-h-64"
                            : "min-h-32"
                        )}
                        onClick={() => openFile(file())}
                        aria-label={t(msg("Open {{name}}"), {
                          name:
                            file().title ||
                            file().originalFilename ||
                            t(msg("image")),
                        })}
                      >
                        <FileImage
                          file={file()}
                          class="absolute inset-0 h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                        <Show when={index() === 0}>
                          <span class="absolute inset-x-0 bottom-0 bg-[oklch(20%_0.015_60)]/85 px-4 py-3 text-left text-[oklch(97%_0.008_85)]">
                            <span class="block truncate text-xs font-medium">
                              {file().title ||
                                file().originalFilename ||
                                t(msg("Saved image"))}
                            </span>
                            <span class="mt-1 block text-[10px] opacity-75">
                              {stamp(file().updatedAt || file().createdAt)} ·{" "}
                              {t(msg("Open original"))} ↗
                            </span>
                          </span>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </section>

          <section
            class="min-w-0"
            aria-labelledby="continue-desk-title"
            style={{
              display: visible("document", home.documents().length)
                ? undefined
                : "none",
            }}
          >
            <div class="mb-2 flex items-center justify-between">
              <h2
                id="continue-desk-title"
                class="text-xl font-semibold tracking-tight"
              >
                {t(msg("On your desk"))}
              </h2>
              <button
                type="button"
                class={quietButton}
                onClick={() => surfaces.openFiles({ view: "recents" })}
              >
                {t(msg("All files"))}
                <ArrowUpRight size={15} />
              </button>
            </div>
            <Show
              when={!home.documentsPending()}
              fallback={<div class="h-36 animate-pulse rounded-xl bg-muted" />}
            >
              <Show
                when={home.documents().length}
                fallback={
                  <p class="py-6 text-sm text-muted-foreground">
                    {home.errors().includes("files")
                      ? t(msg("Files couldn’t load. Refresh to try again."))
                      : t(msg("Your recent documents will collect here."))}
                  </p>
                }
              >
                <div class="divide-y divide-border/70">
                  <For each={home.documents()} keyed={(file) => file.id}>
                    {(file, index) => (
                      <button
                        type="button"
                        class={`flex w-full items-center gap-4 py-3 text-left ${focus}`}
                        onClick={() => openFile(file())}
                      >
                        <span
                          class="flex h-12 w-10 shrink-0 items-center justify-center rounded-lg"
                          style={{
                            background: palettes[(index() + 1) % 4].paper,
                            color: palettes[(index() + 1) % 4].ink,
                          }}
                        >
                          <FileText size={23} stroke-width={1.4} />
                        </span>
                        <span class="min-w-0 flex-1">
                          <span class="block truncate text-sm font-medium">
                            {file().title ||
                              file().originalFilename ||
                              file().path}
                          </span>
                          <span class="mt-1 block text-xs text-muted-foreground">
                            {file().fileType || t(msg("Document"))} ·{" "}
                            {stamp(file().updatedAt || file().createdAt)}
                          </span>
                        </span>
                        <ArrowUpRight
                          size={15}
                          class="shrink-0 text-muted-foreground"
                        />
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </section>
        </div>
        <Show when={visible("link", linkCount())}>
          <HomeLinks links={homeLinks} include={(id) => includes("link", id)} />
        </Show>
        <Show
          when={
            visible("conversation", home.threads().length) &&
            home.threads().length > 1
          }
        >
          <section
            class="mt-8 border-t border-border pt-5"
            aria-label={t(msg("Recent conversations"))}
          >
            <h2 class="mb-2 flex items-center gap-2 text-sm font-semibold">
              <ArrowDown size={14} />
              {t(msg("More conversations"))}
            </h2>
            <div class="flex flex-wrap gap-x-4 gap-y-1">
              <For each={home.threads().slice(1)} keyed={(thread) => thread.id}>
                {(thread) => (
                  <button
                    type="button"
                    onClick={() => surfaces.openThread(thread().id)}
                    class={`${quietButton} max-w-full`}
                  >
                    <MessageCircle size={14} class="shrink-0" />
                    <span class="truncate">
                      {homeExcerpt(thread().title, 60)}
                    </span>
                  </button>
                )}
              </For>
            </div>
          </section>
        </Show>
        <p class="mt-8 text-[11px] leading-relaxed text-muted-foreground">
          {t(
            msg(
              "Assembled from recent chats, recorded task activity, saved files and memory themes in this space. A connected agent appears as finished only when a task records completion."
            )
          )}
        </p>
      </div>
    </section>
  )
}
