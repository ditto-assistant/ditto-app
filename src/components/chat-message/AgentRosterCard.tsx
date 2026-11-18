import "@/components/shell/BotSidebar.css"
import {
  createMemo,
  createSignal,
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
} from "@/api/agentRosters"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import AgentAvatar from "@/components/shell/AgentAvatar"
import { ArrowRight, Check, Plus, RotateCcw } from "@/components/shell/AppIcons"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { Button } from "@/components/ui/button"
import {
  useAddRosterAgent,
  useAgentRoster,
  useDismissAgentRoster,
} from "@/hooks/useAgentRoster"
import { useFeature } from "@/hooks/useFeatures"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { notifyError, toUserFacingError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"

/**
 * A suggested team of agents (DITTO-2785): the lineup Ditto proposed, each
 * agent with the reason it fits, an Add per agent and one Create all. Drawn
 * from a `suggest_agents` tool result (`card`) or, for the onboarding step,
 * from a roster id whose text the server kept. Every action goes through the
 * server, which adds an entry at most once, so the "Added" state survives a
 * reload and shows on another device.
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

  const state = () => queryData(roster)
  const card = () => props.card ?? state()?.card
  const serverEntries = createMemo(() => {
    const byId = new Map<string, AgentRosterEntry>()
    for (const entry of state()?.entries ?? []) byId.set(entry.entryId, entry)
    return byId
  })
  // Per-agent progress and the last error, keyed by entry id. Local only: the
  // server answer replaces both once it arrives.
  const [pending, setPending] = createStore<Record<string, boolean>>({})
  const [failed, setFailed] = createStore<Record<string, string | undefined>>(
    {}
  )
  const [creatingAll, setCreatingAll] = createSignal(false)
  const [dismissing, setDismissing] = createSignal(false)
  // The guards are plain values, not the signals above: Solid applies a
  // write at the next flush, so a second tap in the same tick would still
  // read the old signal and send a second request.
  const inFlight = new Set<string>()
  let creatingAllNow = false
  let dismissingNow = false

  const statusOf = (agent: AgentRosterAgent) =>
    serverEntries().get(agent.id)?.status ?? "available"
  const loaded = () => !!state()
  const available = () =>
    (card()?.agents ?? []).filter((a) => statusOf(a) === "available")
  const addedCount = () =>
    (card()?.agents ?? []).filter((a) => statusOf(a) === "added").length

  const addAgent = async (agent: AgentRosterAgent): Promise<void> => {
    if (inFlight.has(agent.id) || statusOf(agent) !== "available") return
    inFlight.add(agent.id)
    setPending((draft) => {
      draft[agent.id] = true
    })
    setFailed((draft) => {
      delete draft[agent.id]
    })
    try {
      await add.mutate({ rosterId: rosterId(), agent })
    } catch (error) {
      const message = toUserFacingError(error, t, {
        operation: t(msg("Couldn't add {{name}}"), { name: agent.name }),
      }).message
      setFailed((draft) => {
        draft[agent.id] = message
      })
    } finally {
      inFlight.delete(agent.id)
      setPending((draft) => {
        delete draft[agent.id]
      })
    }
  }

  // One at a time, in order: each agent's row shows its own progress, and a
  // failure leaves the rest going and that row offering a retry.
  const createAll = async (): Promise<void> => {
    if (creatingAllNow) return
    creatingAllNow = true
    setCreatingAll(true)
    try {
      for (const agent of available()) await addAgent(agent)
    } finally {
      creatingAllNow = false
      setCreatingAll(false)
    }
  }

  const notNow = async (): Promise<void> => {
    if (dismissingNow) return
    dismissingNow = true
    setDismissing(true)
    try {
      await dismiss.mutate(rosterId())
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't hide this team")) })
    } finally {
      dismissingNow = false
      setDismissing(false)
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
  // loaded has no card to draw, so it says so on its own and offers a retry.
  const loadFailed = () => (
    <Show when={enabled() && roster.isError}>
      <section
        class="agent-roster flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-4 text-card-foreground"
        data-chat-inline-card
        data-testid="agent-roster-load-error"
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
          aria-label={team().title}
        >
          <header class="flex items-center gap-3">
            <div class="flex shrink-0 -space-x-2" aria-hidden="true">
              <For each={team().agents}>
                {(agent) => (
                  <span class="inline-flex rounded-full bg-card ring-2 ring-card">
                    <AgentAvatar agent={faceFor(agent)} size={28} />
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
            <For each={team().agents}>
              {(agent) => {
                const entry = () => serverEntries().get(agent.id)
                const status = () => statusOf(agent)
                return (
                  <li
                    class="flex gap-3 py-3"
                    data-testid="agent-roster-entry"
                    data-entry-status={pending[agent.id] ? "adding" : status()}
                  >
                    <AgentAvatar agent={faceFor(agent)} size={40} />
                    <div class="min-w-0 flex-1">
                      <p class="text-sm font-semibold leading-5">
                        {agent.name}
                      </p>
                      <p class="text-sm leading-5 text-muted-foreground">
                        {agent.role}
                      </p>
                      <p class="mt-1 text-xs leading-4 text-muted-foreground">
                        {agent.why}
                      </p>
                      <div class="mt-2 flex flex-wrap items-center gap-2">
                        <Switch>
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
                                  name: agent.name,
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
                              disabled={!loaded() || pending[agent.id]}
                              onClick={() => void addAgent(agent)}
                              aria-label={
                                failed[agent.id]
                                  ? t(msg("Try adding {{name}} again"), {
                                      name: agent.name,
                                    })
                                  : t(msg("Add {{name}}"), { name: agent.name })
                              }
                            >
                              <Switch
                                fallback={
                                  <>
                                    <Plus class="size-3.5" aria-hidden="true" />
                                    {t(msg("Add"))}
                                  </>
                                }
                              >
                                <Match when={pending[agent.id]}>
                                  <Loader2
                                    class="size-3.5 animate-spin"
                                    aria-hidden="true"
                                  />
                                  {t(msg("Adding"))}
                                </Match>
                                <Match when={failed[agent.id]}>
                                  <RotateCcw
                                    class="size-3.5"
                                    aria-hidden="true"
                                  />
                                  {t(msg("Retry"))}
                                </Match>
                              </Switch>
                            </Button>
                            <Show when={failed[agent.id]}>
                              <span
                                class="text-xs text-destructive"
                                role="status"
                              >
                                {failed[agent.id]}
                              </span>
                            </Show>
                          </Match>
                        </Switch>
                      </div>
                    </div>
                  </li>
                )
              }}
            </For>
          </ul>

          <footer class="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <Switch>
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
                  {addedCount() > 0
                    ? t(
                        msg(
                          "Your team is ready. Each agent says hello in its own chat."
                        )
                      )
                    : t(msg("Nothing left to add from this team."))}
                </p>
              </Match>
              <Match when={true}>
                <Button
                  size="sm"
                  class="h-11 sm:h-8"
                  disabled={!loaded() || creatingAll()}
                  onClick={() => void createAll()}
                >
                  <Show
                    when={creatingAll()}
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
                    disabled={!loaded() || dismissing() || creatingAll()}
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
