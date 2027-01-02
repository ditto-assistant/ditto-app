import {
  cancelFilePreviewFocusReturn,
  clearPendingFilePreviewReturnFocusOrigin,
  rememberFilePreviewReturnFocusOrigin,
} from "@/components/files/filePreviewFocusReturn"
import { createPressGuard } from "@/lib/pressGuard"
import { latestQueryData, queryData } from "@/lib/queryData"
import { uploadFile } from "@/api/userContent"
import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  snapshot,
  useContext,
} from "solid-js"
import { toast, type ToastId } from "@/lib/toast"
import {
  copyDeployedAppLink,
  copyPublishedAppLink,
  openDeployedAppInNewTab,
} from "@/lib/deployedAppUrl"
import { queryClient } from "@/lib/queryClient"
import { msg, useT } from "@/i18n"
import { isMainAgentID, mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import {
  fileFolder,
  fileIdentity,
  type FileLayout,
  readFilePreferences,
  writeFilePreferences,
} from "@/lib/filePreferences"
import {
  isAudioUploadFile,
  MAX_AUDIO_ARTIFACT_UPLOAD_BYTES,
  parseSpaceAppIdFromKg,
} from "@/api/spaceMediaIngest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  APP_CUSTOM_DOMAINS_FLAG,
  type SiteAppDomainTarget,
} from "@/api/appDomains"
import { redeployAgentApp } from "@/api/agentJobs"
import { FLAG_DOCX_ARTIFACTS } from "@/api/features"
import type { LibraryItem, LibrarySource } from "@/api/library"
import { useFeature } from "@/hooks/useFeatures"
import {
  DOCX_CONTENT_TYPE,
  DOCX_MAX_COMPRESSED_BYTES,
  validateDocxFilename,
} from "@/lib/docxFile"
import { encodeValidatedDocxFileInWorker } from "@/lib/docxImport"
import { isDocxFile } from "@/lib/utils"
import { DittoBackendError, getErrorMessage } from "@/types/errors"
import {
  type LibraryPreferences,
  readLibraryPreferences,
  writeLibraryPreferences,
} from "@/lib/libraryPreferences"
import {
  dittoLibraryEntry,
  driveLibraryEntry,
  type LibraryEntry,
  libraryEntryMatchesQuery,
  libraryEntryMatchesTypes,
  type LibraryTab,
  type LibraryTypeFilter,
  sortLibraryEntries,
  suggestedLibraryEntries,
} from "@/components/files/libraryModel"
import { useLibraryItems } from "@/hooks/useLibraryItems"
import {
  agentTitleLabel,
  artifactMatchesCategory,
  artifactMatchesSource,
  buildAgentFilterOptions,
  countOwnFolders,
  FILE_CATEGORIES,
  FILE_SOURCE_FILTERS,
  type FileAgentOption,
  type FileCategory,
  type FileSort,
  type FileSourceFilter,
  type FilesView,
  FOLDER_CATEGORIES,
  groupCodeRuns,
  isInNamedFolder,
  isLegacyAppArtifact,
  isOwnFolderFile,
  libraryTabForCategory,
  loadProjectEntrypoint,
  MAIN_AGENT_ID,
  normalizeAgentId,
  type OwnFolder,
  type ProjectRow,
  type ProjectSummary,
  sortArtifacts,
  sortProjects,
} from "@/components/files/filesState"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { notifyError } from "@/lib/errors"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useCreateAgentArtifact,
  useRecentArtifactsInfinite,
  useRecentProjects,
  useUploadSpaceAudioArtifact,
} from "@/hooks/useAgentArtifacts"
import { useHippiusStorage } from "@/hooks/useHippiusStorage"
import { useImageViewerHandler } from "@/hooks/useImageViewerHandler"
import {
  artifactOpenURL,
  isImageArtifact,
  safeBrowserURL,
} from "@/lib/artifactTypes"
import { previewTitle } from "@/components/files/filePreviewChrome"
import {
  rightSidebarOpen,
  setRightPaneTab,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import {
  clearRequestedFilesNavigation,
  filesRouteState,
  mainSurface,
  requestedFilesNavigation,
  setFilesRouteState,
} from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useArtifactOwnerAgents, useChatAgents } from "@/hooks/useChatAgents"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import {
  clearFilePreviewRequest,
  filePreviewRequest,
  persistFileSelection,
} from "@/lib/filePreview"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { matchesSearchWords } from "@/lib/searchWords"
import { TEXT_FILE_EXTENSIONS } from "@/lib/textFileTypes"
import {
  readRecentFiles,
  recentFileAccessedAt,
  recentFileKey,
  recordRecentFile,
  sortRecentArtifacts,
} from "@/lib/recentFiles"
import type { JSX } from "@solidjs/web"

interface FilesDirectory {
  view: Accessor<FilesView>
  category: Accessor<FileCategory>
  agentFilter: Accessor<string | null>
  agentFilterLabel: Accessor<string>
  agentOptions: Accessor<ReadonlyArray<FileAgentOption>>
  /** What to call an agent in a row or folder badge. */
  agentDisplayName: (agentId: string) => string
  sourceFilter: Accessor<FileSourceFilter>
  sourceFilterLabel: Accessor<string>
  sort: Accessor<FileSort>
  layout: Accessor<FileLayout>
  selectLayout: (layout: FileLayout) => void
  starredOnly: Accessor<boolean>
  setStarredOnly: (value: boolean) => void
  isStarred: (artifact: AgentArtifact) => boolean
  toggleStarred: (artifact: AgentArtifact) => void
  folderFilter: Accessor<string | null>
  folderOptions: Accessor<string[]>
  /** Folders of every loose file loaded so far, whatever the tab or filters. */
  knownFolders: Accessor<string[]>
  selectFolderFilter: (folder: string | null) => void
  /** The Folders tab's "Your folders": each with how many files it holds. */
  ownFolders: Accessor<OwnFolder[]>
  /** The one of them that is open, or null. */
  ownFolder: Accessor<string | null>
  openOwnFolder: (path: string) => void
  filtersActive: Accessor<boolean>
  clearFilters: () => void
  selectedArtifact: Accessor<AgentArtifact | null>
  query: Accessor<string>
  setQuery: (value: string) => void
  artifacts: Accessor<AgentArtifact[]>
  folderArtifacts: Accessor<AgentArtifact[]>
  projects: Accessor<ProjectSummary[]>
  /** `projects` with the runs of each repository folded into one row. */
  projectRows: Accessor<ProjectRow[]>
  /**
   * How many files the open folder holds, whatever the search or filters show.
   * `more` means older files aren't loaded yet; null means not known.
   */
  folderTotal: Accessor<{ count: number; more: boolean } | null>
  categoryLabel: Accessor<string>
  categoryPending: Accessor<boolean>
  categoryError: Accessor<boolean>
  retryListing: () => void
  categoryEmpty: Accessor<boolean>
  /**
   * Pages are still being pulled to satisfy a client-side (agent/source)
   * filter, so "nothing matched" is not yet a true statement.
   */
  filterDraining: Accessor<boolean>
  openingProject: Accessor<string | null>
  projectError: Accessor<string>
  storageDetail: Accessor<string>
  storageStatus: Accessor<string>
  createPending: Accessor<boolean>
  /** True while a list that was read before is read again, not a later page. */
  listRefetching: Accessor<boolean>
  /** True once the list on show is the newest answer, with none on its way. */
  listCurrent: Accessor<boolean>
  showList: () => void
  showCreate: () => void
  selectCategory: (category: FileCategory) => void
  selectAgentFilter: (agentId: string | null) => void
  selectSourceFilter: (source: FileSourceFilter) => void
  /** The Google Drive folder: All, showing only Drive until it is left. */
  openDriveFolder: () => void
  /** Only Google Drive is shown, and no Drive file has come up in a chat. */
  driveFolderEmpty: Accessor<boolean>
  selectSort: (sort: FileSort) => void
  recentAccessedAt: (artifact: AgentArtifact) => number
  openArtifact: (artifact: AgentArtifact) => void
  /**
   * Open a file the caller only has ids for — a chat-feed artifact card, a
   * `ditto://artifact` markdown link, an agent-task output. The previewer
   * fetches the detail itself, so the file need not be in the current listing.
   */
  openArtifactById: (artifactId: string, agentId: string | null) => void
  /** The file the previewer should show, once one has been requested. */
  previewTarget: Accessor<FilePreviewTarget | null>
  previewProject: Accessor<ProjectSummary | undefined>
  /** Records a by-id open in Recents once its detail has resolved. */
  noteOpenedArtifact: (artifact: AgentArtifact) => void
  openProject: (project: ProjectSummary) => Promise<void>
  canPublishProjects: Accessor<boolean>
  isProjectPublishing: (project: ProjectSummary) => boolean
  publishProject: (project: ProjectSummary) => Promise<void>
  appDomainsEnabled: Accessor<boolean>
  appDomainsProject: Accessor<{
    name: string
    target: SiteAppDomainTarget
  } | null>
  openAppDomains: (project: ProjectSummary) => void
  closeAppDomains: () => void
  createDocument: (kind?: "spreadsheet") => Promise<void>
  openUploadPicker: () => void
  /** True while more rows exist behind the cursor. */
  hasMoreFiles: Accessor<boolean>
  /** True while the next page is in flight. */
  loadingMoreFiles: Accessor<boolean>
  /** Fetches the next keyset page. */
  loadMoreFiles: () => void
  /** Changes when the list starts over: another folder, search or filter. */
  listKey: Accessor<string>

  // ── Library ──────────────────────────────────────────────────────────
  /** The Library tab the current category belongs to. */
  libraryTab: Accessor<LibraryTab>
  /** File type filter (empty = every type). */
  typeFilter: Accessor<ReadonlySet<LibraryTypeFilter>>
  toggleTypeFilter: (type: LibraryTypeFilter) => void
  /**
   * Suggested / Favorites / Images / All: Ditto's own files merged with the
   * Drive files the agent touched, newest activity first. Empty for Folders.
   */
  libraryEntries: Accessor<LibraryEntry[]>
  isEntryFavorite: (entry: LibraryEntry) => boolean
  toggleEntryFavorite: (entry: LibraryEntry) => void
  setDriveItemHidden: (item: LibraryItem, hidden: boolean) => void
  openLibraryEntry: (entry: LibraryEntry) => void
  /** False on a backend without the Library API: Drive is then never offered. */
  driveAvailable: Accessor<boolean>
  /** Google Drive's source row (enabled + item count), when the backend has one. */
  driveSource: Accessor<LibrarySource | undefined>
  setDriveEnabled: (enabled: boolean) => void
  showHidden: Accessor<boolean>
  setShowHidden: (value: boolean) => void
}

/**
 * What the previewer needs to render a file. `artifact` is the seed the
 * Folders surface already has in hand; a by-id open starts with `null` and the
 * previewer fills it from the detail read.
 */
export interface FilePreviewTarget {
  artifactId: string
  /** `ALL_AGENT_ARTIFACTS_ID` when the caller did not know the owning agent. */
  agentId: string
  artifact: AgentArtifact | null
  project?: Pick<ProjectSummary, "projectDir" | "agentId">
  /** The request opened the file inside the Chat details drawer. */
  inChatDetails?: boolean
  /** Just created: open with the cursor in the page or the first cell. */
  startTyping?: boolean
}

const FilesDirectoryContext = createContext<FilesDirectory>()

// Each new document needs its own path: the backend answers 409 for an
// existing one, so a date-based name allowed one blank document per day.
// Matches the helper in #3229 (DITTO-634) so the two branches converge.
let documentPathSequence = 0
const newDocumentPathId = () => {
  const webCrypto = globalThis.crypto
  if (typeof webCrypto?.randomUUID === "function") return webCrypto.randomUUID()
  if (typeof webCrypto?.getRandomValues === "function")
    return Array.from(webCrypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("")
  documentPathSequence += 1
  return `${Date.now().toString(36)}-${documentPathSequence.toString(36)}-${Math.random().toString(36).slice(2)}`
}

const pathInFolder = (folder: string | null, name: string): string =>
  folder ? `${folder}/${name}` : name

/** A spreadsheet is a Markdown record, kept out of sight unless it's filed. */
const workbookPath = (folder: string | null): string =>
  pathInFolder(folder ?? "workbooks", `${newDocumentPathId()}.md`)

const GOOGLE_FILE_HOSTS = new Set([
  "docs.google.com",
  "drive.google.com",
  "sheets.google.com",
  "slides.google.com",
  "drive.usercontent.google.com",
])

/**
 * A Drive link the app may open. The backend already only stores Google
 * hosts; checking again here keeps a bad row from ever becoming a
 * `javascript:` or look-alike link.
 */
export function safeDriveURL(value: string): string {
  try {
    const url = new URL(value)
    return url.protocol === "https:" && GOOGLE_FILE_HOSTS.has(url.hostname)
      ? url.href
      : ""
  } catch {
    return ""
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ""
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

export function FilesDirectoryProvider(props: { children: JSX.Element }) {
  const [view, setView] = createSignal<FilesView>("list")
  const [category, setCategory] = createSignal<FileCategory>("recents")
  const [agentFilter, setAgentFilter] = createSignal<string | null>(null)
  const [sourceFilter, updateSourceFilter] =
    createSignal<FileSourceFilter>("all")
  // The Google Drive folder is the All list with a source filter. Unlike a
  // filter someone picked, that one belongs to the folder and ends with it.
  let driveFolderOpen = false
  const setSourceFilter = (source: FileSourceFilter): void => {
    driveFolderOpen = false
    updateSourceFilter(source)
  }
  const leaveDriveFolder = (): void => {
    if (driveFolderOpen) setSourceFilter("all")
  }
  const [selectedArtifact, setSelectedArtifact] =
    createSignal<AgentArtifact | null>(null)
  const [previewTarget, setPreviewTarget] =
    createSignal<FilePreviewTarget | null>(null)
  const [query, setQuery] = createSignal("")
  const [openingProject, setOpeningProject] = createSignal<string | null>(null)
  const [projectError, setProjectError] = createSignal("")
  const [recentRevision, setRecentRevision] = createSignal(0)
  const [folderArtifacts, setFolderArtifacts] = createSignal<AgentArtifact[]>(
    []
  )
  let uploadInputRef: HTMLInputElement | undefined
  let folderArtifactScope = ""
  let projectOpenRevision = 0

  const { sessions, sidebarAgents } = useThreads()
  const { user } = useAuth()
  const t = useT()
  const docxEnabled = useFeature(FLAG_DOCX_ARTIFACTS)
  const appDomainsEnabled = useFeature(APP_CUSTOM_DOMAINS_FLAG)
  const surfaces = useSurfaceCoordinator()
  const activeGraphKgID = useActiveGraphKgID()
  const activeGraph = useActiveGraphState()
  const canPublishProjects = () =>
    Boolean(user()?.uid && activeGraph().ready && activeGraph().canWrite)
  // Acquire the lock synchronously, even before Solid commits the busy UI.
  const publishingKeys = new Set<string>()
  const [publishRevision, setPublishRevision] = createSignal(0)
  const [domainsSelection, setDomainsSelection] = createSignal<{
    name: string
    target: SiteAppDomainTarget
  } | null>(null)
  const projectScopeMatches = (target: SiteAppDomainTarget) =>
    canPublishProjects() &&
    user()?.uid === target.userId &&
    activeGraphKgID() === target.kgID
  const appDomainsProject = () => {
    const selection = domainsSelection()
    return selection &&
      appDomainsEnabled() &&
      projectScopeMatches(selection.target)
      ? selection
      : null
  }
  const closeAppDomains = () => setDomainsSelection(null)
  const { handleImageClick } = useImageViewerHandler()
  const [preferences, setPreferences] = createSignal(
    readFilePreferences("", "")
  )
  const [starredOnly, setStarredOnly] = createSignal(false)
  const [folderFilter, updateFolderFilter] = createSignal<string | null>(null)
  /** On the Folders tab the folder is the place, not a filter on a list. */
  const ownFolder = (): string | null =>
    category() === "folders" ? folderFilter() : null
  /** The Folders tab's cards, with none of the person's folders open. */
  const onFolderCards = (): boolean =>
    category() === "folders" && folderFilter() === null
  // Track folder round trips for uploads without cancelling project or document opens.
  let folderRevision = 0
  const setFolderFilter = (folder: string | null): void => {
    updateFolderFilter((current) => {
      if (current !== folder) folderRevision += 1
      return folder
    })
  }
  const [typeFilter, setTypeFilter] = createSignal<
    ReadonlySet<LibraryTypeFilter>
  >(new Set())
  const [libraryPreferences, setLibraryPreferences] =
    createSignal<LibraryPreferences>(readLibraryPreferences())
  const updateLibraryPreferences = (
    update: (current: LibraryPreferences) => LibraryPreferences
  ): void => {
    let saved = true
    setLibraryPreferences((current) => {
      const next = update(current)
      saved = writeLibraryPreferences(next)
      return next
    })
    if (!saved) {
      toast.error("Could not save your Library view on this device.")
    }
  }
  const sort = (): FileSort => libraryPreferences().sort ?? "date"
  const selectSort = (nextSort: FileSort): void =>
    updateLibraryPreferences((current) => ({ ...current, sort: nextSort }))
  const toggleTypeFilter = (type: LibraryTypeFilter): void => {
    const next = new Set(typeFilter())
    if (next.has(type)) next.delete(type)
    else next.add(type)
    setTypeFilter(next)
  }
  createEffect(
    () => [user()?.uid, activeGraphKgID()] as const,
    ([uid, kgID], previous) => {
      // An open folder belongs to the Space it was opened in.
      if (
        previous?.[0] &&
        previous[1] !== undefined &&
        filesRouteState().folder
      )
        setFilesRouteState((route) => ({ ...route, folder: null }))
      setPreferences(
        uid && kgID !== undefined
          ? readFilePreferences(uid, kgID)
          : { layout: "list", starred: [] }
      )
      setStarredOnly(false)
      setFolderFilter(null)
      setTypeFilter(new Set<LibraryTypeFilter>())
      leaveDriveFolder()
    }
  )
  const savePreferences = (next: ReturnType<typeof preferences>): void => {
    const uid = user()?.uid
    const kgID = activeGraphKgID()
    if (!uid || kgID === undefined) return
    if (!writeFilePreferences(uid, kgID, next)) {
      toast.error("Could not save your Files preferences on this device.")
      return
    }
    setPreferences(next)
  }
  const isStarred = (artifact: AgentArtifact): boolean =>
    preferences().starred.includes(fileIdentity(artifact))
  const toggleStarred = (artifact: AgentArtifact): void => {
    const key = fileIdentity(artifact)
    savePreferences({
      ...preferences(),
      starred: isStarred(artifact)
        ? preferences().starred.filter((value) => value !== key)
        : [...preferences().starred, key],
    })
  }
  const filtersActive = (): boolean =>
    !!query().trim() ||
    agentFilter() !== null ||
    sourceFilter() !== "all" ||
    starredOnly() ||
    (folderFilter() !== null && ownFolder() === null) ||
    typeFilter().size > 0
  const clearFilters = (): void => {
    setQuery("")
    setAgentFilter(null)
    setSourceFilter("all")
    setStarredOnly(false)
    if (ownFolder() === null) setFolderFilter(null)
    setTypeFilter(new Set<LibraryTypeFilter>())
  }
  const directoryActive = () => mainSurface() === "files"
  // URL state is authoritative: a copied folder link must never open a remembered file.
  const publishRoute = (
    artifactId: string | null = null,
    ownerAgentId: string | null = null,
    nextCategory: FileCategory = category(),
    nextFolder: string | null = ownFolder()
  ): void => {
    const folder = nextCategory === "folders" ? nextFolder : null
    const next = {
      category: nextCategory,
      artifactId,
      ownerAgentId,
      ...(folder === null ? {} : { folder }),
    }
    const current = filesRouteState()
    if (
      current.category !== next.category ||
      current.artifactId !== artifactId ||
      current.ownerAgentId !== ownerAgentId ||
      (current.folder ?? null) !== folder
    )
      setFilesRouteState(next)
  }
  const persistSelection = (
    selection: { artifactId: string; agentId: string | null } | null
  ): void => {
    const uid = user()?.uid
    const kgID = activeGraphKgID()
    if (uid && kgID !== undefined) persistFileSelection(uid, kgID, selection)
  }
  const chatAgentsQuery = useChatAgents({ enabled: directoryActive })
  const invalidateProjectOpen = (): void => {
    projectOpenRevision += 1
    setOpeningProject(null)
    setProjectError("")
  }

  // A project resolves asynchronously. Leaving and returning to the same
  // route/graph must still cancel the old navigation, not revive its result.
  createEffect(
    () => [user()?.uid, activeGraphKgID(), mainSurface()] as const,
    invalidateProjectOpen
  )
  onCleanup(() => {
    projectOpenRevision += 1
  })
  const storageQuery = useHippiusStorage(directoryActive)
  const createArtifact = useCreateAgentArtifact()
  const createGuard = createPressGuard()
  const uploadAudioArtifact = useUploadSpaceAudioArtifact()
  const recentFiles = createMemo(() => {
    recentRevision()
    const userId = user()?.uid
    const kgID = activeGraphKgID()
    return userId && kgID !== undefined ? readRecentFiles(userId, kgID) : []
  })

  // One cross-agent request, not one per agent. This surface used to ask every
  // agent in the sidebar for up to 1000 artifacts each — ~1000 requests in
  // bursts, most of them returning empty pages, all of them competing for the
  // browser's connection pool.
  // Category and search are applied IN SQL. Filtering a keyset page
  // client-side makes a full page look short and a category look empty while
  // matching rows sit behind the cursor — an account whose newest 200 files
  // are all text would see an empty Images tab despite owning hundreds.
  // Keep local matches responsive without sending every prefix to the server.
  const [settledSearch, setSettledSearch] = createSignal("")
  // Projects and bookmarks are narrowed here, over the rows already loaded. On
  // the folder cards a search looks through folder names, not files.
  const searchTerm = () =>
    category() === "projects" || category() === "bookmarks" || onFolderCards()
      ? ""
      : query().trim()
  const settling = () => !!searchTerm() && searchTerm() !== settledSearch()
  createEffect(searchTerm, (term) => {
    if (!term) {
      setSettledSearch("")
      return
    }
    const timer = setTimeout(() => setSettledSearch(term), 250)
    return () => clearTimeout(timer)
  })
  const artifactsQuery = useRecentArtifactsInfinite({
    // Stays on while a search settles: the key keeps the last settled term, so
    // nothing extra is fetched. Turning it off let a tab change pass through a
    // key with no data, and the cached list opened next then kept showing the
    // previous search's rows (DITTO-5054, DITTO-5055).
    enabled: directoryActive,
    pageSize: () => 100,
    // Legacy standalone apps were stored at apps/*.html without projectDir.
    // Ask narrowly for that path family; the user's Projects search remains a
    // local filter over the resulting app rows and aggregated projects.
    query: () =>
      category() === "projects" ? "apps/" : searchTerm() ? settledSearch() : "",
    // Mirrors artifactMatchesCategory exactly. "doc" is the server's name
    // for that function's default branch: not an image, not audio, not a
    // bookmark or memory.
    kind: () => {
      switch (category()) {
        case "images":
          return "image"
        case "audio":
          return "audio"
        case "bookmarks":
          return "bookmark"
        case "docs":
        case "projects":
          return "doc"
        // Suggested, Favorites, Folders and All span every kind.
        default:
          return undefined
      }
    },
    // Docs/Images/Audio are loose files only — the matcher returns false for a
    // projectDir row. Recents deliberately does NOT exclude project files, so
    // it must send nothing: sending false made a file opened inside a project
    // permanently unable to appear in Recents, and emptied the Projects folder
    // thumbnail, which is fed from this same query.
    project: () => {
      switch (category()) {
        case "projects":
          return false
        // The Library tabs list project files too, like Recents always did.
        case "recents":
        case "favorites":
        case "bookmarks":
        case "folders":
        case "all":
          return undefined
        default:
          return false
      }
    },
  })
  const library = useLibraryItems({
    enabled: directoryActive,
    includeHidden: () => libraryPreferences().showHidden,
  })
  const projectsQuery = useRecentProjects({
    enabled: () => directoryActive() && category() === "projects",
  })

  const appProjectTarget = (
    project: ProjectSummary
  ): SiteAppDomainTarget | null => {
    const userId = user()?.uid
    const kgID = activeGraphKgID()
    if (
      !userId ||
      kgID === undefined ||
      !canPublishProjects() ||
      project.projectType !== "app"
    )
      return null
    return { userId, kgID, projectDir: project.projectDir }
  }

  const projectPublishKey = ({
    userId,
    kgID,
    projectDir,
  }: SiteAppDomainTarget) => JSON.stringify([userId, kgID, projectDir])

  const isProjectPublishing = (project: ProjectSummary): boolean => {
    publishRevision()
    const target = appProjectTarget(project)
    return target !== null && publishingKeys.has(projectPublishKey(target))
  }

  // Turns the "Publishing" notice into the finished one. It stays in the bell,
  // and shows wherever in Ditto the person is by then. The id belongs to the
  // account that published: after an account switch, toast drops the update.
  const announcePublished = async (
    id: ToastId,
    name: string,
    serviceUrl: string
  ): Promise<void> => {
    const announce = (linkCopied: boolean) =>
      toast.success(t(msg("{{name}} is live"), { name }), {
        id,
        description: linkCopied
          ? t(msg("The link is on your clipboard."))
          : undefined,
        retention: "history",
        duration: 15_000,
        action: serviceUrl
          ? {
              label: t(msg("Open app")),
              onClick: () => void openDeployedAppInNewTab(serviceUrl, t),
            }
          : undefined,
        cancel: serviceUrl
          ? {
              label: t(msg("Copy link")),
              onClick: () => void copyDeployedAppLink(serviceUrl, t),
            }
          : undefined,
      })
    announce(false)
    if (serviceUrl && (await copyPublishedAppLink(serviceUrl))) announce(true)
  }

  const publishProjectTarget = async (
    target: SiteAppDomainTarget,
    name: string
  ): Promise<void> => {
    if (!projectScopeMatches(target)) return
    const key = projectPublishKey(target)
    if (publishingKeys.has(key)) return
    publishingKeys.add(key)
    setPublishRevision((revision) => revision + 1)
    const workspaceLabel = activeGraph().label
    const notice = toast.loading(t(msg("Publishing {{name}}"), { name }), {
      description: t(
        msg("This can take a minute. We'll tell you when it's live.")
      ),
      // Out of the way after a moment; it waits in the bell.
      duration: 6000,
    })
    try {
      const { serviceUrl } = await redeployAgentApp(
        target.userId,
        target.projectDir,
        target.kgID
      )
      if (user()?.uid !== target.userId) return
      void announcePublished(notice, name, serviceUrl)
      // An open preview of the project gets its Live app bar.
      void queryClient.invalidateQueries({
        queryKey: ["agent-artifact"],
        predicate: (query) =>
          (query.state.data as AgentArtifact | undefined)?.metadata
            ?.projectDir === target.projectDir,
      })
      if (projectScopeMatches(target)) await projectsQuery.refetch()
    } catch (error) {
      if (user()?.uid !== target.userId) return
      // notifyError files a notice of its own; it can't replace this one.
      toast.dismiss(notice)
      notifyError(error, t, {
        operation: t(msg("Couldn't publish the app")),
        where: t(msg("Library")),
        onRetry: () => {
          if (user()?.uid !== target.userId) {
            toast.error(t(msg("Account changed. Switch back and try again.")))
            return false
          }
          const graph = activeGraph()
          if (!graph.ready) {
            toast.error(
              graph.status === "missing"
                ? t(
                    msg(
                      "This workspace is unavailable. Choose another workspace."
                    )
                  )
                : t(msg("Wait for the workspace to load, then try again."))
            )
            return false
          }
          if (graph.kgID !== target.kgID) {
            toast.error(
              t(
                msg(
                  "Workspace changed. Switch back to {{label}} and try again."
                ),
                {
                  label: workspaceLabel,
                }
              )
            )
            return false
          }
          if (!graph.canWrite) {
            toast.error(t(msg("This workspace is read-only.")))
            return false
          }
          return publishProjectTarget(target, name)
        },
      })
    } finally {
      publishingKeys.delete(key)
      setPublishRevision((revision) => revision + 1)
    }
  }

  const publishProject = async (project: ProjectSummary): Promise<void> => {
    const target = appProjectTarget(project)
    if (target) await publishProjectTarget(target, project.name)
  }

  const openAppDomains = (project: ProjectSummary): void => {
    const target = appProjectTarget(project)
    if (
      !target ||
      !project.serviceURL ||
      !appDomainsEnabled() ||
      publishingKeys.has(projectPublishKey(target))
    )
      return
    setDomainsSelection({ target, name: project.name })
  }

  const previewProject = () => {
    const target = previewTarget()?.project
    if (!target) return undefined
    return queryData(projectsQuery)?.find(
      (project) =>
        project.projectDir === target.projectDir &&
        project.agentId === target.agentId
    )
  }

  const matchesQuery = (value: string): boolean =>
    matchesSearchWords(value, query())

  const fetchedArtifacts = (): AgentArtifact[] => {
    if (artifactsQuery.isPending) return []
    return (queryData(artifactsQuery)?.pages ?? []).flatMap(
      (page) => page.items
    )
  }

  const normalizedAgentId = (agentId: string): string =>
    normalizeAgentId(agentId)

  const baseAgentRoster = createMemo(() => {
    const complete = chatAgentsQuery.isSuccess
      ? (queryData(chatAgentsQuery)?.agents ?? [])
      : []
    const byId = new Map(complete.map((agent) => [agent.id, agent]))
    for (const agent of sidebarAgents()) {
      if (!byId.has(agent.id)) byId.set(agent.id, agent)
    }
    return [...byId.values()]
  })

  const unknownArtifactOwnerIds = createMemo(() => {
    if (chatAgentsQuery.isPending) return []
    const known = new Set(baseAgentRoster().map((agent) => agent.id))
    return [
      ...new Set(
        [
          ...folderArtifacts().map((artifact) => artifact.agentId),
          ...fetchedArtifacts().map((artifact) => artifact.agentId),
          ...(queryData(projectsQuery) ?? []).map((project) => project.agentId),
        ]
          .map(normalizedAgentId)
          .filter((id) => id !== "main" && !known.has(id))
      ),
    ]
  })
  const artifactOwnerAgentsQuery = useArtifactOwnerAgents(
    unknownArtifactOwnerIds,
    { enabled: directoryActive, includeDeleted: true }
  )

  const completeAgentRoster = createMemo(() => {
    // The chat-agent endpoint is the account/graph roster. The sidebar is a
    // fallback only: it is paginated by recent conversations and cannot
    // define which agents own Files.
    const byId = new Map(baseAgentRoster().map((agent) => [agent.id, agent]))
    // Old owners' names only label files and projects, so never wait for them:
    // a `queryData` read here could stay pending after the names had landed,
    // and every later update in Files, such as opening a file, waited with it.
    for (const agent of latestQueryData(artifactOwnerAgentsQuery) ?? []) {
      if (!byId.has(agent.id)) byId.set(agent.id, agent)
    }
    return [...byId.values()]
  })

  const sessionTitles = createMemo(() => {
    const names = new Map(
      sessions().map((session) => [session.id, session.title.trim()])
    )
    for (const agent of completeAgentRoster()) {
      if (!agent.name.trim()) continue
      names.set(agent.id, agent.name)
      if (agent.mainThreadId) names.set(agent.mainThreadId, agent.name)
    }
    return names
  })

  /** Ditto, or the name its owner gave it: what the sidebar calls it. */
  const mainAgentLabel = (name?: string): string =>
    mainAgentVisibleName(name, t(msg("Ditto")))

  const agentOptions = createMemo(() => {
    // This list is only rendered by Files. Keeping its large roster projection
    // subscribed while another surface is open makes an account switch walk
    // thousands of stale agent dependencies as query data becomes pending.
    // Rebuild from the current scope when Files is opened again; the selected
    // filter itself remains intact while it is hidden.
    if (!directoryActive()) return []
    return buildAgentFilterOptions({
      // Account-wide, including older agents such as Financial Advice that
      // may not appear in the currently loaded chat-sidebar pages.
      agents: completeAgentRoster(),
      mainLabel: mainAgentLabel(sessionTitles().get(MAIN_AGENT_ID)),
      artifactAgentIds: [
        ...folderArtifacts().map((artifact) => artifact.agentId),
        ...fetchedArtifacts().map((artifact) => artifact.agentId),
        ...(projectsQuery.isPending
          ? []
          : (queryData(projectsQuery) ?? []).map((project) => project.agentId)),
      ],
      sessionTitles: sessionTitles(),
      selectedId: agentFilter(),
      unknownLabel: t(msg("Unknown agent")),
      namesPending:
        chatAgentsQuery.isPending || artifactOwnerAgentsQuery.isFetching,
    })
  })

  const agentOptionById = createMemo(
    () => new Map(agentOptions().map((option) => [option.id, option]))
  )

  const agentOptionByAgentId = createMemo(() => {
    const byAgentId = new Map<string, FileAgentOption>()
    for (const option of agentOptions()) {
      for (const agentId of option.agentIds) byAgentId.set(agentId, option)
    }
    return byAgentId
  })

  /** Every agent id the current filter selects, or null for "All agents". */
  const selectedAgentIds = createMemo(() => {
    const selected = agentFilter()
    if (!selected) return null
    return new Set(agentOptionById().get(selected)?.agentIds ?? [selected])
  })

  const agentFilterLabel = (): string => {
    const selected = agentFilter()
    if (!selected) return "All agents"
    return agentOptionById().get(selected)?.label ?? "Selected agent"
  }

  /**
   * What a file row or folder badge should call an agent. Reads the roster
   * first: a thread title ("Launch") is not an agent name, and a connector
   * thread has no title worth showing at all. Empty while names load.
   */
  const agentDisplayName = (agentId: string): string => {
    const id = normalizedAgentId(agentId)
    // The server names an unnamed main agent "Main Agent" or "Main Ditto".
    if (isMainAgentID(id)) return mainAgentLabel(sessionTitles().get(id))
    return (
      agentOptionByAgentId().get(id)?.label ??
      agentTitleLabel(sessionTitles().get(id) ?? "")
    )
  }

  const matchesAgent = (agentId: string): boolean => {
    const ids = selectedAgentIds()
    return !ids || ids.has(normalizedAgentId(agentId))
  }

  createEffect(
    () => ({
      scope: `${user()?.uid ?? ""}:${activeGraphKgID() ?? ""}`,
      nextArtifacts: fetchedArtifacts().map((artifact) => snapshot(artifact)),
    }),
    ({ scope, nextArtifacts }) => {
      if (scope !== folderArtifactScope) {
        folderArtifactScope = scope
        setFolderArtifacts(nextArtifacts)
        return
      }

      if (nextArtifacts.length === 0) return
      setFolderArtifacts((current) => {
        const byKey = new Map(
          current.map((artifact) => [
            `${artifact.agentId}:${artifact.id}`,
            artifact,
          ])
        )
        nextArtifacts.forEach((artifact) => {
          byKey.set(`${artifact.agentId}:${artifact.id}`, artifact)
        })
        return [...byKey.values()]
      })
    }
  )

  const artifacts = (): AgentArtifact[] => {
    if (artifactsQuery.isPending) {
      return []
    }
    const entries = category() === "recents" ? recentFiles() : []
    const recentKeys =
      category() === "recents"
        ? new Set(
            entries.map((entry) => `${entry.agentId}:${entry.artifactId}`)
          )
        : null
    const matchingArtifacts = fetchedArtifacts()
      .filter((artifact) =>
        category() === "projects"
          ? isLegacyAppArtifact(artifact)
          : artifactMatchesCategory(artifact, category())
      )
      .filter((artifact) => matchesAgent(artifact.agentId))
      .filter(
        (artifact) =>
          !(starredOnly() || category() === "favorites") || isStarred(artifact)
      )
      .filter(
        (artifact) =>
          folderFilter() === null || fileFolder(artifact) === folderFilter()
      )
      .filter((artifact) => ownFolder() === null || isOwnFolderFile(artifact))
      .filter(
        (artifact) => !recentKeys || recentKeys.has(recentFileKey(artifact))
      )
      .filter((artifact) =>
        libraryEntryMatchesTypes(dittoLibraryEntry(artifact, 0), typeFilter())
      )
      .filter((artifact) =>
        artifactMatchesSource(artifact, sourceFilter(), user()?.uid ?? "")
      )
      .filter((artifact) =>
        matchesQuery(
          [artifact.title, artifact.path, artifact.originalFilename]
            .filter(Boolean)
            .join(" ")
        )
      )
    return category() === "recents" && sort() === "date"
      ? sortRecentArtifacts(matchingArtifacts, entries)
      : sortArtifacts(matchingArtifacts, sort())
  }

  // The last answer, while a newer one is on its way: waiting for that one here
  // would hold back the sign that the list is being read (`listRefetching`).
  const ownFolders = createMemo((): OwnFolder[] =>
    category() === "folders" && !artifactsQuery.isPending
      ? countOwnFolders(
          (latestQueryData(artifactsQuery)?.pages ?? []).flatMap(
            (page) => page.items
          )
        )
      : []
  )

  const isLibraryListing = (): boolean =>
    !FOLDER_CATEGORIES.has(category()) &&
    category() !== "folders" &&
    // Bookmarked messages aren't files: LibraryBookmarks lists them.
    category() !== "bookmarks"

  /**
   * Ditto's own files for a Library tab. Unlike `artifacts()` for Recents,
   * Suggested is not limited to files opened on this device: it is recent
   * ACTIVITY, so a file an agent just wrote counts as much as one you opened.
   */
  const libraryArtifacts = (): AgentArtifact[] => {
    if (artifactsQuery.isPending) return []
    const favoritesOnly = starredOnly() || category() === "favorites"
    return fetchedArtifacts()
      .filter((artifact) => artifactMatchesCategory(artifact, category()))
      .filter((artifact) => matchesAgent(artifact.agentId))
      .filter((artifact) => !favoritesOnly || isStarred(artifact))
      .filter(
        (artifact) =>
          folderFilter() === null || fileFolder(artifact) === folderFilter()
      )
      .filter((artifact) =>
        artifactMatchesSource(artifact, sourceFilter(), user()?.uid ?? "")
      )
  }

  /** Drive files the agent touched, narrowed by the same filters. */
  const driveEntries = (): LibraryEntry[] => {
    // Drive files belong to no Ditto agent and live in no Ditto folder.
    if (agentFilter() !== null || folderFilter() !== null) return []
    if (sourceFilter() !== "all" && sourceFilter() !== "google-drive") return []
    const favoritesOnly = starredOnly() || category() === "favorites"
    return library
      .items()
      .filter((item) => !favoritesOnly || item.favorite)
      .filter((item) => category() !== "images" || item.fileType === "image")
      .map(driveLibraryEntry)
  }

  const libraryEntries = createMemo((): LibraryEntry[] => {
    if (!isLibraryListing()) return []
    const openedAt = new Map(
      recentFiles().map((entry) => [
        `${entry.agentId}:${entry.artifactId}`,
        entry.accessedAt,
      ])
    )
    const entries = [
      ...libraryArtifacts().map((artifact) =>
        dittoLibraryEntry(artifact, openedAt.get(recentFileKey(artifact)) ?? 0)
      ),
      ...driveEntries(),
    ]
      .filter((entry) => libraryEntryMatchesTypes(entry, typeFilter()))
      .filter((entry) => libraryEntryMatchesQuery(entry, query()))
    return category() === "recents"
      ? suggestedLibraryEntries(entries, sort())
      : sortLibraryEntries(entries, sort())
  })

  const isEntryFavorite = (entry: LibraryEntry): boolean =>
    entry.source === "ditto" ? isStarred(entry.artifact) : entry.item.favorite

  const toggleEntryFavorite = (entry: LibraryEntry): void => {
    if (entry.source === "ditto") toggleStarred(entry.artifact)
    else void library.setFavorite(entry.item, !entry.item.favorite)
  }

  const openLibraryEntry = (entry: LibraryEntry): void => {
    if (entry.source === "ditto") {
      openArtifact(entry.artifact)
      return
    }
    const url = safeDriveURL(entry.item.webUrl)
    if (!url) {
      toast.error("This file has no Google Drive link.")
      return
    }
    window.open(url, "_blank", "noopener,noreferrer")
  }

  const projects = (): ProjectSummary[] => {
    if (
      !directoryActive() ||
      category() !== "projects" ||
      projectsQuery.isPending
    ) {
      return []
    }
    const matchingProjects = [...(queryData(projectsQuery) ?? [])]
      .filter(() => !starredOnly() && folderFilter() === null)
      .filter((project) => matchesAgent(project.agentId))
      .filter(() => sourceFilter() === "all" || sourceFilter() === "generated")
      .filter((project) =>
        matchesQuery(
          [
            project.name,
            project.description,
            project.projectDir,
            project.projectType,
          ]
            .filter(Boolean)
            .join(" ")
        )
      )
    return sortProjects(matchingProjects, sort())
  }

  const projectRows = createMemo(() => groupCodeRuns(projects()))

  const folderTotalScope = () =>
    `${user()?.uid ?? ""}:${activeGraphKgID() ?? ""}:${category()}`
  // A search replaces the loaded files with its results, so the total from
  // before the search is kept until the search is cleared.
  const heldFolderTotal = createMemo(
    (
      previous?: { scope: string; count: number; more: boolean } | null
    ): { scope: string; count: number; more: boolean } | null => {
      const scope = folderTotalScope()
      if (searchTerm()) return previous?.scope === scope ? previous : null
      if (
        artifactsQuery.isPending ||
        (category() === "projects" && projectsQuery.isPending)
      )
        return null
      const files = fetchedArtifacts()
      const more = !!artifactsQuery.hasNextPage
      if (category() === "projects") {
        const count =
          files.filter(isLegacyAppArtifact).length +
          groupCodeRuns(queryData(projectsQuery) ?? []).length
        return { scope, count, more }
      }
      const opened =
        category() === "recents"
          ? new Set(
              recentFiles().map(
                (entry) => `${entry.agentId}:${entry.artifactId}`
              )
            )
          : null
      const count = files.filter(
        (artifact) =>
          artifactMatchesCategory(artifact, category()) &&
          (!opened || opened.has(recentFileKey(artifact)))
      ).length
      return { scope, count, more }
    }
  )

  /**
   * Category, search and project-ness are narrowed IN SQL. Agent and source
   * cannot be: /api/v5/artifacts/recent takes no agent param, and
   * "shared with me" is a comparison against the caller's own uid. So those
   * two are applied to whatever pages happen to be loaded — and judging a
   * whole account by page one is how "No files from Telegram" appeared for
   * someone who has plenty: a chat app's files are usually older than the
   * main agent's, so they sit behind the cursor.
   */
  const clientSideFilterActive = () =>
    agentFilter() !== null ||
    sourceFilter() !== "all" ||
    starredOnly() ||
    folderFilter() !== null ||
    typeFilter().size > 0 ||
    category() === "favorites"

  // More than a screenful, so the list can scroll and load the rest that way.
  // Stopping at the first match would leave a short list that has more files
  // but no way to scroll to them.
  const FILTER_DRAIN_TARGET_ROWS = 40
  // Bounded: a filter that matches nothing must not walk a whole corpus.
  const FILTER_DRAIN_MAX_PAGES = 20
  const [drainedPages, setDrainedPages] = createSignal(0)

  // Each filter scope gets its own budget, so switching agents starts fresh.
  createEffect(
    () => [
      agentFilter(),
      sourceFilter(),
      starredOnly(),
      folderFilter(),
      typeFilter(),
      category(),
      query(),
    ],
    () => {
      setDrainedPages(0)
    }
  )

  const visibleRowCount = (): number =>
    isLibraryListing()
      ? libraryEntries().length
      : artifacts().length + projectRows().length

  const driveListingActive = () =>
    isLibraryListing() &&
    agentFilter() === null &&
    folderFilter() === null &&
    (sourceFilter() === "all" || sourceFilter() === "google-drive")

  // Drive has its own listing. More Ditto pages cannot add Drive results.
  const hasMoreFiles = () =>
    !settling() &&
    sourceFilter() !== "google-drive" &&
    !!artifactsQuery.hasNextPage

  /**
   * Projects always narrows its pages here: the server finds every path with
   * "apps/" in it, and only the old single-file apps among them are shown.
   */
  const narrowsPagesHere = () =>
    clientSideFilterActive() || category() === "projects"

  /** True while pages are being pulled purely to satisfy a client-side filter. */
  const filterDraining = () =>
    !settling() &&
    narrowsPagesHere() &&
    !artifactsQuery.isError &&
    !(driveListingActive() && library.isError()) &&
    !(category() === "projects" && projectsQuery.isError) &&
    // Drive is the whole answer to a Google Drive source filter; paging
    // Ditto's feed cannot add anything to it.
    sourceFilter() !== "google-drive" &&
    visibleRowCount() < FILTER_DRAIN_TARGET_ROWS &&
    drainedPages() < FILTER_DRAIN_MAX_PAGES &&
    (!!artifactsQuery.hasNextPage || artifactsQuery.isFetchingNextPage)

  createEffect(
    () =>
      directoryActive() &&
      filterDraining() &&
      !artifactsQuery.isFetchingNextPage &&
      !!artifactsQuery.hasNextPage,
    (drain) => {
      if (!drain) return
      setDrainedPages((count) => count + 1)
      void artifactsQuery.fetchNextPage()
    }
  )

  const categoryPending = () =>
    settling() ||
    artifactsQuery.isPending ||
    (category() === "projects" && projectsQuery.isPending)
  const categoryError = () =>
    category() === "projects"
      ? projectsQuery.isError || artifactsQuery.isError
      : artifactsQuery.isError || (driveListingActive() && library.isError())
  const categoryEmpty = () =>
    category() === "projects"
      ? projects().length === 0 && artifacts().length === 0
      : isLibraryListing()
        ? libraryEntries().length === 0
        : artifacts().length === 0
  const categoryLabel = () =>
    FILE_CATEGORIES.find((item) => item.id === category())?.label ?? "Files"
  const sourceFilterLabel = () =>
    FILE_SOURCE_FILTERS.find((item) => item.id === sourceFilter())?.label ?? ""

  const storageDetail = (): string => {
    if (storageQuery.isPending) return ""
    if (!queryData(storageQuery)?.configured) return ""
    if (storageQuery.isError) return "DittoStorage unavailable"
    if (!queryData(storageQuery)?.enabled) return "Storage paused"
    if (queryData(storageQuery)?.credentialState === "reconnect_required")
      return "Reconnect DittoStorage in Settings"
    return queryData(storageQuery)?.bucket || "DittoStorage connected"
  }

  // DittoStorage is BYOK and entirely optional, so "not connected" is the
  // ordinary state, not a problem. Reporting it as a status made the Files
  // surface look like it was waiting on a connection it never needs. Only a
  // storage the user actually set up can say anything here, and only when
  // something is genuinely wrong with it.
  const storageStatus = (): string => {
    if (storageQuery.isPending) return ""
    if (!queryData(storageQuery)?.configured) return ""
    if (storageQuery.isError) return "DittoStorage unavailable"
    if (!queryData(storageQuery)?.enabled) return "DittoStorage paused"
    if (queryData(storageQuery)?.credentialState === "reconnect_required")
      return "DittoStorage needs attention"
    return "DittoStorage connected"
  }

  const showList = (
    nextCategory: FileCategory = category(),
    nextFolder: string | null = ownFolder()
  ): void => {
    if (deferSurfaceLeave(() => showList(nextCategory, nextFolder))) return
    invalidateProjectOpen()
    persistSelection(null)
    publishRoute(null, null, nextCategory, nextFolder)
    const closePreview = () => {
      setRightSidebarOpen(false)
      setPreviewTarget(null)
      setSelectedArtifact(null)
      setView("list")
    }

    if (rightSidebarOpen()) {
      closePreview()
    } else {
      closePreview()
    }
  }

  const showCreate = (): void => {
    if (deferSurfaceLeave(() => showCreate())) return
    invalidateProjectOpen()
    persistSelection(null)
    publishRoute()
    setRightSidebarOpen(false)
    setPreviewTarget(null)
    setSelectedArtifact(null)
    setView("create")
    surfaces.openFiles({ workspaceId: null })
  }

  const selectCategory = (nextCategory: FileCategory): void => {
    if (deferSurfaceLeave(() => selectCategory(nextCategory))) return
    if (nextCategory === "recents")
      setRecentRevision((revision) => revision + 1)
    setCategory(nextCategory)
    setFolderFilter(null)
    leaveDriveFolder()
    showList(nextCategory, null)
  }

  const openOwnFolder = (path: string): void => {
    if (deferSurfaceLeave(() => openOwnFolder(path))) return
    setCategory("folders")
    setFolderFilter(path)
    // The search found the folder by its name; its files needn't match it.
    setQuery("")
    leaveDriveFolder()
    showList("folders", path)
  }

  const openDriveFolder = (): void => {
    if (deferSurfaceLeave(openDriveFolder)) return
    selectCategory("all")
    setSourceFilter("google-drive")
    driveFolderOpen = true
  }

  createEffect(
    () => (directoryActive() ? requestedFilesNavigation() : null),
    (request) => {
      if (!request) return
      const applyRequest = () => {
        clearRequestedFilesNavigation()
        showList(category(), null)
        if (request.view === "projects" || request.view === "recents") {
          setCategory(request.view)
          publishRoute(null, null, request.view)
        }
        if ("workspaceId" in request)
          setAgentFilter(request.workspaceId ?? null)
        setSourceFilter("all")
        setStarredOnly(false)
        setFolderFilter(null)
        setQuery("")
      }
      if (!deferSurfaceLeave(applyRequest)) applyRequest()
    }
  )

  const recentAccessedAt = (artifact: AgentArtifact): number =>
    recentFileAccessedAt(artifact, recentFiles())

  /**
   * The keys of every file in this space, or null while that isn't known: the
   * list is loading, searched, narrowed to a kind, or has more pages.
   */
  const everyListedFile = (): ReadonlySet<string> | null => {
    if (
      !directoryActive() ||
      !["recents", "favorites", "folders", "all"].includes(category()) ||
      searchTerm() ||
      artifactsQuery.isPending ||
      artifactsQuery.isFetching ||
      artifactsQuery.isError ||
      artifactsQuery.hasNextPage
    )
      return null
    return new Set(fetchedArtifacts().map(recentFileKey))
  }

  const noteOpenedArtifact = (
    artifact: AgentArtifact,
    refresh = true
  ): void => {
    const userId = user()?.uid
    const kgID = activeGraphKgID()
    if (!userId || kgID === undefined) return
    recordRecentFile(
      userId,
      kgID,
      artifact,
      undefined,
      undefined,
      everyListedFile()
    )
    if (refresh) setRecentRevision((revision) => revision + 1)
  }

  const openArtifact = (
    artifact: AgentArtifact,
    project?: FilePreviewTarget["project"],
    startTyping?: boolean
  ): void => {
    if (deferSurfaceLeave(() => openArtifact(artifact, project, startTyping)))
      return
    invalidateProjectOpen()
    // `fileURL` is the durable storage address with its signature stripped,
    // so private buckets answer it with 403 (DITTO-2388). Show the signed or
    // sealed preview the API minted for this read, like every other opener.
    const imageURL = isImageArtifact(artifact) ? artifactOpenURL(artifact) : ""
    if (imageURL) {
      // Snapshot the visible collection before recording the open reorders Recents.
      // Keeping the library mounted also keeps its filters, focus and scroll.
      const kg = activeGraphKgID()
      const gallery = artifacts()
        .filter((file) => isImageArtifact(file))
        .flatMap((file) => {
          const url = artifactOpenURL(file)
          return url
            ? [
                {
                  url,
                  thumbnailURL: safeBrowserURL(file.previewURL) || url,
                  filename: previewTitle(file),
                  contentType: file.contentType,
                  sizeBytes: file.sizeBytes,
                  artifact: {
                    ...file,
                    kg,
                    agentName: agentDisplayName(file.agentId),
                  },
                },
              ]
            : []
        })
      handleImageClick(imageURL, {
        // The viewer only shows this name; a download asks the server for its
        // own. `originalFilename` keeps the uploaded name after a rename.
        filename: previewTitle(artifact),
        contentType: artifact.contentType,
        sizeBytes: artifact.sizeBytes,
        artifact: {
          ...artifact,
          kg,
          agentName: agentDisplayName(artifact.agentId),
        },
        gallery,
      })
      // Keep the focused row mounted while the image overlay is open. The
      // persisted order is picked up when Recents is entered again.
      noteOpenedArtifact(artifact, category() !== "recents")
      return
    }
    setRightSidebarOpen(false)
    cancelFilePreviewFocusReturn()
    if (!project) {
      rememberFilePreviewReturnFocusOrigin({ requireFilesSurface: true })
    }
    noteOpenedArtifact(artifact)
    persistSelection({ artifactId: artifact.id, agentId: artifact.agentId })
    publishRoute(artifact.id, artifact.agentId)
    const detached = snapshot(artifact)
    setSelectedArtifact(detached)
    setPreviewTarget({
      artifactId: detached.id,
      agentId: detached.agentId,
      artifact: detached,
      project,
      startTyping,
    })
    setView("editor")
    surfaces.openFiles({
      workspaceId: artifact.agentId === "main" ? null : artifact.agentId,
    })
  }

  const openArtifactById = (
    artifactId: string,
    agentId: string | null
  ): void => {
    const id = artifactId.trim()
    if (!id) return
    if (deferSurfaceLeave(() => openArtifactById(id, agentId))) return
    const inChatDetails = rightSidebarOpen()
    invalidateProjectOpen()
    cancelFilePreviewFocusReturn()
    rememberFilePreviewReturnFocusOrigin({ requireFilesSurface: true })
    persistSelection({ artifactId: id, agentId })
    publishRoute(id, agentId)
    // Without an owning agent the detail read fans out across every known
    // session rather than guessing "main" and 404ing on an agent's file.
    setSelectedArtifact(null)
    setPreviewTarget({
      artifactId: id,
      agentId: agentId?.trim() || ALL_AGENT_ARTIFACTS_ID,
      artifact: null,
      inChatDetails,
    })
    setView("editor")
    if (inChatDetails) {
      setRightPaneTab("files")
    } else {
      surfaces.openFiles({
        workspaceId: agentId && agentId !== "main" ? agentId : null,
      })
    }
  }

  createEffect(filePreviewRequest, (request) => {
    if (!request) return
    clearFilePreviewRequest()
    openArtifactById(request.artifactId, request.agentId)
  })

  createEffect(
    () => [user()?.uid, activeGraphKgID()] as const,
    (_value, previous) => {
      if (previous === undefined) return
      // Never carry a seeded file or pending selection into another principal/graph.
      cancelFilePreviewFocusReturn()
      clearPendingFilePreviewReturnFocusOrigin()
      setPreviewTarget(null)
      setSelectedArtifact(null)
      setView("list")
      closeAppDomains()
    }
  )

  createEffect(
    () =>
      [
        filesRouteState(),
        user()?.uid,
        activeGraphKgID(),
        mainSurface(),
      ] as const,
    ([route, uid, kgID, surface]) => {
      if (surface !== "files" || !uid || kgID === undefined) return
      if (filePreviewRequest() || requestedFilesNavigation()) return
      const target = previewTarget()
      const owner = route.ownerAgentId || ALL_AGENT_ARTIFACTS_ID
      const folder =
        route.category === "folders" ? (route.folder ?? null) : null
      if (
        category() === route.category &&
        ownFolder() === folder &&
        (route.artifactId
          ? target?.artifactId === route.artifactId &&
            target?.agentId === owner &&
            !target.inChatDetails
          : !target)
      )
        return
      const applyRoute = () => {
        invalidateProjectOpen()
        if (route.category !== category()) leaveDriveFolder()
        if (route.category === "folders" || ownFolder() !== null)
          setFolderFilter(folder)
        setCategory(route.category)
        setSelectedArtifact(null)
        setPreviewTarget(
          route.artifactId
            ? {
                artifactId: route.artifactId,
                agentId: owner,
                artifact: null,
              }
            : null
        )
        setView(route.artifactId ? "editor" : "list")
      }
      if (!deferSurfaceLeave(applyRoute)) applyRoute()
    }
  )

  const openProject = async (project: ProjectSummary): Promise<void> => {
    invalidateProjectOpen()
    cancelFilePreviewFocusReturn()
    rememberFilePreviewReturnFocusOrigin({ requireFilesSurface: true })
    const revision = projectOpenRevision
    const userId = user()?.uid
    const surface = mainSurface()
    setOpeningProject(project.projectDir)
    // main's useActiveGraphKgID reports undefined until the alias resolves;
    // opening a project against an unresolved workspace would read the wrong graph.
    const kgID = activeGraphKgID()
    const target = { projectDir: project.projectDir, agentId: project.agentId }
    const stillCurrent = (): boolean =>
      revision === projectOpenRevision &&
      user()?.uid === userId &&
      activeGraphKgID() === kgID &&
      mainSurface() === surface
    if (kgID === undefined) {
      setOpeningProject(null)
      setProjectError("Loading your workspace — try again in a moment.")
      return
    }
    try {
      const artifact = await loadProjectEntrypoint(project, kgID)
      if (!stillCurrent()) return
      if (!artifact) {
        setProjectError(`${project.name} has no files to open.`)
        return
      }
      openArtifact(artifact, target)
    } catch (error) {
      if (!stillCurrent()) return
      console.error("Failed to open V2 project:", error)
      setProjectError(`${project.name} could not be opened.`)
    } finally {
      if (revision === projectOpenRevision) setOpeningProject(null)
    }
  }

  const createDocument = async (kind?: "spreadsheet"): Promise<void> => {
    if (deferSurfaceLeave(() => void createDocument(kind))) return
    const uid = user()?.uid
    const kgID = activeGraphKgID()
    if (!uid || kgID === undefined) return
    // A double-click presses the menu item twice before the menu closes. A
    // document and a spreadsheet are separate requests: the newer one opens.
    const press = kind ?? "document"
    if (!createGuard.take(press)) return
    try {
      // Project opens and document creation compete for the same preview.
      // Let a later navigation win without cancelling the creation itself.
      invalidateProjectOpen()
      const revision = projectOpenRevision
      const surface = mainSurface()
      const folder = ownFolder()
      const artifact = await createArtifact.mutate({
        agentId: "main",
        kg: kgID,
        title: kind === "spreadsheet" ? "Untitled.xlsx" : "Untitled document",
        path:
          kind === "spreadsheet"
            ? workbookPath(folder)
            : pathInFolder(
                folder,
                `Untitled document ${newDocumentPathId()}.md`
              ),
        artifactType: "markdown",
        ...(kind === "spreadsheet"
          ? {
              metadata: {
                workbookFormat: "xlsx",
                workbookFilename: "Untitled.xlsx",
              },
            }
          : {}),
        fileType: "md",
        contentType: "text/markdown",
        content: "",
      })
      if (
        revision === projectOpenRevision &&
        user()?.uid === uid &&
        activeGraphKgID() === kgID &&
        mainSurface() === surface
      )
        openArtifact(artifact, undefined, true)
    } finally {
      createGuard.release(press)
    }
  }

  const uploadFiles = async (files: FileList | null): Promise<void> => {
    if (!files?.length) return
    const uid = user()?.uid
    const kgID = activeGraphKgID()
    if (!uid || kgID === undefined) {
      if (uploadInputRef) uploadInputRef.value = ""
      return
    }
    const sameScope = () => user()?.uid === uid && activeGraphKgID() === kgID
    // Uploads may finish after the user has moved on. Observe navigation
    // without cancelling a pending project or document if the upload fails.
    const revision = projectOpenRevision
    const surface = mainSurface()
    const initialFolderRevision = folderRevision
    // New files go into the folder that is open when they are added.
    const folder = ownFolder()
    let nextCategory = category()
    let uploadedCount = 0
    // Files that still need a confirmation. Audio that is indexed into a Space
    // reports its own result.
    const unconfirmedNames: string[] = []
    const reportFailure = (cause: unknown, name: string): void => {
      notifyError(cause, t, {
        operation: t(msg("Couldn't upload {{name}}"), { name }),
        where: "Library upload",
      })
    }
    try {
      for (const file of Array.from(files)) {
        let confirmed = false
        // Until the file is read, a failure is about the file itself and its
        // own message says what is wrong with it.
        let fileRead = false
        const wordFormatError = validateDocxFilename(file)
        if (wordFormatError) {
          if (sameScope()) toast.error(wordFormatError)
          continue
        }
        const isWordDoc = isDocxFile(file)
        if (isWordDoc && !docxEnabled()) {
          if (sameScope()) {
            toast.error(
              t(msg("Word (.docx) documents are not enabled on this account."))
            )
          }
          continue
        }
        if (isWordDoc && file.size > DOCX_MAX_COMPRESSED_BYTES) {
          if (sameScope()) {
            toast.error(
              t(msg("This Word file is larger than the 25 MB limit."))
            )
          }
          continue
        }
        const extension = file.name.includes(".")
          ? file.name.split(".").pop()
          : ""
        const isTextFile =
          !isWordDoc &&
          (file.type.startsWith("text/") ||
            TEXT_FILE_EXTENSIONS.has(extension?.toLowerCase() ?? ""))
        const textArtifactType =
          file.type === "text/html" ||
          ["html", "htm"].includes(extension?.toLowerCase() ?? "")
            ? "html"
            : file.type === "text/csv" || extension?.toLowerCase() === "csv"
              ? "csv"
              : "markdown"
        const textSuffix =
          textArtifactType === "markdown" ? "md" : textArtifactType
        // Text imports become editable documents. The backend requires a suffix
        // matching that document kind; retain the original name as the title.
        const uploadPath =
          isTextFile && !file.name.toLowerCase().endsWith(`.${textSuffix}`)
            ? `${file.name}.${textSuffix}`
            : file.name
        let createdArtifact: AgentArtifact
        if (extension?.toLowerCase() === "xlsx") {
          try {
            const { readWorkbook, workbookLibrarySnapshot } =
              await import("../workbook/workbookEngine")
            const workbook = await readWorkbook(await file.arrayBuffer())
            fileRead = true
            const principal = user()
            if (!principal || !sameScope()) return
            const uploaded = await uploadFile(file, "workbooks", {
              user: principal,
            })
            if (uploaded instanceof Error) throw uploaded
            if (!sameScope()) return
            createdArtifact = await createArtifact.mutate({
              suppressErrorToast: true,
              kg: kgID,
              agentId: "main",
              title: file.name,
              path: workbookPath(folder),
              artifactType: "markdown",
              fileType: "md",
              contentType: "text/markdown",
              content: `# ${file.name}\n\nExcel workbook. Download: ${uploaded.fileURL}\n\n\`\`\`json\n${workbookLibrarySnapshot(workbook)}\n\`\`\``,
              metadata: {
                workbookFormat: "xlsx",
                workbookFileURL: uploaded.fileURL,
                workbookFilename: file.name,
                workbookFileID: uploaded.fileID,
              },
            })
          } catch (cause) {
            if (!sameScope()) return
            if (fileRead) reportFailure(cause, file.name)
            else
              toast.error(
                cause instanceof Error
                  ? cause.message
                  : "Could not upload this workbook."
              )
            continue
          }
        } else if (isAudioUploadFile(file)) {
          if (file.size > MAX_AUDIO_ARTIFACT_UPLOAD_BYTES) {
            if (sameScope()) {
              toast.error(
                t(msg("This audio file is larger than the 200 MiB limit."))
              )
            }
            continue
          }
          try {
            const uploadedAudio = await uploadAudioArtifact.mutate({
              kg: kgID,
              agentId: "main",
              file,
              title: file.name,
              path: pathInFolder(folder, uploadPath),
              ingestToGraph: Boolean(parseSpaceAppIdFromKg(kgID)),
              suppressErrorToast: true,
              keepBoth: true,
            })
            if (!sameScope()) return
            createdArtifact = uploadedAudio.artifact
            const savedName = createdArtifact.title || file.name
            confirmed = Boolean(
              uploadedAudio.ingestJob ||
              uploadedAudio.ingestError ||
              parseSpaceAppIdFromKg(kgID)
            )
            if (uploadedAudio.ingestJob) {
              toast.success(
                t(
                  msg("Uploaded {{name}} and queued indexing for Course Coach"),
                  { name: savedName }
                )
              )
            } else if (uploadedAudio.ingestError) {
              toast.error(
                `Uploaded ${savedName}, but indexing could not start: ${uploadedAudio.ingestError}`
              )
            } else if (parseSpaceAppIdFromKg(kgID)) {
              toast.error(
                t(msg("Audio uploaded, but indexing status is unknown."))
              )
            }
          } catch (cause) {
            if (!sameScope()) return
            reportFailure(cause, file.name)
            continue
          }
        } else {
          try {
            const text = isTextFile ? await file.text() : ""
            // A binary file with a text ending, such as a binary ".log".
            if (text.includes("\0")) {
              throw new DittoBackendError({
                status: 400,
                message: "The file's content isn't text",
                code: "artifact_type_unsupported",
              })
            }
            const content = isTextFile
              ? { content: text }
              : isWordDoc
                ? { contentBase64: await encodeValidatedDocxFileInWorker(file) }
                : {
                    contentBase64: arrayBufferToBase64(
                      await file.arrayBuffer()
                    ),
                  }
            fileRead = true
            if (!sameScope()) return
            createdArtifact = await createArtifact.mutate({
              suppressErrorToast: true,
              keepBoth: true,
              kg: kgID,
              agentId: "main",
              title: file.name,
              path: pathInFolder(folder, uploadPath),
              artifactType: file.type.startsWith("image/")
                ? "image"
                : isTextFile
                  ? textArtifactType
                  : "attachment",
              fileType: isWordDoc ? "docx" : extension || file.type,
              contentType: isWordDoc
                ? DOCX_CONTENT_TYPE
                : file.type || "application/octet-stream",
              originalFilename: file.name,
              ...content,
            })
          } catch (cause) {
            if (!sameScope()) return
            if (isWordDoc && !fileRead) toast.error(getErrorMessage(cause))
            else reportFailure(cause, file.name)
            continue
          }
        }
        if (!sameScope()) return
        uploadedCount += 1
        // Name the file as the Library lists it, never by its storage path. A
        // second "notes.txt" is saved as "notes (2).txt".
        if (!confirmed)
          unconfirmedNames.push(createdArtifact.title || file.name)
        const uploadedType = createdArtifact.contentType.trim().toLowerCase()
        if (FOLDER_CATEGORIES.has(category())) {
          // Inside a folder, follow the file to the folder that shows it.
          // The server sniffs binary bytes; browser MIME may be empty or generic.
          if (uploadedType.startsWith("image/")) nextCategory = "images"
          else if (uploadedType.startsWith("audio/")) nextCategory = "audio"
          else if (uploadedType.startsWith("video/")) nextCategory = "all"
          else nextCategory = "docs"
        } else if (
          category() === "favorites" ||
          category() === "bookmarks" ||
          category() === "folders" ||
          (category() === "images" && !uploadedType.startsWith("image/"))
        ) {
          // A Library tab that would not list the new file hands over to All.
          nextCategory = "all"
        }
      }
      if (uploadedCount > 0 && sameScope()) {
        if (
          revision === projectOpenRevision &&
          mainSurface() === surface &&
          folderRevision === initialFolderRevision
        ) {
          if (folder !== null && ownFolder() === folder) openOwnFolder(folder)
          else selectCategory(nextCategory)
        }
        if (unconfirmedNames.length === 1) {
          toast.success(
            t(msg("Uploaded {{name}}"), { name: unconfirmedNames[0] })
          )
        } else if (unconfirmedNames.length > 1) {
          toast.success(
            t(msg("Uploaded {{count}} files"), {
              count: unconfirmedNames.length,
            })
          )
        }
      }
    } finally {
      if (uploadInputRef) uploadInputRef.value = ""
    }
  }

  const openUploadPicker = (): void => {
    if (deferSurfaceLeave(() => openUploadPicker())) return
    // Keep the library where it is if the system picker is cancelled. A
    // successful upload chooses its real category in uploadFiles above.
    uploadInputRef?.click()
  }

  return (
    <FilesDirectoryContext
      value={{
        view,
        category,
        agentFilter,
        agentFilterLabel,
        agentOptions,
        agentDisplayName,
        sourceFilter,
        sourceFilterLabel,
        sort,
        // The view is a device choice; an older per-graph choice still
        // applies until one is made on this device.
        layout: () => libraryPreferences().layout ?? preferences().layout,
        selectLayout: (layout) =>
          updateLibraryPreferences((current) => ({ ...current, layout })),
        starredOnly,
        setStarredOnly,
        isStarred,
        toggleStarred,
        folderFilter,
        folderOptions: () =>
          [...new Set(fetchedArtifacts().map(fileFolder))].sort((left, right) =>
            left.localeCompare(right)
          ),
        knownFolders: () =>
          [
            ...new Set(
              folderArtifacts()
                // A project's folders belong to its code, and bookmarks
                // aren't files.
                .filter(isInNamedFolder)
                .map(fileFolder)
            ),
          ].sort((left, right) => left.localeCompare(right)),
        selectFolderFilter: setFolderFilter,
        ownFolders,
        ownFolder,
        openOwnFolder,
        filtersActive,
        clearFilters,
        selectedArtifact,
        query,
        setQuery,
        artifacts,
        folderArtifacts: () =>
          folderArtifacts().filter((artifact) =>
            matchesAgent(artifact.agentId)
          ),
        projects,
        projectRows,
        folderTotal: heldFolderTotal,
        categoryLabel,
        categoryPending,
        categoryError,
        retryListing: () => {
          setDrainedPages(0)
          void artifactsQuery.refetch()
          if (driveListingActive()) void library.refetch()
          if (category() === "projects") void projectsQuery.refetch()
        },
        categoryEmpty,
        filterDraining,
        openingProject,
        projectError,
        storageDetail,
        storageStatus,
        createPending: () => createArtifact.isPending,
        listRefetching: () =>
          artifactsQuery.isFetching && !artifactsQuery.isFetchingNextPage,
        listCurrent: () =>
          artifactsQuery.isSuccess &&
          !artifactsQuery.isFetching &&
          !artifactsQuery.isStale,
        showList,
        showCreate,
        selectCategory,
        selectAgentFilter: setAgentFilter,
        selectSourceFilter: setSourceFilter,
        openDriveFolder,
        driveFolderEmpty: () =>
          sourceFilter() === "google-drive" &&
          library.available() &&
          library.items().length === 0,
        selectSort,
        recentAccessedAt,
        openArtifact,
        openArtifactById,
        previewTarget,
        previewProject,
        noteOpenedArtifact,
        openProject,
        canPublishProjects,
        isProjectPublishing,
        publishProject,
        appDomainsEnabled,
        appDomainsProject,
        openAppDomains,
        closeAppDomains,
        createDocument,
        openUploadPicker,
        hasMoreFiles,
        listKey: () =>
          JSON.stringify([
            folderTotalScope(),
            query(),
            agentFilter(),
            sourceFilter(),
            starredOnly(),
            folderFilter(),
            [...typeFilter()],
          ]),
        loadingMoreFiles: () => artifactsQuery.isFetchingNextPage,
        // Scrolling near the end of the list asks for one more page.
        loadMoreFiles: () => {
          if (hasMoreFiles() && !artifactsQuery.isFetchingNextPage) {
            void artifactsQuery.fetchNextPage()
          }
        },
        libraryTab: () => libraryTabForCategory(category()),
        typeFilter,
        toggleTypeFilter,
        libraryEntries,
        isEntryFavorite,
        toggleEntryFavorite,
        setDriveItemHidden: (item, hidden) =>
          void library.setHidden(item, hidden),
        openLibraryEntry,
        driveAvailable: library.available,
        driveSource: library.driveSource,
        setDriveEnabled: (enabled) => {
          const source = library.driveSource()
          if (source) void library.setSourceEnabled(source.provider, enabled)
          if (!enabled && sourceFilter() === "google-drive")
            setSourceFilter("all")
        },
        showHidden: () => libraryPreferences().showHidden,
        setShowHidden: (showHidden) =>
          updateLibraryPreferences((current) => ({ ...current, showHidden })),
      }}
    >
      {props.children}
      <input
        ref={(element) => {
          uploadInputRef = element
        }}
        class="visually-hidden"
        type="file"
        multiple
        tabindex="-1"
        aria-hidden="true"
        onChange={(event) => void uploadFiles(event.currentTarget.files)}
        aria-label="Upload files from device"
      />
    </FilesDirectoryContext>
  )
}

export function useFilesDirectory(): FilesDirectory {
  const directory = useContext(FilesDirectoryContext)
  if (!directory) {
    throw new Error(
      "useFilesDirectory must be used within FilesDirectoryProvider"
    )
  }
  return directory
}
