import { removesListItem } from "@/lib/doubleClick"
import { PageHeading } from "@/components/shell/PageHeading"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  lazy,
  Loading,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { isComposingKey } from "@/lib/isComposingKey"
import { toast } from "@/lib/toast"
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
import { BrandIcon, type IconName } from "@/components/shell/Brand"
import {
  FileFilterMenu,
  FileLayoutToggle,
  FileLibraryToolbar,
  FileStarIcon,
} from "@/components/files/FileDirectoryControls"
import FileDirectoryList from "@/components/files/FileDirectoryList"
import FileRowMenu from "@/components/files/FileRowMenu"
import LibraryBookmarks from "@/components/files/LibraryBookmarks"
import {
  safeDriveURL,
  useFilesDirectory,
} from "@/components/files/FilesDirectory"
import {
  entrySizeBytes,
  formatLibraryActivity,
  formatLibrarySize,
  LIBRARY_TABS,
  LIBRARY_TYPE_FILTERS,
  type LibraryEntry,
  libraryTypeIcon,
} from "@/components/files/libraryModel"
import type { LibraryItem } from "@/api/library"
import { useAndroidRenderingStability } from "@/lib/androidRenderingStability"
import { useSafePreviewURL } from "@/components/files/useSafePreviewURL"
import { createListMotion } from "@/components/shell/listMotion"
import {
  FILE_CATEGORIES,
  FILE_SOURCE_FILTERS,
  type FileCategory,
} from "@/components/files/filesState"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import {
  requestAgentTasks,
  requestSettings,
  requestThread,
} from "@/hooks/useHomeScreen"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import { msg, Plural, useT } from "@/i18n"
import { libraryThumbnailURL } from "./libraryThumbnail"
import { copyTextToClipboard } from "@/lib/clipboard"
import { matchesSearchWords } from "@/lib/searchWords"
import {
  holdFocusWhileDropped,
  ignoreHeldEnter,
  moveFocusFromPressed,
  scheduleRestoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"

import "./Library.css"
import type { JSX } from "@solidjs/web"

const DriveLogo = GOOGLE_APP_ICONS.drive

// Folder navigation and removing a favorite can move focus before keyup.
function preventEnterRepeat(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat) event.preventDefault()
}

/**
 * The Library: Ditto's own files and the Drive files the agent touched, in
 * one place. Modeled on ChatGPT desktop's Library — tabs, a list/grid toggle,
 * type and source filters, search, a New menu and per-source settings — and
 * mapped onto what Ditto can actually do today (it creates documents and
 * accepts uploads; it does not create spreadsheets, slides or empty folders).
 */
export default function Library(props: {
  onOpenMemories: () => void
  returnToTasks?: JSX.Element
}) {
  const t = useT()
  const directory = useFilesDirectory()
  let library: HTMLElement | undefined
  const openFolder = (id: FileCategory) => {
    directory.selectCategory(id)
    scheduleRestoreFocusIfDropped(() =>
      library?.querySelector<HTMLButtonElement>(".library-breadcrumb button")
    )
  }
  const openDriveFolder = () => {
    directory.openDriveFolder()
    scheduleRestoreFocusIfDropped(() =>
      library?.querySelector<HTMLButtonElement>(
        '[data-library-tab-id="all"][aria-selected="true"]'
      )
    )
  }
  const openOwnFolder = (path: string) => {
    directory.openOwnFolder(path)
    scheduleRestoreFocusIfDropped(() =>
      library?.querySelector<HTMLButtonElement>(".library-breadcrumb button")
    )
  }
  const returnToFolders = (card: string) => {
    directory.selectCategory("folders")
    scheduleRestoreFocusIfDropped(
      () =>
        library?.querySelector<HTMLButtonElement>(card) ??
        library?.querySelector<HTMLButtonElement>(
          '[data-library-tab-id="folders"][aria-selected="true"]'
        )
    )
  }
  let searchInput: HTMLInputElement | undefined
  const searchField = () => searchInput
  // Bookmarks are messages: file filters, views and settings don't apply.
  const showsBookmarks = () => directory.category() === "bookmarks"
  const folderCategory = (): FileCategory | null => {
    const category = directory.category()
    return category === "docs" ||
      category === "projects" ||
      category === "audio"
      ? category
      : null
  }
  /** The open folder: one of Ditto's, or one of the person's own. */
  const openedFolder = createMemo(
    (): { label: string; card: string } | null => {
      const own = directory.ownFolder()
      if (own !== null)
        return {
          label: own,
          card: `[data-own-folder="${CSS.escape(own)}"]`,
        }
      const category = folderCategory()
      if (!category) return null
      return {
        label: t(
          FILE_CATEGORIES.find((item) => item.id === category)?.label ??
            msg("Files")
        ),
        card: `.library-folder.is-${category}`,
      }
    }
  )

  return (
    <section
      ref={(el) => {
        library = el
      }}
      class="library"
      aria-labelledby="v2-library-title"
      data-library-tab={directory.libraryTab()}
      data-library-layout={directory.layout()}
    >
      {props.returnToTasks}
      <header class="library-header">
        <div class="library-title">
          <PageHeading id="v2-library-title">{t(msg("Library"))}</PageHeading>
          <LibrarySpaceName />
        </div>
        <div class="library-toolbar">
          <LibrarySearch
            inputRef={(element) => {
              searchInput = element
            }}
          />
          <LibraryTrash />
          <LibraryNewMenu />
          {/* Hidden and not removed on Bookmarks: they keep their room, so the
              search box and tabs stay where they are between tabs. */}
          <div
            class="library-file-controls"
            data-hidden={showsBookmarks() ? "" : undefined}
          >
            <FileFilterMenu
              class="library-icon-button"
              placement="bottom-end"
            />
            <FileLayoutToggle />
            <LibrarySettings />
          </div>
        </div>
      </header>

      <LibraryTabs />
      <Show when={!showsBookmarks()}>
        <LibraryActiveFilters searchField={searchField} />
        <LibraryResultStatus />
      </Show>

      <div
        class="library-body"
        role="tabpanel"
        id="v2-library-panel"
        aria-labelledby={`v2-library-tab-${directory.libraryTab()}`}
      >
        <Switch fallback={<LibraryEntries searchField={searchField} />}>
          <Match
            when={
              directory.category() === "folders" &&
              directory.ownFolder() === null
            }
          >
            <LibraryFolders
              openFolder={openFolder}
              openOwnFolder={openOwnFolder}
              openDriveFolder={openDriveFolder}
              onOpenMemories={props.onOpenMemories}
              searchField={searchField}
            />
          </Match>
          <Match when={showsBookmarks()}>
            <LibraryBookmarks searchField={searchField} />
          </Match>
          <Match when={openedFolder()}>
            {(folder) => (
              <div class="library-folder-view">
                <nav
                  class="library-breadcrumb"
                  aria-label={t(msg("Folder path"))}
                >
                  <button
                    type="button"
                    onKeyDown={preventEnterRepeat}
                    onClick={() => returnToFolders(folder().card)}
                  >
                    {t(msg("Folders"))}
                  </button>
                  <BrandIcon name="forward" />
                  <span aria-current="page">{folder().label}</span>
                </nav>
                <div class="library-folder-tools">
                  <FileLibraryToolbar searchField={searchField} />
                </div>
                <FileDirectoryList variant="main" searchField={searchField} />
              </div>
            )}
          </Match>
        </Switch>
      </div>
    </section>
  )
}

/**
 * Whose files these are, for when the sidebar that names the Space is folded
 * or off screen, as on a phone (DITTO-3242). With a single Space there is
 * nothing to mix up, so nothing is shown.
 */
export function LibrarySpaceName() {
  const t = useT()
  const workspaces = useWorkspaceDirectory()
  const name = () => {
    const space = workspaces.activeWorkspace()
    if (!space || workspaces.workspaces().length < 2) return undefined
    return space.isMain ? t(msg("Personal Space")) : workspaceLabel(space)
  }
  return (
    <Show when={name()}>
      {(label) => (
        <p class="library-space" title={label()}>
          <BrandIcon name="memory-dropdown" />
          <span class="sr-only">{t(msg("Space"))}: </span>
          <span class="library-space-name">{label()}</span>
        </p>
      )}
    </Show>
  )
}

/** Where focus goes when a pressed "clear" button removes itself. */
type SearchField = () => HTMLInputElement | undefined

function LibraryRetry(props: { searchField: SearchField }) {
  const t = useT()
  const directory = useFilesDirectory()
  const retry = (event: MouseEvent) => {
    // Retrying can remove this button as soon as loading resumes.
    if (event.currentTarget === document.activeElement)
      moveFocusFromPressed(event, { field: props.searchField() })
    directory.retryListing()
  }
  return (
    <button type="button" onClick={retry}>
      {t(msg("Try again"))}
    </button>
  )
}

function LibrarySearch(props: {
  inputRef: (element: HTMLInputElement) => void
}) {
  const t = useT()
  const directory = useFilesDirectory()
  let input: HTMLInputElement | undefined
  const label = () =>
    directory.category() === "bookmarks"
      ? t(msg("Search bookmarks"))
      : t(msg("Search library"))
  return (
    <div class="library-search">
      <BrandIcon name="search" />
      <input
        class="library-search-input"
        ref={(element) => {
          input = element
          props.inputRef(element)
        }}
        type="search"
        aria-label={label()}
        placeholder={label()}
        value={directory.query()}
        onInput={(event) => directory.setQuery(event.currentTarget.value)}
      />
      <Show when={directory.query()}>
        <button
          type="button"
          aria-label={t(msg("Clear library search"))}
          onClick={() => {
            // Clearing removes this button, so focus has to leave it first.
            input?.focus()
            directory.setQuery("")
          }}
        >
          <BrandIcon name="close" />
        </button>
      </Show>
    </div>
  )
}

/**
 * Says how many files a search or filter left. It sits outside the list, which
 * is aria-busy while it loads, and stays mounted so a changed count is
 * announced. The Folders tab and its folders report their own counts.
 */
function LibraryResultStatus() {
  const t = useT()
  const directory = useFilesDirectory()
  const count = () => directory.libraryEntries().length
  const settled = () =>
    directory.libraryTab() !== "folders" &&
    directory.filtersActive() &&
    !directory.categoryPending() &&
    !directory.categoryError() &&
    !directory.filterDraining()
  // Suggested is a capped list, so more pages don't add to it.
  const hasMore = () =>
    directory.libraryTab() !== "recents" && directory.hasMoreFiles()
  return (
    <p class="sr-only" role="status" data-testid="library-result-count">
      <Show when={settled()}>
        <Show
          when={count() > 0}
          fallback={
            directory.driveFolderEmpty()
              ? t(msg("No Google Drive files yet"))
              : t(msg("No matching files"))
          }
        >
          <Show
            when={hasMore()}
            fallback={<Plural n={count()} one="1 result" other="{n} results" />}
          >
            {t(msg("{{count}}+ results"), { count: count() })}
          </Show>
        </Show>
      </Show>
    </p>
  )
}

function LibraryTabs() {
  const t = useT()
  const directory = useFilesDirectory()
  let listRef: HTMLDivElement | undefined
  const tabIds = LIBRARY_TABS.map((tab) => tab.id)

  const select = (id: (typeof tabIds)[number]): void => {
    directory.selectCategory(id)
  }
  const handleKeyDown = (event: KeyboardEvent): void => {
    if (
      isComposingKey(event) ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return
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
      class="library-tabs"
      role="tablist"
      aria-label={t(msg("Library sections"))}
      onKeyDown={handleKeyDown}
    >
      <For each={LIBRARY_TABS}>
        {(tab) => {
          const selected = () => directory.libraryTab() === tab.id
          return (
            <button
              type="button"
              role="tab"
              id={`v2-library-tab-${tab.id}`}
              data-library-tab-id={tab.id}
              aria-selected={selected() ? "true" : "false"}
              aria-controls="v2-library-panel"
              tabindex={selected() ? 0 : -1}
              class={{ "is-selected": selected() }}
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
function LibraryActiveFilters(props: { searchField: SearchField }) {
  const t = useT()
  const directory = useFilesDirectory()
  // A pressed chip goes away: move to its neighbor, or to the search field
  // after the last one.
  const leaveChip = (
    event: MouseEvent & { currentTarget: HTMLElement }
  ): void => {
    const chip = event.currentTarget
    const chips = [
      ...(chip.parentElement?.querySelectorAll<HTMLElement>(".library-chip") ??
        []),
    ]
    const index = chips.indexOf(chip)
    moveFocusFromPressed(event, {
      control: chips[index + 1] ?? chips[index - 1],
      field: props.searchField(),
    })
  }
  const typeChips = () =>
    LIBRARY_TYPE_FILTERS.filter((type) => directory.typeFilter().has(type.id))
  const sourceLabel = () =>
    FILE_SOURCE_FILTERS.find((item) => item.id === directory.sourceFilter())
      ?.label ?? ""
  const visible = () =>
    typeChips().length > 0 ||
    directory.sourceFilter() !== "all" ||
    directory.agentFilter() !== null
  return (
    <Show when={visible()}>
      <div
        class="library-chips"
        aria-label={t(msg("Active filters"))}
        onKeyDown={ignoreHeldEnter}
      >
        <For each={typeChips()}>
          {(type) => (
            <button
              ref={removesListItem}
              type="button"
              class="library-chip"
              onClick={(event) => {
                leaveChip(event)
                directory.toggleTypeFilter(type.id)
              }}
              aria-label={t(msg("Remove filter {{name}}"), {
                name: t(type.label),
              })}
            >
              <span>{t(type.label)}</span>
              <BrandIcon name="close" />
            </button>
          )}
        </For>
        <Show when={directory.sourceFilter() !== "all"}>
          <button
            ref={removesListItem}
            type="button"
            class="library-chip"
            onClick={(event) => {
              leaveChip(event)
              directory.selectSourceFilter("all")
            }}
            aria-label={t(msg("Remove filter {{name}}"), {
              name: t(sourceLabel()),
            })}
          >
            <span>{t(sourceLabel())}</span>
            <BrandIcon name="close" />
          </button>
        </Show>
        <Show when={directory.agentFilter() !== null}>
          <button
            ref={removesListItem}
            type="button"
            class="library-chip"
            onClick={(event) => {
              leaveChip(event)
              directory.selectAgentFilter(null)
            }}
            aria-label={t(msg("Remove filter {{name}}"), {
              name: directory.agentFilterLabel(),
            })}
          >
            <span>{directory.agentFilterLabel()}</span>
            <BrandIcon name="close" />
          </button>
        </Show>
        <button
          type="button"
          class="library-chip-clear"
          onClick={(event) => {
            moveFocusFromPressed(event, { field: props.searchField() })
            directory.clearFilters()
          }}
        >
          {t(msg("Clear filters"))}
        </button>
      </div>
    </Show>
  )
}

const AppTemplateDialog = lazy(() => import("./AppTemplateDialog"))

function LibraryNewMenu() {
  const t = useT()
  const directory = useFilesDirectory()
  const [templatesOpen, setTemplatesOpen] = createSignal(false)
  return (
    <>
      <DropdownMenu placement="bottom-end">
        <DropdownMenuTrigger
          class="library-new"
          aria-label={t(msg("New"))}
          disabled={directory.createPending()}
        >
          <BrandIcon name="plus" />
          <span>{t(msg("New"))}</span>
          <BrandIcon name="down" />
        </DropdownMenuTrigger>
        <DropdownMenuContent class="library-menu portal-scope">
          <DropdownMenuGroup>
            <DropdownMenuLabel class="library-menu-label">
              {t(msg("Create new"))}
            </DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => void directory.createDocument()}>
              <span class="library-menu-glyph is-document">
                <BrandIcon name="file-doc" />
              </span>
              <span>{t(msg("Document"))}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => void directory.createDocument("spreadsheet")}
            >
              <span class="library-menu-glyph is-spreadsheet">
                <BrandIcon name={libraryTypeIcon("spreadsheet")} />
              </span>
              <span>{t(msg("Spreadsheet"))}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setTemplatesOpen(true)}>
              <span class="library-menu-glyph is-app">
                <BrandIcon name="grid" />
              </span>
              <span>{t(msg("App from template"))}</span>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={directory.openUploadPicker}>
            <span class="library-menu-glyph">
              <BrandIcon name="paperclip" />
            </span>
            <span>{t(msg("Upload files"))}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => requestSettings("apps")}>
            <span class="library-menu-glyph is-logo">
              <DriveLogo size={16} aria-hidden="true" />
            </span>
            <span>{t(msg("Connect an app"))}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Mounted only while open: its code and template list load when someone
        asks for them, not with every Library. */}
      <Show when={templatesOpen()}>
        <Loading>
          <AppTemplateDialog open onOpenChange={setTemplatesOpen} />
        </Loading>
      </Show>
    </>
  )
}

const SpaceRecovery = lazy(() => import("./SpaceRecovery"))

function LibraryTrash() {
  const t = useT()
  const active = useActiveGraphState()
  const [kg, setKg] = createSignal("")
  createEffect(
    () => (active().ready && active().canWrite ? active().kgID : ""),
    (next) => {
      setKg((previous) => (previous === next ? previous : ""))
    }
  )
  return (
    <Show when={active().ready && active().canWrite && active().kgID}>
      <button
        type="button"
        class="library-icon-button library-trash-trigger"
        aria-label={t(msg("Space Trash"))}
        title={t(msg("Space Trash"))}
        onClick={() => setKg(active().kgID)}
      >
        <BrandIcon name="trash" />
      </button>
      <Show when={kg() === active().kgID}>
        <Loading>
          <SpaceRecovery onClose={() => setKg("")} />
        </Loading>
      </Show>
    </Show>
  )
}

function LibrarySettings() {
  const t = useT()
  const directory = useFilesDirectory()
  const drive = () => directory.driveSource()
  return (
    <Popover gutter={8} placement="bottom-end">
      <PopoverTrigger
        class="library-icon-button library-settings-trigger"
        aria-label={t(msg("Library settings"))}
        title={t(msg("Library settings"))}
      >
        <BrandIcon name="sliders" />
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent class="library-settings floating-menu portal-scope">
          <Show
            when={directory.driveAvailable()}
            fallback={
              <p class="library-settings-note">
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
                  <label class="library-setting">
                    <span class="library-setting-logo">
                      <DriveLogo size={18} aria-hidden="true" />
                    </span>
                    <span class="library-setting-copy">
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
              <label class="library-setting">
                <span class="library-setting-logo">
                  <BrandIcon name="eye" />
                </span>
                <span class="library-setting-copy">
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
              <p class="library-settings-note">
                <BrandIcon name="lock" />
                <span>{status()}</span>
              </p>
            )}
          </Show>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

/**
 * The Folders tab: Ditto's folders, Memories and Tasks, plus Google Drive, then
 * the folders people made themselves.
 */
function LibraryFolders(props: {
  openFolder: (id: FileCategory) => void
  openOwnFolder: (path: string) => void
  openDriveFolder: () => void
  onOpenMemories: () => void
  searchField: SearchField
}) {
  const t = useT()
  const directory = useFilesDirectory()
  const workspaces = useWorkspaceDirectory()
  const detailIdPrefix = createUniqueId()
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
      icon: IconName
      logo?: boolean
      open: () => void
    }> => [
      {
        id: "docs",
        label: msg("Docs"),
        detail: msg("Notes and documents"),
        icon: "docs-folder",
        open: () => props.openFolder("docs"),
      },
      {
        id: "projects",
        label: msg("Projects"),
        detail: msg("Apps and sites"),
        icon: "projects-folder",
        open: () => props.openFolder("projects"),
      },
      {
        id: "audio",
        label: msg("Audio"),
        detail: msg("Recordings and clips"),
        icon: "mic",
        open: () => props.openFolder("audio"),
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
              icon: "folder" as IconName,
              logo: true,
              open: props.openDriveFolder,
            },
          ]
        : []),
    ]
  )
  // The search box stays in the toolbar on every tab, so the Folders tab
  // narrows its cards by the same query instead of ignoring it.
  const visibleFolders = createMemo(() => {
    const query = directory.query()
    return folders().filter((folder) =>
      matchesSearchWords(`${t(folder.label)} ${t(folder.detail)}`, query)
    )
  })
  const visibleOwnFolders = createMemo(() => {
    const query = directory.query()
    return directory
      .ownFolders()
      .filter((folder) => matchesSearchWords(folder.path, query))
  })
  // A folder made a moment ago is missing from an older list, so "no matching
  // folders" waits for one fresh answer. Later refreshes say nothing: they
  // must not take the message and its focused button away.
  const [checked, setChecked] = createSignal(false)
  createEffect(directory.listCurrent, (current) => {
    if (current) setChecked(true)
  })
  const reading = () =>
    directory.categoryPending() || (!checked() && directory.listRefetching())
  const visibleCount = () =>
    visibleFolders().length + visibleOwnFolders().length
  const ownFolderDetail = (count: number): string => {
    if (directory.hasMoreFiles()) return t(msg("{{count}}+ files"), { count })
    return count === 1 ? t(msg("1 file")) : t(msg("{{count}} files"), { count })
  }
  return (
    <>
      {/* Stays mounted so a changed count is announced. */}
      <p class="sr-only" role="status" data-testid="library-folder-count">
        <Show
          when={directory.query().trim() && (visibleCount() > 0 || !reading())}
        >
          <Show
            when={visibleCount() > 0}
            fallback={t(msg("No matching folders"))}
          >
            <Plural n={visibleCount()} one="1 result" other="{n} results" />
          </Show>
        </Show>
      </p>
      <Show
        when={visibleCount() > 0}
        fallback={
          <Show
            when={reading()}
            fallback={
              <div class="library-empty">
                <h2>{t(msg("No matching folders"))}</h2>
                <p>{t(msg("Try another name or clear your search."))}</p>
                <button
                  type="button"
                  onClick={(event) => {
                    moveFocusFromPressed(event, { field: props.searchField() })
                    directory.setQuery("")
                  }}
                >
                  {t(msg("Clear search"))}
                </button>
              </div>
            }
          >
            {/* A file moved a moment ago can be the first in its folder. */}
            <div class="library-skeleton" role="status">
              <span class="sr-only">{t(msg("Loading folders…"))}</span>
              <For each={[0, 1, 2, 3]}>
                {() => <span class="library-skeleton-row" />}
              </For>
            </div>
          </Show>
        }
      >
        <Show when={visibleFolders().length > 0}>
          <div
            class="library-folders"
            role="group"
            aria-label={t(msg("File folders"))}
          >
            <For each={visibleFolders()}>
              {(folder) => (
                <button
                  type="button"
                  class={`library-folder is-${folder.id}`}
                  aria-label={t(msg("Open {{folder}} folder"), {
                    folder: t(folder.label),
                  })}
                  // The label names the action; the visible detail ("17 graphs",
                  // "Agent runs") stays available to screen readers as the
                  // button's description instead of being masked by the label.
                  aria-describedby={`${detailIdPrefix}-${folder.id}`}
                  onKeyDown={preventEnterRepeat}
                  onClick={folder.open}
                >
                  <span class="library-folder-art" aria-hidden="true">
                    <Show
                      when={folder.logo}
                      fallback={<BrandIcon name={folder.icon} />}
                    >
                      <DriveLogo size={34} aria-hidden="true" />
                    </Show>
                  </span>
                  <span class="library-folder-copy">
                    <strong>{t(folder.label)}</strong>
                    <small id={`${detailIdPrefix}-${folder.id}`}>
                      {t(folder.detail)}
                    </small>
                  </span>
                </button>
              )}
            </For>
          </div>
        </Show>
        <Show when={visibleOwnFolders().length > 0}>
          <section
            class="library-own-folders"
            aria-labelledby={`${detailIdPrefix}-own`}
          >
            <h2 id={`${detailIdPrefix}-own`}>{t(msg("Your folders"))}</h2>
            <div class="library-folders">
              <For each={visibleOwnFolders()} keyed={(folder) => folder.path}>
                {(folder, index) => (
                  <button
                    type="button"
                    class="library-folder"
                    data-own-folder={folder().path}
                    aria-label={t(msg("Open {{folder}} folder"), {
                      folder: folder().path,
                    })}
                    aria-describedby={`${detailIdPrefix}-own-${index()}`}
                    onKeyDown={preventEnterRepeat}
                    onClick={() => props.openOwnFolder(folder().path)}
                  >
                    <span class="library-folder-art" aria-hidden="true">
                      <BrandIcon name="folder" />
                    </span>
                    <span class="library-folder-copy">
                      <strong>{folder().path}</strong>
                      <small id={`${detailIdPrefix}-own-${index()}`}>
                        {ownFolderDetail(folder().count)}
                      </small>
                    </span>
                  </button>
                )}
              </For>
            </div>
          </section>
        </Show>
      </Show>
      <Show when={directory.categoryError()}>
        <div class="library-refresh-error" role="alert">
          <span>
            {directory.ownFolders().length > 0
              ? t(msg("Could not refresh. Showing your saved files."))
              : t(msg("Your folders could not be loaded"))}
          </span>
          <LibraryRetry searchField={props.searchField} />
        </div>
      </Show>
      {/* An older file can be the only one in its folder. */}
      <Show when={directory.hasMoreFiles()}>
        <InfiniteListSentinel
          class="file-load-more-sentinel"
          hasMore={directory.hasMoreFiles}
          isFetching={directory.loadingMoreFiles}
          fetchNext={directory.loadMoreFiles}
          label={t(msg("folders"))}
          loadLabel={t(msg("Load more folders"))}
          loadAriaLabel={t(msg("Load more folders"))}
          hideButtonWhileAuto
          maxAutoPages={Infinity}
          maxAutoPagesPerScroll={5}
          resetKey={directory.listKey}
        />
      </Show>
    </>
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
function LibraryEntries(props: { searchField: SearchField }) {
  const t = useT()
  const directory = useFilesDirectory()
  const [activityNow, setActivityNow] = createSignal(Date.now())
  let listRef: HTMLDivElement | undefined
  onSettled(() => {
    const dispose = createListMotion(() => listRef)
    const timer = window.setInterval(() => setActivityNow(Date.now()), 60_000)
    return () => {
      dispose()
      window.clearInterval(timer)
    }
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
      class={["library-entries", { "is-grid": isGrid(), "is-list": !isGrid() }]}
      aria-busy={directory.categoryPending() ? "true" : "false"}
    >
      <Switch>
        <Match when={directory.categoryPending() && entries().length === 0}>
          <div class="library-skeleton" role="status">
            <span class="sr-only">{t(msg("Loading your Library…"))}</span>
            <For each={[0, 1, 2, 3, 4, 5]}>
              {() => <span class="library-skeleton-row" />}
            </For>
          </div>
        </Match>
        <Match when={directory.categoryError() && entries().length === 0}>
          <div class="library-empty" role="alert">
            <h2>{t(msg("Your Library could not be loaded"))}</h2>
            <p>{t(msg("Check your connection and try again."))}</p>
            <LibraryRetry searchField={props.searchField} />
          </div>
        </Match>
        <Match when={directory.filterDraining() && entries().length === 0}>
          <div class="directory-state" role="status">
            {t(msg("Searching your Library…"))}
          </div>
        </Match>
        <Match when={entries().length === 0 && directory.filtersActive()}>
          <div class="library-empty">
            <h2>
              {directory.driveFolderEmpty()
                ? t(msg("No Google Drive files yet"))
                : t(msg("No matching files"))}
            </h2>
            <p>
              {directory.driveFolderEmpty()
                ? t(
                    msg(
                      "Drive files Ditto opens in your chats will show up here."
                    )
                  )
                : t(msg("Try another search or clear the filters."))}
            </p>
            <button
              type="button"
              onClick={(event) => {
                moveFocusFromPressed(event, { field: props.searchField() })
                directory.clearFilters()
              }}
            >
              {t(msg("Clear filters"))}
            </button>
          </div>
        </Match>
        <Match when={entries().length === 0}>
          <div class="library-empty">
            <span aria-hidden="true">
              <BrandIcon name="folder" />
            </span>
            <h2>{t(emptyCopy(directory.libraryTab()).title)}</h2>
            <p>{t(emptyCopy(directory.libraryTab()).body)}</p>
            <button type="button" onClick={directory.openUploadPicker}>
              {t(msg("Upload files"))}
            </button>
          </div>
        </Match>
        <Match when={!isGrid()}>
          <div class="library-columns" aria-hidden="true">
            <span>{t(msg("Name"))}</span>
            <span>
              {directory.sort() === "size"
                ? t(msg("Size"))
                : t(msg("Last activity"))}
            </span>
            <span />
          </div>
          <ul class="library-rows" aria-label={t(msg("Files"))}>
            <For each={entries()} keyed={(entry) => entry.key}>
              {(entry) => <LibraryRow entry={entry()} now={activityNow()} />}
            </For>
          </ul>
        </Match>
        <Match when={isGrid()}>
          <ul class="library-grid" aria-label={t(msg("Files"))}>
            <For each={entries()} keyed={(entry) => entry.key}>
              {(entry) => <LibraryCard entry={entry()} now={activityNow()} />}
            </For>
          </ul>
        </Match>
      </Switch>
      <Show when={directory.categoryError() && entries().length > 0}>
        <div class="library-refresh-error" role="status">
          <span>{t(msg("Could not refresh. Showing your saved files."))}</span>
          <LibraryRetry searchField={props.searchField} />
        </div>
      </Show>
      <Show when={pagesMore()}>
        <InfiniteListSentinel
          class="file-load-more-sentinel"
          hasMore={directory.hasMoreFiles}
          isFetching={directory.loadingMoreFiles}
          fetchNext={directory.loadMoreFiles}
          label={t(msg("files"))}
          loadLabel={t(msg("Load more files"))}
          loadAriaLabel={t(msg("Load more files"))}
          hideButtonWhileAuto
          maxAutoPages={Infinity}
          // Pages that add no rows must not run through the whole Library.
          maxAutoPagesPerScroll={5}
          resetKey={directory.listKey}
        />
      </Show>
    </div>
  )
}

function entryPreviewURL(entry: LibraryEntry, grid = false): string {
  if (entry.source !== "ditto" || entry.fileType !== "image") return ""
  return libraryThumbnailURL(entry.artifact, grid)
}

// Native lazy loading can fetch several screens ahead. Wait for the actual
// scroll viewport, then keep the image mounted when scrolling back.
function LibraryImage(props: { url: string; fail: (url: string) => void }) {
  let image!: HTMLImageElement
  const [visible, setVisible] = createSignal(
    typeof IntersectionObserver === "undefined"
  )
  onSettled(() => {
    if (typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      observer.disconnect()
      setVisible(true)
    })
    observer.observe(image)
    return () => observer.disconnect()
  })
  return (
    <img
      ref={image}
      src={visible() ? props.url : undefined}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => props.fail(props.url)}
    />
  )
}

/**
 * File-type glyph with the source's badge at its corner. A grid card names
 * its source in the footer instead, so its large glyph carries no badge.
 */
function LibraryGlyph(props: { entry: LibraryEntry; large?: boolean }) {
  return (
    <span
      class={["library-glyph", { "is-large": props.large }]}
      data-file-type={props.entry.fileType}
      aria-hidden="true"
    >
      <BrandIcon name={libraryTypeIcon(props.entry.fileType)} />
      <Show when={props.entry.source === "google_drive" && !props.large}>
        <span class="library-badge">
          <DriveLogo size={12} aria-hidden="true" />
        </span>
      </Show>
    </span>
  )
}

/** Replaces the row's own text for screen readers, so a size that is on show
 *  has to be part of it. */
export function entryAccessibleName(
  entry: LibraryEntry,
  t: ReturnType<typeof useT>,
  showSize: boolean
): string {
  const name =
    entry.source === "google_drive"
      ? t(msg("Open {{name}} in Google Drive"), { name: entry.name })
      : `Open ${entry.name}`
  if (!showSize || entrySizeBytes(entry) === 0) return name
  return `${name}, ${t(msg("Size"))}: ${formatLibrarySize(entry)}`
}

/**
 * Where focus goes when removing a favorite takes its row off the list: the
 * star of the next row, or the previous one, or the open tab once the list is
 * empty. Null when the row stays, as it does on the All tab.
 */
function focusAfterUnfavorite(
  directory: ReturnType<typeof useFilesDirectory>,
  entry: LibraryEntry
): HTMLElement | null {
  const favoritesOnly =
    directory.libraryTab() === "favorites" || directory.starredOnly()
  if (!favoritesOnly || !directory.isEntryFavorite(entry)) return null
  const row = document.querySelector(
    `#v2-library-panel [data-layout-key="${CSS.escape(entry.key)}"]`
  )
  const neighbor = row?.nextElementSibling ?? row?.previousElementSibling
  return (
    neighbor?.querySelector<HTMLElement>(".library-favorite") ??
    document.getElementById(`v2-library-tab-${directory.libraryTab()}`)
  )
}

function LibraryFavoriteButton(props: { entry: LibraryEntry }) {
  const t = useT()
  const directory = useFilesDirectory()
  const favorite = () => directory.isEntryFavorite(props.entry)
  return (
    <button
      type="button"
      class="library-favorite"
      onKeyDown={preventEnterRepeat}
      aria-pressed={favorite() ? "true" : "false"}
      // The label stays the same: aria-pressed already says which way it is.
      aria-label={t(msg("Favorite {{name}}"), { name: props.entry.name })}
      onClick={(event) => {
        event.stopPropagation()
        moveFocusFromPressed(event, {
          control: focusAfterUnfavorite(directory, props.entry),
        })
        directory.toggleEntryFavorite(props.entry)
      }}
    >
      <FileStarIcon filled={favorite()} />
    </button>
  )
}

function LibraryEntryMenu(props: { entry: LibraryEntry }) {
  const directory = useFilesDirectory()
  const toggleFavorite = (): void => {
    const target = focusAfterUnfavorite(directory, props.entry)
    directory.toggleEntryFavorite(props.entry)
    // The closing menu can't return focus to a button that left with its row.
    if (target) holdFocusWhileDropped(() => target)
  }
  return (
    <Show
      when={props.entry.source === "google_drive" && props.entry}
      fallback={
        props.entry.source === "ditto" ? (
          <FileRowMenu
            artifact={props.entry.artifact}
            onOpen={() => directory.openLibraryEntry(props.entry)}
            folders={directory.knownFolders}
            favorite={directory.isEntryFavorite(props.entry)}
            onToggleFavorite={toggleFavorite}
          />
        ) : null
      }
    >
      {(entry) => (
        <DriveItemMenu
          item={
            (entry() as Extract<LibraryEntry, { source: "google_drive" }>).item
          }
          onOpen={() => directory.openLibraryEntry(props.entry)}
          onToggleFavorite={toggleFavorite}
        />
      )}
    </Show>
  )
}

function DriveItemMenu(props: {
  item: LibraryItem
  onOpen: () => void
  onToggleFavorite: () => void
}) {
  const t = useT()
  const directory = useFilesDirectory()
  const kgID = useActiveGraphKgID()
  const toggleHidden = () => {
    const item = props.item
    if (!item.hidden && !directory.showHidden()) {
      // The menu returns focus to its trigger, then the Drive refetch removes
      // that row. Follow that removal once unless the user has moved on.
      const row = document.querySelector(
        `#v2-library-panel [data-layout-key="${CSS.escape(`drive:${item.id}`)}"]`
      )
      const tab = document.getElementById(
        `v2-library-tab-${directory.libraryTab()}`
      )
      if (row && tab) {
        const neighbor = row.nextElementSibling ?? row.previousElementSibling
        const actions = neighbor?.querySelector<HTMLElement>(".file-row-menu")
        let pending = true
        holdFocusWhileDropped(() => {
          if (!pending || row.isConnected) return
          pending = false
          if (tab.getAttribute("aria-selected") === "true")
            return actions?.isConnected ? actions : tab
        })
      }
    }
    directory.setDriveItemHidden(item, !item.hidden)
  }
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
        class="file-row-menu"
        aria-label={t(msg("File actions for {{name}}"), {
          name: props.item.name,
        })}
        onClick={(event: MouseEvent) => event.stopPropagation()}
      >
        <BrandIcon name="more" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="library-menu portal-scope">
        <DropdownMenuItem onSelect={props.onOpen}>
          <span class="library-menu-glyph is-logo">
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
              <span class="library-menu-glyph">
                <BrandIcon name="chat" />
              </span>
              <span>{t(msg("Open conversation"))}</span>
            </DropdownMenuItem>
          )}
        </Show>
        <DropdownMenuItem onSelect={props.onToggleFavorite}>
          <span class="library-menu-glyph">
            <BrandIcon name="star" />
          </span>
          <span>
            {props.item.favorite
              ? t(msg("Remove from favorites"))
              : t(msg("Add to favorites"))}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copyLink()}>
          <span class="library-menu-glyph">
            <BrandIcon name="link" />
          </span>
          <span>{t(msg("Copy link"))}</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={toggleHidden}>
          <span class="library-menu-glyph">
            <BrandIcon name="eye" />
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

function LibraryRow(props: { entry: LibraryEntry; now: number }) {
  const t = useT()
  const directory = useFilesDirectory()
  const androidRenderingStability = useAndroidRenderingStability()
  const { previewURL, markFailed } = useSafePreviewURL(
    () => entryPreviewURL(props.entry),
    androidRenderingStability
  )
  const hidden = () =>
    props.entry.source === "google_drive" && props.entry.item.hidden
  return (
    <li
      class={["library-row", { "is-hidden-item": hidden() }]}
      data-layout-key={props.entry.key}
      data-source={props.entry.source}
    >
      <button
        type="button"
        class="library-row-main"
        aria-label={entryAccessibleName(
          props.entry,
          t,
          directory.sort() === "size"
        )}
        onClick={() => directory.openLibraryEntry(props.entry)}
      >
        <Show
          when={previewURL()}
          keyed
          fallback={<LibraryGlyph entry={props.entry} />}
        >
          {(url) => (
            <span class="library-thumb" aria-hidden="true">
              <LibraryImage url={url} fail={markFailed} />
            </span>
          )}
        </Show>
        <span class="library-row-name">
          <strong title={props.entry.name}>{props.entry.name}</strong>
          <Show when={hidden()}>
            <small>{t(msg("Hidden"))}</small>
          </Show>
        </span>
        <span class="library-row-activity">
          {directory.sort() === "size"
            ? formatLibrarySize(props.entry)
            : formatLibraryActivity(props.entry, t, props.now)}
        </span>
      </button>
      <span class="library-row-actions">
        <LibraryFavoriteButton entry={props.entry} />
        <LibraryEntryMenu entry={props.entry} />
      </span>
    </li>
  )
}

export function LibraryCompactActivity(props: {
  entry: LibraryEntry
  now: number
  favorite: boolean
  /** Shows the size instead, for a Library sorted by size. */
  showSize?: boolean
}) {
  const t = useT()
  const activity = () =>
    props.showSize
      ? formatLibrarySize(props.entry)
      : formatLibraryActivity(props.entry, t, props.now)
  return (
    <span
      class="library-card-compact-activity"
      role="img"
      title={activity()}
      aria-label={`${props.favorite ? `${t(msg("Favorite"))}, ` : ""}${activity()}`}
    >
      <Show when={props.entry.source === "google_drive"}>
        <DriveLogo size={14} aria-hidden="true" />
      </Show>
      <Show when={props.favorite}>
        <span class="library-card-favorite-mark" aria-hidden="true">
          <FileStarIcon filled />
        </span>
      </Show>
      <span>
        {props.showSize
          ? activity()
          : formatLibraryActivity(props.entry, t, props.now, true)}
      </span>
    </span>
  )
}

function LibraryCard(props: { entry: LibraryEntry; now: number }) {
  const t = useT()
  const directory = useFilesDirectory()
  const androidRenderingStability = useAndroidRenderingStability()
  const { previewURL, markFailed } = useSafePreviewURL(
    () => entryPreviewURL(props.entry, true),
    androidRenderingStability
  )
  return (
    <li
      class="library-card"
      data-layout-key={props.entry.key}
      data-source={props.entry.source}
      data-file-type={props.entry.fileType}
    >
      <button
        type="button"
        class="library-card-main"
        aria-label={entryAccessibleName(
          props.entry,
          t,
          directory.sort() === "size"
        )}
        onClick={() => directory.openLibraryEntry(props.entry)}
      >
        <strong class="library-card-title" title={props.entry.name}>
          {props.entry.name}
        </strong>
        <span class="library-card-art" aria-hidden="true">
          <Show
            when={previewURL()}
            keyed
            fallback={<LibraryGlyph entry={props.entry} large />}
          >
            {(url) => <LibraryImage url={url} fail={markFailed} />}
          </Show>
        </span>
        <span class="library-card-footer">
          <span>
            {directory.sort() === "size"
              ? formatLibrarySize(props.entry)
              : formatLibraryActivity(props.entry, t, props.now)}
          </span>
          <Show when={props.entry.source === "google_drive"}>
            <DriveLogo size={14} aria-hidden="true" />
          </Show>
        </span>
      </button>
      <span class="library-card-actions">
        <LibraryCompactActivity
          entry={props.entry}
          now={props.now}
          favorite={directory.isEntryFavorite(props.entry)}
          showSize={directory.sort() === "size"}
        />
        <LibraryFavoriteButton entry={props.entry} />
        <LibraryEntryMenu entry={props.entry} />
      </span>
    </li>
  )
}
