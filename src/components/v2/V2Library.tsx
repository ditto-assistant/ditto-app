import {
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import { GOOGLE_APP_ICONS } from "@/components/apps/GoogleIcons"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Switch as ToggleSwitch } from "@/components/ui/switch"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import V2AppTemplateDialog from "@/components/v2/V2AppTemplateDialog"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import {
  V2FileFilterMenu,
  V2FileLayoutToggle,
  V2FileLibraryToolbar,
  V2FileStarIcon,
} from "@/components/v2/V2FileDirectoryControls"
import V2FileDirectoryList from "@/components/v2/V2FileDirectoryList"
import V2FileRowMenu from "@/components/v2/V2FileRowMenu"
import {
  safeDriveURL,
  useV2FilesDirectory,
} from "@/components/v2/V2FilesDirectory"
import {
  formatV2LibraryActivity,
  V2_LIBRARY_TABS,
  V2_LIBRARY_TYPE_FILTERS,
  type V2LibraryEntry,
  v2LibraryTypeIcon,
} from "@/components/v2/v2LibraryModel"
import type { LibraryItem } from "@/api/library"
import { createV2ListMotion } from "@/components/v2/v2ListMotion"
import {
  V2_FILE_CATEGORIES,
  V2_FILE_SOURCE_FILTERS,
  type V2FileCategory,
} from "@/components/v2/v2FilesState"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import {
  requestAgentTasks,
  requestConnections,
  requestThread,
} from "@/hooks/useHomeScreen"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import { msg, useT } from "@/i18n"
import { safeBrowserURL } from "@/lib/artifactTypes"
import { copyTextToClipboard } from "@/lib/clipboard"

import "./V2Library.css"

const DriveLogo = GOOGLE_APP_ICONS.drive

/**
 * The Library: Ditto's own files and the Drive files the agent touched, in
 * one place. Modeled on ChatGPT desktop's Library — tabs, a list/grid toggle,
 * type and source filters, search, a New menu and per-source settings — and
 * mapped onto what Ditto can actually do today (it creates documents and
 * accepts uploads; it does not create spreadsheets, slides or empty folders).
 */
export default function V2Library(props: {
  onOpenMemories: () => void
  returnToTasks?: JSX.Element
}) {
  const t = useT()
  const directory = useV2FilesDirectory()
  const folderCategory = (): V2FileCategory | null => {
    const category = directory.category()
    return category === "docs" ||
      category === "projects" ||
      category === "audio"
      ? category
      : null
  }

  return (
    <section
      class="v2-library"
      aria-labelledby="v2-library-title"
      data-library-tab={directory.libraryTab()}
      data-library-layout={directory.layout()}
    >
      {props.returnToTasks}
      <header class="v2-library-header">
        <h1 id="v2-library-title">{t(msg("Library"))}</h1>
        <div class="v2-library-toolbar">
          <V2LibrarySearch />
          <V2LibraryNewMenu />
          <V2FileFilterMenu
            class="v2-library-icon-button"
            placement="bottom-end"
          />
          <V2FileLayoutToggle />
          <V2LibrarySettings />
        </div>
      </header>

      <V2LibraryTabs />
      <V2LibraryActiveFilters />

      <div
        class="v2-library-body"
        role="tabpanel"
        id="v2-library-panel"
        aria-labelledby={`v2-library-tab-${directory.libraryTab()}`}
      >
        <Switch fallback={<V2LibraryEntries />}>
          <Match when={directory.category() === "folders"}>
            <V2LibraryFolders onOpenMemories={props.onOpenMemories} />
          </Match>
          <Match when={folderCategory()}>
            {(category) => (
              <div class="v2-library-folder-view">
                <nav
                  class="v2-library-breadcrumb"
                  aria-label={t(msg("Folder path"))}
                >
                  <button
                    type="button"
                    onClick={() => directory.selectCategory("folders")}
                  >
                    {t(msg("Folders"))}
                  </button>
                  <V2Icon name="forward" />
                  <span aria-current="page">
                    {t(
                      V2_FILE_CATEGORIES.find((item) => item.id === category())
                        ?.label ?? msg("Files")
                    )}
                  </span>
                </nav>
                <div class="v2-library-folder-tools">
                  <V2FileLibraryToolbar />
                </div>
                <V2FileDirectoryList variant="main" />
              </div>
            )}
          </Match>
        </Switch>
      </div>
    </section>
  )
}

function V2LibrarySearch() {
  const t = useT()
  const directory = useV2FilesDirectory()
  return (
    <div class="v2-library-search">
      <V2Icon name="search" />
      <input
        type="search"
        aria-label={t(msg("Search library"))}
        placeholder={t(msg("Search library"))}
        value={directory.query()}
        onInput={(event) => directory.setQuery(event.currentTarget.value)}
      />
      <Show when={directory.query()}>
        <button
          type="button"
          aria-label={t(msg("Clear library search"))}
          onClick={() => directory.setQuery("")}
        >
          <V2Icon name="close" />
        </button>
      </Show>
    </div>
  )
}

function V2LibraryTabs() {
  const t = useT()
  const directory = useV2FilesDirectory()
  let listRef: HTMLDivElement | undefined
  const tabIds = V2_LIBRARY_TABS.map((tab) => tab.id)

  const select = (id: (typeof tabIds)[number]): void => {
    directory.selectCategory(id)
  }
  const handleKeyDown = (event: KeyboardEvent): void => {
    const current = tabIds.indexOf(directory.libraryTab())
    let next: number | null = null
    if (event.key === "ArrowRight") next = (current + 1) % tabIds.length
    else if (event.key === "ArrowLeft")
      next = (current - 1 + tabIds.length) % tabIds.length
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = tabIds.length - 1
    if (next === null) return
    event.preventDefault()
    select(tabIds[next])
    queueMicrotask(() =>
      listRef
        ?.querySelector<HTMLElement>(`[data-library-tab-id="${tabIds[next]}"]`)
        ?.focus()
    )
  }

  return (
    <div
      ref={(element) => {
        listRef = element
      }}
      class="v2-library-tabs"
      role="tablist"
      aria-label={t(msg("Library sections"))}
      onKeyDown={handleKeyDown}
    >
      <For each={V2_LIBRARY_TABS}>
        {(tab) => {
          const selected = () => directory.libraryTab() === tab.id
          return (
            <button
              type="button"
              role="tab"
              id={`v2-library-tab-${tab.id}`}
              data-library-tab-id={tab.id}
              aria-selected={selected()}
              aria-controls="v2-library-panel"
              tabIndex={selected() ? 0 : -1}
              classList={{ "is-selected": selected() }}
              onClick={() => select(tab.id)}
            >
              {t(tab.label)}
            </button>
          )
        }}
      </For>
    </div>
  )
}

/** Removable chips for whatever the Filters menu has narrowed. */
function V2LibraryActiveFilters() {
  const t = useT()
  const directory = useV2FilesDirectory()
  const typeChips = () =>
    V2_LIBRARY_TYPE_FILTERS.filter((type) =>
      directory.typeFilter().has(type.id)
    )
  const sourceLabel = () =>
    V2_FILE_SOURCE_FILTERS.find((item) => item.id === directory.sourceFilter())
      ?.label ?? ""
  const visible = () =>
    typeChips().length > 0 ||
    directory.sourceFilter() !== "all" ||
    directory.agentFilter() !== null
  return (
    <Show when={visible()}>
      <div class="v2-library-chips" aria-label={t(msg("Active filters"))}>
        <For each={typeChips()}>
          {(type) => (
            <button
              type="button"
              class="v2-library-chip"
              onClick={() => directory.toggleTypeFilter(type.id)}
              aria-label={t(msg("Remove filter {{name}}"), {
                name: t(type.label),
              })}
            >
              <span>{t(type.label)}</span>
              <V2Icon name="close" />
            </button>
          )}
        </For>
        <Show when={directory.sourceFilter() !== "all"}>
          <button
            type="button"
            class="v2-library-chip"
            onClick={() => directory.selectSourceFilter("all")}
            aria-label={t(msg("Remove filter {{name}}"), {
              name: t(sourceLabel()),
            })}
          >
            <span>{t(sourceLabel())}</span>
            <V2Icon name="close" />
          </button>
        </Show>
        <Show when={directory.agentFilter() !== null}>
          <button
            type="button"
            class="v2-library-chip"
            onClick={() => directory.selectAgentFilter(null)}
            aria-label={t(msg("Remove filter {{name}}"), {
              name: directory.agentFilterLabel(),
            })}
          >
            <span>{directory.agentFilterLabel()}</span>
            <V2Icon name="close" />
          </button>
        </Show>
        <button
          type="button"
          class="v2-library-chip-clear"
          onClick={directory.clearFilters}
        >
          {t(msg("Clear filters"))}
        </button>
      </div>
    </Show>
  )
}

function V2LibraryNewMenu() {
  const t = useT()
  const directory = useV2FilesDirectory()
  const [templatesOpen, setTemplatesOpen] = createSignal(false)
  return (
    <>
      <DropdownMenu placement="bottom-end">
        <DropdownMenuTrigger
          class="v2-library-new"
          aria-label={t(msg("New"))}
          disabled={directory.createPending()}
        >
          <V2Icon name="plus" />
          <span>{t(msg("New"))}</span>
          <V2Icon name="down" />
        </DropdownMenuTrigger>
        <DropdownMenuContent class="v2-library-menu v2-portal-scope">
          <DropdownMenuGroup>
            <DropdownMenuLabel class="v2-library-menu-label">
              {t(msg("Create new"))}
            </DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => void directory.createDocument()}>
              <span class="v2-library-menu-glyph is-document">
                <V2Icon name="file-doc" />
              </span>
              <span>{t(msg("Document"))}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setTemplatesOpen(true)}>
              <span class="v2-library-menu-glyph is-app">
                <V2Icon name="grid" />
              </span>
              <span>{t(msg("App from template"))}</span>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={directory.openUploadPicker}>
            <span class="v2-library-menu-glyph">
              <V2Icon name="paperclip" />
            </span>
            <span>{t(msg("Upload files"))}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => requestConnections("apps")}>
            <span class="v2-library-menu-glyph is-logo">
              <DriveLogo size={16} aria-hidden="true" />
            </span>
            <span>{t(msg("Connect an app"))}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Mounted only while open: the gallery's queries and its template
          list load when someone asks for them, not with every Library. */}
      <Show when={templatesOpen()}>
        <V2AppTemplateDialog open onOpenChange={setTemplatesOpen} />
      </Show>
    </>
  )
}

function V2LibrarySettings() {
  const t = useT()
  const directory = useV2FilesDirectory()
  const drive = () => directory.driveSource()
  return (
    <Popover gutter={8} placement="bottom-end">
      <PopoverTrigger
        class="v2-library-icon-button v2-library-settings-trigger"
        aria-label={t(msg("Library settings"))}
        title={t(msg("Library settings"))}
      >
        <V2Icon name="sliders" />
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent class="v2-library-settings v2-floating-menu v2-portal-scope">
          <Show
            when={directory.driveAvailable()}
            fallback={
              <p class="v2-library-settings-note">
                {t(
                  msg(
                    "Your Library shows the files you upload and the files Ditto makes for you."
                  )
                )}
              </p>
            }
          >
            <section aria-label={t(msg("Sources"))}>
              <h3>{t(msg("Sources"))}</h3>
              <Show when={drive()}>
                {(source) => (
                  <label class="v2-library-setting">
                    <span class="v2-library-setting-logo">
                      <DriveLogo size={18} aria-hidden="true" />
                    </span>
                    <span class="v2-library-setting-copy">
                      <strong>{t(msg("Google Drive"))}</strong>
                      <small>
                        {t(msg("Files Ditto opened in your chats"))}
                      </small>
                    </span>
                    <ToggleSwitch
                      checked={source().enabled}
                      aria-label={t(msg("Show Google Drive files"))}
                      onChange={(enabled) => directory.setDriveEnabled(enabled)}
                    />
                  </label>
                )}
              </Show>
            </section>
            <section aria-label={t(msg("View"))}>
              <label class="v2-library-setting">
                <span class="v2-library-setting-logo">
                  <V2Icon name="eye" />
                </span>
                <span class="v2-library-setting-copy">
                  <strong>{t(msg("Show hidden files"))}</strong>
                  <small>{t(msg("Files you hid from the Library"))}</small>
                </span>
                <ToggleSwitch
                  checked={directory.showHidden()}
                  aria-label={t(msg("Show hidden files"))}
                  onChange={(value) => directory.setShowHidden(value)}
                />
              </label>
            </section>
          </Show>
          <Show when={directory.storageStatus()}>
            {(status) => (
              <p class="v2-library-settings-note">
                <V2Icon name="lock" />
                <span>{status()}</span>
              </p>
            )}
          </Show>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

/** The Folders tab: Ditto's folders, Memories and Tasks, plus Google Drive. */
function V2LibraryFolders(props: { onOpenMemories: () => void }) {
  const t = useT()
  const directory = useV2FilesDirectory()
  const workspaces = useWorkspaceDirectory()
  const graphCount = () => workspaces.workspaces().length
  const drive = () => {
    const source = directory.driveSource()
    return directory.driveAvailable() && source?.enabled ? source : undefined
  }
  const folders = createMemo(
    (): Array<{
      id: string
      label: string
      detail: string
      icon: V2IconName
      logo?: boolean
      open: () => void
    }> => [
      {
        id: "docs",
        label: msg("Docs"),
        detail: msg("Notes and documents"),
        icon: "docs-folder",
        open: () => directory.selectCategory("docs"),
      },
      {
        id: "projects",
        label: msg("Projects"),
        detail: msg("Apps and sites"),
        icon: "projects-folder",
        open: () => directory.selectCategory("projects"),
      },
      {
        id: "audio",
        label: msg("Audio"),
        detail: msg("Recordings and clips"),
        icon: "mic",
        open: () => directory.selectCategory("audio"),
      },
      {
        id: "memories",
        label: msg("Memories"),
        detail: workspaces.isPending()
          ? msg("Loading graphs")
          : graphCount() === 1
            ? msg("1 graph")
            : t(msg("{{count}} graphs"), { count: graphCount() }),
        icon: "memory-folder",
        open: props.onOpenMemories,
      },
      {
        id: "tasks",
        label: msg("Tasks"),
        detail: msg("Agent runs"),
        icon: "code-mode",
        open: requestAgentTasks,
      },
      ...(drive()
        ? [
            {
              id: "google-drive",
              label: msg("Google Drive"),
              detail:
                drive()!.itemCount === 1
                  ? msg("1 file from your chats")
                  : t(msg("{{count}} files from your chats"), {
                      count: drive()!.itemCount,
                    }),
              icon: "folder" as V2IconName,
              logo: true,
              open: () => {
                directory.selectCategory("all")
                directory.selectSourceFilter("google-drive")
              },
            },
          ]
        : []),
    ]
  )
  return (
    <div
      class="v2-library-folders"
      role="group"
      aria-label={t(msg("File folders"))}
    >
      <For each={folders()}>
        {(folder) => (
          <button
            type="button"
            class={`v2-library-folder is-${folder.id}`}
            aria-label={t(msg("Open {{folder}} folder"), {
              folder: t(folder.label),
            })}
            onClick={folder.open}
          >
            <span class="v2-library-folder-art" aria-hidden="true">
              <Show when={folder.logo} fallback={<V2Icon name={folder.icon} />}>
                <DriveLogo size={34} aria-hidden="true" />
              </Show>
            </span>
            <span class="v2-library-folder-copy">
              <strong>{t(folder.label)}</strong>
              <small>{t(folder.detail)}</small>
            </span>
          </button>
        )}
      </For>
      <Show when={workspaces.workspaces()[0]}>
        {(graph) => (
          <p class="sr-only">
            {t(msg("Main memory graph: {{name}}"), {
              name: workspaceLabel(graph()),
            })}
          </p>
        )}
      </Show>
    </div>
  )
}

function emptyCopy(tab: string): { title: string; body: string } {
  switch (tab) {
    case "favorites":
      return {
        title: msg("No favorites yet"),
        body: msg("Star a file to keep it here."),
      }
    case "images":
      return {
        title: msg("No images yet"),
        body: msg("Images you upload or ask Ditto to make will appear here."),
      }
    case "all":
      return {
        title: msg("Your Library is empty"),
        body: msg("Upload a file, or ask Ditto to write one."),
      }
    default:
      return {
        title: msg("Nothing here yet"),
        body: msg(
          "Files you and Ditto work on — including Google Drive files Ditto opens in your chats — will show up here."
        ),
      }
  }
}

/** Suggested, Favorites, Images and All. */
function V2LibraryEntries() {
  const t = useT()
  const directory = useV2FilesDirectory()
  const [activityNow, setActivityNow] = createSignal(Date.now())
  let listRef: HTMLDivElement | undefined
  onMount(() => {
    const dispose = createV2ListMotion(() => listRef)
    onCleanup(dispose)
    const timer = window.setInterval(() => setActivityNow(Date.now()), 60_000)
    onCleanup(() => window.clearInterval(timer))
  })
  const isGrid = () => directory.layout() === "grid"
  const entries = () => directory.libraryEntries()
  const pagesMore = () =>
    directory.libraryTab() !== "recents" && directory.hasMoreFiles()

  return (
    <div
      ref={(element) => {
        listRef = element
      }}
      class="v2-library-entries"
      classList={{ "is-grid": isGrid(), "is-list": !isGrid() }}
      aria-busy={directory.categoryPending()}
    >
      <Switch>
        <Match when={directory.categoryPending() && entries().length === 0}>
          <div class="v2-library-skeleton" role="status">
            <span class="sr-only">{t(msg("Loading your Library…"))}</span>
            <For each={[0, 1, 2, 3, 4, 5]}>
              {() => <span class="v2-library-skeleton-row" />}
            </For>
          </div>
        </Match>
        <Match when={directory.categoryError() && entries().length === 0}>
          <div class="v2-library-empty" role="alert">
            <h2>{t(msg("Your Library could not be loaded"))}</h2>
            <p>{t(msg("Check your connection and try again."))}</p>
            <button type="button" onClick={directory.retryListing}>
              {t(msg("Try again"))}
            </button>
          </div>
        </Match>
        <Match when={directory.filterDraining() && entries().length === 0}>
          <div class="v2-directory-state" role="status">
            {t(msg("Searching your Library…"))}
          </div>
        </Match>
        <Match when={entries().length === 0 && directory.filtersActive()}>
          <div class="v2-library-empty">
            <h2>{t(msg("No matching files"))}</h2>
            <p>{t(msg("Try another search or clear the filters."))}</p>
            <button type="button" onClick={directory.clearFilters}>
              {t(msg("Clear filters"))}
            </button>
          </div>
        </Match>
        <Match when={entries().length === 0}>
          <div class="v2-library-empty">
            <span aria-hidden="true">
              <V2Icon name="folder" />
            </span>
            <h2>{t(emptyCopy(directory.libraryTab()).title)}</h2>
            <p>{t(emptyCopy(directory.libraryTab()).body)}</p>
            <button type="button" onClick={directory.openUploadPicker}>
              {t(msg("Upload files"))}
            </button>
          </div>
        </Match>
        <Match when={!isGrid()}>
          <div class="v2-library-columns" aria-hidden="true">
            <span>{t(msg("Name"))}</span>
            <span>{t(msg("Last activity"))}</span>
            <span />
          </div>
          <ul class="v2-library-rows" aria-label={t(msg("Files"))}>
            <For each={entries()}>
              {(entry) => <V2LibraryRow entry={entry} now={activityNow()} />}
            </For>
          </ul>
        </Match>
        <Match when={isGrid()}>
          <ul class="v2-library-grid" aria-label={t(msg("Files"))}>
            <For each={entries()}>
              {(entry) => <V2LibraryCard entry={entry} now={activityNow()} />}
            </For>
          </ul>
        </Match>
      </Switch>
      <Show when={directory.categoryError() && entries().length > 0}>
        <div class="v2-library-refresh-error" role="status">
          <span>{t(msg("Could not refresh. Showing your saved files."))}</span>
          <button type="button" onClick={directory.retryListing}>
            {t(msg("Try again"))}
          </button>
        </div>
      </Show>
      <Show when={pagesMore()}>
        <InfiniteListSentinel
          class="v2-file-load-more-sentinel"
          hasMore={directory.hasMoreFiles}
          isFetching={directory.loadingMoreFiles}
          fetchNext={directory.loadMoreFiles}
          label={t(msg("files"))}
        />
      </Show>
    </div>
  )
}

function entryPreviewURL(entry: V2LibraryEntry): string {
  if (entry.source !== "ditto" || entry.fileType !== "image") return ""
  return safeBrowserURL(
    entry.artifact.previewURL ||
      entry.artifact.fileURL ||
      entry.artifact.downloadURL
  )
}

/**
 * File-type glyph with the source's badge at its corner. A grid card names
 * its source in the footer instead, so its large glyph carries no badge.
 */
function V2LibraryGlyph(props: { entry: V2LibraryEntry; large?: boolean }) {
  return (
    <span
      class="v2-library-glyph"
      classList={{ "is-large": props.large }}
      data-file-type={props.entry.fileType}
      aria-hidden="true"
    >
      <V2Icon name={v2LibraryTypeIcon(props.entry.fileType)} />
      <Show when={props.entry.source === "google_drive" && !props.large}>
        <span class="v2-library-badge">
          <DriveLogo size={12} aria-hidden="true" />
        </span>
      </Show>
    </span>
  )
}

function entryAccessibleName(
  entry: V2LibraryEntry,
  t: ReturnType<typeof useT>
): string {
  return entry.source === "google_drive"
    ? t(msg("Open {{name}} in Google Drive"), { name: entry.name })
    : `Open ${entry.name}`
}

function V2LibraryFavoriteButton(props: { entry: V2LibraryEntry }) {
  const t = useT()
  const directory = useV2FilesDirectory()
  const favorite = () => directory.isEntryFavorite(props.entry)
  return (
    <button
      type="button"
      class="v2-library-favorite"
      aria-pressed={favorite()}
      aria-label={
        favorite()
          ? t(msg("Remove {{name}} from Favorites"), { name: props.entry.name })
          : t(msg("Add {{name}} to Favorites"), { name: props.entry.name })
      }
      onClick={(event) => {
        event.stopPropagation()
        directory.toggleEntryFavorite(props.entry)
      }}
    >
      <V2FileStarIcon filled={favorite()} />
    </button>
  )
}

function V2LibraryEntryMenu(props: { entry: V2LibraryEntry }) {
  const directory = useV2FilesDirectory()
  return (
    <Show
      when={props.entry.source === "google_drive" && props.entry}
      fallback={
        props.entry.source === "ditto" ? (
          <V2FileRowMenu
            artifact={props.entry.artifact}
            onOpen={() => directory.openLibraryEntry(props.entry)}
            favorite={directory.isEntryFavorite(props.entry)}
            onToggleFavorite={() => directory.toggleEntryFavorite(props.entry)}
          />
        ) : null
      }
    >
      {(entry) => (
        <V2DriveItemMenu
          item={
            (entry() as Extract<V2LibraryEntry, { source: "google_drive" }>)
              .item
          }
          onOpen={() => directory.openLibraryEntry(props.entry)}
        />
      )}
    </Show>
  )
}

function V2DriveItemMenu(props: { item: LibraryItem; onOpen: () => void }) {
  const t = useT()
  const directory = useV2FilesDirectory()
  const kgID = useActiveGraphKgID()
  const copyLink = async (): Promise<void> => {
    const url = safeDriveURL(props.item.webUrl)
    if (!url) return
    const copied = await copyTextToClipboard(url)
    toast[copied ? "success" : "error"](
      copied ? "Link copied" : "Could not copy the link"
    )
  }
  return (
    <DropdownMenu placement="bottom-end">
      <DropdownMenuTrigger
        class="v2-file-row-menu"
        aria-label={t(msg("File actions for {{name}}"), {
          name: props.item.name,
        })}
        onClick={(event: MouseEvent) => event.stopPropagation()}
      >
        <V2Icon name="more" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="v2-library-menu v2-portal-scope">
        <DropdownMenuItem onSelect={props.onOpen}>
          <span class="v2-library-menu-glyph is-logo">
            <DriveLogo size={16} aria-hidden="true" />
          </span>
          <span>{t(msg("Open in Google Drive"))}</span>
        </DropdownMenuItem>
        <Show when={props.item.lastThreadId}>
          {(threadId) => (
            <DropdownMenuItem
              onSelect={() =>
                requestThread({ graphId: kgID() ?? "", sessionId: threadId() })
              }
            >
              <span class="v2-library-menu-glyph">
                <V2Icon name="chat" />
              </span>
              <span>{t(msg("Open conversation"))}</span>
            </DropdownMenuItem>
          )}
        </Show>
        <DropdownMenuItem
          onSelect={() =>
            directory.toggleEntryFavorite({
              source: "google_drive",
              key: `drive:${props.item.id}`,
              name: props.item.name,
              fileType: props.item.fileType,
              activityAt: 0,
              activityKind: props.item.lastActivityKind,
              item: props.item,
            })
          }
        >
          <span class="v2-library-menu-glyph">
            <V2Icon name="bookmark" />
          </span>
          <span>
            {props.item.favorite
              ? t(msg("Remove from Favorites"))
              : t(msg("Add to Favorites"))}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copyLink()}>
          <span class="v2-library-menu-glyph">
            <V2Icon name="link" />
          </span>
          <span>{t(msg("Copy link"))}</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() =>
            directory.setDriveItemHidden(props.item, !props.item.hidden)
          }
        >
          <span class="v2-library-menu-glyph">
            <V2Icon name="eye" />
          </span>
          <span>
            {props.item.hidden
              ? t(msg("Show in Library"))
              : t(msg("Hide from Library"))}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function V2LibraryRow(props: { entry: V2LibraryEntry; now: number }) {
  const t = useT()
  const directory = useV2FilesDirectory()
  const previewURL = () => entryPreviewURL(props.entry)
  const hidden = () =>
    props.entry.source === "google_drive" && props.entry.item.hidden
  return (
    <li
      class="v2-library-row"
      data-layout-key={props.entry.key}
      data-source={props.entry.source}
      classList={{ "is-hidden-item": hidden() }}
    >
      <button
        type="button"
        class="v2-library-row-main"
        aria-label={entryAccessibleName(props.entry, t)}
        onClick={() => directory.openLibraryEntry(props.entry)}
      >
        <Show
          when={previewURL()}
          fallback={<V2LibraryGlyph entry={props.entry} />}
        >
          {(url) => (
            <span class="v2-library-thumb" aria-hidden="true">
              <img src={url()} alt="" loading="lazy" />
            </span>
          )}
        </Show>
        <span class="v2-library-row-name">
          <strong title={props.entry.name}>{props.entry.name}</strong>
          <Show when={hidden()}>
            <small>{t(msg("Hidden"))}</small>
          </Show>
        </span>
        <span class="v2-library-row-activity">
          {formatV2LibraryActivity(props.entry, t, props.now)}
        </span>
      </button>
      <span class="v2-library-row-actions">
        <V2LibraryFavoriteButton entry={props.entry} />
        <V2LibraryEntryMenu entry={props.entry} />
      </span>
    </li>
  )
}

export function V2LibraryCompactActivity(props: {
  entry: V2LibraryEntry
  now: number
  favorite: boolean
}) {
  const t = useT()
  const activity = () => formatV2LibraryActivity(props.entry, t, props.now)
  return (
    <span
      class="v2-library-card-compact-activity"
      role="img"
      title={activity()}
      aria-label={`${props.favorite ? `${t(msg("Favorite"))}, ` : ""}${activity()}`}
    >
      <Show when={props.entry.source === "google_drive"}>
        <DriveLogo size={14} aria-hidden="true" />
      </Show>
      <Show when={props.favorite}>
        <span class="v2-library-card-favorite-mark" aria-hidden="true">
          <V2FileStarIcon filled />
        </span>
      </Show>
      <span>{formatV2LibraryActivity(props.entry, t, props.now, true)}</span>
    </span>
  )
}

function V2LibraryCard(props: { entry: V2LibraryEntry; now: number }) {
  const t = useT()
  const directory = useV2FilesDirectory()
  const previewURL = () => entryPreviewURL(props.entry)
  return (
    <li
      class="v2-library-card"
      data-layout-key={props.entry.key}
      data-source={props.entry.source}
      data-file-type={props.entry.fileType}
    >
      <button
        type="button"
        class="v2-library-card-main"
        aria-label={entryAccessibleName(props.entry, t)}
        onClick={() => directory.openLibraryEntry(props.entry)}
      >
        <strong class="v2-library-card-title" title={props.entry.name}>
          {props.entry.name}
        </strong>
        <span class="v2-library-card-art" aria-hidden="true">
          <Show
            when={previewURL()}
            fallback={<V2LibraryGlyph entry={props.entry} large />}
          >
            {(url) => <img src={url()} alt="" loading="lazy" />}
          </Show>
        </span>
        <span class="v2-library-card-footer">
          <span>{formatV2LibraryActivity(props.entry, t, props.now)}</span>
          <Show when={props.entry.source === "google_drive"}>
            <DriveLogo size={14} aria-hidden="true" />
          </Show>
        </span>
      </button>
      <span class="v2-library-card-actions">
        <V2LibraryCompactActivity
          entry={props.entry}
          now={props.now}
          favorite={directory.isEntryFavorite(props.entry)}
        />
        <V2LibraryFavoriteButton entry={props.entry} />
        <V2LibraryEntryMenu entry={props.entry} />
      </span>
    </li>
  )
}
