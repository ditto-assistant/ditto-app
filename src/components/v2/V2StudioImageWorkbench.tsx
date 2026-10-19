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
import { ChevronRight, Image as ImageIcon } from "lucide-solid"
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
      <header class="v2-studio-image-heading">
        <div>
          <p class="v2-studio-entry-eyebrow">Studio / Images</p>
          <h1>Make something visual.</h1>
          <p class="v2-studio-entry-intro">
            Start with an idea or a saved image. Every finished version lives in
            your Library.
          </p>
        </div>
        <span class="v2-studio-image-preview-badge">Preview</span>
      </header>

      <div class="v2-studio-image-workbench">
        <div class="v2-studio-image-sidebar">
          <section
            class="v2-studio-image-composer"
            aria-labelledby="studio-create-title"
          >
            <div class="v2-studio-image-panel-heading">
              <span class="v2-studio-image-step">01</span>
              <div>
                <h2 id="studio-create-title">Create an image</h2>
                <p>Describe what you want to see.</p>
              </div>
            </div>
            <label for="studio-image-prompt">Your brief</label>
            <textarea
              id="studio-image-prompt"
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
            <Show when={!inMain()}>
              <p role="status" class="v2-studio-image-help">
                Image creation is available in Main Memory while graph image
                storage is being completed.
              </p>
            </Show>
            <Show
              when={
                inMain() &&
                profile.isSuccess &&
                (profile.data?.planTier ?? 0) === 0
              }
            >
              <div role="status" class="v2-studio-image-plan-gate">
                <p>Your plan does not include image creation or editing.</p>
                <button
                  type="button"
                  onClick={() => surfaces.openSettings("usage")}
                >
                  Explore plans
                </button>
              </div>
            </Show>
          </section>

          <Show when={project()}>
            <section
              class="v2-studio-image-composer v2-studio-image-revise"
              aria-labelledby="studio-revise-title"
            >
              <div class="v2-studio-image-panel-heading">
                <span class="v2-studio-image-step">02</span>
                <div>
                  <h2 id="studio-revise-title">Refine this image</h2>
                  <p>Keep the original and save a new version.</p>
                </div>
              </div>
              <label for="studio-image-edit">What should change?</label>
              <textarea
                id="studio-image-edit"
                value={editPrompt()}
                onInput={(event) => setEditPrompt(event.currentTarget.value)}
                placeholder="Make the light softer and add more space around the subject…"
                maxLength={10_000}
              />
              <button
                type="button"
                class="v2-studio-image-primary"
                disabled={
                  !canGenerate() ||
                  loaded()?.key !== selectedKey() ||
                  !imageReady() ||
                  !editPrompt().trim() ||
                  !!work()
                }
                onClick={() => void generate("edit")}
              >
                {work() === "edit" ? "Making version…" : "Make new version"}
              </button>
            </section>
          </Show>
        </div>

        <section class="v2-studio-image-stage" aria-label="Image preview">
          <div class="v2-studio-image-stage-heading">
            <div>
              <span class="v2-studio-image-kicker">Canvas</span>
              <h2>{project()?.title || "Your next image"}</h2>
            </div>
            <Show when={project()}>
              <span class="v2-studio-image-saved">Saved in Library</span>
            </Show>
          </div>
          <div class="v2-studio-image-preview">
            <Show
              when={project()}
              fallback={
                <div class="v2-studio-image-empty">
                  <div class="v2-studio-image-empty-art" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                  <strong>A space for your ideas</strong>
                  <p>Write a brief or choose an image from Library to begin.</p>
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
                        : "This image could not be displayed. Its Library file is unchanged."}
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
              )}
            </Show>
          </div>
          <Show when={project()}>
            <div class="v2-studio-image-stage-footer">
              <p>Choose a version, then download it or open the source file.</p>
              <div class="v2-studio-image-actions">
                <button
                  type="button"
                  disabled={
                    loaded()?.key !== selectedKey() || !imageReady() || !!work()
                  }
                  onClick={() => void exportImage()}
                >
                  {work() === "export" ? "Downloading…" : "Download"}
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
            <div class="v2-studio-image-version-panel">
              <div class="v2-studio-image-panel-title">
                <h3>Versions</h3>
                <span>{project()?.outputs.length} saved</span>
              </div>
              <div class="v2-studio-image-versions" aria-label="Image versions">
                <For each={project()?.outputs || []}>
                  {(output, index) => (
                    <button
                      type="button"
                      aria-pressed={
                        selected()?.agentId === output.agentId &&
                        selected()?.artifactId === output.artifactId &&
                        selected()?.revision === output.revision
                      }
                      disabled={!!work()}
                      onClick={() => selectVersion(index())}
                    >
                      Version {index() + 1}
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>
        </section>
      </div>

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

      <div class="v2-studio-image-source-grid">
        <Show when={recent().length > 0}>
          <section
            class="v2-studio-image-projects"
            aria-labelledby="studio-projects-title"
          >
            <div class="v2-studio-image-panel-title">
              <div>
                <span class="v2-studio-image-kicker">Continue working</span>
                <h2 id="studio-projects-title">Recent projects</h2>
              </div>
            </div>
            <div class="v2-studio-image-picks">
              <For each={recent()}>
                {(draft) => (
                  <button
                    type="button"
                    aria-current={
                      project()?.projectId === draft.manifest.projectId
                        ? "true"
                        : undefined
                    }
                    disabled={!!work()}
                    onClick={() => {
                      setProject(draft.manifest)
                      setLocalRevision(draft.localRevision)
                      setNotice("")
                    }}
                  >
                    <span class="v2-studio-image-pick-icon" aria-hidden="true">
                      <ImageIcon size={17} strokeWidth={1.7} />
                    </span>
                    <span class="v2-studio-image-pick-copy">
                      <strong>{draft.manifest.title}</strong>
                      <small>
                        {draft.manifest.outputs.length} saved version
                        {draft.manifest.outputs.length === 1 ? "" : "s"}
                      </small>
                    </span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                )}
              </For>
            </div>
          </section>
        </Show>
        <Show when={inMain()}>
          <section
            class="v2-studio-image-projects"
            aria-labelledby="studio-library-title"
          >
            <div class="v2-studio-image-panel-title">
              <div>
                <span class="v2-studio-image-kicker">
                  Use an existing image
                </span>
                <h2 id="studio-library-title">Start from Library</h2>
              </div>
            </div>
            <Show
              when={imageChoices().length > 0}
              fallback={
                <p class="v2-studio-image-no-picks">
                  No Library images yet. Your creations will appear here.
                </p>
              }
            >
              <div class="v2-studio-image-picks">
                <For each={imageChoices()}>
                  {(artifact) => (
                    <button
                      type="button"
                      disabled={!!work()}
                      onClick={() =>
                        void useImage(artifact.id, artifact.agentId)
                      }
                    >
                      <span
                        class="v2-studio-image-pick-icon"
                        aria-hidden="true"
                      >
                        <ImageIcon size={17} strokeWidth={1.7} />
                      </span>
                      <span class="v2-studio-image-pick-copy">
                        <strong>{artifact.title || artifact.path}</strong>
                        <small>Library image</small>
                      </span>
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  )}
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
        </Show>
      </div>
    </section>
  )
}
