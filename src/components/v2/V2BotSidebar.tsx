import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { ChevronLeft, Star } from "lucide-solid"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { useAppScopedThreads } from "@/hooks/useAppScopedThreads"
import { useChatAgentDirectory } from "@/hooks/useChatAgentDirectory"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { msg, T, useAppLocale, useT } from "@/i18n"
import { formatChatTimeDistance } from "@/lib/chatTimeDistance"
import { normalizeChatSidebarProvider } from "@/lib/chatSidebarProviders"
import { isDittoCodeAgent, isDittoCodeSession } from "./dittoCodeFilter"
import V2AgentAvatar from "./V2AgentAvatar"
import { V2Icon } from "./V2Brand"
import V2AgentRowMenu from "./V2AgentRowMenu"
import V2RemoteSessions from "./V2RemoteSessions"
import V2ThreadRowMenu from "./V2ThreadRowMenu"
import { V2ThreadTitle } from "./V2ThreadTitle"
import "./V2BotSidebar.css"

/** Agent kinds that are bots a person talks to (connector agents are apps). */
const BOT_KINDS = new Set([
  "main",
  "chat",
  "mcp",
  "agent_account",
  "inference_endpoint",
])
const MESSAGING_APPS = new Set([
  "telegram",
  "whatsapp",
  "slack",
  "discord",
  "googlemessages",
  "groupme",
])

type Drill =
  | { kind: "agent"; agent: ChatAgent }
  | { kind: "app"; provider: string }

const APP_LABELS: Record<string, string> = {
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  slack: "Slack",
  discord: "Discord",
  googlemessages: "Google Messages",
  groupme: "GroupMe",
}

const agentDescription = (agent: ChatAgent): string => {
  const value = agent.metadata.description
  return typeof value === "string" ? value.trim() : ""
}

/**
 * The chats sidebar, bots first.
 *
 * The person's bots come from the agent directory, a bounded server-paged
 * list ordered by pinned and latest activity. Threads are never loaded here:
 * a bot opens its main chat, and its other threads load only when the person
 * drills into it. That is what retires the "Load older more Ditto agents"
 * loop, which paged through every recent thread just to discover agents.
 */
export default function V2BotSidebar(props: { onNavigate?: () => void }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const modal = useModal()
  const { isThreadStreaming } = useThreadStreaming()
  const directory = useChatAgentDirectory(
    () => true,
    () => ""
  )
  const [drill, setDrill] = createSignal<Drill | null>(null)

  const bots = createMemo(() =>
    directory
      .agents()
      .filter(
        (agent) =>
          BOT_KINDS.has(agent.kind) &&
          agent.status !== "archived" &&
          !isDittoCodeAgent(agent, new Set())
      )
  )
  const primary = createMemo(() => bots().find((bot) => bot.kind === "main"))
  const others = createMemo(() => bots().filter((bot) => bot.kind !== "main"))
  const apps = createMemo(() =>
    (threads.sidebarCounts?.()?.providers ?? [])
      .map((row) => ({
        ...row,
        provider: normalizeChatSidebarProvider(row.provider),
      }))
      .filter((row) => MESSAGING_APPS.has(row.provider) && row.total > 0)
  )

  const mainThreadOf = (agent: ChatAgent): string =>
    agent.kind === "main" ? "main" : agent.mainThreadId || agent.id
  const isActive = (agent: ChatAgent): boolean => {
    const active = threads.activeThreadId()
    return agent.kind === "main"
      ? active === null || active === "main" || active === agent.mainThreadId
      : active === mainThreadOf(agent)
  }

  const openBot = (agent: ChatAgent): void => {
    if (agent.kind === "main") surfaces.openMainAgent()
    else {
      threads.registerThreadMetadata(synthesizeAgentMainThread(agent), [agent])
      surfaces.openThread(mainThreadOf(agent))
    }
    props.onNavigate?.()
  }

  const newBot = (): void => {
    threads.setEditingSession(null)
    modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
    props.onNavigate?.()
  }

  const subtitle = (agent: ChatAgent): string =>
    agentDescription(agent) ||
    (agent.threadCount > 1
      ? t(msg("{{count}} chats"), { count: agent.threadCount })
      : "")

  return (
    <div class="v2-bot-sidebar">
      <Switch>
        <Match when={drill()}>
          {(current) => (
            <V2BotThreads
              drill={current()}
              onBack={() => setDrill(null)}
              onNavigate={props.onNavigate}
              isStreaming={isThreadStreaming}
            />
          )}
        </Match>
        <Match when={true}>
          <Show when={primary()}>
            {(main) => (
              <div class="v2-bot-primary">
                <button
                  type="button"
                  class="v2-bot-primary__card"
                  aria-current={isActive(main()) ? "page" : undefined}
                  onClick={() => openBot(main())}
                >
                  <span class="v2-bot-primary__avatar">
                    <V2AgentAvatar agent={main()} size={64} />
                    <span class="v2-bot-primary__badge" aria-hidden="true">
                      <Star size={10} />
                    </span>
                  </span>
                  <span class="v2-bot-primary__name">
                    {main().name || t(msg("Ditto"))}
                  </span>
                </button>
                <button
                  type="button"
                  class="v2-bot-primary__threads"
                  aria-label={t(msg("{{name}} chats"), {
                    name: main().name || t(msg("Ditto")),
                  })}
                  onClick={() => setDrill({ kind: "agent", agent: main() })}
                >
                  <V2Icon name="forward" size={16} />
                </button>
              </div>
            )}
          </Show>
          <Show
            when={!directory.isPending() || bots().length}
            fallback={<V2BotSkeleton />}
          >
            <Show when={directory.isError() && !bots().length}>
              <p class="v2-bot-status" role="status">
                <T>Couldn’t load your bots.</T>{" "}
                <button type="button" onClick={() => void directory.refetch()}>
                  <T>Try again</T>
                </button>
              </p>
            </Show>
            <ul class="v2-bot-list" aria-label={t(msg("Bots"))}>
              <For each={others()} keyed={(agent) => agent.id}>
                {(agent) => (
                  <li class="v2-bot-row">
                    <button
                      type="button"
                      class="v2-bot-row__open"
                      aria-current={isActive(agent()) ? "page" : undefined}
                      onClick={() => openBot(agent())}
                    >
                      <V2AgentAvatar agent={agent()} size={36} />
                      <span class="v2-bot-row__copy">
                        <span class="v2-bot-row__name">{agent().name}</span>{" "}
                        <Show when={subtitle(agent())}>
                          <span class="v2-bot-row__subtitle">
                            {subtitle(agent())}
                          </span>
                        </Show>
                      </span>
                      <Show when={isThreadStreaming(mainThreadOf(agent()))}>
                        <span
                          class="v2-bot-row__live"
                          aria-label={t(msg("Replying"))}
                        />
                      </Show>
                    </button>
                    {/* Always offered (shown on hover): a bot with only its
                        main chat still needs a way to start another. */}
                    <Show when={agent().id}>
                      <button
                        type="button"
                        class="v2-bot-row__threads"
                        aria-label={t(msg("{{name}} chats"), {
                          name: agent().name,
                        })}
                        onClick={() =>
                          setDrill({ kind: "agent", agent: agent() })
                        }
                      >
                        <V2Icon name="forward" size={16} />
                      </button>
                    </Show>
                  </li>
                )}
              </For>
              <li class="v2-bot-row">
                <button
                  type="button"
                  class="v2-bot-row__open v2-bot-new"
                  onClick={newBot}
                >
                  <span class="v2-bot-new__icon" aria-hidden="true">
                    <V2Icon name="plus" size={18} />
                  </span>
                  <span class="v2-bot-row__name">
                    <T>New bot</T>
                  </span>
                </button>
              </li>
            </ul>
            <InfiniteListSentinel
              hasMore={directory.hasNextPage}
              isFetching={directory.isFetching}
              isError={directory.isError}
              fetchNext={() => void directory.fetchNextPage()}
              label={t(msg("bots"))}
              quiet
            />
          </Show>
          <Show when={apps().length}>
            <h3 class="v2-bot-heading">
              <T>Apps</T>
            </h3>
            <ul class="v2-bot-list" aria-label={t(msg("Messaging apps"))}>
              <For each={apps()} keyed={(app) => app.provider}>
                {(app) => (
                  <li class="v2-bot-row">
                    <button
                      type="button"
                      class="v2-bot-row__open"
                      onClick={() =>
                        setDrill({ kind: "app", provider: app().provider })
                      }
                    >
                      <span class="v2-bot-row__logo">
                        <ConnectorLogo provider={app().provider} size={20} />
                      </span>
                      <span class="v2-bot-row__copy">
                        <span class="v2-bot-row__name">
                          {APP_LABELS[app().provider] ?? app().provider}
                        </span>
                        <span class="v2-bot-row__subtitle">
                          {t(msg("{{count}} chats"), { count: app().total })}
                        </span>
                      </span>
                      <Show when={(app().unread ?? 0) > 0}>
                        <span
                          class="v2-bot-row__unread"
                          aria-label={t(msg("Unread"))}
                        />
                      </Show>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Match>
      </Switch>
    </div>
  )
}

function V2BotSkeleton() {
  return (
    <div class="v2-bot-skeleton" aria-hidden="true">
      <For each={[0, 1, 2, 3]}>
        {() => (
          <div class="v2-bot-skeleton__row">
            <span class="v2-bot-skeleton__avatar" />
            <span class="v2-bot-skeleton__line" />
          </div>
        )}
      </For>
    </div>
  )
}

/**
 * One bot's (or messaging app's) threads, loaded from the server only when
 * the person drills in. Adapted from Alan Gothard's V2AgentThreadsPanel
 * (ditto-app#3519).
 */
function V2BotThreads(props: {
  drill: Drill
  onBack: () => void
  onNavigate?: () => void
  isStreaming: (threadId: string) => boolean
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const [search, setSearch] = createSignal("")
  const agent = () =>
    props.drill.kind === "agent" ? props.drill.agent : undefined
  const provider = () =>
    props.drill.kind === "app" ? props.drill.provider : ""
  const lane = useAppScopedThreads({
    provider,
    agentId: () => (agent()?.kind === "main" ? "main" : (agent()?.id ?? "")),
    search,
    enabled: () => !!provider() || !!agent(),
  })
  // A coding client's bot lists its live remote sessions first: they exist
  // outside the paged thread lanes until their first turn is saved.
  const harness = () => {
    const value = agent()?.metadata.mcpHarness
    return value && typeof value === "object" && "id" in value
      ? String((value as { id: unknown }).id)
      : ""
  }
  const title = () => {
    const current = agent()
    if (current) return current.name || t(msg("Ditto"))
    return APP_LABELS[provider()] ?? provider()
  }
  const rows = createMemo(() =>
    lane
      .sessions()
      .filter(
        (session) =>
          session.status !== "archived" &&
          session.status !== "deleted" &&
          !isDittoCodeSession(session)
      )
  )
  const open = (session: Session): void => {
    const current = agent()
    threads.registerThreadMetadata(session, current ? [current] : undefined)
    surfaces.openThread(session.id)
    props.onNavigate?.()
  }
  const newChat = (): void => {
    const current = agent()
    if (!current) return
    surfaces.openNewChat({ agentId: current.id, agentName: current.name })
    props.onNavigate?.()
  }
  let backButton: HTMLButtonElement | undefined
  const { locale } = useAppLocale()
  const isMainThread = (session: Session): boolean => {
    const current = agent()
    return (
      !!current &&
      (session.id === current.mainThreadId || session.id === current.id)
    )
  }
  const when = (session: Session): string => {
    const at = Date.parse(session.lastActivityAt || session.updatedAt)
    if (!Number.isFinite(at)) return ""
    return (
      formatChatTimeDistance(at, Date.now(), t, locale())?.label ??
      t(msg("Just now"))
    )
  }

  return (
    <section class="v2-bot-threads" aria-label={title()}>
      <header class="v2-bot-threads__head">
        <button
          ref={backButton}
          type="button"
          class="v2-bot-threads__back"
          aria-label={t(msg("Back to bots"))}
          onClick={props.onBack}
        >
          <ChevronLeft size={16} />
          <span>
            <T>All bots</T>
          </span>
        </button>
        <span class="v2-bot-threads__spacer" />
        <Show when={agent()}>
          {(current) => (
            <>
              <button
                type="button"
                class="v2-bot-threads__new"
                aria-label={t(msg("New chat with {{name}}"), { name: title() })}
                onClick={newChat}
              >
                <V2Icon name="edit" size={16} />
              </button>
              <V2AgentRowMenu
                agentId={current().kind === "main" ? "main" : current().id}
                agentName={title()}
                mainThreadId={current().mainThreadId || undefined}
                onNavigate={props.onNavigate}
              />
            </>
          )}
        </Show>
      </header>
      <div class="v2-bot-threads__identity">
        <Show
          when={agent()}
          fallback={
            <span class="v2-bot-row__logo">
              <ConnectorLogo provider={provider()} size={18} />
            </span>
          }
        >
          {(current) => <V2AgentAvatar agent={current()} size={32} />}
        </Show>
        <h3>{title()}</h3>
      </div>
      <input
        class="v2-bot-threads__search"
        type="search"
        value={search()}
        placeholder={t(msg("Search chats"))}
        aria-label={t(msg("Search {{name}} chats"), { name: title() })}
        onInput={(event) => setSearch(event.currentTarget.value)}
      />
      <Show when={harness()}>
        <V2RemoteSessions
          harness={harness()}
          compact
          onNavigate={props.onNavigate}
        />
      </Show>
      <Show
        when={!lane.isPending() || rows().length}
        fallback={<V2BotSkeleton />}
      >
        <Show when={!rows().length && !lane.isError()}>
          <p class="v2-bot-status">
            {search().trim() ? (
              <T>No chats match.</T>
            ) : (
              <T>No other chats yet.</T>
            )}
          </p>
        </Show>
        <ul class="v2-bot-list" aria-label={t(msg("Chats"))}>
          <For each={rows()} keyed={(session) => session.id}>
            {(session) => (
              <li class="v2-bot-thread">
                <button
                  type="button"
                  class="v2-bot-thread__open"
                  data-chat-thread-id={session().id}
                  aria-current={
                    threads.activeThreadId() === session().id
                      ? "page"
                      : undefined
                  }
                  onClick={() => open(session())}
                >
                  <V2ThreadTitle
                    threadId={session().id}
                    title={
                      isMainThread(session())
                        ? t(msg("Main chat"))
                        : session().title
                    }
                    streaming={props.isStreaming(session().id)}
                  />
                  <Show when={when(session())}>
                    <span class="v2-bot-thread__when">{when(session())}</span>
                  </Show>
                </button>
                <V2ThreadRowMenu
                  session={session()}
                  onNavigate={props.onNavigate}
                />
              </li>
            )}
          </For>
        </ul>
      </Show>
      <InfiniteListSentinel
        hasMore={lane.hasNextPage}
        isFetching={lane.isFetching}
        isError={lane.isError}
        fetchNext={() => void lane.fetchNextPage()}
        label={t(msg("chats"))}
        quiet
      />
    </section>
  )
}
