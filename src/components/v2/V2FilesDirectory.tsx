import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  type JSX,
  on,
  onCleanup,
  useContext,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  loadV2ProjectEntrypoint,
  V2_FILE_CATEGORIES,
  V2_FILE_SOURCE_FILTERS,
  v2ArtifactMatchesCategory,
  v2ArtifactMatchesSource,
  type V2FileCategory,
  type V2FileSort,
  type V2FileSourceFilter,
  type V2FilesView,
  type V2ProjectSummary,
  v2SortArtifacts,
  v2SortProjects,
} from "@/components/v2/v2FilesState"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useCreateAgentArtifact,
  useRecentArtifactsInfinite,
  useRecentProjects,
} from "@/hooks/useAgentArtifacts"
import { useHippiusStorage } from "@/hooks/useHippiusStorage"
import {
  rightSidebarOpen,
  setRightPaneTab,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import {
  clearRequestedFilesNavigation,
  mainSurface,
  requestedFilesNavigation,
} from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import {
  clearV2FilePreviewRequest,
  v2FilePreviewRequest,
} from "@/lib/v2FilePreview"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import {
  readV2RecentFiles,
  recordV2RecentFile,
  v2RecentFileAccessedAt,
  v2RecentFileKey,
  v2SortRecentArtifacts,
} from "@/lib/v2RecentFiles"

interface V2FilesDirectory {
  view: Accessor<V2FilesView>
  category: Accessor<V2FileCategory>
  agentFilter: Accessor<string | null>
  agentFilterLabel: Accessor<string>
  agentOptions: Accessor<ReadonlyArray<{ id: string; label: string }>>
  sourceFilter: Accessor<V2FileSourceFilter>
  sourceFilterLabel: Accessor<string>
  sort: Accessor<V2FileSort>
  selectedArtifact: Accessor<AgentArtifact | null>
  query: Accessor<string>
  setQuery: (value: string) => void
  artifacts: Accessor<AgentArtifact[]>
  folderArtifacts: Accessor<AgentArtifact[]>
  projects: Accessor<V2ProjectSummary[]>
  categoryLabel: Accessor<string>
  categoryPending: Accessor<boolean>
  categoryError: Accessor<boolean>
  categoryEmpty: Accessor<boolean>
  openingProject: Accessor<string | null>
  projectError: Accessor<string>
  storageDetail: Accessor<string>
  storageStatus: Accessor<string>
  createPending: Accessor<boolean>
  showList: () => void
  showCreate: () => void
  selectCategory: (category: V2FileCategory) => void
  selectAgentFilter: (agentId: string | null) => void
  selectSourceFilter: (source: V2FileSourceFilter) => void
  selectSort: (sort: V2FileSort) => void
  recentAccessedAt: (artifact: AgentArtifact) => number
  openArtifact: (artifact: AgentArtifact) => void
  /**
   * Open a file the caller only has ids for — a chat-feed artifact card, a
   * `ditto://artifact` markdown link, an agent-task output. The previewer
   * fetches the detail itself, so the file need not be in the current listing.
   */
  openArtifactById: (artifactId: string, agentId: string | null) => void
  /** The file the previewer should show, once one has been requested. */
  previewTarget: Accessor<V2FilePreviewTarget | null>
  /** Records a by-id open in Recents once its detail has resolved. */
  noteOpenedArtifact: (artifact: AgentArtifact) => void
  openProject: (project: V2ProjectSummary) => Promise<void>
  createDocument: () => Promise<void>
  openUploadPicker: () => void
  /** True while more rows exist behind the cursor. */
  hasMoreFiles: Accessor<boolean>
  /** True while the next page is in flight. */
  loadingMoreFiles: Accessor<boolean>
  /** Fetches the next keyset page. */
  loadMoreFiles: () => void
}

/**
 * What the previewer needs to render a file. `artifact` is the seed the
 * Folders surface already has in hand; a by-id open starts with `null` and the
 * previewer fills it from the detail read.
 */
export interface V2FilePreviewTarget {
  artifactId: string
  /** `ALL_AGENT_ARTIFACTS_ID` when the caller did not know the owning agent. */
  agentId: string
  artifact: AgentArtifact | null
}

const V2FilesDirectoryContext = createContext<V2FilesDirectory>()

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ""
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

export function V2FilesDirectoryProvider(props: { children: JSX.Element }) {
  const [view, setView] = createSignal<V2FilesView>("list")
  const [category, setCategory] = createSignal<V2FileCategory>("docs")
  const [agentFilter, setAgentFilter] = createSignal<string | null>(null)
  const [sourceFilter, setSourceFilter] =
    createSignal<V2FileSourceFilter>("all")
  const [sort, setSort] = createSignal<V2FileSort>("date")
  const [selectedArtifact, setSelectedArtifact] =
    createSignal<AgentArtifact | null>(null)
  const [previewTarget, setPreviewTarget] =
    createSignal<V2FilePreviewTarget | null>(null)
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

  const { sessions } = useThreads()
  const { user } = useAuth()
  const surfaces = useSurfaceCoordinator()
  const activeGraphKgID = useActiveGraphKgID()
  const directoryActive = () => mainSurface() === "files"
  const invalidateProjectOpen = (): void => {
    projectOpenRevision += 1
    setOpeningProject(null)
    setProjectError("")
  }

  // A project resolves asynchronously. Leaving and returning to the same
  // route/graph must still cancel the old navigation, not revive its result.
  createEffect(
    on(
      [() => user()?.uid, activeGraphKgID, mainSurface],
      invalidateProjectOpen,
      { defer: true }
    )
  )
  onCleanup(() => {
    projectOpenRevision += 1
  })
  const storageQuery = useHippiusStorage(directoryActive)
  const createArtifact = useCreateAgentArtifact()
  const recentFiles = createMemo(() => {
    recentRevision()
    const userId = user()?.uid
    const kgID = activeGraphKgID()
    return userId && kgID !== undefined ? readV2RecentFiles(userId, kgID) : []
  })

  // One cross-agent request, not one per agent. This surface used to ask every
  // agent in the sidebar for up to 1000 artifacts each — ~1000 requests in
  // bursts, most of them returning empty pages, all of them competing for the
  // browser's connection pool.
  // Category and search are applied IN SQL. Filtering a keyset page
  // client-side makes a full page look short and a category look empty while
  // matching rows sit behind the cursor — an account whose newest 200 files
  // are all text would see an empty Images tab despite owning hundreds.
  const artifactsQuery = useRecentArtifactsInfinite({
    enabled: () => directoryActive() && category() !== "projects",
    pageSize: () => 100,
    query: () => query().trim(),
    // Mirrors v2ArtifactMatchesCategory exactly. "doc" is the server's name
    // for that function's default branch: not an image, not audio, not a
    // bookmark or memory.
    kind: () => {
      switch (category()) {
        case "images":
          return "image"
        case "audio":
          return "audio"
        case "docs":
          return "doc"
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
          return true
        case "recents":
          return undefined
        default:
          return false
      }
    },
  })
  const projectsQuery = useRecentProjects({
    enabled: () => directoryActive() && category() === "projects",
  })

  const matchesQuery = (value: string): boolean => {
    const term = query().trim().toLowerCase()
    return !term || value.toLowerCase().includes(term)
  }

  const fetchedArtifacts = (): AgentArtifact[] => {
    if (artifactsQuery.isPending || artifactsQuery.isLoading) return []
    return (artifactsQuery.data?.pages ?? []).flatMap((page) => page.items)
  }

  const normalizedAgentId = (agentId: string): string =>
    agentId.trim() || "main"

  const agentOptions = createMemo(() => {
    const labels = new Map<string, string>([["main", "Main Agent"]])
    const sessionLabels = new Map(
      sessions().map((session) => [session.id, session.title.trim()])
    )
    const addAgent = (agentId: string): void => {
      const id = normalizedAgentId(agentId)
      if (labels.has(id)) return
      labels.set(id, sessionLabels.get(id) || `Agent ${id.slice(-6)}`)
    }
    for (const artifact of [...folderArtifacts(), ...fetchedArtifacts()]) {
      const id = normalizedAgentId(artifact.agentId)
      addAgent(id)
    }
    if (!projectsQuery.isPending && !projectsQuery.isLoading) {
      for (const project of projectsQuery.data ?? []) {
        addAgent(project.agentId)
      }
    }
    const selected = agentFilter()
    if (selected) addAgent(selected)
    return [...labels].map(([id, label]) => ({ id, label }))
  })

  const agentFilterLabel = (): string => {
    const selected = agentFilter()
    if (!selected) return "All agents"
    return (
      agentOptions().find((option) => option.id === selected)?.label ??
      "Selected agent"
    )
  }

  const matchesAgent = (agentId: string): boolean => {
    const selected = agentFilter()
    return !selected || normalizedAgentId(agentId) === selected
  }

  createEffect(() => {
    const scope = `${user()?.uid ?? ""}:${activeGraphKgID() ?? ""}`
    if (scope !== folderArtifactScope) {
      folderArtifactScope = scope
      setFolderArtifacts([])
    }

    const nextArtifacts = fetchedArtifacts()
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
  })

  const artifacts = (): AgentArtifact[] => {
    if (
      category() === "projects" ||
      artifactsQuery.isPending ||
      artifactsQuery.isLoading
    ) {
      return []
    }
    const entries = recentFiles()
    const recentKeys =
      category() === "recents"
        ? new Set(
            entries.map((entry) => `${entry.agentId}:${entry.artifactId}`)
          )
        : null
    const matchingArtifacts = fetchedArtifacts()
      .filter((artifact) => v2ArtifactMatchesCategory(artifact, category()))
      .filter((artifact) => matchesAgent(artifact.agentId))
      .filter(
        (artifact) => !recentKeys || recentKeys.has(v2RecentFileKey(artifact))
      )
      .filter((artifact) =>
        v2ArtifactMatchesSource(artifact, sourceFilter(), user()?.uid ?? "")
      )
      .filter((artifact) =>
        matchesQuery(
          [artifact.title, artifact.path, artifact.originalFilename]
            .filter(Boolean)
            .join(" ")
        )
      )
    return category() === "recents" && sort() === "date"
      ? v2SortRecentArtifacts(matchingArtifacts, entries)
      : v2SortArtifacts(matchingArtifacts, sort())
  }

  const projects = (): V2ProjectSummary[] => {
    if (
      !directoryActive() ||
      category() !== "projects" ||
      projectsQuery.isPending ||
      projectsQuery.isLoading
    ) {
      return []
    }
    const matchingProjects = [...(projectsQuery.data ?? [])]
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
    return v2SortProjects(matchingProjects, sort())
  }

  const categoryPending = () =>
    category() === "projects"
      ? projectsQuery.isPending || projectsQuery.isLoading
      : artifactsQuery.isPending || artifactsQuery.isLoading
  const categoryError = () =>
    category() === "projects" ? projectsQuery.isError : artifactsQuery.isError
  const categoryEmpty = () =>
    category() === "projects"
      ? projects().length === 0
      : artifacts().length === 0
  const categoryLabel = () =>
    V2_FILE_CATEGORIES.find((item) => item.id === category())?.label ?? "Files"
  const sourceFilterLabel = () =>
    V2_FILE_SOURCE_FILTERS.find((item) => item.id === sourceFilter())?.label ??
    ""

  const storageDetail = (): string => {
    if (storageQuery.isPending || storageQuery.isLoading) return ""
    if (!storageQuery.data?.configured) return ""
    if (storageQuery.isError) return "DittoStorage unavailable"
    if (!storageQuery.data.enabled) return "Storage paused"
    if (storageQuery.data.credentialState === "reconnect_required")
      return "Reconnect DittoStorage in Settings"
    return storageQuery.data.bucket || "DittoStorage connected"
  }

  // DittoStorage is BYOK and entirely optional, so "not connected" is the
  // ordinary state, not a problem. Reporting it as a status made the Files
  // surface look like it was waiting on a connection it never needs. Only a
  // storage the user actually set up can say anything here, and only when
  // something is genuinely wrong with it.
  const storageStatus = (): string => {
    if (storageQuery.isPending || storageQuery.isLoading) return ""
    if (!storageQuery.data?.configured) return ""
    if (storageQuery.isError) return "DittoStorage unavailable"
    if (!storageQuery.data.enabled) return "DittoStorage paused"
    if (storageQuery.data.credentialState === "reconnect_required")
      return "DittoStorage needs attention"
    return "DittoStorage connected"
  }

  const showList = (): void => {
    invalidateProjectOpen()
    const closePreview = () => {
      setRightSidebarOpen(false)
      setPreviewTarget(null)
      setSelectedArtifact(null)
      setView("list")
    }

    if (rightSidebarOpen()) {
      withScrollPreservationSync(closePreview)
    } else {
      closePreview()
    }
  }

  const showCreate = (): void => {
    invalidateProjectOpen()
    setRightSidebarOpen(false)
    setView("create")
    surfaces.openFiles({ workspaceId: null })
  }

  const selectCategory = (nextCategory: V2FileCategory): void => {
    setCategory(nextCategory)
    showList()
  }

  createEffect(() => {
    const request = requestedFilesNavigation()
    if (!request || !directoryActive()) return
    clearRequestedFilesNavigation()
    showList()
    if (request.view === "projects") setCategory("projects")
    if ("workspaceId" in request) setAgentFilter(request.workspaceId ?? null)
    setSourceFilter("all")
    setQuery("")
  })

  const recentAccessedAt = (artifact: AgentArtifact): number =>
    v2RecentFileAccessedAt(artifact, recentFiles())

  const noteOpenedArtifact = (artifact: AgentArtifact): void => {
    const userId = user()?.uid
    const kgID = activeGraphKgID()
    if (!userId || kgID === undefined) return
    recordV2RecentFile(userId, kgID, artifact)
    setRecentRevision((revision) => revision + 1)
  }

  const openArtifact = (artifact: AgentArtifact): void => {
    invalidateProjectOpen()
    setRightSidebarOpen(false)
    noteOpenedArtifact(artifact)
    setSelectedArtifact(artifact)
    setPreviewTarget({
      artifactId: artifact.id,
      agentId: artifact.agentId,
      artifact,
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
    invalidateProjectOpen()
    // Without an owning agent the detail read fans out across every known
    // session rather than guessing "main" and 404ing on an agent's file.
    setSelectedArtifact(null)
    setPreviewTarget({
      artifactId: id,
      agentId: agentId?.trim() || ALL_AGENT_ARTIFACTS_ID,
      artifact: null,
    })
    setView("editor")
    if (rightSidebarOpen()) {
      setRightPaneTab("files")
    } else {
      surfaces.openFiles({
        workspaceId: agentId && agentId !== "main" ? agentId : null,
      })
    }
  }

  createEffect(() => {
    const request = v2FilePreviewRequest()
    if (!request) return
    clearV2FilePreviewRequest()
    openArtifactById(request.artifactId, request.agentId)
  })

  const openProject = async (project: V2ProjectSummary): Promise<void> => {
    invalidateProjectOpen()
    const revision = projectOpenRevision
    const userId = user()?.uid
    const surface = mainSurface()
    setOpeningProject(project.projectDir)
    // main's useActiveGraphKgID reports undefined until the alias resolves;
    // opening a project against an unresolved workspace would read the wrong graph.
    const kgID = activeGraphKgID()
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
      const artifact = await loadV2ProjectEntrypoint(project, kgID)
      if (!stillCurrent()) return
      if (!artifact) {
        setProjectError(`${project.name} has no files to open.`)
        return
      }
      openArtifact(artifact)
    } catch (error) {
      if (!stillCurrent()) return
      console.error("Failed to open V2 project:", error)
      setProjectError(`${project.name} could not be opened.`)
    } finally {
      if (revision === projectOpenRevision) setOpeningProject(null)
    }
  }

  const createDocument = async (): Promise<void> => {
    const artifact = await createArtifact.mutateAsync({
      agentId: "main",
      title: "Untitled document",
      path: `Untitled document ${new Date().toISOString().slice(0, 10)}.md`,
      artifactType: "document",
      fileType: "md",
      contentType: "text/markdown",
      content: "",
    })
    openArtifact(artifact)
  }

  const uploadFiles = async (files: FileList | null): Promise<void> => {
    if (!files?.length) return
    let nextCategory = category()
    for (const file of Array.from(files)) {
      const extension = file.name.includes(".")
        ? file.name.split(".").pop()
        : ""
      const isTextFile =
        file.type.startsWith("text/") ||
        ["css", "csv", "html", "js", "json", "md", "ts", "txt"].includes(
          extension?.toLowerCase() ?? ""
        )
      await createArtifact.mutateAsync({
        agentId: "main",
        title: file.name,
        path: file.name,
        artifactType: file.type.startsWith("image/")
          ? "image"
          : isTextFile
            ? "document"
            : "attachment",
        fileType: extension || file.type,
        contentType: file.type || "application/octet-stream",
        originalFilename: file.name,
        ...(isTextFile
          ? { content: await file.text() }
          : { contentBase64: arrayBufferToBase64(await file.arrayBuffer()) }),
      })
      if (file.type.startsWith("image/")) nextCategory = "images"
      else if (file.type.startsWith("audio/")) nextCategory = "audio"
      else nextCategory = "docs"
    }
    if (uploadInputRef) uploadInputRef.value = ""
    selectCategory(nextCategory)
  }

  const openUploadPicker = (): void => {
    invalidateProjectOpen()
    setView("create")
    surfaces.openFiles({ workspaceId: null })
    uploadInputRef?.click()
  }

  return (
    <V2FilesDirectoryContext.Provider
      value={{
        view,
        category,
        agentFilter,
        agentFilterLabel,
        agentOptions,
        sourceFilter,
        sourceFilterLabel,
        sort,
        selectedArtifact,
        query,
        setQuery,
        artifacts,
        folderArtifacts: () =>
          folderArtifacts().filter((artifact) =>
            matchesAgent(artifact.agentId)
          ),
        projects,
        categoryLabel,
        categoryPending,
        categoryError,
        categoryEmpty,
        openingProject,
        projectError,
        storageDetail,
        storageStatus,
        createPending: () => createArtifact.isPending,
        showList,
        showCreate,
        selectCategory,
        selectAgentFilter: setAgentFilter,
        selectSourceFilter: setSourceFilter,
        selectSort: setSort,
        recentAccessedAt,
        openArtifact,
        openArtifactById,
        previewTarget,
        noteOpenedArtifact,
        openProject,
        createDocument,
        openUploadPicker,
        hasMoreFiles: () => !!artifactsQuery.hasNextPage,
        loadingMoreFiles: () => artifactsQuery.isFetchingNextPage,
        // Explicit, not automatic. The old surface auto-paged to exhaustion,
        // which is how a 1000-row page per agent turned into the burst this
        // change exists to remove; the user asks for more rows instead.
        loadMoreFiles: () => {
          if (
            artifactsQuery.hasNextPage &&
            !artifactsQuery.isFetchingNextPage
          ) {
            void artifactsQuery.fetchNextPage()
          }
        },
      }}
    >
      {props.children}
      <input
        ref={(element) => {
          uploadInputRef = element
        }}
        class="v2-visually-hidden"
        type="file"
        multiple
        tabindex="-1"
        aria-hidden="true"
        onChange={(event) => void uploadFiles(event.currentTarget.files)}
        aria-label="Upload files from device"
      />
    </V2FilesDirectoryContext.Provider>
  )
}

export function useV2FilesDirectory(): V2FilesDirectory {
  const directory = useContext(V2FilesDirectoryContext)
  if (!directory) {
    throw new Error(
      "useV2FilesDirectory must be used within V2FilesDirectoryProvider"
    )
  }
  return directory
}
