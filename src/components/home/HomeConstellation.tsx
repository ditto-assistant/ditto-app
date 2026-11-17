import { createMemo, createSignal, For, Show } from "solid-js"
import {
  ArrowUpRight,
  MessageCircle,
  Mic,
  Phone,
  PhoneOff,
  Sparkles,
  X,
} from "lucide-solid"
import { ChatAgentSchema, type ChatAgent } from "@/api/chatAgents"
import type { RecentArtifact } from "@/api/agentArtifacts"
import AgentAvatar from "@/components/shell/AgentAvatar"
import { BrandIcon } from "@/components/shell/Brand"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useAuth } from "@/hooks/useAuth"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useContinueHome } from "@/hooks/useContinueHome"
import { requestSubjectView } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { awayDigestMessage } from "@/lib/awayDigest"
import { homeActivity, homeExcerpt, homeImageURL } from "@/lib/continueHome"
import { queryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"

/**
 * Concept, not product (DITTO-2926). Home as one screen that never scrolls on
 * desktop: the person's own media drifts behind it, what happened while they
 * were away is scattered as small clusters, agents sit in it as avatars that
 * speak first, and a floating glass composer sits over everything.
 *
 * One DOM tree serves every width. Below `lg` each cluster is an ordinary
 * block in a stacked one-screen column; from `lg` the cluster wrappers become
 * `display: contents` and every node is placed on the canvas from its
 * `--x`/`--y` slot, so reading and tab order are the same on every device.
 */

type Slot = { x: number; y: number; side?: "left" | "right" }

// Percent of the canvas. Agents gather centre-left, media on the right,
// conversations top-centre and spaces bottom-right, clear of the composer.
const AGENT_SLOTS: Slot[] = [
  { x: 30, y: 50, side: "right" },
  { x: 12, y: 34, side: "right" },
  { x: 12, y: 64, side: "right" },
  { x: 31, y: 27, side: "right" },
  { x: 44, y: 74, side: "right" },
]
const MEDIA_SLOTS: Slot[] = [
  { x: 77, y: 32 },
  { x: 91, y: 38 },
  { x: 78, y: 58 },
  { x: 92, y: 66 },
]
const THREAD_SLOTS: Slot[] = [
  { x: 52, y: 9 },
  { x: 70, y: 17 },
  { x: 58, y: 25 },
]
const WORLD_SLOTS: Slot[] = [
  { x: 88, y: 84 },
  { x: 10, y: 90 },
]

const CALL_GREEN = "oklch(74% 0.19 150)"

// Main Ditto leads the constellation; it is the one that speaks first.
const MAIN_DITTO: ChatAgent = ChatAgentSchema.parse({
  id: "main",
  kind: "main",
  name: "Ditto",
})

type MediaItem = {
  id: string
  url: string
  title: string
  file?: RecentArtifact
}

// The simulator has one line-drawing image; these stand in for a person's
// photos so the concept can be judged. Never used outside the simulator.
const SIMULATOR_MEDIA: MediaItem[] = [
  "dusk-ridge",
  "harbor-blue",
  "forest-morning",
  "city-night",
  "desert-noon",
  "lake-violet",
].map((name) => ({
  id: `concept-${name}`,
  url: `/assets/simulator/concept/${name}.svg`,
  title: name.replace("-", " "),
}))

const glass =
  "border border-white/15 bg-white/[0.07] shadow-[0_18px_50px_-20px_oklch(0%_0_0/70%)] backdrop-blur-xl"
const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"

function slotStyle(slot: Slot | undefined) {
  return slot ? { "--x": `${slot.x}%`, "--y": `${slot.y}%` } : {}
}

/** Lines between the members of one cluster, in canvas percent. */
function clusterLines(slots: Slot[], count: number) {
  const used = slots.slice(0, count)
  return used.slice(1).map((slot, i) => ({ a: used[i], b: slot }))
}

/** Crossfade keyframes: each of `count` slides holds for its share of the cycle. */
function backdropStyle(count: number) {
  const share = Math.round(100 / Math.max(count, 1))
  return `
[data-home-constellation] .hc-slide { opacity: 0; animation: hc-fade var(--hc-cycle) linear infinite; }
@keyframes hc-fade {
  0% { opacity: 0; transform: scale(1.06); }
  6% { opacity: 1; }
  ${share}% { opacity: 1; }
  ${Math.min(share + 8, 100)}% { opacity: 0; transform: scale(1); }
  100% { opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  [data-home-constellation] .hc-slide { animation: none; opacity: 0; }
  [data-home-constellation] .hc-slide:first-child { opacity: 1; }
}`
}

export default function HomeConstellation() {
  const t = useT()
  const auth = useAuth()
  const home = useContinueHome()
  const surfaces = useSurfaceCoordinator()
  const compose = useComposeContext()
  const viewer = useArtifactViewer()
  const agentsQuery = useChatAgents()

  const agents = createMemo(() => [
    MAIN_DITTO,
    ...(queryData(agentsQuery)?.agents ?? [])
      .filter(
        (agent) =>
          (agent.kind === "chat" || agent.kind === "agent_account") &&
          agent.status !== "archived"
      )
      .slice(0, AGENT_SLOTS.length - 1),
  ])
  const media = createMemo(() => {
    const seen = new Set<string>()
    const items: MediaItem[] = []
    for (const file of home.images()) {
      const url = imageURL(file)
      if (!url || seen.has(url)) continue
      seen.add(url)
      items.push({ id: file.id, url, title: file.title, file })
    }
    if (import.meta.env.VITE_SIMULATOR === "true" && items.length < 4)
      items.push(...SIMULATOR_MEDIA.slice(0, 6 - items.length))
    return items
  })
  const tiles = () => media().slice(0, MEDIA_SLOTS.length)
  const threads = createMemo(() => home.threads().slice(0, THREAD_SLOTS.length))
  const worlds = createMemo(() => home.worlds().slice(0, WORLD_SLOTS.length))
  const digest = () => awayDigestMessage(auth.user()?.uid)

  // The agent whose bubble is open. Ditto speaks first when it has something
  // to say; otherwise nothing is open until hover, focus or tap.
  const [selected, setSelected] = createSignal<string | null>(null)
  const [dismissed, setDismissed] = createSignal(false)
  const [target, setTarget] = createSignal<ChatAgent | null>(null)
  const [call, setCall] = createSignal<string[]>([])
  const [draft, setDraft] = createSignal("")
  let input: HTMLTextAreaElement | undefined

  const speakingId = () =>
    !dismissed() && digest() ? (agents()[0]?.id ?? null) : null
  const openId = () => selected() ?? speakingId()
  const inCall = (id: string) => call().includes(id)
  const callAgents = () => agents().filter((agent) => inCall(agent.id))

  const latestJob = (agent: ChatAgent) =>
    home.jobs().find((job) => job.agentId === agent.id)
  const statusLabel = (agent: ChatAgent) => {
    const job = latestJob(agent)
    const activity = job ? homeActivity(job.status) : null
    if (activity === "attention") return t(msg("Needs you"))
    if (activity === "working") return t(msg("Working"))
    if (activity === "finished") return t(msg("Finished"))
    return ""
  }
  const bubbleText = (agent: ChatAgent, index: number) => {
    if (index === 0 && digest()) return digest()!.text
    const job = latestJob(agent)
    if (job) return homeExcerpt(job.output || job.prompt, 150)
    return t(msg("Ask Ditto about your Home"))
  }

  const toggleCall = (agent: ChatAgent) =>
    setCall((ids) =>
      ids.includes(agent.id)
        ? ids.filter((id) => id !== agent.id)
        : [...ids, agent.id]
    )
  const talkTo = (agent: ChatAgent) => {
    setTarget(agent)
    requestAnimationFrame(() => input?.focus({ preventScroll: true }))
  }
  const openAgent = (agent: ChatAgent) =>
    surfaces.openNewChat(
      agent.kind === "main"
        ? undefined
        : { agentId: agent.id, agentName: agent.name }
    )
  const submit = () => {
    const text = draft().trim()
    if (!text) return
    // Concept: hand the draft to a full chat with the chosen agent.
    compose.setMessage(text)
    const agent = target()
    if (agent) openAgent(agent)
    else surfaces.openNewChat()
    setDraft("")
  }

  return (
    <section
      data-home-constellation
      aria-label={t(msg("Your home"))}
      class="relative isolate flex h-full min-h-0 flex-col overflow-hidden [container-name:home-field] [container-type:size] bg-[oklch(15%_0.012_265)] text-[oklch(96%_0.006_265)] [color-scheme:dark]"
    >
      <style>{backdropStyle(media().length)}</style>

      {/* The person's own gallery, dark and slow, behind everything. */}
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 -z-10"
      >
        <Show
          when={media().length > 0}
          fallback={
            <div class="absolute inset-0 bg-[radial-gradient(60%_50%_at_30%_40%,oklch(40%_0.09_265/45%),transparent_70%),radial-gradient(50%_40%_at_80%_70%,oklch(45%_0.1_160/30%),transparent_70%)]" />
          }
        >
          <For each={media()} keyed={(file) => file.id}>
            {(file, index) => (
              <div
                class="hc-slide absolute inset-0 bg-cover bg-center blur-[2px] saturate-[0.85]"
                style={{
                  "background-image": `url("${file().url}")`,
                  "--hc-cycle": `${media().length * 9}s`,
                  "animation-delay": `${index() * 9}s`,
                }}
              />
            )}
          </For>
        </Show>
        <div class="absolute inset-0 bg-[oklch(12%_0.012_265/72%)]" />
        <div class="absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_35%,transparent_30%,oklch(10%_0.01_265/85%)_100%)]" />
      </div>

      <header class="relative z-10 mx-auto w-full max-w-[760px] px-5 pt-6 sm:px-8 spatial:mx-0 spatial:w-auto spatial:max-w-none spatial:absolute spatial:left-[5%] spatial:top-[6%] spatial:p-0">
        <p class="flex items-center gap-2 text-xs font-medium tracking-wide text-white/60">
          <span class="h-1.5 w-1.5 rounded-full bg-white/70" />
          {home.graph().label}
        </p>
        <h1 class="mt-2 text-[30px] font-semibold leading-tight tracking-[-0.035em] sm:text-[40px] spatial:text-[46px]">
          {home.name()
            ? t(msg("Welcome, {{name}}."), { name: home.name() })
            : t(msg("Welcome"))}
        </h1>
      </header>

      {/* The canvas: a stacked column below lg, a spatial field from lg. */}
      <div
        class="relative z-10 mx-auto flex min-h-0 w-full max-w-[760px] flex-1 flex-col gap-5 overflow-y-auto px-5 pb-36 pt-5 *:shrink-0 sm:px-8 spatial:max-w-none spatial:absolute spatial:inset-0 spatial:block spatial:overflow-hidden spatial:p-0"
        data-home-canvas
      >
        <svg
          aria-hidden="true"
          class="pointer-events-none absolute inset-0 hidden h-full w-full spatial:block"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <For
            each={[
              ...clusterLines(AGENT_SLOTS, agents().length),
              ...clusterLines(MEDIA_SLOTS, tiles().length),
              ...clusterLines(THREAD_SLOTS, threads().length),
              ...clusterLines(WORLD_SLOTS, worlds().length),
            ]}
          >
            {(line) => (
              <line
                x1={line.a.x}
                y1={line.a.y}
                x2={line.b.x}
                y2={line.b.y}
                stroke="white"
                stroke-opacity="0.12"
                stroke-width="1"
                vector-effect="non-scaling-stroke"
              />
            )}
          </For>
          {/* A tie between everyone on the call. */}
          <For
            each={clusterLines(
              agents()
                .map((agent, i) => (inCall(agent.id) ? AGENT_SLOTS[i] : null))
                .filter((slot): slot is Slot => !!slot),
              call().length
            )}
          >
            {(line) => (
              <line
                x1={line.a.x}
                y1={line.a.y}
                x2={line.b.x}
                y2={line.b.y}
                stroke={CALL_GREEN}
                stroke-width="2"
                stroke-dasharray="4 4"
                vector-effect="non-scaling-stroke"
              />
            )}
          </For>
        </svg>

        {/* Agents */}
        <div
          class="-mx-5 flex items-start gap-3 overflow-x-auto px-5 pb-1 [scrollbar-width:none] sm:-mx-8 [&::-webkit-scrollbar]:hidden sm:px-8 spatial:contents"
          aria-label={t(msg("Your agents"))}
          role="group"
        >
          <For each={agents()} keyed={(agent) => agent.id}>
            {(agent, index) => {
              const slot = () => AGENT_SLOTS[index()]
              const open = () => openId() === agent().id
              return (
                <div
                  class={cn(
                    "relative shrink-0 spatial:absolute spatial:left-[var(--x)] spatial:top-[var(--y)] spatial:-translate-x-1/2 spatial:-translate-y-1/2",
                    open() && "z-30"
                  )}
                  style={slotStyle(slot())}
                  // Hover is a mouse affordance; touch opens bubbles by tap.
                  onPointerEnter={(event) => {
                    if (event.pointerType === "mouse") setSelected(agent().id)
                  }}
                  onPointerLeave={(event) => {
                    if (event.pointerType === "mouse") setSelected(null)
                  }}
                  onDragOver={(event) => {
                    if (inCall(agent().id)) event.preventDefault()
                  }}
                  onDrop={(event) => {
                    event.preventDefault()
                    const id = event.dataTransfer?.getData("text/agent-id")
                    if (id && !inCall(id)) setCall((ids) => [...ids, id])
                  }}
                  data-home-agent={agent().id}
                >
                  <button
                    type="button"
                    draggable="true"
                    onDragStart={(event) =>
                      event.dataTransfer?.setData("text/agent-id", agent().id)
                    }
                    onFocus={(event) => {
                      if (event.currentTarget.matches(":focus-visible"))
                        setSelected(agent().id)
                    }}
                    onClick={() =>
                      setSelected(selected() === agent().id ? null : agent().id)
                    }
                    aria-expanded={open() ? "true" : "false"}
                    aria-label={agent().name}
                    class={cn(
                      "group flex flex-col items-center gap-1.5 rounded-2xl p-1 transition-transform duration-200 motion-safe:hover:-translate-y-0.5",
                      focusRing
                    )}
                  >
                    <span
                      class={cn(
                        "relative rounded-full transition-shadow duration-300",
                        inCall(agent().id) && "motion-safe:animate-pulse"
                      )}
                      style={
                        inCall(agent().id)
                          ? {
                              "box-shadow": `0 0 0 3px ${CALL_GREEN}, 0 0 36px ${CALL_GREEN}`,
                            }
                          : speakingId() === agent().id
                            ? {
                                "box-shadow":
                                  "0 0 0 2px oklch(100% 0 0 / 55%), 0 0 30px oklch(80% 0.08 265 / 45%)",
                              }
                            : undefined
                      }
                    >
                      <span class="flex h-14 w-14 items-center justify-center spatial:hidden">
                        <AgentAvatar agent={agent()} size={52} />
                      </span>
                      <span class="hidden spatial:block">
                        <AgentAvatar
                          agent={agent()}
                          size={index() === 0 ? 76 : 58}
                        />
                      </span>
                    </span>
                    <span class="max-w-[7.5rem] truncate text-xs font-medium text-white/85">
                      {agent().name}
                    </span>
                  </button>

                  {/* Desktop bubble, anchored beside the avatar. */}
                  <Show when={open()}>
                    <AgentBubble
                      class="absolute left-full top-1/2 z-20 ml-3 hidden w-[min(21rem,30cqw)] -translate-y-1/2 spatial:block"
                      agent={agent()}
                      status={statusLabel(agent())}
                      text={bubbleText(agent(), index())}
                      speaking={speakingId() === agent().id}
                      calling={inCall(agent().id)}
                      onTalk={() => talkTo(agent())}
                      onCall={() => toggleCall(agent())}
                      onOpen={() => openAgent(agent())}
                      onDismiss={() => {
                        setDismissed(true)
                        setSelected(null)
                      }}
                    />
                  </Show>
                </div>
              )
            }}
          </For>
        </div>

        {/* Narrow screens: the open bubble sits under the agent rail. */}
        <For each={agents()} keyed={(agent) => agent.id}>
          {(agent, index) => (
            <Show when={openId() === agent().id}>
              <AgentBubble
                class="spatial:hidden"
                agent={agent()}
                status={statusLabel(agent())}
                text={bubbleText(agent(), index())}
                speaking={speakingId() === agent().id}
                calling={inCall(agent().id)}
                onTalk={() => talkTo(agent())}
                onCall={() => toggleCall(agent())}
                onOpen={() => openAgent(agent())}
                onDismiss={() => {
                  setDismissed(true)
                  setSelected(null)
                }}
              />
            </Show>
          )}
        </For>

        {/* Media */}
        <Show when={tiles().length > 0}>
          <div
            class="grid grid-cols-4 gap-2 spatial:contents"
            role="group"
            aria-label={t(msg("Photos"))}
          >
            <For each={tiles()} keyed={(item) => item.id}>
              {(file, index) => (
                <button
                  type="button"
                  onClick={() => {
                    const artifact = file().file
                    if (artifact)
                      viewer.viewArtifact(artifact.id, artifact.agentId)
                  }}
                  class={cn(
                    "group relative aspect-square overflow-hidden rounded-2xl border border-white/10 transition-transform duration-300 motion-safe:hover:scale-[1.04] spatial:absolute spatial:left-[var(--x)] spatial:top-[var(--y)] spatial:aspect-auto spatial:-translate-x-1/2 spatial:-translate-y-1/2",
                    index() % 2 === 0
                      ? "spatial:h-[min(11cqw,17cqh)] spatial:w-[min(11cqw,17cqh)] spatial:rotate-[-3deg]"
                      : "spatial:h-[min(9.5cqw,14cqh)] spatial:w-[min(9.5cqw,14cqh)] spatial:rotate-[4deg]",
                    focusRing
                  )}
                  style={slotStyle(MEDIA_SLOTS[index()])}
                  aria-label={file().title || t(msg("Image"))}
                >
                  <img
                    src={file().url}
                    alt=""
                    loading="lazy"
                    class="h-full w-full object-cover"
                  />
                </button>
              )}
            </For>
          </div>
        </Show>

        {/* Conversations and spaces */}
        <div
          class="flex flex-wrap gap-2 spatial:contents"
          role="group"
          aria-label={t(msg("Pick up the thread"))}
        >
          <For each={threads()} keyed={(thread) => thread.id}>
            {(thread, index) => (
              <button
                type="button"
                onClick={() => surfaces.openThread(thread().id)}
                class={cn(
                  "inline-flex min-h-11 max-w-full items-center gap-2 rounded-full px-4 text-sm text-white/90 transition-colors hover:bg-white/15 spatial:absolute spatial:left-[var(--x)] spatial:top-[var(--y)] spatial:max-w-[13rem] spatial:-translate-x-1/2 spatial:-translate-y-1/2",
                  glass,
                  focusRing
                )}
                style={slotStyle(THREAD_SLOTS[index()])}
              >
                <MessageCircle size={14} class="shrink-0 opacity-70" />
                <span class="truncate">{homeExcerpt(thread().title, 48)}</span>
              </button>
            )}
          </For>
          <For each={worlds()} keyed={(world) => world.id}>
            {(world, index) => (
              <button
                type="button"
                onClick={() =>
                  requestSubjectView({
                    id: world().id,
                    name: world().subjectText,
                    description: world().description,
                    pairCount: world().pairCount,
                  })
                }
                class={cn(
                  "inline-flex min-h-11 max-w-full items-center gap-2 rounded-2xl px-4 text-sm text-white/90 transition-colors hover:bg-white/15 spatial:absolute spatial:left-[var(--x)] spatial:top-[var(--y)] spatial:max-w-[11rem] spatial:-translate-x-1/2 spatial:-translate-y-1/2 spatial:py-3",
                  glass,
                  focusRing
                )}
                style={slotStyle(WORLD_SLOTS[index()])}
              >
                <Sparkles size={14} class="shrink-0 opacity-70" />
                <span class="truncate">{world().subjectText}</span>
              </button>
            )}
          </For>
        </div>
      </div>

      {/* The floating glass composer, over everything. */}
      <form
        class={`absolute inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-[640px] items-end gap-1 rounded-[28px] p-1.5 sm:inset-x-6 spatial:bottom-[5%] ${glass} focus-within:border-white/35`}
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
        data-home-floating-composer
      >
        {/* A call lives in the composer, so it never covers the field. */}
        <Show when={call().length > 0}>
          <div
            role="status"
            class="mb-1 ml-1 inline-flex h-10 shrink-0 items-center gap-2 rounded-full pl-3 pr-1 text-xs font-medium"
            style={{
              background: "oklch(74% 0.19 150 / 18%)",
              color: CALL_GREEN,
            }}
            data-home-call
          >
            <span
              class="h-2 w-2 shrink-0 rounded-full motion-safe:animate-pulse"
              style={{ background: CALL_GREEN }}
            />
            <span class="max-w-[9rem] truncate">
              {callAgents()
                .map((agent) => agent.name)
                .join(" + ")}
            </span>
            <button
              type="button"
              class={`inline-flex h-8 w-8 items-center justify-center rounded-full bg-[oklch(60%_0.2_25)] text-white ${focusRing}`}
              aria-label={t(msg("End call"))}
              onClick={() => setCall([])}
            >
              <PhoneOff size={14} />
            </button>
          </div>
        </Show>
        <Show when={target()}>
          {(agent) => (
            <button
              type="button"
              class={`mb-1 ml-1 inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white/10 pl-1 pr-2.5 text-xs ${focusRing}`}
              onClick={() => setTarget(null)}
              aria-label={t(msg("Remove {{name}}"), { name: agent().name })}
            >
              <AgentAvatar agent={agent()} size={30} />
              <span class="max-w-[6rem] truncate">{agent().name}</span>
              <X size={12} class="opacity-70" />
            </button>
          )}
        </Show>
        <label for="home-constellation-input" class="sr-only">
          {t(msg("Ask Ditto about your Home"))}
        </label>
        <textarea
          ref={(element) => {
            input = element
          }}
          id="home-constellation-input"
          rows={1}
          maxlength={4000}
          value={draft()}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.isComposing
            ) {
              event.preventDefault()
              submit()
            }
          }}
          placeholder={
            target()
              ? t(msg("Message {{name}}"), { name: target()!.name })
              : t(msg("Ask Ditto about your Home"))
          }
          style={{ "box-shadow": "none", outline: "none" }}
          class="block max-h-40 min-h-12 min-w-0 flex-1 resize-none bg-transparent px-4 py-3 text-base leading-6 text-white outline-none [field-sizing:content] placeholder:text-white/55"
        />
        <button
          type="submit"
          disabled={!draft().trim()}
          aria-label={t(msg("Send"))}
          class={`inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white text-[oklch(18%_0.01_265)] transition-opacity disabled:opacity-35 ${focusRing}`}
        >
          <BrandIcon name="send" />
        </button>
      </form>
    </section>
  )
}

function imageURL(file: RecentArtifact): string | undefined {
  return homeImageURL(file.previewURL || file.fileURL || file.downloadURL)
}

function AgentBubble(props: {
  class?: string
  agent: ChatAgent
  status: string
  text: string
  speaking: boolean
  calling: boolean
  onTalk: () => void
  onCall: () => void
  onOpen: () => void
  onDismiss: () => void
}) {
  const t = useT()
  const action = `inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors hover:bg-white/15 ${focusRing}`
  return (
    <div
      class={cn(
        "rounded-[22px] border border-white/15 bg-[oklch(19%_0.014_265/88%)] p-4 text-left shadow-[0_24px_60px_-24px_oklch(0%_0_0/80%)] backdrop-blur-xl motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-safe:duration-200",
        props.class
      )}
      role="group"
      aria-label={props.agent.name}
      data-home-bubble={props.agent.id}
    >
      <div class="flex items-start justify-between gap-2">
        <p class="text-[12px] font-semibold text-white/60">
          {props.speaking
            ? t(msg("While you were away"))
            : props.status || props.agent.name}
        </p>
        <Show when={props.speaking}>
          <button
            type="button"
            class={`-mr-2 -mt-2 inline-flex h-8 w-8 items-center justify-center rounded-full text-white/60 hover:bg-white/10 ${focusRing}`}
            onClick={props.onDismiss}
            aria-label={t(msg("Dismiss"))}
          >
            <X size={14} />
          </button>
        </Show>
      </div>
      <p class="mt-1.5 line-clamp-4 text-[15px] leading-relaxed text-white/95 [overflow-wrap:anywhere]">
        {props.text}
      </p>
      <div class="mt-3 flex flex-wrap items-center gap-1">
        <button type="button" class={action} onClick={props.onTalk}>
          <Mic size={15} />
          {t(msg("Talk"))}
        </button>
        <button
          type="button"
          class={action}
          onClick={props.onCall}
          style={
            props.calling
              ? { background: CALL_GREEN, color: "oklch(18% 0.03 150)" }
              : undefined
          }
          aria-pressed={props.calling ? "true" : "false"}
        >
          {props.calling ? <PhoneOff size={15} /> : <Phone size={15} />}
          {props.calling ? t(msg("End call")) : t(msg("Call"))}
        </button>
        <button
          type="button"
          class={action}
          onClick={props.onOpen}
          aria-label={t(msg("Open a full chat"))}
        >
          <ArrowUpRight size={15} />
        </button>
      </div>
    </div>
  )
}
