import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js"
import { Portal } from "solid-js/web"
import {
  ChevronRight,
  Columns2,
  Download as DownloadIcon,
  FlipHorizontal2,
  FlipVertical2,
  Image as ImageIcon,
  LibraryBig,
  ListRestart,
  Redo2,
  RotateCcw,
  RotateCw,
  Search,
  Undo2,
  X,
} from "lucide-solid"
import {
  type AgentArtifact,
  AgentArtifactSchema,
  fetchAgentArtifactContent,
  readAgentArtifactDetail,
} from "@/api/agentArtifacts"
import { type ArtifactPresentedEventData, prompt } from "@/api/LLM"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import V2StudioImageCanvas from "@/components/v2/V2StudioImageCanvas"
import { v2PreviewDownloadName } from "@/components/v2/v2FilePreviewChrome"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import {
  useCreateAgentArtifact,
  useRecentArtifactsInfinite,
} from "@/hooks/useAgentArtifacts"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useUser } from "@/hooks/useUser"
import { getTopDrawerPortalRoot } from "@/lib/topDrawer"
import { toggleV2NotificationsPopover } from "@/components/v2/v2Notifications"
import {
  type CreativeProjectManifestV1,
  readCreativeProjectDraft,
  writeCreativeProjectDraft,
} from "@/lib/creativeProjectManifest"
import { isImageArtifact, safeBrowserURL } from "@/lib/artifactTypes"
import {
  addImageVersion,
  imageProjectForArtifact,
  recentStudioImageDrafts,
  type StudioImageScope,
} from "@/lib/studioImageProjects"
import {
  type CropAspect,
  cropForAspect,
  exportImageEdit,
  type ImageCrop,
  imageEditChanged,
  type ImageEditRecipe,
  initialImageEdit,
} from "@/lib/studioImageEdits"
import {
  clearStudioImageEditDraft,
  readStudioImageEditDraft,
  writeStudioImageEditDraft,
} from "@/lib/studioImageEditDraft"
import "./V2StudioImageWorkbench.css"

type LoadedImage = {
  key: string
  artifact: AgentArtifact
  url: string
  blob: Blob
}
type Work = "" | "create" | "edit" | "import" | "export" | "save"

const refKey = (ref: {
  agentId: string
  artifactId: string
  revision: number
}) => `${ref.agentId}:${ref.artifactId}:${ref.revision}`

function imageFromPresentation(
  data: ArtifactPresentedEventData
): AgentArtifact | null {
  const parsed = AgentArtifactSchema.safeParse(data.artifact)
  return parsed.success && isImageArtifact(parsed.data) ? parsed.data : null
}

/** Internal real-app Image slice. The backend image tools currently persist only to Main Memory. */
export default function V2StudioImageWorkbench(
  props: { headerHost?: HTMLElement | null; active?: boolean } = {}
) {
  const directory = useV2FilesDirectory()
  const graph = useActiveGraphState()
  const { user } = useAuth()
  const surfaces = useSurfaceCoordinator()
  const profile = useUser()
  const createArtifact = useCreateAgentArtifact()
  const scope = (): StudioImageScope | null => {
    const uid = user()?.uid
    return uid && graph().ready ? { uid, graphKgID: graph().kgID } : null
  }
  const scopeKey = () => {
    const current = scope()
    return current ? JSON.stringify([current.uid, current.graphKgID]) : ""
  }
  const inMain = () => graph().ready && graph().kgID === ""
  const canGenerate = () =>
    inMain() &&
    graph().canWrite &&
    profile.isSuccess &&
    (profile.data?.planTier ?? 0) > 0
  const planLocked = () =>
    inMain() && profile.isSuccess && (profile.data?.planTier ?? 0) === 0
  const [draftRevision, setDraftRevision] = createSignal(0)
  const recent = createMemo(() => {
    void draftRevision()
    const current = scope()
    return current && current.graphKgID === ""
      ? recentStudioImageDrafts(current)
      : []
  })
  const [assetSearch, setAssetSearch] = createSignal("")
  const libraryImages = useRecentArtifactsInfinite({
    enabled: () => inMain(),
    kind: () => "image",
    pageSize: () => 12,
    query: () => assetSearch().trim(),
  })
  const imageChoices = createMemo(() =>
    libraryImages.isSuccess
      ? libraryImages.data.pages
          .flatMap((page) => page.items)
          .filter((artifact) => isImageArtifact(artifact))
      : []
  )
  const assetChoices = createMemo(() => {
    const projects = recent()
    const seenImages = new Set(
      projects.flatMap((draft) => draft.manifest.outputs.map(refKey))
    )
    return [
      ...projects.map((draft) => ({
        kind: "project" as const,
        draft,
        updatedAt: draft.manifest.updatedAt,
      })),
      ...imageChoices()
        .filter((artifact) => {
          const key = refKey({
            agentId: artifact.agentId,
            artifactId: artifact.id,
            revision: artifact.revision,
          })
          if (seenImages.has(key)) return false
          seenImages.add(key)
          return true
        })
        .map((artifact) => ({
          kind: "image" as const,
          artifact,
          updatedAt: Date.parse(artifact.updatedAt || artifact.createdAt) || 0,
        })),
    ].sort((a, b) => b.updatedAt - a.updatedAt)
  })
  const visibleAssetChoices = createMemo(() => {
    const query = assetSearch().trim().toLocaleLowerCase()
    if (!query) return assetChoices()
    return assetChoices().filter((choice) =>
      (choice.kind === "project"
        ? choice.draft.manifest.title
        : choice.artifact.title || choice.artifact.path
      )
        .toLocaleLowerCase()
        .includes(query)
    )
  })
  const [project, setProject] = createSignal<CreativeProjectManifestV1 | null>(
    null
  )
  const [localRevision, setLocalRevision] = createSignal(0)
  const [createPrompt, setCreatePrompt] = createSignal("")
  const [editPrompt, setEditPrompt] = createSignal("")
  const [loaded, setLoaded] = createSignal<LoadedImage | null>(null)
  const [imageReady, setImageReady] = createSignal(false)
  const [imageDimensions, setImageDimensions] = createSignal({
    width: 0,
    height: 0,
  })
  const [cropAspect, setCropAspect] = createSignal<CropAspect>("free")
  const [compareOriginal, setCompareOriginal] = createSignal(false)
  const [loadingImage, setLoadingImage] = createSignal(false)
  const [work, setWork] = createSignal<Work>("")
  const [notice, setNotice] = createSignal("")
  const [conflicted, setConflicted] = createSignal(false)
  const [tool, setTool] = createSignal<"create" | "edit" | "crop" | "adjust">(
    "create"
  )
  const [toolTouched, setToolTouched] = createSignal(false)
  const chooseTool = (next: "create" | "edit" | "crop" | "adjust") => {
    setToolTouched(true)
    setTool(next)
  }
  const [viewMode, setViewMode] = createSignal<"fit" | "fill">("fit")
  const [viewPosition, setViewPosition] = createSignal({ x: 50, y: 50 })
  let panStart: {
    x: number
    y: number
    positionX: number
    positionY: number
  } | null = null
  const fillView = () => viewMode() === "fill" && tool() !== "crop"
  const panImage = (event: PointerEvent) => {
    if (!panStart) return
    const preview = event.currentTarget as HTMLElement
    const visual = preview.querySelector("img, canvas") as
      | HTMLImageElement
      | HTMLCanvasElement
      | null
    if (!visual) return
    const width =
      visual instanceof HTMLImageElement ? visual.naturalWidth : visual.width
    const height =
      visual instanceof HTMLImageElement ? visual.naturalHeight : visual.height
    if (!width || !height) return
    const scale = Math.max(
      preview.clientWidth / width,
      preview.clientHeight / height
    )
    const overflowX = Math.max(0, width * scale - preview.clientWidth)
    const overflowY = Math.max(0, height * scale - preview.clientHeight)
    setViewPosition({
      x: overflowX
        ? Math.max(
            0,
            Math.min(
              100,
              panStart.positionX -
                ((event.clientX - panStart.x) / overflowX) * 100
            )
          )
        : 50,
      y: overflowY
        ? Math.max(
            0,
            Math.min(
              100,
              panStart.positionY -
                ((event.clientY - panStart.y) / overflowY) * 100
            )
          )
        : 50,
    })
  }
  const [recipe, setRecipe] = createSignal<ImageEditRecipe>(initialImageEdit)
  const [undoStack, setUndoStack] = createSignal<ImageEditRecipe[]>([])
  const [redoStack, setRedoStack] = createSignal<ImageEditRecipe[]>([])
  let cropStart: ImageEditRecipe | null = null
  let sliderStart: ImageEditRecipe | null = null
  const editDraftKey = () => {
    const current = scope()
    const currentProject = project()
    const ref = selected()
    return current && currentProject && ref
      ? {
          ...current,
          projectId: currentProject.projectId,
          source: refKey(ref),
        }
      : null
  }
  const applyRecipe = (next: ImageEditRecipe) => {
    setRecipe(next)
    const key = editDraftKey()
    if (!key) return
    if (imageEditChanged(next)) {
      if (!writeStudioImageEditDraft(key, next))
        setNotice("Edits could not be recovered after reload on this device.")
    } else clearStudioImageEditDraft(key)
  }
  const updateRecipe = (next: ImageEditRecipe) => {
    if (JSON.stringify(next) === JSON.stringify(recipe())) return
    setUndoStack((stack) => [...stack, recipe()])
    setRedoStack([])
    applyRecipe(next)
  }
  const resetEdits = (clearDraft = true) => {
    if (clearDraft) {
      const key = editDraftKey()
      if (key) clearStudioImageEditDraft(key)
    }
    setRecipe(initialImageEdit)
    setUndoStack([])
    setRedoStack([])
    setCompareOriginal(false)
    setCropAspect("free")
  }
  const undo = () => {
    const stack = undoStack()
    if (!stack.length) return
    setRedoStack((next) => [...next, recipe()])
    applyRecipe(stack[stack.length - 1])
    setUndoStack(stack.slice(0, -1))
  }
  const redo = () => {
    const stack = redoStack()
    if (!stack.length) return
    setUndoStack((next) => [...next, recipe()])
    applyRecipe(stack[stack.length - 1])
    setRedoStack(stack.slice(0, -1))
  }
  const [sourcesOpen, setSourcesOpen] = createSignal(false)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let sourcesPanel: HTMLDivElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let assetsTrigger: HTMLButtonElement | undefined
  const closeSources = (restoreFocus = false) => {
    setSourcesOpen(false)
    setAssetSearch("")
    if (restoreFocus)
      queueMicrotask(() => assetsTrigger?.focus({ preventScroll: true }))
  }
  createEffect(() => {
    if (props.active === false) closeSources()
  })
  createEffect(() => {
    if (!sourcesOpen()) return
    queueMicrotask(() => sourcesPanel?.focus({ preventScroll: true }))
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
        return
      event.preventDefault()
      closeSources(true)
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (
        target instanceof Node &&
        (sourcesPanel?.contains(target) || assetsTrigger?.contains(target))
      )
        return
      closeSources()
    }
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (
        target instanceof Node &&
        (sourcesPanel?.contains(target) || assetsTrigger?.contains(target))
      )
        return
      closeSources()
    }
    document.addEventListener("keydown", onKeyDown)
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("focusin", onFocusIn)
    onCleanup(() => {
      document.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("focusin", onFocusIn)
    })
  })
  const selected = createMemo(() => project()?.selectedOutput ?? null)
  const selectedVersion = createMemo(() => {
    const current = project()
    const ref = selected()
    if (!current || !ref) return 0
    return (
      current.outputs.findIndex(
        (output) =>
          output.agentId === ref.agentId &&
          output.artifactId === ref.artifactId &&
          output.revision === ref.revision
      ) + 1
    )
  })
  const imageThumbnail = (
    ref: {
      agentId: string
      artifactId: string
      revision: number
    } | null
  ) => {
    if (!ref) return ""
    const current = loaded()
    if (current?.key === `${scopeKey()}:${refKey(ref)}`) return current.url
    const artifact = imageChoices().find(
      (candidate) =>
        candidate.agentId === ref.agentId &&
        candidate.id === ref.artifactId &&
        candidate.revision === ref.revision
    )
    const preview = artifact
      ? safeBrowserURL(
          artifact.previewURL || artifact.fileURL || artifact.downloadURL
        )
      : ""
    return preview
  }
  const selectedKey = () => {
    const ref = selected()
    return ref ? `${scopeKey()}:${refKey(ref)}` : ""
  }
  const sameScope = (started: StudioImageScope) => {
    const current = scope()
    return (
      current?.uid === started.uid && current.graphKgID === started.graphKgID
    )
  }
  let currentObjectURL = ""
  let loadEpoch = 0

  const replaceLoaded = (
    value: { key: string; artifact: AgentArtifact; blob: Blob } | null
  ) => {
    if (currentObjectURL) URL.revokeObjectURL(currentObjectURL)
    currentObjectURL = value ? URL.createObjectURL(value.blob) : ""
    setImageReady(false)
    setLoaded(
      value
        ? {
            key: value.key,
            artifact: value.artifact,
            url: currentObjectURL,
            blob: value.blob,
          }
        : null
    )
  }

  const readImage = async (
    agentId: string,
    artifactId: string,
    current: StudioImageScope
  ) => {
    const detail = await readAgentArtifactDetail(
      agentId,
      artifactId,
      current.graphKgID
    )
    const artifact = detail.artifact
    if (
      artifact.id !== artifactId ||
      artifact.agentId !== agentId ||
      !isImageArtifact(artifact) ||
      (artifact.kgId !== undefined && artifact.kgId !== current.graphKgID)
    )
      throw new Error("The Library file is not an image in this workspace.")
    const response = await fetchAgentArtifactContent(agentId, artifactId, {
      kg: current.graphKgID,
    })
    const blob = await response.blob()
    if (!blob.size)
      throw new Error("The Library image has no bytes to display.")
    return { artifact, blob }
  }

  createEffect(
    on(scopeKey, () => {
      const first = recent()[0]
      batch(() => {
        setProject(first?.manifest ?? null)
        setLocalRevision(first?.localRevision ?? 0)
        setToolTouched(false)
        setTool(first ? "edit" : "create")
        setSourcesOpen(false)
        setNotice("")
        setConflicted(false)
      })
    })
  )

  createEffect(() => {
    if (planLocked() && project() && tool() === "edit" && !toolTouched())
      setTool("adjust")
  })

  createEffect(
    on([selectedKey, () => project()?.projectId], ([key]) => {
      resetEdits(false)
      const draftKey = editDraftKey()
      if (draftKey) {
        const recovered = readStudioImageEditDraft(draftKey)
        if (recovered) setRecipe(recovered)
      }
      const epoch = ++loadEpoch
      const ref = selected()
      const current = scope()
      if (!key || !ref || !current || current.graphKgID !== "") {
        replaceLoaded(null)
        setLoadingImage(false)
        return
      }
      if (loaded()?.key === key) return
      replaceLoaded(null)
      setLoadingImage(true)
      void readImage(ref.agentId, ref.artifactId, current)
        .then(({ artifact, blob }) => {
          if (epoch !== loadEpoch || !sameScope(current)) return
          if (artifact.revision !== ref.revision) {
            setLoadingImage(false)
            setNotice(
              "This Library image changed since Studio recorded it. Open the current file in Library."
            )
            return
          }
          replaceLoaded({ key, artifact, blob })
          setLoadingImage(false)
        })
        .catch(() => {
          if (epoch !== loadEpoch || !sameScope(current)) return
          setLoadingImage(false)
        })
    })
  )
  onCleanup(() => {
    loadEpoch += 1
    if (currentObjectURL) URL.revokeObjectURL(currentObjectURL)
  })

  const saveProject = (
    next: CreativeProjectManifestV1,
    current: StudioImageScope,
    expectedRevision: number
  ) => {
    const result = writeCreativeProjectDraft(
      { ...current, projectId: next.projectId },
      next,
      expectedRevision
    )
    if (result.status !== "saved") {
      setConflicted(result.status === "conflict")
      setNotice(
        result.status === "conflict"
          ? "A newer Studio project exists on this device. Reopen it before continuing."
          : "The image is in Library, but its Studio project could not be saved here."
      )
      return false
    }
    batch(() => {
      setProject(next)
      setLocalRevision(result.localRevision)
      setDraftRevision((value) => value + 1)
      setConflicted(false)
    })
    return true
  }

  const useImage = async (artifactId: string, agentId: string) => {
    const current = scope()
    if (!current || current.graphKgID !== "" || work()) return
    setWork("import")
    setNotice("")
    try {
      const { artifact } = await readImage(agentId, artifactId, current)
      if (!sameScope(current)) return
      const existing = readCreativeProjectDraft({
        ...current,
        projectId: artifact.id,
      })
      if (
        existing.status === "ready" &&
        existing.draft.manifest.medium === "image"
      ) {
        batch(() => {
          setProject(existing.draft.manifest)
          setLocalRevision(existing.draft.localRevision)
        })
      } else {
        const next = imageProjectForArtifact(current.graphKgID, artifact, "")
        if (!next || !saveProject(next, current, 0)) return
      }
      directory.noteOpenedArtifact(artifact)
      setToolTouched(false)
      setTool("edit")
      closeSources(true)
      setNotice("")
    } catch {
      if (sameScope(current))
        setNotice("This Library image could not be opened.")
    } finally {
      setWork("")
    }
  }

  const generate = async (mode: "create" | "edit") => {
    const current = scope()
    const principal = user()
    const existing = project()
    const source = selected()
    const instruction = (
      mode === "create" ? createPrompt() : editPrompt()
    ).trim()
    if (!current || !principal || !canGenerate() || work() || !instruction)
      return
    if (
      mode === "edit" &&
      (!existing || !source || loaded()?.key !== selectedKey() || !imageReady())
    )
      return
    if (mode === "edit" && imageEditChanged(recipe())) {
      setNotice("Save your manual edits as a version before using AI edit.")
      return
    }
    setWork(mode)
    setNotice(mode === "create" ? "Creating image…" : "Revising image…")
    const presentation: { artifact: AgentArtifact | null } = { artifact: null }
    try {
      await prompt({
        user: principal,
        sessionId: mode === "edit" ? source!.agentId : "main",
        kgID: current.graphKgID,
        source: mode === "edit" ? "artifact_image_edit" : "studio_image_create",
        input: [
          {
            type: "text",
            content:
              mode === "create"
                ? `Create an actual image with the create_image tool. Do not respond with only a concept or description. Image brief: ${instruction}`
                : `Edit the existing image with the edit_image tool. Set artifact_id exactly to ${source!.artifactId}, use this edit instruction, and return the new image artifact: ${instruction}`,
          },
        ],
        inputSummary: [{ type: "text", content: instruction }],
        onArtifactPresented: (data) => {
          const candidate = imageFromPresentation(data)
          if (candidate && sameScope(current)) presentation.artifact = candidate
        },
      })
      if (!sameScope(current)) return
      const presented = presentation.artifact
      if (!presented) {
        setNotice(
          "No saved image was returned. Image creation may be unavailable for this account or conversation."
        )
        return
      }
      const { artifact } = await readImage(
        presented.agentId,
        presented.id,
        current
      )
      if (!sameScope(current)) return
      if (
        (mode === "create" && artifact.agentId !== "main") ||
        (mode === "edit" &&
          (artifact.agentId !== source!.agentId ||
            artifact.metadata?.sourceArtifactID !== source!.artifactId))
      ) {
        setNotice(
          "The returned image did not match this Studio request. It remains in Library."
        )
        return
      }
      const next =
        mode === "create"
          ? imageProjectForArtifact(current.graphKgID, artifact, instruction)
          : addImageVersion(existing!, artifact, instruction)
      if (!next) {
        setNotice("The image is in Library, but its Studio project is invalid.")
        return
      }
      if (!saveProject(next, current, mode === "create" ? 0 : localRevision()))
        return
      directory.noteOpenedArtifact(artifact)
      setTool("edit")
      setNotice(
        mode === "create"
          ? "Image saved in Library."
          : "New version saved in Library."
      )
      if (mode === "edit") setEditPrompt("")
    } catch {
      if (sameScope(current))
        setNotice(
          "Image request failed or its Library bytes could not be verified."
        )
    } finally {
      setWork("")
    }
  }

  const selectVersion = (index: number) => {
    const current = scope()
    const existing = project()
    const output = existing?.outputs[index]
    if (!current || !existing || !output || work()) return
    const next = {
      ...existing,
      selectedOutput: {
        graphKgID: output.graphKgID,
        agentId: output.agentId,
        artifactId: output.artifactId,
        revision: output.revision,
      },
      updatedAt: Math.max(existing.updatedAt, Date.now()),
    }
    if (saveProject(next, current, localRevision())) {
      closeSources(true)
      setNotice(`Version ${index + 1} selected.`)
    }
  }

  const reloadProject = () => {
    const current = scope()
    const projectId = project()?.projectId
    if (!current || !projectId || work()) return
    const result = readCreativeProjectDraft({ ...current, projectId })
    if (result.status !== "ready" || result.draft.manifest.medium !== "image") {
      setNotice("The newer local project could not be reopened.")
      return
    }
    batch(() => {
      setProject(result.draft.manifest)
      setLocalRevision(result.draft.localRevision)
      setConflicted(false)
      setNotice("Loaded the newer local project.")
    })
  }

  const exportImage = async () => {
    const current = scope()
    const image = loaded()
    if (
      !current ||
      !image ||
      image.key !== selectedKey() ||
      !imageReady() ||
      work()
    )
      return
    setWork("export")
    try {
      const edited = imageEditChanged(recipe()) && !compareOriginal()
      const blob = edited
        ? await exportImageEdit(image.blob, recipe())
        : await fetchAgentArtifactContent(
            image.artifact.agentId,
            image.artifact.id,
            { kg: current.graphKgID, download: true }
          ).then((response) => response.blob())
      if (!blob.size || !sameScope(current))
        throw new Error("Image unavailable")
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = edited
        ? `${v2PreviewDownloadName(image.artifact).replace(/\.[^.]+$/, "")}-edited.png`
        : v2PreviewDownloadName(image.artifact)
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 0)
      setNotice(
        edited
          ? "Edited copy downloaded. Save version to keep it in Library."
          : "Image downloaded from Library."
      )
    } catch {
      if (sameScope(current))
        setNotice("The image could not be downloaded from Library.")
    } finally {
      setWork("")
    }
  }

  const saveManualVersion = async () => {
    const current = scope()
    const existing = project()
    const source = selected()
    const image = loaded()
    const edit = recipe()
    const pendingDraftKey = editDraftKey()
    if (
      !current ||
      !inMain() ||
      !graph().canWrite ||
      !existing ||
      !source ||
      !image ||
      image.key !== selectedKey() ||
      !imageReady() ||
      !imageEditChanged(edit) ||
      work()
    )
      return
    setWork("save")
    setNotice("Saving edited image…")
    try {
      const output = await exportImageEdit(image.blob, edit)
      if (!sameScope(current)) return
      const bytes = new Uint8Array(await output.arrayBuffer())
      let binary = ""
      for (let index = 0; index < bytes.length; index += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
      if (!sameScope(current)) return
      const filename = `${existing.title.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 60) || "Image"}-edit.png`
      const created = await createArtifact.mutateAsync({
        kg: current.graphKgID,
        agentId: "main",
        path: `studio/${existing.projectId}/${crypto.randomUUID()}.png`,
        title: filename,
        artifactType: "image",
        fileType: "png",
        contentType: "image/png",
        originalFilename: filename,
        contentBase64: btoa(binary),
        metadata: {
          sourceArtifactID: source.artifactId,
          sourceAgentID: source.agentId,
          sourceRevision: source.revision,
          studioEditRecipe: edit,
        },
        suppressErrorToast: true,
      })
      if (!sameScope(current)) return
      const { artifact } = await readImage(created.agentId, created.id, current)
      if (!sameScope(current)) return
      const next = addImageVersion(existing, artifact, "Manual edit")
      if (!next || !saveProject(next, current, localRevision())) return
      if (pendingDraftKey) clearStudioImageEditDraft(pendingDraftKey)
      directory.noteOpenedArtifact(artifact)
      resetEdits(false)
      setNotice("Edited version saved in Library.")
    } catch (error) {
      if (sameScope(current))
        setNotice(
          error instanceof Error
            ? error.message
            : "The edited image could not be saved."
        )
    } finally {
      setWork("")
    }
  }

  return (
    <section
      class="v2-studio-image"
      classList={{
        "has-project": !!project(),
      }}
      aria-label="Image Studio"
    >
      <Show when={sourcesOpen()}>
        <Portal mount={getTopDrawerPortalRoot()}>
          <div
            ref={sourcesPanel}
            id="studio-image-sources"
            class="v2-studio-image-source-grid v2-top-drawer-history"
            role="dialog"
            aria-label="Assets"
            tabindex="-1"
          >
            <div class="v2-studio-image-sources-heading">
              <h2>Assets</h2>
              <label class="v2-studio-image-asset-search">
                <Search size={16} aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Find image"
                  placeholder="Find an image"
                  value={assetSearch()}
                  onInput={(event) => setAssetSearch(event.currentTarget.value)}
                />
              </label>
              <button
                type="button"
                aria-label="Close assets"
                onClick={() => closeSources(true)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <section class="v2-studio-image-asset-list" aria-label="Images">
              <Show
                when={visibleAssetChoices().length > 0}
                fallback={
                  <p class="v2-studio-image-no-picks">
                    {inMain() && libraryImages.isPending
                      ? assetSearch().trim()
                        ? "Searching images…"
                        : "Loading images…"
                      : assetSearch().trim()
                        ? "No matching images."
                        : "No images yet."}
                  </p>
                }
              >
                <div class="v2-studio-image-picks">
                  <For each={visibleAssetChoices()}>
                    {(choice) =>
                      choice.kind === "project" ? (
                        <button
                          type="button"
                          aria-current={
                            project()?.projectId ===
                            choice.draft.manifest.projectId
                              ? "true"
                              : undefined
                          }
                          disabled={!!work()}
                          onClick={() => {
                            setProject(choice.draft.manifest)
                            setLocalRevision(choice.draft.localRevision)
                            setToolTouched(false)
                            setTool("edit")
                            closeSources(true)
                            setNotice("")
                          }}
                        >
                          <span
                            class="v2-studio-image-pick-icon"
                            aria-hidden="true"
                          >
                            <Show
                              when={imageThumbnail(
                                choice.draft.manifest.selectedOutput
                              )}
                              fallback={
                                <ImageIcon size={17} strokeWidth={1.7} />
                              }
                            >
                              {(url) => (
                                <img src={url()} alt="" loading="lazy" />
                              )}
                            </Show>
                          </span>
                          <span class="v2-studio-image-pick-copy">
                            <strong>{choice.draft.manifest.title}</strong>
                            <Show
                              when={choice.draft.manifest.outputs.length > 1}
                            >
                              <small>
                                {choice.draft.manifest.outputs.length} versions
                              </small>
                            </Show>
                          </span>
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!!work()}
                          onClick={() =>
                            void useImage(
                              choice.artifact.id,
                              choice.artifact.agentId
                            )
                          }
                        >
                          <span
                            class="v2-studio-image-pick-icon"
                            aria-hidden="true"
                          >
                            <Show
                              when={safeBrowserURL(
                                choice.artifact.previewURL ||
                                  choice.artifact.fileURL ||
                                  choice.artifact.downloadURL
                              )}
                              fallback={
                                <ImageIcon size={17} strokeWidth={1.7} />
                              }
                            >
                              {(url) => (
                                <img src={url()} alt="" loading="lazy" />
                              )}
                            </Show>
                          </span>
                          <span class="v2-studio-image-pick-copy">
                            <strong>
                              {choice.artifact.title || choice.artifact.path}
                            </strong>
                          </span>
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                      )
                    }
                  </For>
                </div>
              </Show>
              <Show when={libraryImages.hasNextPage}>
                <button
                  type="button"
                  class="v2-studio-image-more"
                  disabled={libraryImages.isFetchingNextPage || !!work()}
                  onClick={() => void libraryImages.fetchNextPage()}
                >
                  {libraryImages.isFetchingNextPage
                    ? "Loading images…"
                    : "Show more images"}
                </button>
              </Show>
            </section>
            <Show when={(project()?.outputs.length ?? 0) > 1}>
              <div class="v2-studio-image-version-panel">
                <div class="v2-studio-image-panel-title">
                  <h3>Versions</h3>
                  <span>{project()?.outputs.length} saved</span>
                </div>
                <div
                  class="v2-studio-image-versions"
                  aria-label="Image versions"
                >
                  <For each={project()?.outputs || []}>
                    {(output, index) => (
                      <button
                        class="v2-studio-image-version"
                        type="button"
                        aria-pressed={
                          selected()?.agentId === output.agentId &&
                          selected()?.artifactId === output.artifactId &&
                          selected()?.revision === output.revision
                        }
                        disabled={!!work()}
                        onClick={() => selectVersion(index())}
                      >
                        <span
                          class="v2-studio-image-version-thumb"
                          aria-hidden="true"
                        >
                          <Show
                            when={imageThumbnail(output)}
                            fallback={<ImageIcon size={20} strokeWidth={1.5} />}
                          >
                            {(url) => <img src={url()} alt="" loading="lazy" />}
                          </Show>
                        </span>
                        <span>Version {index() + 1}</span>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>
        </Portal>
      </Show>

      <section
        class="v2-studio-image-stage"
        classList={{ "is-filled": fillView() }}
        aria-label="Image preview"
      >
        <div
          class="v2-studio-image-preview"
          onPointerDown={(event) => {
            if (!fillView() || !window.matchMedia("(max-width: 900px)").matches)
              return
            panStart = {
              x: event.clientX,
              y: event.clientY,
              positionX: viewPosition().x,
              positionY: viewPosition().y,
            }
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={panImage}
          onPointerUp={() => {
            panStart = null
          }}
          onPointerCancel={() => {
            panStart = null
          }}
        >
          <Show
            when={project()}
            fallback={
              <div class="v2-studio-image-empty">
                <ImageIcon size={30} strokeWidth={1.4} aria-hidden="true" />
                <strong>No image selected</strong>
                <p>Create one or choose an image from Library.</p>
              </div>
            }
          >
            {(active) => (
              <Show
                when={loaded()?.key === selectedKey() && loaded()}
                fallback={
                  <p class="v2-studio-image-loading">
                    {loadingImage()
                      ? "Loading the Library image…"
                      : "This image could not be reopened from Library."}
                  </p>
                }
              >
                {(image) => (
                  <Show
                    when={
                      !compareOriginal() &&
                      (tool() === "crop" ||
                        tool() === "adjust" ||
                        imageEditChanged(recipe()))
                    }
                    fallback={
                      <img
                        src={image().url}
                        alt={image().artifact.title || active().title}
                        style={{
                          "object-position": `${viewPosition().x}% ${viewPosition().y}%`,
                        }}
                        onLoad={() => setImageReady(true)}
                        onError={() => {
                          setImageReady(false)
                          setNotice("The stored image could not be displayed.")
                        }}
                      />
                    }
                  >
                    <V2StudioImageCanvas
                      blob={image().blob}
                      recipe={recipe()}
                      title={image().artifact.title || active().title}
                      cropping={tool() === "crop" && !work()}
                      viewPosition={viewPosition()}
                      onReady={setImageReady}
                      onDimensions={(width, height) =>
                        setImageDimensions({ width, height })
                      }
                      onCrop={(crop: ImageCrop, complete) => {
                        if (!cropStart) cropStart = recipe()
                        applyRecipe({ ...recipe(), crop })
                        if (complete) {
                          setUndoStack((stack) => [...stack, cropStart!])
                          setRedoStack([])
                          cropStart = null
                          setCropAspect("free")
                        }
                      }}
                    />
                  </Show>
                )}
              </Show>
            )}
          </Show>
        </div>
        <Show when={project() && imageEditChanged(recipe())}>
          <button
            type="button"
            class="v2-studio-image-compare"
            aria-pressed={compareOriginal()}
            title="Compare pending edits with this saved version"
            onClick={() => setCompareOriginal((value) => !value)}
          >
            <Columns2 size={15} strokeWidth={1.8} aria-hidden="true" />
            {compareOriginal() ? "Before" : "Compare"}
          </button>
        </Show>
        <Show
          when={
            project() && loaded()?.key === selectedKey() && tool() !== "crop"
          }
        >
          <div class="v2-studio-image-view-controls" aria-label="Image view">
            <button
              type="button"
              aria-pressed={viewMode() === "fit"}
              onClick={() => setViewMode("fit")}
              title="Show the entire image"
            >
              Fit
            </button>
            <button
              type="button"
              aria-pressed={viewMode() === "fill"}
              onClick={() => setViewMode("fill")}
              title="Fill the workspace; drag to inspect hidden edges. The saved image is unchanged."
            >
              Fill
            </button>
          </div>
        </Show>
        <Show
          when={props.headerHost && props.active !== false}
          fallback={headerControls()}
        >
          <Portal mount={props.headerHost!}>{headerControls()}</Portal>
        </Show>
      </section>

      <aside class="v2-studio-image-sidebar" aria-label="Image tools">
        <div class="v2-studio-image-tool-switch" aria-label="Image actions">
          <button
            type="button"
            aria-pressed={tool() === "create"}
            onClick={() => chooseTool("create")}
          >
            Generate
          </button>
          <button
            type="button"
            aria-pressed={tool() === "edit"}
            disabled={!project()}
            onClick={() => chooseTool("edit")}
          >
            AI edit
          </button>
          <button
            type="button"
            aria-pressed={tool() === "crop"}
            disabled={!project()}
            onClick={() => chooseTool("crop")}
          >
            Crop
          </button>
          <button
            type="button"
            aria-pressed={tool() === "adjust"}
            disabled={!project()}
            onClick={() => chooseTool("adjust")}
          >
            Adjust
          </button>
        </div>
        <Show when={tool() === "crop" && project()}>
          <div
            class="v2-studio-image-manual-tools"
            aria-label="Crop and transform"
          >
            <label class="v2-studio-image-aspect">
              <span class="v2-studio-image-sr-only">Crop aspect ratio</span>
              <select
                aria-label="Crop aspect ratio"
                value={cropAspect()}
                disabled={!imageReady() || !!work()}
                onChange={(event) => {
                  const next = event.currentTarget.value as CropAspect
                  setCropAspect(next)
                  if (next === "free") return
                  const { width, height } = imageDimensions()
                  updateRecipe({
                    ...recipe(),
                    crop: cropForAspect(next, width, height, recipe().rotation),
                  })
                }}
              >
                <option value="free">Free crop</option>
                <option value="original">Original</option>
                <option value="square">1:1</option>
                <option value="portrait">4:5</option>
                <option value="landscape">16:9</option>
              </select>
            </label>
            <button
              type="button"
              aria-label="Rotate left"
              title="Rotate left"
              disabled={!!work()}
              onClick={() =>
                updateRecipe({
                  ...recipe(),
                  rotation: ((recipe().rotation + 270) %
                    360) as ImageEditRecipe["rotation"],
                })
              }
            >
              <RotateCcw size={18} strokeWidth={1.8} aria-hidden="true" />
              <span class="v2-studio-image-label-desktop">Rotate left</span>
            </button>
            <button
              type="button"
              aria-label="Rotate right"
              title="Rotate right"
              disabled={!!work()}
              onClick={() =>
                updateRecipe({
                  ...recipe(),
                  rotation: ((recipe().rotation + 90) %
                    360) as ImageEditRecipe["rotation"],
                })
              }
            >
              <RotateCw size={18} strokeWidth={1.8} aria-hidden="true" />
              <span class="v2-studio-image-label-desktop">Rotate right</span>
            </button>
            <button
              type="button"
              aria-label="Flip horizontal"
              title="Flip horizontal"
              disabled={!!work()}
              onClick={() =>
                updateRecipe({ ...recipe(), flipX: !recipe().flipX })
              }
            >
              <FlipHorizontal2 size={18} strokeWidth={1.8} aria-hidden="true" />
              <span class="v2-studio-image-label-desktop">Flip horizontal</span>
            </button>
            <button
              type="button"
              aria-label="Flip vertical"
              title="Flip vertical"
              disabled={!!work()}
              onClick={() =>
                updateRecipe({ ...recipe(), flipY: !recipe().flipY })
              }
            >
              <FlipVertical2 size={18} strokeWidth={1.8} aria-hidden="true" />
              <span class="v2-studio-image-label-desktop">Flip vertical</span>
            </button>
          </div>
        </Show>
        <Show when={tool() === "adjust" && project()}>
          <div
            class="v2-studio-image-adjustments"
            aria-label="Image adjustments"
          >
            <For each={["brightness", "contrast", "saturation"] as const}>
              {(name) => (
                <label>
                  <span>
                    {name === "brightness"
                      ? "Brightness"
                      : name === "contrast"
                        ? "Contrast"
                        : "Saturation"}{" "}
                    <output>{recipe()[name]}%</output>
                  </span>
                  <input
                    type="range"
                    aria-label={
                      name === "brightness"
                        ? "Brightness"
                        : name === "contrast"
                          ? "Contrast"
                          : "Saturation"
                    }
                    min="0"
                    max="200"
                    value={recipe()[name]}
                    disabled={!!work()}
                    onFocus={() => {
                      sliderStart = recipe()
                    }}
                    onPointerDown={() => {
                      sliderStart = recipe()
                    }}
                    onInput={(event) =>
                      applyRecipe({
                        ...recipe(),
                        [name]: Number(event.currentTarget.value),
                      })
                    }
                    onChange={() => {
                      if (
                        sliderStart &&
                        JSON.stringify(sliderStart) !== JSON.stringify(recipe())
                      ) {
                        setUndoStack((stack) => [...stack, sliderStart!])
                        setRedoStack([])
                      }
                      sliderStart = null
                    }}
                  />
                </label>
              )}
            </For>
          </div>
        </Show>
        <Show when={(tool() === "crop" || tool() === "adjust") && project()}>
          <div class="v2-studio-image-manual-actions">
            <Show when={tool() === "crop"}>
              <button
                type="button"
                aria-label="Clear crop"
                title="Clear crop"
                disabled={
                  JSON.stringify(recipe().crop) ===
                    JSON.stringify(initialImageEdit.crop) || !!work()
                }
                onClick={() =>
                  updateRecipe({ ...recipe(), crop: initialImageEdit.crop })
                }
              >
                <X size={18} strokeWidth={1.8} aria-hidden="true" />
                <span class="v2-studio-image-label-desktop">Clear crop</span>
              </button>
            </Show>
            <button
              type="button"
              aria-label="Undo"
              title="Undo"
              disabled={!undoStack().length || !!work()}
              onClick={undo}
            >
              <Undo2 size={18} strokeWidth={1.8} aria-hidden="true" />
              <span class="v2-studio-image-label-desktop">Undo</span>
            </button>
            <button
              type="button"
              aria-label="Redo"
              title="Redo"
              disabled={!redoStack().length || !!work()}
              onClick={redo}
            >
              <Redo2 size={18} strokeWidth={1.8} aria-hidden="true" />
              <span class="v2-studio-image-label-desktop">Redo</span>
            </button>
            <button
              type="button"
              aria-label="Reset"
              title="Reset"
              disabled={!imageEditChanged(recipe()) || !!work()}
              onClick={() => resetEdits()}
            >
              <ListRestart size={18} strokeWidth={1.8} aria-hidden="true" />
              <span class="v2-studio-image-label-desktop">Reset</span>
            </button>
            <button
              type="button"
              class="v2-studio-image-primary"
              disabled={
                !inMain() ||
                !graph().canWrite ||
                !imageReady() ||
                compareOriginal() ||
                !imageEditChanged(recipe()) ||
                !!work()
              }
              onClick={() => void saveManualVersion()}
            >
              {work() === "save" ? "Saving…" : "Save version"}
            </button>
          </div>
        </Show>
        <Show when={tool() === "create" && !planLocked()}>
          <section
            class="v2-studio-image-composer"
            aria-labelledby="studio-create-title"
          >
            <h2 id="studio-create-title" class="v2-studio-image-sr-only">
              Create image
            </h2>
            <label for="studio-image-prompt">Prompt</label>
            <textarea
              id="studio-image-prompt"
              rows={1}
              value={createPrompt()}
              onInput={(event) => setCreatePrompt(event.currentTarget.value)}
              placeholder="A quiet bookstore at dusk, warm light through the windows…"
              maxLength={10_000}
            />
            <button
              type="button"
              class="v2-studio-image-primary"
              disabled={!canGenerate() || !createPrompt().trim() || !!work()}
              onClick={() => void generate("create")}
            >
              {work() === "create" ? "Creating image…" : "Create image"}
            </button>
          </section>
        </Show>

        <Show when={tool() === "edit" && project() && !planLocked()}>
          <section
            class="v2-studio-image-composer"
            aria-labelledby="studio-revise-title"
          >
            <h2 id="studio-revise-title" class="v2-studio-image-sr-only">
              Edit selected image
            </h2>
            <label for="studio-image-edit">Edit instructions</label>
            <textarea
              id="studio-image-edit"
              rows={1}
              value={editPrompt()}
              onInput={(event) => setEditPrompt(event.currentTarget.value)}
              placeholder="Make the light softer and add more space around the subject…"
              maxLength={10_000}
            />
            <button
              type="button"
              class="v2-studio-image-primary"
              aria-label={
                work() === "edit" ? "Making version…" : "Make new version"
              }
              disabled={
                !canGenerate() ||
                loaded()?.key !== selectedKey() ||
                !imageReady() ||
                imageEditChanged(recipe()) ||
                !editPrompt().trim() ||
                !!work()
              }
              onClick={() => void generate("edit")}
            >
              <span class="v2-studio-image-label-desktop">
                {work() === "edit" ? "Making version…" : "Make new version"}
              </span>
              <span class="v2-studio-image-label-mobile" aria-hidden="true">
                {work() === "edit" ? "Working…" : "Make version"}
              </span>
            </button>
          </section>
        </Show>
        <Show when={tool() === "edit" && imageEditChanged(recipe())}>
          <p class="v2-studio-image-help">
            Save your manual edits in Crop or Adjust before using AI edit.
          </p>
        </Show>
        <Show when={!inMain()}>
          <p role="status" class="v2-studio-image-help">
            Image creation is available in Main Memory while graph image storage
            is being completed.
          </p>
        </Show>
        <Show when={planLocked() && (tool() === "create" || tool() === "edit")}>
          <div role="status" class="v2-studio-image-plan-gate">
            <p>
              {tool() === "edit"
                ? "AI editing isn't in your plan."
                : "AI generation isn't in your plan."}
            </p>
            <button
              type="button"
              class="v2-studio-image-primary"
              onClick={() => surfaces.openSettings("usage")}
            >
              Explore plans
            </button>
          </div>
        </Show>

        <Show when={notice()}>
          <div class="v2-studio-image-notice" role="status">
            <span>{notice()}</span>
            <Show when={conflicted()}>
              <button type="button" disabled={!!work()} onClick={reloadProject}>
                Reload newer project
              </button>
            </Show>
          </div>
        </Show>
      </aside>
    </section>
  )

  function headerControls() {
    return (
      <div class="v2-studio-image-stage-footer">
        <button
          ref={assetsTrigger}
          type="button"
          class="v2-studio-image-assets-trigger"
          aria-expanded={sourcesOpen()}
          aria-haspopup="dialog"
          aria-controls="studio-image-sources"
          onClick={() => {
            if (sourcesOpen()) closeSources()
            else {
              toggleV2NotificationsPopover(false)
              setSourcesOpen(true)
            }
          }}
        >
          Assets
        </button>
        <Show when={project()}>
          <div class="v2-studio-image-stage-meta">
            <h2>{project()?.title}</h2>
            <span>
              Version {selectedVersion()} of {project()?.outputs.length}
            </span>
            <Show when={imageEditChanged(recipe())}>
              <span class="v2-studio-image-unsaved">Unsaved edits</span>
            </Show>
          </div>
          <div class="v2-studio-image-actions">
            <button
              type="button"
              aria-label={work() === "export" ? "Downloading…" : "Download"}
              title="Download image"
              disabled={
                loaded()?.key !== selectedKey() || !imageReady() || !!work()
              }
              onClick={() => void exportImage()}
            >
              <span class="v2-studio-image-label-desktop">
                {work() === "export" ? "Downloading…" : "Download"}
              </span>
              <span class="v2-studio-image-label-mobile" aria-hidden="true">
                <DownloadIcon size={18} strokeWidth={1.8} />
              </span>
            </button>
            <button
              type="button"
              aria-label="Show in Library"
              title="Show in Library"
              onClick={() => {
                const ref = selected()
                if (ref) directory.openArtifactById(ref.artifactId, ref.agentId)
              }}
            >
              <span class="v2-studio-image-label-desktop">Show in Library</span>
              <span class="v2-studio-image-label-mobile" aria-hidden="true">
                <LibraryBig size={18} strokeWidth={1.8} />
              </span>
            </button>
          </div>
        </Show>
      </div>
    )
  }
}
