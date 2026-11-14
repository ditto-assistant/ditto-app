import { useQueryClient } from "@tanstack/solid-query"
import { createMemo, createSignal, For, Show } from "solid-js"
import {
  ArrowRight,
  Bot,
  Brain,
  Check,
  ChevronDown,
  CircleHelp,
  MessageCircle,
} from "lucide-solid"
import {
  type HomeSinceBullet,
  type HomeSinceDigest,
  HomeSinceDigestSchema,
  type HomeSinceGroup,
  type HomeSinceItem,
  homeSinceURL,
  markHomeSinceSeen,
} from "@/api/homeSince"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { useFeature } from "@/hooks/useFeatures"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"
import {
  bulletSources,
  groupBullets,
  hasNews,
  shortAge,
  sinceLabel,
  sourceName,
} from "./sinceModel"

export const FLAG_HOME_SINCE = "home_since"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"

const groupLabels: Record<HomeSinceGroup, ReturnType<typeof msg>> = {
  waiting: msg("Waiting on you"),
  decided: msg("Decided"),
  new: msg("New"),
  done: msg("Done by your agents"),
}

/** Each group's mark: a dot in the app's chart inks, never colour alone. */
const groupInk: Record<HomeSinceGroup, string> = {
  waiting: "var(--primary)",
  decided: "var(--foreground)",
  new: "var(--chart-2, var(--muted-foreground))",
  done: "var(--chart-1, var(--muted-foreground))",
}

const sinceKey = (kgID: string | undefined) => ["home-since", kgID] as const

/**
 * "Since you were last here": what changed in this space since the last
 * catch-up, in a few cited lines. Every line opens the exact chat, task or
 * memory it came from. Marking it caught up advances the window on the
 * server and folds the card to one quiet line.
 */
export default function SinceCard() {
  const enabled = useFeature(FLAG_HOME_SINCE)
  return (
    <Show when={enabled()}>
      <SinceCardContent />
    </Show>
  )
}

function SinceCardContent() {
  const t = useT()
  const auth = useAuth()
  const graph = useActiveGraphState()
  const surfaces = useSurfaceCoordinator()
  const memories = useMemoryViewer()
  const queryClient = useQueryClient()
  const kg = () => (graph().ready ? graph().kgID || undefined : undefined)

  const query = useDittoQuery({
    queryKey: () => sinceKey(kg()),
    url: () => homeSinceURL(kg()),
    schema: HomeSinceDigestSchema,
    enabled: () => graph().ready,
    // The server caches each window; a remount should not even ask.
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  })
  const digest = () => queryData(query)

  // The digest the person just marked caught up, kept so "Show again" can
  // reopen it after the server has moved the window on.
  const [held, setHeld] = createSignal<HomeSinceDigest | null>(null)
  const [collapsed, setCollapsed] = createSignal(false)
  const [saving, setSaving] = createSignal(false)

  const shown = createMemo(() => held() ?? digest())
  const open = () => hasNews(shown()) && !collapsed()

  const markCaughtUp = async () => {
    const current = digest()
    if (!current || saving()) return
    setHeld(current)
    setCollapsed(true)
    setSaving(true)
    try {
      await markHomeSinceSeen(kg(), current.until)
      await queryClient.invalidateQueries({ queryKey: [...sinceKey(kg())] })
    } catch (error) {
      setCollapsed(false)
      setHeld(null)
      notifyError(error, t, {
        operation: t(msg("Couldn't mark this as caught up")),
      })
    } finally {
      setSaving(false)
    }
  }

  const openItem = (item: HomeSinceItem) => {
    if (item.kind === "memory") {
      void memories.viewMemory(item.ref)
      return
    }
    if (item.kind === "chat") {
      surfaces.openThread(item.ref)
      return
    }
    const user = auth.user()
    if (!user) return
    requestAgentTask({
      jobId: item.ref,
      userId: user.uid,
      kgID: graph().kgID,
    })
  }

  const windowText = (value: HomeSinceDigest) => {
    if (value.capped) return t(msg("This past week"))
    if (value.firstVisit) return t(msg("In the last day"))
    const label = sinceLabel(value.since)
    switch (label.kind) {
      case "today":
        return t(msg("Since {{time}} today"), { time: label.text })
      case "yesterday":
        return t(msg("Since yesterday, {{time}}"), { time: label.text })
      default:
        return t(msg("Since {{when}}"), { when: label.text })
    }
  }

  // Folded, the eyebrow says when the person caught up: the end of the
  // digest they just marked, or the start of an empty window.
  const caughtUpText = (value: HomeSinceDigest) => {
    const label = sinceLabel(held()?.until ?? value.since)
    switch (label.kind) {
      case "today":
        return t(msg("Caught up at {{time}}"), { time: label.text })
      case "yesterday":
        return t(msg("Caught up yesterday, {{time}}"), { time: label.text })
      default:
        return t(msg("Caught up {{when}}"), { when: label.text })
    }
  }

  const countsText = (value: HomeSinceDigest) =>
    [
      value.counts.chats
        ? t(msg("{{count}} chats"), { count: value.counts.chats })
        : "",
      value.counts.tasks
        ? t(msg("{{count}} tasks"), { count: value.counts.tasks })
        : "",
      value.counts.memories
        ? t(msg("{{count}} memories"), { count: value.counts.memories })
        : "",
    ]
      .filter(Boolean)
      .join(" · ")

  return (
    <Show
      when={!query.isPending || held()}
      fallback={
        <div
          role="status"
          aria-label={t(msg("Catching you up"))}
          class="mb-6 h-[132px] animate-pulse rounded-[26px] border border-border/60 bg-muted/40"
        />
      }
    >
      <Show when={shown()}>
        {(value) => (
          <section
            aria-labelledby="since-title"
            data-since-card
            data-since-state={open() ? "open" : "caught-up"}
            class={cn(
              "relative mb-6 overflow-hidden rounded-[26px] border border-border/70 bg-card text-card-foreground",
              "transition-[box-shadow] duration-300 motion-reduce:transition-none",
              open() &&
                "shadow-[0_1px_0_0_var(--border),0_18px_40px_-28px_color-mix(in_oklch,var(--foreground)_45%,transparent)]"
            )}
          >
            {/* A wash of the action colour along the top edge: the card's
                only ornament, and it fades with the card when folded. */}
            <div
              aria-hidden="true"
              class={cn(
                "pointer-events-none absolute inset-x-0 top-0 h-28 transition-opacity duration-500 motion-reduce:transition-none",
                open() ? "opacity-100" : "opacity-0"
              )}
              style={{
                background:
                  "linear-gradient(180deg, color-mix(in oklch, var(--primary) 9%, transparent), transparent)",
              }}
            />

            <header class="relative flex flex-wrap items-center gap-x-3 gap-y-2 px-5 pt-4 sm:px-7 sm:pt-5">
              <p
                id="since-title"
                class="flex min-w-0 items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
              >
                <span
                  aria-hidden="true"
                  class={cn(
                    "relative flex h-2 w-2 shrink-0 items-center justify-center rounded-full",
                    open() ? "bg-primary" : "bg-muted-foreground/50"
                  )}
                >
                  <Show when={open()}>
                    <span class="absolute inset-0 animate-ping rounded-full bg-primary/50 motion-reduce:hidden" />
                  </Show>
                </span>
                <span class="truncate">
                  {open() ? windowText(value()) : caughtUpText(value())}
                </span>
              </p>
              <Show when={open() && countsText(value())}>
                <span class="text-[11px] text-muted-foreground/80">
                  {countsText(value())}
                </span>
              </Show>
              <div class="ml-auto flex items-center gap-1">
                <Show
                  when={open()}
                  fallback={
                    <Show when={hasNews(value())}>
                      <button
                        type="button"
                        onClick={() => setCollapsed(false)}
                        class={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${focus}`}
                        aria-expanded="false"
                      >
                        {t(msg("Show again"))}
                        <ChevronDown size={14} aria-hidden="true" />
                      </button>
                    </Show>
                  }
                >
                  <button
                    type="button"
                    onClick={() => void markCaughtUp()}
                    disabled={saving()}
                    class={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full border border-border/80 bg-background/60 px-3 text-xs sm:px-3.5 font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60 ${focus}`}
                  >
                    <Check size={14} aria-hidden="true" />
                    <span class="sr-only sm:not-sr-only">
                      {t(msg("Mark caught up"))}
                    </span>
                  </button>
                </Show>
              </div>
            </header>

            {/* Folded: one calm line. */}
            <Show when={!open()}>
              <p
                role="status"
                class="relative flex items-center gap-2 px-5 pb-4 pt-1 text-sm text-muted-foreground sm:px-7"
              >
                <Check size={15} class="text-primary" aria-hidden="true" />
                {t(msg("All caught up."))}
                <span class="hidden text-muted-foreground/70 sm:inline">
                  {t(msg("New activity will gather here."))}
                </span>
              </p>
            </Show>

            <div
              class={cn(
                "grid transition-[grid-template-rows] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                open() ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
              )}
              inert={!open()}
              aria-hidden={open() ? undefined : "true"}
            >
              <div class="min-h-0 overflow-hidden">
                <div class="relative px-5 pb-5 sm:px-7 sm:pb-6">
                  <Show when={value().headline}>
                    <h2 class="mt-3 max-w-[40ch] text-[21px] font-medium leading-[1.25] tracking-[-0.02em] sm:text-[25px]">
                      {value().headline}
                    </h2>
                  </Show>

                  <div
                    class={cn(
                      "mt-5 grid grid-cols-1 gap-7",
                      (value().openDecisions.length > 0 ||
                        value().nextSteps.length > 0) &&
                        "min-[900px]:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] min-[900px]:gap-10"
                    )}
                  >
                    <div class="space-y-5">
                      <For
                        each={groupBullets(value().bullets)}
                        keyed={(entry) => entry.group}
                      >
                        {(entry) => (
                          <div>
                            <h3 class="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                              <span
                                aria-hidden="true"
                                class="h-1.5 w-1.5 rounded-full"
                                style={{ background: groupInk[entry().group] }}
                              />
                              {t(groupLabels[entry().group])}
                            </h3>
                            <ul class="space-y-2.5">
                              <For each={entry().bullets}>
                                {(bullet) => (
                                  <SinceLine
                                    bullet={bullet}
                                    digest={value()}
                                    onOpen={openItem}
                                  />
                                )}
                              </For>
                            </ul>
                          </div>
                        )}
                      </For>
                    </div>

                    <Show
                      when={
                        value().openDecisions.length > 0 ||
                        value().nextSteps.length > 0
                      }
                    >
                      <aside
                        aria-label={t(msg("Open decisions and next steps"))}
                        class="space-y-5 border-t border-border/70 pt-5 min-[900px]:border-l min-[900px]:border-t-0 min-[900px]:pl-8 min-[900px]:pt-0"
                      >
                        <Show when={value().openDecisions.length > 0}>
                          <div>
                            <h3 class="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                              <CircleHelp size={13} aria-hidden="true" />
                              {t(msg("Open decisions"))}
                            </h3>
                            <ul class="space-y-2.5">
                              <For each={value().openDecisions}>
                                {(bullet) => (
                                  <SinceLine
                                    bullet={bullet}
                                    digest={value()}
                                    onOpen={openItem}
                                    quiet
                                  />
                                )}
                              </For>
                            </ul>
                          </div>
                        </Show>
                        <Show when={value().nextSteps.length > 0}>
                          <div>
                            <h3 class="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                              <ArrowRight size={13} aria-hidden="true" />
                              {t(msg("Next steps"))}
                            </h3>
                            <ul class="space-y-2.5">
                              <For each={value().nextSteps}>
                                {(bullet) => (
                                  <SinceLine
                                    bullet={bullet}
                                    digest={value()}
                                    onOpen={openItem}
                                    quiet
                                  />
                                )}
                              </For>
                            </ul>
                          </div>
                        </Show>
                      </aside>
                    </Show>
                  </div>

                  <p class="mt-6 text-[11px] leading-relaxed text-muted-foreground/80">
                    {value().summarized
                      ? t(
                          msg(
                            "Summarized from your chats, tasks and memories. Every line links to where it came from."
                          )
                        )
                      : t(
                          msg(
                            "Listed straight from your chats, tasks and memories. Every line links to where it came from."
                          )
                        )}
                  </p>
                </div>
              </div>
            </div>
          </section>
        )}
      </Show>
    </Show>
  )
}

function SinceLine(props: {
  bullet: HomeSinceBullet
  digest: HomeSinceDigest
  onOpen: (item: HomeSinceItem) => void
  quiet?: boolean
}) {
  const sources = () => bulletSources(props.bullet, props.digest)
  // Sources ride at the end of the sentence, like footnotes, so a line and
  // its evidence read as one thing and the card stays short.
  return (
    <li
      data-since-line
      class={cn(
        "text-pretty leading-[1.6]",
        props.quiet ? "text-sm" : "text-[15px]"
      )}
    >
      <span>{props.bullet.text}</span>
      <For each={sources()} keyed={(item) => item.id}>
        {(item) => <SourceChip item={item()} onOpen={props.onOpen} />}
      </For>
    </li>
  )
}

function SourceChip(props: {
  item: HomeSinceItem
  onOpen: (item: HomeSinceItem) => void
}) {
  const t = useT()
  const label = () =>
    props.item.kind === "chat"
      ? `${sourceName(props.item)} · ${props.item.title}`
      : props.item.title
  const full = () =>
    t(msg("Open {{source}}, {{age}} ago"), {
      source: [sourceName(props.item), props.item.title, props.item.who]
        .filter(Boolean)
        .join(", "),
      age: shortAge(props.item.at),
    })
  return (
    <button
      type="button"
      data-since-source={props.item.kind}
      title={props.item.kind === "memory" ? props.item.title : undefined}
      aria-label={full()}
      onClick={() => props.onOpen(props.item)}
      class={cn(
        "group relative ml-1.5 inline-flex h-6 max-w-[min(100%,17rem)] translate-y-[-1px] items-center gap-1 rounded-full border border-border/70 bg-background/70 pl-1.5 pr-2 align-middle text-[11px] font-normal leading-none text-muted-foreground transition-colors",
        "hover:border-foreground/25 hover:bg-muted hover:text-foreground",
        // A 44px hit area around a 28px chip, so a phone tap lands.
        "after:absolute after:-inset-y-2 after:inset-x-0 after:content-['']",
        focus
      )}
    >
      <Show
        when={props.item.kind === "chat"}
        fallback={
          <Show
            when={props.item.kind === "task"}
            fallback={<Brain size={12} aria-hidden="true" class="shrink-0" />}
          >
            <Bot size={12} aria-hidden="true" class="shrink-0" />
          </Show>
        }
      >
        <MessageCircle size={12} aria-hidden="true" class="shrink-0" />
      </Show>
      <span class="min-w-0 truncate text-[11px]">{label()}</span>
      <span class="shrink-0 text-[11px] tabular-nums text-muted-foreground/70">
        {shortAge(props.item.at)}
      </span>
    </button>
  )
}
