import { Moon, Sun } from "lucide-solid"
import { useAppearance } from "@/components/appearance-provider"
import { brandPaletteFor, type Theme } from "@/lib/appearance"
import { keyboardShortcut, shortcutDisplayParts } from "@/lib/keyboardShortcuts"
import { usePinnedFolders } from "./usePinnedFolders"
import { useV2FilesDirectory } from "./V2FilesDirectory"
import { V2_FILE_CATEGORIES } from "./v2FilesState"
import { Key } from "@solid-primitives/keyed"
import { createMemo, For, Show, Suspense } from "solid-js"
import type { Session } from "@/api/sessions"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { V2AppMark, V2Icon, V2Wordmark } from "./V2Brand"
import { V2DestinationButton } from "./V2MobileNavigation"
import { V2ThreadTitle } from "./V2ThreadTitle"
import V2ThreadRowMenu from "./V2ThreadRowMenu"
import V2TemporaryChatsSidebar from "./V2TemporaryChatsSidebar"
import { useV2ProfileIdentity } from "./V2ProfileMenu"
import { useV2ShellNavigation } from "./V2ShellNavigationContext"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { useV2ChatsSidebarPrefs } from "@/hooks/useV2ChatsSidebarPrefs"
import { groupStudioChatsByRecency, sortStudioChats } from "./v2StudioChatOrder"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { disambiguateConnectorTitles } from "@/lib/connectorThreadTitles"
import { V2_PRIMARY_DESTINATIONS } from "@/lib/v2Shell"
import { msg, T, useT } from "@/i18n"

/** One persistent hierarchy, backed by the same paginated sessions as chat. */
export default function V2StudioSidebar(props: {
  collapsed?: boolean
  mobile?: boolean
  onToggle?: () => void
  onNavigate?: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const navigation = useV2ShellNavigation()
  const settingsActive = () => mainSurface() === "settings"
  const showChatHistory = () =>
    ["chat", "new-chat", "temporary", "archived"].includes(mainSurface())
  const navigate = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  return (
    <div
      class="v2-studio-sidebar"
      classList={{
        "is-collapsed": !!props.collapsed,
        "is-mobile": !!props.mobile,
      }}
    >
      <header class="v2-studio-brand-row">
        <button
          class="v2-studio-brand"
          type="button"
          aria-label={t(msg("Ditto home"))}
          onClick={() => navigate(surfaces.openChatDirectory)}
        >
          <V2Wordmark label="Ditto" />
          <V2AppMark size={28} />
        </button>
        <button
          type="button"
          class="v2-studio-icon-button v2-studio-sidebar-toggle"
          aria-label={
            props.mobile
              ? t(msg("Close app menu"))
              : props.collapsed
                ? t(msg("Expand sidebar"))
                : t(msg("Collapse sidebar"))
          }
          aria-expanded={props.mobile ? undefined : !props.collapsed}
          onClick={props.onToggle}
        >
          <V2Icon name={props.mobile ? "close" : "sidebar"} />
        </button>
      </header>
      <button
        type="button"
        class="v2-studio-create"
        title={t(msg("New chat"))}
        onClick={() => navigate(() => surfaces.openNewChat())}
      >
        <V2Icon name="chat-plus" />
        <span>
          <T>New chat</T>
        </span>
        <kbd class="v2-studio-shortcut" aria-hidden="true">
          {shortcutDisplayParts(keyboardShortcut("new-chat")).join("")}
        </kbd>
      </button>
      <nav
        class="v2-studio-primary-nav"
        aria-label={t(msg("Primary navigation"))}
      >
        <button
          type="button"
          class="v2-studio-nav-search"
          title={t(msg("Search Ditto"))}
          onClick={navigation.openQuickSearch}
        >
          <V2Icon name="search" />
          <span>
            <T>Search</T>
          </span>
          <kbd class="v2-studio-shortcut" aria-hidden="true">
            {shortcutDisplayParts(keyboardShortcut("quick-search")).join("")}
          </kbd>
        </button>
        <For each={V2_PRIMARY_DESTINATIONS}>
          {(destination) => (
            <V2DestinationButton
              destination={destination.id}
              suppressSelection={settingsActive()}
              onNavigate={props.onNavigate}
            />
          )}
        </For>
      </nav>
      <div
        id={props.mobile ? undefined : "v2-desktop-context-pane"}
        class="v2-studio-sidebar-scroll"
        inert={props.collapsed}
        aria-hidden={props.collapsed ? "true" : undefined}
      >
        <V2PinnedFolders onNavigate={props.onNavigate} />
        <div hidden={!showChatHistory()}>
          <Suspense
            fallback={
              <p class="v2-studio-sidebar-status" role="status">
                <T>Loading chats…</T>
              </p>
            }
          >
            <Show
              when={mainSurface() === "temporary"}
              fallback={<V2StudioRecentChats onNavigate={props.onNavigate} />}
            >
              <button
                type="button"
                class="v2-studio-return-chats"
                onClick={() => navigate(surfaces.openChatDirectory)}
              >
                <V2Icon name="back" size={16} />
                <T>Back to chats</T>
              </button>
              <V2TemporaryChatsSidebar onNavigate={props.onNavigate} />
            </Show>
          </Suspense>
        </div>
      </div>
      <footer class="v2-studio-sidebar-footer">
        <V2QuickTheme />
        <button
          type="button"
          class="v2-studio-footer-settings"
          aria-label={
            settingsActive() ? t(msg("Back from settings")) : t(msg("Settings"))
          }
          title={settingsActive() ? t(msg("Back")) : t(msg("Settings"))}
          onClick={() =>
            navigate(() =>
              settingsActive()
                ? surfaces.returnFromSettings()
                : surfaces.openSettings()
            )
          }
        >
          <V2Icon name={settingsActive() ? "back" : "sliders"} />
          <span>
            <Show when={settingsActive()} fallback={<T>Settings</T>}>
              <T>Back</T>
            </Show>
          </span>
        </button>
        <Suspense
          fallback={
            <div class="v2-studio-account-placeholder" aria-hidden="true" />
          }
        >
          <V2StudioAccount onNavigate={props.onNavigate} />
        </Suspense>
      </footer>
    </div>
  )
}

function V2StudioAccount(props: { onNavigate?: () => void }) {
  const identity = useV2ProfileIdentity()
  const surfaces = useSurfaceCoordinator()
  return (
    <button
      type="button"
      class="v2-studio-account"
      aria-label={`Open ${identity.name()} account settings`}
      title={identity.name()}
      onClick={() => {
        surfaces.openSettings("general")
        props.onNavigate?.()
      }}
    >
      <span class="v2-studio-avatar" aria-hidden="true">
        {identity.initials()}
      </span>
      <span class="v2-studio-account-copy">
        <strong>{identity.name()}</strong>
        <small>{identity.detail()}</small>
      </span>
      <V2Icon name="down" />
    </button>
  )
}

function V2StudioRecentChats(props: { onNavigate?: () => void }) {
  const threads = useThreads()
  const { isThreadStreaming } = useThreadStreaming()
  const surfaces = useSurfaceCoordinator()
  const t = useT()
  const preferences = useV2ChatsSidebarPrefs()
  const sort = () =>
    preferences.sort() === "priority" ? "priority" : "updated"
  const rows = createMemo(() =>
    sortStudioChats(
      [
        ...threads.sessions(),
        ...(sort() === "priority" ? threads.unreadSessions() : []),
      ],
      {
        sort: "updated",
        activityAt: threads.threadActivityAt,
        isUnread: threads.isThreadUnread,
      }
    )
  )
  const pinned = createMemo(() => rows().filter((session) => session.pinned))
  const recent = createMemo(() =>
    sortStudioChats(
      rows().filter((session) => !session.pinned),
      {
        sort: sort(),
        activityAt: threads.threadActivityAt,
        isUnread: threads.isThreadUnread,
      }
    )
  )
  // Headings share one keyed list: becoming read or crossing a date boundary
  // must not recreate a conversation's button and discard keyboard focus.
  const headings = createMemo(() => {
    const labels = {
      today: t(msg("Today")),
      yesterday: t(msg("Yesterday")),
      "previous-7-days": t(msg("Previous 7 days")),
      older: t(msg("Older")),
    }
    const byId = new Map<string, string>()
    const unread =
      sort() === "priority" ? recent().filter(threads.isThreadUnread) : []
    if (unread.length) byId.set(unread[0].id, t(msg("Unread")))
    const datedRows =
      sort() === "priority"
        ? recent().filter((session) => !threads.isThreadUnread(session))
        : recent()
    for (const group of groupStudioChatsByRecency(datedRows, {
      activityAt: threads.threadActivityAt,
    })) {
      if (group.sessions.length)
        byId.set(group.sessions[0].id, labels[group.id])
    }
    return byId
  })
  const connectorLabels = createMemo(() =>
    disambiguateConnectorTitles(
      rows().filter((session) => session.type === "external")
    )
  )
  const title = (session: Session) =>
    connectorLabels().get(session.id) ||
    session.title?.trim() ||
    "Untitled chat"
  const open = (session: Session) => {
    surfaces.openThread(session.id)
    props.onNavigate?.()
  }
  const ChatOptions = () => (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        class="v2-studio-icon-button"
        aria-label="Chat navigation options"
      >
        <V2Icon name="more" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="v2-floating-menu v2-portal-scope">
        <DropdownMenuRadioGroup
          value={sort()}
          aria-label={t(msg("Sort chats"))}
          onChange={(value) =>
            preferences.setSort(value === "priority" ? "priority" : "updated")
          }
        >
          <DropdownMenuRadioItem value="updated">
            <T>Latest activity</T>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="priority">
            <T>Unread first</T>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            surfaces.openChatDirectory()
            props.onNavigate?.()
          }}
        >
          All chats
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            surfaces.openArchive()
            props.onNavigate?.()
          }}
        >
          Archive
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            surfaces.openTemporaryChats()
            props.onNavigate?.()
          }}
        >
          Temporary chat
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const Group = (group: {
    label: string
    rows: Session[]
    pinned?: boolean
    options?: boolean
    headings?: Map<string, string>
  }) => {
    let section: HTMLElement | undefined
    const keyedRows = createMemo(() => {
      const next = group.rows
      const focused = document.activeElement
      // Keyed rows retain identity, but Chromium blurs a focused node when
      // reconciliation moves it. Restore only that lost focus, without
      // scrolling or overriding focus deliberately moved to another control.
      if (focused instanceof HTMLElement && section?.contains(focused)) {
        queueMicrotask(() => {
          if (focused.isConnected && document.activeElement === document.body) {
            focused.focus({ preventScroll: true })
          }
        })
      }
      return next
    })
    return (
      <Show when={keyedRows().length > 0}>
        <section
          ref={(element) => {
            section = element
          }}
          class="v2-studio-chat-group"
          aria-label={group.label}
        >
          <div class="v2-studio-group-label">
            <span>{group.label}</span>
            <span class="v2-studio-group-actions">
              <Show when={group.pinned}>
                <V2Icon name="pin" size={12} />
              </Show>
              <Show when={group.options}>
                <ChatOptions />
              </Show>
            </span>
          </div>
          <Key each={keyedRows()} by="id">
            {(session) => (
              <>
                <Show when={group.headings?.get(session().id)}>
                  {(label) => <h3 class="v2-studio-chat-date">{label()}</h3>}
                </Show>
                <div
                  class="v2-studio-recent-row"
                  classList={{
                    "is-selected":
                      mainSurface() === "chat" &&
                      (threads.activeThreadId() ?? "main") === session().id,
                  }}
                >
                  <button
                    type="button"
                    class="v2-studio-recent"
                    data-chat-thread-id={session().id}
                    title={title(session())}
                    aria-label={`${title(session())}${session().metadata?.provider ? ` on ${session().metadata?.provider}` : ""}${threads.isThreadUnread(session()) ? ", unread" : ""}`}
                    aria-current={
                      mainSurface() === "chat" &&
                      (threads.activeThreadId() ?? "main") === session().id
                        ? "page"
                        : undefined
                    }
                    onClick={() => open(session())}
                  >
                    <Show
                      when={session().metadata?.provider}
                      fallback={<V2Icon name="chat" size={15} />}
                    >
                      <ConnectorLogo
                        provider={session().metadata?.provider}
                        logoKey={session().metadata?.logoKey}
                        size={17}
                      />
                    </Show>
                    <span>
                      <V2ThreadTitle
                        threadId={session().id}
                        title={title(session())}
                        streaming={isThreadStreaming(session().id)}
                      />
                    </span>
                    <Show when={threads.isThreadUnread(session())}>
                      <i class="v2-studio-unread">
                        <span class="sr-only">Unread</span>
                      </i>
                    </Show>
                  </button>
                  <V2ThreadRowMenu session={session()} />
                </div>
              </>
            )}
          </Key>
        </section>
      </Show>
    )
  }
  return (
    <>
      <Show when={!rows().length}>
        <div class="v2-studio-chats-tools">
          <ChatOptions />
        </div>
        <p class="v2-studio-sidebar-status" role="status">
          {threads.isPending()
            ? "Loading chats…"
            : threads.isError()
              ? "Couldn’t load chats."
              : "Your conversations will appear here."}
        </p>
        <Show when={threads.isError()}>
          <button
            type="button"
            class="v2-studio-sidebar-retry"
            onClick={() => void threads.refetchThreads()}
          >
            Try again
          </button>
        </Show>
      </Show>
      <Group label="Pinned" rows={pinned()} pinned options />
      <Show when={threads.hasPinnedNextPage()}>
        <InfiniteListSentinel
          hasMore={threads.hasPinnedNextPage}
          isFetching={threads.isFetchingPinnedNextPage}
          fetchNext={() => void threads.fetchNextPinnedPage()}
          label="pinned chats"
          quiet
        />
      </Show>
      <Group
        label={
          sort() === "priority"
            ? t(msg("Unread first"))
            : t(msg("Latest activity"))
        }
        rows={recent()}
        headings={headings()}
        options={!pinned().length}
      />
      <Show when={sort() === "priority"}>
        <InfiniteListSentinel
          hasMore={threads.hasUnreadNextPage}
          isFetching={threads.isFetchingUnread}
          isError={threads.isUnreadError}
          fetchNext={() =>
            void (threads.isUnreadError()
              ? threads.refetchUnreadThreads()
              : threads.fetchNextUnreadPage())
          }
          label="unread chats"
          quiet={!threads.isUnreadError()}
        />
      </Show>
      <InfiniteListSentinel
        hasMore={threads.hasNextPage}
        isFetching={threads.isFetchingNextPage}
        isError={threads.isError}
        fetchNext={() => void threads.fetchNextPage()}
        label="chats"
        quiet
      />
    </>
  )
}

function V2QuickTheme() {
  const appearance = useAppearance()
  const dark = () => appearance.effectiveTheme() === "dark"
  return (
    <button
      class="v2-studio-theme-toggle"
      type="button"
      aria-label={dark() ? "Switch to light theme" : "Switch to dark theme"}
      onClick={() =>
        appearance.setAppearance({
          theme:
            `${brandPaletteFor(appearance.appearance().theme)}-${dark() ? "light" : "dark"}` as Theme,
        })
      }
    >
      <Show when={dark()} fallback={<Moon size={17} />}>
        <Sun size={17} />
      </Show>
      <span>{dark() ? "Light mode" : "Dark mode"}</span>
    </button>
  )
}
function V2PinnedFolders(props: { onNavigate?: () => void }) {
  const folders = usePinnedFolders()
  const directory = useV2FilesDirectory()
  const surfaces = useSurfaceCoordinator()
  return (
    <Show when={folders.items().length}>
      <section class="v2-studio-pinned-folders" aria-label="Pinned folders">
        <h2>Pinned folders</h2>
        <For each={folders.items()}>
          {(id) => (
            <div>
              <button
                type="button"
                onClick={() => {
                  directory.selectCategory(id)
                  surfaces.openFiles({
                    navigation: "browse",
                    workspaceId: null,
                  })
                  props.onNavigate?.()
                }}
              >
                <V2Icon name="folder" size={17} />
                <span>
                  {
                    V2_FILE_CATEGORIES.find((category) => category.id === id)
                      ?.label
                  }
                </span>
              </button>
              <button
                class="v2-studio-unpin-folder"
                type="button"
                aria-label={`Unpin ${id} folder`}
                onClick={() => folders.toggle(id)}
              >
                <V2Icon name="close" size={13} />
              </button>
            </div>
          )}
        </For>
      </section>
    </Show>
  )
}
