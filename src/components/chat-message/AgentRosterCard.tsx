import "@/components/shell/BotSidebar.css"
import {
  createEffect,
  createMemo,
  createStore,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { Loader2 } from "lucide-solid"
import {
  type AgentRosterAgent,
  type AgentRosterCard as AgentRosterCardData,
  type AgentRosterEntry,
  type AgentRosterUpdate,
} from "@/api/agentRosters"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import AgentAvatar from "@/components/shell/AgentAvatar"
import {
  ArrowRight,
  Check,
  Plus,
  RotateCcw,
  Users,
} from "@/components/shell/AppIcons"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { useRecordSetupAgents } from "@/components/onboarding/useRecordSetupAgents"
import { useCardOutcome } from "@/components/chat-message/cardOutcome"
import { Button } from "@/components/ui/button"
import {
  isAgentRosterUnavailable,
  latestUpdatedCard,
  useAddRosterAgent,
  useAdoptRosterUpdate,
  useAgentRoster,
  useDismissAgentRoster,
} from "@/hooks/useAgentRoster"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { notifyError, toUserFacingError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"

/**
 * Per-agent progress for every roster card, keyed by roster and entry. It
 * lives outside the card on purpose: a reply that finishes streaming swaps
 * its streamed parts for the saved ones and remounts the card, and an add in
 * flight, its error or its place in a Create all run must not vanish with it.
 * The server's answer replaces each once it arrives.
 */
type RowState = { pending?: boolean; queued?: boolean; error?: string }
const [rows, setRows] = createStore<Record<string, RowState>>({})
// A Create all run in progress, by roster: set before its first add and
// cleared only once its last add has settled, so the card stays in progress
// (and Create all and Not now stay disabled) through the final request.
const [runs, setRuns] = createStore<Record<string, true>>({})
// Guards are plain values, not the store above: Solid applies a store write
// at the next flush, so a second tap in the same tick would still read the
// old value and send a second request.
const inFlight = new Set<string>()
const creatingAll = new Set<string>()
const dismissing = new Set<string>()
// Rosters with an add that succeeded while a Create all run was going, so
// the run reports it when it ends even if none of its own adds succeeded.
const reportAfterRun = new Set<string>()

const rowKey = (rosterId: string, entryId: string) => `${rosterId}:${entryId}`

function setRow(key: string, next: RowState | undefined): void {
  setRows((draft) => {
    if (next) draft[key] = next
    else delete draft[key]
  })
}

/** Clears every card's row state (tests). */
export function resetAgentRosterRows(): void {
  inFlight.clear()
  creatingAll.clear()
  dismissing.clear()
  reportAfterRun.clear()
  setRows((draft) => {
    for (const key of Object.keys(draft)) delete draft[key]
  })
  setRuns((draft) => {
    for (const key of Object.keys(draft)) delete draft[key]
  })
}

/** The first sentence of an agent's opening, for a short preview. */
function openingLine(welcome: string): string {
  const match = /^.*?[.!?](\s|$)/.exec(welcome)
  return (match ? match[0] : welcome).trim()
}

/**
 * A suggested team of agents (DITTO-2785): the lineup Ditto proposed, each
 * agent with the reason it fits, an Add per agent and one Create all. The
 * card is live: it draws the roster's current state, read by id, so when the
 * person asks Ditto to rename, swap, add or remove an agent the card already
 * in the chat changes in place (rows keyed by entry id keep their DOM), and a
 * reload or another device shows the same team. Every action goes through the
 * server, which adds an entry at most once. While the person is still in
 * setup, an added agent is confirmed here rather than opened, so setup never
 * leaves the chat.
 */
export function AgentRosterCard(props: {
  /** The card from the tool result; optional when the server kept the text. */
  card?: AgentRosterCardData
  rosterId?: string
}) {
  const t = useT()
  const enabled = useFeature("suggest_agents")
  const rosterId = () => props.card?.rosterId ?? props.rosterId ?? ""
  const roster = useAgentRoster(rosterId, { enabled })
  const add = useAddRosterAgent()
  const dismiss = useDismissAgentRoster()
  const surfaces = useSurfaceCoordinator()
  const { registerThreadMetadata } = useThreads()
  // An answer on any team, during setup, is setup's agents answer.
  const recordSetupAgents = useRecordSetupAgents()
  const { user } = useAuth()
  // Agents added here are made through the roster endpoint, which tells the
  // chat nothing, so the card tells Ditto once the adds settle and Ditto
  // acknowledges the team and carries on (FB-1). The backend names the agents
  // from the roster itself; the onboarding roster, drawn outside a chat,
  // reports nothing.
  const reportOutcome = useCardOutcome({ repeatable: true })
  const reportAdded = (id: string): void =>
    reportOutcome("applied", undefined, { rosterId: id })

  const state = () => queryData(roster)
  // The roster's newest text: the server's, unless a later update result or
  // the result this card was drawn from is newer than what has been read.
  // On a tie the server's copy wins.
  const card = (): AgentRosterCardData | undefined => {
    let best: AgentRosterCardData | undefined
    for (const candidate of [
      state()?.card,
      latestUpdatedCard(rosterId()),
      props.card,
    ]) {
      if (
        candidate &&
        (!best || (candidate.revision ?? 1) > (best.revision ?? 1))
      )
        best = candidate
    }
    return best
  }
  const serverEntries = createMemo(() => {
    const byId = new Map<string, AgentRosterEntry>()
    for (const entry of state()?.entries ?? []) byId.set(entry.entryId, entry)
    return byId
  })
  const inSetup = () => state()?.inSetup ?? false
  const row = (agent: AgentRosterAgent): RowState =>
    rows[rowKey(rosterId(), agent.id)] ?? {}

  const statusOf = (agent: AgentRosterAgent) =>
    serverEntries().get(agent.id)?.status ?? "available"
  const loaded = () => !!state()
  const unavailable = () =>
    roster.isError && isAgentRosterUnavailable(roster.error)
  const available = () =>
    (card()?.agents ?? []).filter((a) => statusOf(a) === "available")
  const addedCount = () =>
    (card()?.agents ?? []).filter((a) => statusOf(a) === "added").length
  const runningAll = () => !!runs[rosterId()]

  /** Adds one agent; true once it exists. A lone add tells Ditto itself. */
  const addAgent = async (agent: AgentRosterAgent): Promise<boolean> => {
    const id = rosterId()
    const key = rowKey(id, agent.id)
    if (inFlight.has(key)) return false
    if (statusOf(agent) !== "available") {
      setRow(key, undefined)
      return false
    }
    inFlight.add(key)
    setRow(key, { pending: true })
    const uid = user()?.uid
    try {
      await add.mutate({ rosterId: id, agent })
      setRow(key, undefined)
      recordSetupAgents("added", uid)
      // During a Create all run the run reports once at its end; a lone add
      // (or one that outlives the run) reports itself.
      if (creatingAll.has(id)) reportAfterRun.add(id)
      else reportAdded(id)
      return true
    } catch (error) {
      const message = toUserFacingError(error, t, {
        operation: t(msg("Couldn't add {{name}}"), { name: agent.name }),
      }).message
      setRow(key, { error: message })
      return false
    } finally {
      inFlight.delete(key)
    }
  }

  // One at a time, in order: each agent's row shows its own progress, the
  // ones not reached yet show they are queued, and a failure leaves the rest
  // going and that row offering a retry.
  const createAll = async (): Promise<void> => {
    const id = rosterId()
    if (creatingAll.has(id)) return
    creatingAll.add(id)
    setRuns((draft) => {
      draft[id] = true
    })
    const queue = available()
    // An agent already being added keeps showing its own progress: its add
    // is not repeated, and Create all must not relabel or clear its row.
    for (const agent of queue) {
      const key = rowKey(id, agent.id)
      if (!inFlight.has(key)) setRow(key, { queued: true })
    }
    // Ditto hears once, after the whole run, about every agent it made
    // (the run's own adds and any add already in flight when it started).
    let added = false
    try {
      for (const agent of queue) if (await addAgent(agent)) added = true
    } finally {
      creatingAll.delete(id)
      if (reportAfterRun.delete(id) || added) reportAdded(id)
      setRuns((draft) => {
        delete draft[id]
      })
      for (const agent of queue) {
        if (rows[rowKey(id, agent.id)]?.queued)
          setRow(rowKey(id, agent.id), undefined)
      }
    }
  }

  const notNow = async (): Promise<void> => {
    const id = rosterId()
    if (dismissing.has(id)) return
    dismissing.add(id)
    const uid = user()?.uid
    try {
      await dismiss.mutate(id)
      recordSetupAgents("dismissed", uid)
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't hide this team")) })
    } finally {
      dismissing.delete(id)
    }
  }

  const openAgent = (entry: AgentRosterEntry | undefined): void => {
    const agent = entry?.agent
    if (agent) {
      const main = synthesizeAgentMainThread(agent)
      registerThreadMetadata(main, [agent])
      surfaces.openThread(main.id)
    } else if (entry?.agentId) {
      surfaces.openThread(entry.agentId)
    }
  }

  /** The face an entry gets once added, so the lineup matches the sidebar. */
  const faceFor = (agent: AgentRosterAgent): ChatAgent =>
    serverEntries().get(agent.id)?.agent ??
    ChatAgentSchema.parse({
      id: `${rosterId()}:${agent.id}`,
      kind: "chat",
      name: agent.name,
      metadata: { avatar: agent.avatar },
    })

  const subtitle = () => {
    const team = card()
    if (!team) return ""
    if (team.fromTemplates)
      return t(msg("A starter team while Ditto gets to know you"))
    return t(msg("{{count}} agents picked from what Ditto knows about you"), {
      count: team.agents.length,
    })
  }

  // Given only its id (the onboarding roster), a team that could not be
  // loaded has no card to draw, so it says so on its own and offers a retry
  // unless the server confirmed the team no longer exists.
  const loadFailed = () => (
    <Show when={enabled() && roster.isError}>
      <section
        class="agent-roster flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-4 text-card-foreground"
        data-chat-inline-card
        data-testid="agent-roster-load-error"
      >
        <Show
          when={!unavailable()}
          fallback={
            <p class="text-xs text-muted-foreground" role="status">
              {t(msg("This suggested team is no longer available."))}
            </p>
          }
        >
          <p class="text-xs text-muted-foreground" role="status">
            {t(msg("Couldn't load this team."))}
          </p>
          <Button
            variant="outline"
            size="sm"
            class="h-11 sm:h-8"
            onClick={() => void roster.refetch()}
          >
            <RotateCcw class="size-3.5" aria-hidden="true" />
            {t(msg("Try again"))}
          </Button>
        </Show>
      </section>
    </Show>
  )

  return (
    <Show when={enabled() && card()} fallback={loadFailed()}>
      {(team) => (
        <section
          class="agent-roster rounded-2xl border border-border bg-card p-4 text-card-foreground"
          data-chat-inline-card
          data-testid="agent-roster"
          data-roster-id={team().rosterId}
          data-roster-revision={team().revision ?? 1}
          aria-label={team().title}
        >
          <header class="flex items-center gap-3">
            <div class="flex shrink-0 -space-x-2" aria-hidden="true">
              <For each={team().agents} keyed={(agent) => agent.id}>
                {(agent) => (
                  <span class="inline-flex rounded-full bg-card ring-2 ring-card">
                    <AgentAvatar agent={faceFor(agent())} size={28} />
                  </span>
                )}
              </For>
            </div>
            <div class="min-w-0">
              <h3 class="text-sm font-semibold leading-5">{team().title}</h3>
              <p class="text-xs leading-4 text-muted-foreground">
                {subtitle()}
              </p>
            </div>
          </header>

          <ul class="mt-2 divide-y divide-border">
            <For each={team().agents} keyed={(agent) => agent.id}>
              {(agent) => {
                const entry = () => serverEntries().get(agent().id)
                const status = () => statusOf(agent())
                const current = () => row(agent())
                return (
                  <li
                    class="flex gap-3 py-3"
                    data-testid="agent-roster-entry"
                    data-entry-id={agent().id}
                    data-entry-status={
                      current().pending
                        ? "adding"
                        : current().queued
                          ? "queued"
                          : status()
                    }
                  >
                    <AgentAvatar agent={faceFor(agent())} size={40} />
                    <div class="min-w-0 flex-1">
                      <p class="text-sm font-semibold leading-5">
                        {agent().name}
                      </p>
                      <p class="text-sm leading-5 text-muted-foreground">
                        {agent().role}
                      </p>
                      <p class="mt-1 text-xs leading-4 text-muted-foreground">
                        {agent().why}
                      </p>
                      <Show
                        when={
                          !unavailable() ||
                          status() !== "available" ||
                          current().pending ||
                          current().queued
                        }
                      >
                        <div class="mt-2 flex flex-wrap items-center gap-2">
                          <Switch>
                            <Match when={status() === "added" && inSetup()}>
                              <div
                                class="flex min-w-0 flex-col gap-0.5"
                                data-testid="agent-roster-ready"
                              >
                                <span class="inline-flex items-center gap-1 text-xs font-medium text-[var(--status-positive)]">
                                  <Check class="size-3.5" aria-hidden="true" />
                                  {t(
                                    msg(
                                      "Ready. Chat with {{name}} after setup."
                                    ),
                                    { name: agent().name }
                                  )}
                                </span>
                                <span class="text-xs italic leading-4 text-muted-foreground">
                                  {openingLine(agent().welcome)}
                                </span>
                              </div>
                            </Match>
                            <Match when={status() === "added"}>
                              <span class="inline-flex items-center gap-1 text-xs font-medium text-[var(--status-positive)]">
                                <Check class="size-3.5" aria-hidden="true" />
                                {t(msg("Added"))}
                              </span>
                              <Show when={entry()?.agent || entry()?.agentId}>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  class="h-11 sm:h-8"
                                  onClick={() => openAgent(entry())}
                                  aria-label={t(msg("Open {{name}}"), {
                                    name: agent().name,
                                  })}
                                >
                                  {t(msg("Open chat"))}
                                  <ArrowRight
                                    class="size-3.5"
                                    aria-hidden="true"
                                  />
                                </Button>
                              </Show>
                            </Match>
                            <Match when={status() === "removed"}>
                              <span class="text-xs text-muted-foreground">
                                {t(msg("Removed"))}
                              </span>
                            </Match>
                            <Match when={status() === "available"}>
                              <Button
                                variant="outline"
                                size="sm"
                                class="h-11 sm:h-8"
                                disabled={
                                  !loaded() ||
                                  current().pending ||
                                  current().queued
                                }
                                onClick={() => void addAgent(agent())}
                                aria-label={
                                  current().error
                                    ? t(msg("Try adding {{name}} again"), {
                                        name: agent().name,
                                      })
                                    : t(msg("Add {{name}}"), {
                                        name: agent().name,
                                      })
                                }
                              >
                                <Switch
                                  fallback={
                                    <>
                                      <Plus
                                        class="size-3.5"
                                        aria-hidden="true"
                                      />
                                      {t(msg("Add"))}
                                    </>
                                  }
                                >
                                  <Match when={current().pending}>
                                    <Loader2
                                      class="size-3.5 animate-spin"
                                      aria-hidden="true"
                                    />
                                    {t(msg("Adding"))}
                                  </Match>
                                  <Match when={current().queued}>
                                    {t(msg("Queued"))}
                                  </Match>
                                  <Match when={current().error}>
                                    <RotateCcw
                                      class="size-3.5"
                                      aria-hidden="true"
                                    />
                                    {t(msg("Retry"))}
                                  </Match>
                                </Switch>
                              </Button>
                              <Show when={current().error}>
                                <span
                                  class="text-xs text-destructive"
                                  role="status"
                                >
                                  {current().error}
                                </span>
                              </Show>
                            </Match>
                          </Switch>
                        </div>
                      </Show>
                    </div>
                  </li>
                )
              }}
            </For>
          </ul>

          <footer class="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <Switch>
              <Match when={unavailable()}>
                <p class="text-xs text-muted-foreground" role="status">
                  {t(msg("This suggested team is no longer available."))}
                </p>
              </Match>
              <Match when={!loaded() && roster.isError}>
                <p class="text-xs text-muted-foreground" role="status">
                  {t(msg("Couldn't load this team."))}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  class="h-11 sm:h-8"
                  onClick={() => void roster.refetch()}
                >
                  <RotateCcw class="size-3.5" aria-hidden="true" />
                  {t(msg("Try again"))}
                </Button>
              </Match>
              <Match when={loaded() && available().length === 0}>
                <p class="text-xs text-muted-foreground" role="status">
                  {addedCount() === 0
                    ? t(msg("Nothing left to add from this team."))
                    : inSetup()
                      ? t(
                          msg(
                            "Your team is ready. Each agent will be waiting in its own chat after setup."
                          )
                        )
                      : t(
                          msg(
                            "Your team is ready. Each agent says hello in its own chat."
                          )
                        )}
                </p>
              </Match>
              <Match when={true}>
                <Button
                  size="sm"
                  class="h-11 sm:h-8"
                  disabled={!loaded() || runningAll()}
                  onClick={() => void createAll()}
                >
                  <Show
                    when={runningAll()}
                    fallback={
                      <>
                        <Plus class="size-3.5" aria-hidden="true" />
                        {available().length === team().agents.length
                          ? t(msg("Create all"))
                          : t(msg("Add the rest"))}
                      </>
                    }
                  >
                    <Loader2 class="size-3.5 animate-spin" aria-hidden="true" />
                    {t(msg("Creating your team"))}
                  </Show>
                </Button>
                <Show
                  when={!state()?.dismissedAt}
                  fallback={
                    <span class="text-xs text-muted-foreground">
                      {t(msg("Hidden from suggestions"))}
                    </span>
                  }
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    class="h-11 text-muted-foreground sm:h-8"
                    disabled={!loaded() || runningAll()}
                    onClick={() => void notNow()}
                  >
                    {t(msg("Not now"))}
                  </Button>
                </Show>
              </Match>
            </Switch>
          </footer>
        </section>
      )}
    </Show>
  )
}

/**
 * A later change to a roster (an `update_agent_roster` result): the card
 * already in the chat redraws in place, so this is only a short marker of what
 * changed. It also hands the newer roster to that card at once, without
 * waiting for a refetch.
 */
export function AgentRosterUpdateMarker(props: { update: AgentRosterUpdate }) {
  const t = useT()
  const enabled = useFeature("suggest_agents")
  const adopt = useAdoptRosterUpdate()
  createEffect(
    () => (enabled() ? props.update : undefined),
    (update) => {
      if (update) void adopt(update)
    }
  )
  const lines = () => {
    const out = props.update.changes.map((change) => change.summary)
    if (props.update.created.length > 0)
      out.push(
        t(msg("Created {{names}}"), {
          names: props.update.created.join(", "),
        })
      )
    return out
  }
  return (
    <Show when={enabled()}>
      <div
        class="flex items-start gap-2 text-xs text-muted-foreground"
        data-testid="agent-roster-update"
        role="status"
      >
        <Users class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <div class="min-w-0">
          <span class="font-medium text-foreground">
            {t(msg("Updated the team"))}
          </span>
          <Show when={lines().length > 0}>
            <span>{" · " + lines().join(" · ")}</span>
          </Show>
          <Show when={props.update.failed.length > 0}>
            <span class="block text-destructive">
              {t(msg("Couldn't create {{names}}. Try again from the card."), {
                names: props.update.failed.join(", "),
              })}
            </span>
          </Show>
        </div>
      </div>
    </Show>
  )
}
