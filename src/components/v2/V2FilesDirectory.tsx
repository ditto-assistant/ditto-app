import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  type JSX,
  useContext,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  loadV2ProjectEntrypoint,
  V2_FILE_CATEGORIES,
  V2_FILE_SOURCE_FILTERS,
  v2ArtifactFiltersForCategory,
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
  useAgentArtifactsInfinite,
  useAgentProjects,
  useCreateAgentArtifact,
} from "@/hooks/useAgentArtifacts"
import { useHippiusStorage } from "@/hooks/useHippiusStorage"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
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
  selectSourceFilter: (source: V2FileSourceFilter) => void
  selectSort: (sort: V2FileSort) => void
  recentAccessedAt: (artifact: AgentArtifact) => number
  openArtifact: (artifact: AgentArtifact) => void
  openProject: (project: V2ProjectSummary) => Promise<void>
  createDocument: () => Promise<void>
  openUploadPicker: () => void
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
  const [sourceFilter, setSourceFilter] =
    createSignal<V2FileSourceFilter>("all")
  const [sort, setSort] = createSignal<V2FileSort>("date")
  const [selectedArtifact, setSelectedArtifact] =
    createSignal<AgentArtifact | null>(null)
  const [query, setQuery] = createSignal("")
  const [openingProject, setOpeningProject] = createSignal<string | null>(null)
  const [projectError, setProjectError] = createSignal("")
  const [recentRevision, setRecentRevision] = createSignal(0)
  const [folderArtifacts, setFolderArtifacts] = createSignal<AgentArtifact[]>(
    []
  )
  let uploadInputRef: HTMLInputElement | undefined
  let folderArtifactScope = ""

  const { sessions } = useThreads()
  const { user } = useAuth()
  const surfaces = useSurfaceCoordinator()
  const activeGraphKgID = useActiveGraphKgID()
  const directoryActive = () => mainSurface() === "files"
  const storageQuery = useHippiusStorage(directoryActive)
  const createArtifact = useCreateAgentArtifact()
  const allAgentIds = () => sessions().map((session) => session.id)
  const recentFiles = createMemo(() => {
    recentRevision()
    const userId = user()?.uid
    const kgID = activeGraphKgID()
    return userId && kgID !== undefined ? readV2RecentFiles(userId, kgID) : []
  })

  const artifactsQuery = useAgentArtifactsInfinite(
    () => ALL_AGENT_ARTIFACTS_ID,
    () => v2ArtifactFiltersForCategory(category()),
    () => (category() === "docs" || category() === "recents" ? 1000 : 100),
    {
      allAgentIds,
      enabled: () => directoryActive() && category() !== "projects",
    }
  )
  const projectsQuery = useAgentProjects(() => ALL_AGENT_ARTIFACTS_ID, {
    allAgentIds,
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
    setView("list")
  }

  const showCreate = (): void => {
    setView("create")
    surfaces.openFiles({ workspaceId: null })
  }

  const selectCategory = (nextCategory: V2FileCategory): void => {
    setCategory(nextCategory)
    setView("list")
  }

  const recentAccessedAt = (artifact: AgentArtifact): number =>
    v2RecentFileAccessedAt(artifact, recentFiles())

  const openArtifact = (artifact: AgentArtifact): void => {
    const userId = user()?.uid
    const kgID = activeGraphKgID()
    if (userId && kgID !== undefined) {
      recordV2RecentFile(userId, kgID, artifact)
      setRecentRevision((revision) => revision + 1)
    }
    setSelectedArtifact(artifact)
    setView("editor")
    surfaces.openFiles({
      workspaceId: artifact.agentId === "main" ? null : artifact.agentId,
    })
  }

  const openProject = async (project: V2ProjectSummary): Promise<void> => {
    setOpeningProject(project.projectDir)
    setProjectError("")
    // main's useActiveGraphKgID reports undefined until the alias resolves;
    // opening a project against an unresolved workspace would read the wrong graph.
    const kgID = activeGraphKgID()
    if (kgID === undefined) {
      setOpeningProject(null)
      setProjectError("Loading your workspace — try again in a moment.")
      return
    }
    try {
      const artifact = await loadV2ProjectEntrypoint(project, kgID)
      if (!artifact) {
        setProjectError(`${project.name} has no files to open.`)
        return
      }
      openArtifact(artifact)
    } catch (error) {
      console.error("Failed to open V2 project:", error)
      setProjectError(`${project.name} could not be opened.`)
    } finally {
      setOpeningProject(null)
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
    setView("create")
    surfaces.openFiles({ workspaceId: null })
    uploadInputRef?.click()
  }

  return (
    <V2FilesDirectoryContext.Provider
      value={{
        view,
        category,
        sourceFilter,
        sourceFilterLabel,
        sort,
        selectedArtifact,
        query,
        setQuery,
        artifacts,
        folderArtifacts,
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
        selectSourceFilter: setSourceFilter,
        selectSort: setSort,
        recentAccessedAt,
        openArtifact,
        openProject,
        createDocument,
        openUploadPicker,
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
