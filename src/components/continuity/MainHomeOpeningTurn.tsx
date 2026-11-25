import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { ArrowUpRight, Image, MessageCircle, Sparkles } from "lucide-solid"
import type { RecentArtifact } from "@/api/agentArtifacts"
import { BrandIcon } from "@/components/shell/Brand"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useAuth } from "@/hooks/useAuth"
import { useContinueHome } from "@/hooks/useContinueHome"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { awayDigestMessage, dismissAwayDigest } from "@/lib/awayDigest"
import { homeActivity, homeImageURL } from "@/lib/continueHome"
import { submitWhenComposerReady } from "@/lib/livePromptEvents"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { AwayDigestLabel } from "./AwayDigestLabel"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
const card =
  "flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-card p-4 text-left"

/**
 * Ditto's opening turn when Home is Main (DITTO-3082). Home opens straight
 * into Main's conversation; this is the dashboard said as Ditto's turn at the
 * latest end of the feed: the "while you were away" message, compact cards for
 * what is waiting, photos and recent chats, and a few replies to start from.
 * It is an ordinary row in the timeline, so it scrolls away as the chat
 * continues.
 *
 * Every read here is optional (queryData-backed accessors), so the turn never
 * suspends the message list it sits in; sections without data are left out.
 */
export default function MainHomeOpeningTurn(props: {
  /** The away digest's pair is already a row in this feed, just above. */
  digestInFeed: (pairId: string) => boolean
}) {
  const t = useT()
  const auth = useAuth()
  const home = useContinueHome()
  const surfaces = useSurfaceCoordinator()
  const viewer = useArtifactViewer()
  const [sending, setSending] = createSignal<string | null>(null)

  const digest = () => awayDigestMessage(auth.user()?.uid)
  // The backend writes the digest into Main as its own row. When that row is
  // here, it already said this; the turn only adds the cards under it.
  const activeDigest = () => {
    const d = digest()
    return d && !props.digestInFeed(d.pairId) ? d : null
  }
  const waiting = createMemo(() =>
    home.jobs().filter((job) => homeActivity(job.status) === "attention")
  )
  const finished = createMemo(() =>
    home.jobs().filter((job) => homeActivity(job.status) === "finished")
  )
  const photos = () => home.images().slice(0, 3)
  const threads = () => home.threads().slice(0, 3)
  const hasCards = () =>
    Boolean(
      waiting()[0] || finished()[0] || threads().length || photos().length
    )
  const greeting = () => {
    const name = home.name()
    return name
      ? t(msg("Hi {{name}}, here's where things stand."), { name })
      : t(msg("Here's where things stand."))
  }

  // Two to four replies, from what is actually on the page.
  const replies = createMemo(() => {
    const out: string[] = []
    const d = digest()
    if (waiting().length || (d?.counts?.needsYou ?? 0) > 0)
      out.push(t(msg("What needs my OK?")))
    if ((d?.counts?.waitingChats ?? 0) > 0)
      // Asks for a live check: the digest's count is only a snapshot.
      out.push(t(msg("Check who's waiting on a reply now")))
    if (finished().length) out.push(t(msg("Walk me through what you finished")))
    const thread = threads()[0]
    if (thread?.title)
      out.push(
        t(msg('Pick up where we left off on "{{title}}"'), {
          title: thread.title,
        })
      )
    out.push(t(msg("What should I focus on today?")))
    out.push(t(msg("Catch me up")))
    return [...new Set(out)].slice(0, 4)
  })

  const mountAbort = new AbortController()
  onCleanup(() => mountAbort.abort())
  const send = async (text: string) => {
    if (sending()) return
    setSending(text)
    try {
      const receipt = await submitWhenComposerReady(
        { text, source: "suggestion" },
        { signal: mountAbort.signal }
      )
      if (
        !mountAbort.signal.aborted &&
        (receipt.status === "unavailable" || receipt.status === "failed")
      ) {
        toast.error(
          receipt.reason || t(msg("Couldn't send that right now. Try again."))
        )
      }
    } finally {
      setSending(null)
    }
  }
  const openJob = (jobId: string) => {
    const user = auth.user()
    if (!user) return
    requestAgentTask({ jobId, userId: user.uid, kgID: home.graph().kgID })
  }

  return (
    <section
      class="mx-auto my-4 w-full max-w-[760px] px-1"
      aria-label={t(msg("Ditto"))}
      data-home-opening-turn
    >
      <div class="flex items-start gap-3">
        <span
          class="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--app-raised,var(--muted))] text-[var(--app-ink,var(--foreground))]"
          aria-hidden="true"
        >
          <BrandIcon name="bot" />
        </span>
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <Show
            when={activeDigest()}
            fallback={
              <p class="text-[17px] leading-relaxed text-[var(--app-ink,var(--foreground))]">
                {greeting()}
              </p>
            }
          >
            {(current) => (
              <div>
                <div class="mb-1 flex items-center justify-between gap-2">
                  <p class="text-[13px] font-semibold text-[var(--app-muted,var(--muted-foreground))]">
                    <AwayDigestLabel at={current().createdAt} />
                  </p>
                  <button
                    type="button"
                    class={cn(
                      "rounded-md px-2 py-0.5 text-xs font-medium text-[var(--app-muted,var(--muted-foreground))] transition-colors hover:bg-muted/60 hover:text-[var(--app-ink,var(--foreground))]",
                      focus
                    )}
                    onClick={() => dismissAwayDigest(current().pairId)}
                  >
                    {t(msg("Dismiss"))}
                  </button>
                </div>
                <p class="max-w-[62ch] whitespace-pre-wrap break-words text-[17px] leading-relaxed text-[var(--app-ink,var(--foreground))] [overflow-wrap:anywhere]">
                  {current().text}
                </p>
              </div>
            )}
          </Show>

          <Show when={hasCards()}>
            <div class="grid gap-3 sm:grid-cols-2" data-home-opening-cards>
              <Show when={waiting()[0] ?? finished()[0]}>
                {(job) => (
                  <button
                    type="button"
                    class={cn(card, focus, "hover:bg-muted/40")}
                    onClick={() => openJob(job().id)}
                    data-home-opening-card="waiting"
                  >
                    <span class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Sparkles size={14} aria-hidden="true" />
                      {/* Live job state. Named "tasks" because the digest
                          counts a different thing (approvals, as of its own
                          time), so the two never read as one total. */}
                      {waiting().length
                        ? t(msg("Tasks needing you · {{count}}"), {
                            count: waiting().length,
                          })
                        : t(msg("Finished"))}
                    </span>
                    <span class="line-clamp-2 text-sm font-semibold leading-snug">
                      {job().title || job().prompt}
                    </span>
                  </button>
                )}
              </Show>

              <Show when={threads().length}>
                <article class={card} data-home-opening-card="threads">
                  <span class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <MessageCircle size={14} aria-hidden="true" />
                    {t(msg("Recent chats"))}
                  </span>
                  <ul class="flex flex-col">
                    <For each={threads()} keyed={(thread) => thread.id}>
                      {(thread) => (
                        <li>
                          <button
                            type="button"
                            class={cn(
                              "flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-1 text-left text-sm hover:bg-muted/50",
                              focus
                            )}
                            onClick={() => surfaces.openThread(thread().id)}
                          >
                            <span class="truncate">
                              {thread().title || t(msg("Untitled chat"))}
                            </span>
                            <ArrowUpRight
                              size={14}
                              class="shrink-0 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                </article>
              </Show>

              <Show when={photos().length}>
                <article
                  class={cn(card, "sm:col-span-2")}
                  data-home-opening-card="photos"
                >
                  <span class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Image size={14} aria-hidden="true" />
                    {t(msg("Recent photos"))}
                  </span>
                  <div class="grid grid-cols-3 gap-2">
                    <For each={photos()} keyed={(file) => file.id}>
                      {(file) => (
                        <button
                          type="button"
                          class={cn(
                            "relative aspect-[4/3] overflow-hidden rounded-xl bg-muted",
                            focus
                          )}
                          onClick={() =>
                            viewer.viewArtifact(file().id, file().agentId)
                          }
                          aria-label={t(msg("Open {{name}}"), {
                            name:
                              file().title ||
                              file().originalFilename ||
                              t(msg("image")),
                          })}
                        >
                          <Thumb file={file()} />
                        </button>
                      )}
                    </For>
                  </div>
                </article>
              </Show>
            </div>
          </Show>

          <div
            class="flex flex-wrap gap-2"
            role="group"
            aria-label={t(msg("Suggested replies"))}
            data-home-opening-replies
          >
            <For each={replies()}>
              {(reply) => (
                <button
                  type="button"
                  class={cn(
                    "inline-flex min-h-11 max-w-full items-center rounded-3xl border border-[var(--app-line,var(--border))] px-4 py-2 text-left text-sm text-[var(--app-ink,var(--foreground))] transition-colors hover:bg-foreground/5 disabled:opacity-60",
                    focus
                  )}
                  disabled={sending() !== null}
                  aria-busy={sending() === reply ? "true" : undefined}
                  onClick={() => void send(reply)}
                  data-home-opening-reply
                >
                  <span class="line-clamp-2 [overflow-wrap:anywhere]">
                    {reply}
                  </span>
                </button>
              )}
            </For>
          </div>
        </div>
      </div>
    </section>
  )
}

function Thumb(props: { file: RecentArtifact }) {
  const [failed, setFailed] = createSignal(false)
  const url = () =>
    homeImageURL(
      props.file.previewURL || props.file.fileURL || props.file.downloadURL
    )
  return (
    <Show
      when={url() && !failed()}
      fallback={
        <span class="flex h-full w-full items-center justify-center text-muted-foreground">
          <Image size={20} aria-hidden="true" />
        </span>
      }
    >
      <img
        src={url()}
        alt=""
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        class="absolute inset-0 h-full w-full object-cover"
        onError={() => setFailed(true)}
      />
    </Show>
  )
}
