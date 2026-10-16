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
import {
  type AgentArtifact,
  AgentArtifactSchema,
  fetchAgentArtifactContent,
  readAgentArtifactDetail,
} from "@/api/agentArtifacts"
import { type ArtifactPresentedEventData, prompt } from "@/api/LLM"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { v2PreviewDownloadName } from "@/components/v2/v2FilePreviewChrome"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useRecentArtifactsInfinite } from "@/hooks/useAgentArtifacts"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useUser } from "@/hooks/useUser"
import {
  type CreativeProjectManifestV1,
  readCreativeProjectDraft,
  writeCreativeProjectDraft,
} from "@/lib/creativeProjectManifest"
import { isImageArtifact } from "@/lib/artifactTypes"
import {
  addImageVersion,
  imageProjectForArtifact,
  recentStudioImageDrafts,
  type StudioImageScope,
} from "@/lib/studioImageProjects"
import "./V2StudioImageWorkbench.css"

type LoadedImage = { key: string; artifact: AgentArtifact; url: string }
type Work = "" | "create" | "edit" | "import" | "export"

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
export default function V2StudioImageWorkbench() {
  const directory = useV2FilesDirectory()
  const graph = useActiveGraphState()
  const { user } = useAuth()
  const surfaces = useSurfaceCoordinator()
  const profile = useUser()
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
  const [draftRevision, setDraftRevision] = createSignal(0)
  const recent = createMemo(() => {
    void draftRevision()
    const current = scope()
    return current && current.graphKgID === ""
      ? recentStudioImageDrafts(current)
      : []
  })
  const libraryImages = useRecentArtifactsInfinite({
    enabled: () => inMain(),
    kind: () => "image",
    pageSize: () => 12,
  })
  const imageChoices = createMemo(() =>
    libraryImages.isSuccess
      ? libraryImages.data.pages
          .flatMap((page) => page.items)
          .filter((artifact) => isImageArtifact(artifact))
      : []
  )
  const [project, setProject] = createSignal<CreativeProjectManifestV1 | null>(
    null
  )
  const [localRevision, setLocalRevision] = createSignal(0)
  const [createPrompt, setCreatePrompt] = createSignal("")
  const [editPrompt, setEditPrompt] = createSignal("")
  const [loaded, setLoaded] = createSignal<LoadedImage | null>(null)
  const [imageReady, setImageReady] = createSignal(false)
  const [loadingImage, setLoadingImage] = createSignal(false)
  const [work, setWork] = createSignal<Work>("")
  const [notice, setNotice] = createSignal("")
  const [conflicted, setConflicted] = createSignal(false)
  const selected = createMemo(() => project()?.selectedOutput ?? null)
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
    setLoaded(
      value
        ? { key: value.key, artifact: value.artifact, url: currentObjectURL }
        : null
    )
    setImageReady(false)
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
        setNotice("")
        setConflicted(false)
      })
    })
  )

  createEffect(
    on(selectedKey, (key) => {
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
          setNotice("This image could not be reopened from Library.")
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
      setNotice("Library image opened in Studio.")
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
    if (saveProject(next, current, localRevision()))
      setNotice(`Version ${index + 1} selected.`)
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
      const response = await fetchAgentArtifactContent(
        image.artifact.agentId,
        image.artifact.id,
        { kg: current.graphKgID, download: true }
      )
      const blob = await response.blob()
      if (!blob.size || !sameScope(current))
        throw new Error("Image unavailable")
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = v2PreviewDownloadName(image.artifact)
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 0)
      setNotice("Image downloaded from Library.")
    } catch {
      if (sameScope(current))
        setNotice("The image could not be downloaded from Library.")
    } finally {
      setWork("")
    }
  }

  return (
    <section class="v2-studio-image" aria-label="Image Studio">
      <div class="v2-studio-image-heading">
        <div>
          <p class="v2-studio-entry-eyebrow">Image Studio · internal preview</p>
          <h1>Create and revise an image</h1>
          <p class="v2-studio-entry-intro">
            Create a real image, revise a saved version, and download the
            selected Library file.
          </p>
        </div>
      </div>
      <Show when={!inMain()}>
        <p role="status" class="v2-studio-entry-access">
          Image creation is available in Main Memory only while graph-scoped
          image storage is being completed.
        </p>
      </Show>
      <Show
        when={
          inMain() && profile.isSuccess && (profile.data?.planTier ?? 0) === 0
        }
      >
        <div role="status" class="v2-studio-image-plan-gate">
          <p>
            Your current plan does not include image creation or editing. Saved
            Library images remain available.
          </p>
          <button
            type="button"
            class="v2-studio-entry-primary"
            onClick={() => surfaces.openSettings("usage")}
          >
            Upgrade plan
          </button>
        </div>
      </Show>
      <div class="v2-studio-image-create">
        <label for="studio-image-prompt">Image brief</label>
        <textarea
          id="studio-image-prompt"
          value={createPrompt()}
          onInput={(event) => setCreatePrompt(event.currentTarget.value)}
          placeholder="Describe the image you want to make"
          maxLength={10_000}
        />
        <button
          type="button"
          class="v2-studio-entry-primary"
          disabled={!canGenerate() || !createPrompt().trim() || !!work()}
          onClick={() => void generate("create")}
        >
          {work() === "create" ? "Creating image…" : "Create image"}
        </button>
      </div>
      <Show when={project()}>
        {(active) => (
          <div class="v2-studio-image-workspace">
            <div class="v2-studio-image-preview">
              <Show
                when={loaded()?.key === selectedKey() && loaded()}
                fallback={
                  <p>
                    {loadingImage()
                      ? "Loading the Library image…"
                      : "Image unavailable"}
                  </p>
                }
              >
                {(image) => (
                  <img
                    src={image().url}
                    alt={image().artifact.title || active().title}
                    onLoad={() => setImageReady(true)}
                    onError={() => {
                      setImageReady(false)
                      setNotice("The stored image could not be displayed.")
                    }}
                  />
                )}
              </Show>
            </div>
            <div class="v2-studio-image-controls">
              <h2>{active().title}</h2>
              <p>
                Saved Library images · {active().outputs.length} version
                {active().outputs.length === 1 ? "" : "s"}
              </p>
              <div class="v2-studio-image-versions" aria-label="Image versions">
                <For each={active().outputs}>
                  {(output, index) => (
                    <button
                      type="button"
                      aria-pressed={
                        selected()?.artifactId === output.artifactId
                      }
                      disabled={!!work()}
                      onClick={() => selectVersion(index())}
                    >
                      Version {index() + 1}
                    </button>
                  )}
                </For>
              </div>
              <label for="studio-image-edit">Revise selected image</label>
              <textarea
                id="studio-image-edit"
                value={editPrompt()}
                onInput={(event) => setEditPrompt(event.currentTarget.value)}
                placeholder="Describe the change to make"
                maxLength={10_000}
              />
              <div class="v2-studio-image-actions">
                <button
                  type="button"
                  disabled={
                    !canGenerate() ||
                    loaded()?.key !== selectedKey() ||
                    !imageReady() ||
                    !editPrompt().trim() ||
                    !!work()
                  }
                  onClick={() => void generate("edit")}
                >
                  Make new version
                </button>
                <button
                  type="button"
                  disabled={
                    loaded()?.key !== selectedKey() || !imageReady() || !!work()
                  }
                  onClick={() => void exportImage()}
                >
                  Download image
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ref = selected()
                    if (ref)
                      directory.openArtifactById(ref.artifactId, ref.agentId)
                  }}
                >
                  Show in Library
                </button>
              </div>
            </div>
          </div>
        )}
      </Show>
      <Show when={recent().length > 0}>
        <div class="v2-studio-image-projects">
          <h2>Recent image projects</h2>
          <div class="v2-studio-image-picks">
            <For each={recent()}>
              {(draft) => (
                <button
                  type="button"
                  disabled={!!work()}
                  onClick={() => {
                    setProject(draft.manifest)
                    setLocalRevision(draft.localRevision)
                    setNotice("")
                  }}
                >
                  {draft.manifest.title}
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>
      <Show when={inMain()}>
        <div class="v2-studio-image-projects">
          <h2>Start from Library</h2>
          <Show
            when={imageChoices().length > 0}
            fallback={<p>No recent Library images yet.</p>}
          >
            <div class="v2-studio-image-picks">
              <For each={imageChoices()}>
                {(artifact) => (
                  <button
                    type="button"
                    disabled={!!work()}
                    onClick={() => void useImage(artifact.id, artifact.agentId)}
                  >
                    {artifact.title || artifact.path}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
      <Show when={notice()}>
        <p class="v2-studio-entry-access" role="status">
          {notice()}
        </p>
      </Show>
      <Show when={conflicted()}>
        <button type="button" disabled={!!work()} onClick={reloadProject}>
          Reload newer project
        </button>
      </Show>
    </section>
  )
}
