import { Key } from "@solid-primitives/keyed"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  on,
  onMount,
  Show,
} from "solid-js"
import type { Session } from "@/api/sessions"
import { normalizeChatSidebarProvider } from "@/lib/chatSidebarProviders"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { useAppScopedThreads } from "@/hooks/useAppScopedThreads"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { msg, T, useT } from "@/i18n"
import { isDittoCodeSession } from "./dittoCodeFilter"
import { V2Icon } from "./V2Brand"
import type { V2ChatContact, V2ChatContactConversation } from "./v2ChatContacts"
import V2ThreadRowMenu from "./V2ThreadRowMenu"
import { V2ThreadTitle } from "./V2ThreadTitle"
import "./V2AgentThreadsPanel.css"

export interface V2AgentThreadsPanelProps {
  contact: Accessor<V2ChatContact>
  onBack: () => void
  onNavigate?: () => void
  onNewThread?: (contact: V2ChatContact) => void
  /** Match the root sidebar's ordering for connected-app chats. */
  sortSessions?: (sessions: Session[]) => Session[]
  onMoveToSection?: (session: Session) => void
}

/** A full agent or connected-app directory inside the sidebar. */
export default function V2AgentThreadsPanel(props: V2AgentThreadsPanelProps) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const { isThreadStreaming } = useThreadStreaming()
  const [search, setSearch] = createSignal("")
  const isApp = () => props.contact().kind === "app"
  const provider = () =>
    isApp() ? normalizeChatSidebarProvider(props.contact().provider) : ""
  // Directory refreshes replace contact objects. Only an actual identity
  // change resets the local search, not a new object for the same agent.
  const contactId = createMemo(() =>
    JSON.stringify([props.contact().kind, props.contact().id, provider()])
  )
  const searchId = createUniqueId()
  const headingId = createUniqueId()
  let backButton: HTMLButtonElement | undefined
  // Enter the new navigation layer once. Refreshes and row selection must not
  // take focus back from the search field or the conversation composer.
  onMount(() => backButton?.focus({ preventScroll: true }))
  createEffect(on(contactId, () => setSearch("")))

  const lane = useAppScopedThreads({
    provider,
    agentId: () => (isApp() ? "" : (props.contact().agentId ?? "")),
    search,
    enabled: () => (isApp() ? !!provider() : !!props.contact().agentId),
  })
  const mainId = () =>
    props.contact().mainThreadId || props.contact().agentId || "main"
  const isMain = (id: string | null): boolean =>
    !isApp() &&
    (id === mainId() || (id === null && props.contact().kind === "ditto"))
  const visible = (session: Session): boolean =>
    session.status !== "archived" &&
    session.status !== "deleted" &&
    !isDittoCodeSession(session)
  const conversation = (session: Session): V2ChatContactConversation => ({
    id: session.id,
    title: session.title || t(msg("Untitled chat")),
    status: session.status,
    updatedAt: session.lastActivityAt || session.updatedAt,
    session,
  })
  const mainChat = createMemo((): V2ChatContactConversation => {
    const session = lane.sessions().find((row) => isMain(row.id))
    const known = props.contact().conversations.find((row) => isMain(row.id))
    return {
      ...(session ? conversation(session) : known),
      id: props.contact().kind === "ditto" ? null : mainId(),
      title: t(msg("Main chat")),
      status: session?.status || known?.status || "active",
      updatedAt: session?.lastActivityAt || known?.updatedAt || "",
    }
  })
  const subthreads = createMemo((): V2ChatContactConversation[] => {
    const loaded = lane.sessions()
    // Existing directory rows are only a pending/error fallback. A settled
    // empty response is authoritative; it must not resurrect removed chats.
    const rows =
      !loaded.length && !search().trim() && (lane.isPending() || lane.isError())
        ? props
            .contact()
            .conversations.filter((row) =>
              isApp()
                ? !!row.session &&
                  row.id !== null &&
                  visible(row.session) &&
                  normalizeChatSidebarProvider(
                    row.session.metadata?.provider
                  ) === provider()
                : !row.session || visible(row.session)
            )
        : loaded.filter(visible).map(conversation)
    const unique = [
      ...new Map(rows.map((row) => [row.id, row])).values(),
    ].filter(
      (row) =>
        !isMain(row.id) &&
        row.status !== "archived" &&
        row.status !== "deleted" &&
        (!isApp() || (row.id !== null && !!row.session))
    )
    if (isApp() && props.sortSessions) {
      const byId = new Map(unique.map((row) => [row.id, row]))
      return props
        .sortSessions(unique.map((row) => row.session!))
        .map((session) => byId.get(session.id)!)
    }
    return unique.sort(
      (left, right) =>
        (Date.parse(right.updatedAt) || 0) -
          (Date.parse(left.updatedAt) || 0) ||
        (left.id || "").localeCompare(right.id || "")
    )
  })
  const open = (row: V2ChatContactConversation): void => {
    if (row.session) threads.registerThreadMetadata(row.session)
    if (row.id === null) surfaces.openMainAgent()
    else surfaces.openThread(row.id)
    props.onNavigate?.()
  }
  const Row = (rowProps: { row: Accessor<V2ChatContactConversation> }) => {
    const selected = () => {
      if (mainSurface() !== "chat") return false
      const activeId = threads.activeThreadId()
      // A null active id is the active Space's Main alias, including when the
      // server gave that Main a canonical main:<graph> id.
      return rowProps.row().id === null
        ? activeId === null || activeId === mainId()
        : activeId === rowProps.row().id
    }
    const unread = () => {
      const session = rowProps.row().session
      return !!session && threads.isThreadUnread(session)
    }
    return (
      <div
        class="v2-studio-recent-row"
        classList={{ "is-selected": selected() }}
      >
        <button
          type="button"
          class="v2-studio-recent"
          data-chat-thread-id={rowProps.row().id ?? mainId()}
          title={rowProps.row().title}
          aria-label={`${rowProps.row().title}${unread() ? `, ${t(msg("Unread"))}` : ""}`}
          aria-current={selected() ? "page" : undefined}
          onClick={() => open(rowProps.row())}
        >
          <V2Icon name="chat" size={16} />
          <span>
            <V2ThreadTitle
              threadId={rowProps.row().id ?? mainId()}
              title={rowProps.row().title}
              streaming={isThreadStreaming(rowProps.row().id ?? mainId())}
            />
          </span>
          <Show when={unread()}>
            <i class="v2-studio-unread" aria-hidden="true" />
          </Show>
        </button>
        <Show when={rowProps.row().session}>
          {(session) => (
            <>
              <Show when={props.onMoveToSection}>
                <button
                  type="button"
                  class="v2-chat-section-move"
                  title={t(msg("Move to section"))}
                  aria-label={t(msg("Move {{title}} to section"), {
                    title: rowProps.row().title,
                  })}
                  onClick={() => props.onMoveToSection?.(session())}
                >
                  <V2Icon name="folder" size={16} />
                </button>
              </Show>
              <V2ThreadRowMenu
                session={session()}
                onNavigate={props.onNavigate}
                extraItems={
                  <Show when={props.onMoveToSection}>
                    <DropdownMenuItem
                      onSelect={() => props.onMoveToSection?.(session())}
                    >
                      <V2Icon name="folder" size={16} />
                      <T>Move to section…</T>
                    </DropdownMenuItem>
                  </Show>
                }
              />
            </>
          )}
        </Show>
      </div>
    )
  }

  return (
    <section
      class="v2-agent-threads-panel"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.isComposing ||
          !(event.target instanceof Node) ||
          !event.currentTarget.contains(event.target)
        )
          return
        // A portaled menu owns its own Escape. Only an unhandled key from
        // inside this panel returns to the root list, never a global shortcut.
        event.preventDefault()
        event.stopPropagation()
        props.onBack()
      }}
    >
      <button
        ref={(element) => {
          backButton = element
        }}
        type="button"
        class="v2-agent-threads-back"
        onClick={props.onBack}
      >
        <V2Icon name="back" size={16} />
        <T>Back to chats</T>
      </button>
      <h3 id={headingId} title={props.contact().name}>
        {props.contact().name}
      </h3>
      <Show when={!isApp() && props.onNewThread}>
        <button
          type="button"
          class="v2-studio-create v2-agent-threads-create"
          onClick={() => props.onNewThread?.(props.contact())}
        >
          <V2Icon name="chat-plus" />
          <T>New thread</T>
        </button>
      </Show>
      <div class="v2-agent-threads-search">
        <V2Icon name="search" size={16} />
        <label class="sr-only" for={searchId}>
          {isApp()
            ? t(msg("Search {{name}} chats"), { name: props.contact().name })
            : t(msg("Search {{name}} threads"), { name: props.contact().name })}
        </label>
        <input
          id={searchId}
          type="search"
          value={search()}
          placeholder={
            isApp() ? t(msg("Search chats")) : t(msg("Search threads"))
          }
          onInput={(event) => setSearch(event.currentTarget.value)}
        />
      </div>
      <Show when={!isApp()}>
        <div class="v2-agent-threads-main">
          <Row row={mainChat} />
        </div>
      </Show>
      <div
        class="v2-agent-threads-list"
        aria-busy={lane.isPending() || lane.isSearchPending()}
      >
        <Key each={subthreads()} by="id">
          {(row) => <Row row={row} />}
        </Key>
        <Show
          when={
            (lane.isPending() || lane.isSearchPending()) && !subthreads().length
          }
        >
          <p class="v2-studio-sidebar-status" role="status">
            {isApp() ? t(msg("Loading chats…")) : t(msg("Loading threads…"))}
          </p>
        </Show>
        <Show when={lane.isError()}>
          <p class="v2-studio-sidebar-status" role="status">
            {isApp()
              ? t(msg("Couldn’t refresh chats."))
              : t(msg("Couldn’t refresh threads."))}
          </p>
          <button
            type="button"
            class="v2-studio-sidebar-retry"
            onClick={() => void lane.refetch()}
          >
            <T>Try again</T>
          </button>
        </Show>
        <Show
          when={
            !lane.isPending() &&
            !lane.isSearchPending() &&
            !lane.isError() &&
            !subthreads().length
          }
        >
          <p class="v2-studio-sidebar-status" role="status">
            {isApp()
              ? search().trim()
                ? t(msg("No chats match your search."))
                : t(msg("No chats yet."))
              : search().trim()
                ? t(msg("No threads match your search."))
                : t(msg("No other threads yet."))}
          </p>
        </Show>
        <InfiniteListSentinel
          hasMore={lane.hasNextPage}
          isFetching={lane.isFetching}
          isError={lane.isError}
          fetchNext={() => void lane.fetchNextPage()}
          label={isApp() ? t(msg("chats")) : t(msg("threads"))}
          quiet
        />
      </div>
    </section>
  )
}
