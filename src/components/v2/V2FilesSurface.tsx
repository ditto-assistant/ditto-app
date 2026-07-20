import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { ShareVisibility } from "@/api/artifactShares"
import { V2Icon } from "@/components/v2/V2Brand"
import { useAuth } from "@/hooks/useAuth"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifactRead,
  useAgentArtifactShare,
  useAgentArtifactsInfinite,
  useCreateAgentArtifact,
  usePublishAgentArtifactShare,
  useUnpublishAgentArtifactShare,
  useUpdateAgentArtifactContent,
} from "@/hooks/useAgentArtifacts"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"

type FileView = "list" | "create" | "editor"

function fileKind(artifact: AgentArtifact): string {
  const raw =
    artifact.originalFilename || artifact.path || artifact.fileType || "FILE"
  const extension = raw.includes(".") ? raw.split(".").pop() : artifact.fileType
  return (extension || artifact.artifactType || "FILE")
    .slice(0, 4)
    .toUpperCase()
}

function formatUpdatedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "Saved file"
  const elapsed = Date.now() - date.getTime()
  if (elapsed < 60_000) return "Updated just now"
  if (elapsed < 3_600_000)
    return `Updated ${Math.max(1, Math.floor(elapsed / 60_000))} min ago`
  if (elapsed < 86_400_000) return "Updated today"
  return `Updated ${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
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

export default function V2FilesSurface() {
  const [view, setView] = createSignal<FileView>("list")
  const [query, setQuery] = createSignal("")
  const [selectedArtifact, setSelectedArtifact] =
    createSignal<AgentArtifact | null>(null)
  let uploadInputRef: HTMLInputElement | undefined
  const setUploadInputRef = (element: HTMLInputElement): void => {
    uploadInputRef = element
  }

  const { sessions } = useThreads()
  const { user } = useAuth()
  const createArtifact = useCreateAgentArtifact()
  const artifactsQuery = useAgentArtifactsInfinite(
    () => ALL_AGENT_ARTIFACTS_ID,
    () => ({ compact: true }),
    () => 100,
    { allAgentIds: () => sessions().map((session) => session.id) }
  )

  const artifacts = createMemo<AgentArtifact[]>(() => {
    if (artifactsQuery.isPending || artifactsQuery.isLoading) return []
    const term = query().trim().toLowerCase()
    return (artifactsQuery.data?.pages ?? [])
      .flatMap((page) => page.items)
      .filter((artifact) => {
        if (!term) return true
        return [artifact.title, artifact.path, artifact.originalFilename]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term)
      })
  })

  const initials = () =>
    (user()?.displayName || user()?.email || "D")
      .split(/\s+|@/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("")

  const openAccount = (): void => {
    setSettingsSurfaceTab("storage")
    requestSettings()
  }

  const openArtifact = (artifact: AgentArtifact): void => {
    setSelectedArtifact(artifact)
    setView("editor")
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
    for (const file of Array.from(files)) {
      const extension = file.name.includes(".")
        ? file.name.split(".").pop()
        : ""
      await createArtifact.mutateAsync({
        agentId: "main",
        title: file.name,
        path: file.name,
        artifactType: file.type.startsWith("image/") ? "image" : "file",
        fileType: extension || file.type,
        contentType: file.type || "application/octet-stream",
        originalFilename: file.name,
        contentBase64: arrayBufferToBase64(await file.arrayBuffer()),
      })
    }
    if (uploadInputRef) uploadInputRef.value = ""
    setView("list")
  }

  return (
    <section
      class="v2-depth-surface v2-files-surface"
      data-main-surface="files"
    >
      <Switch>
        <Match when={view() === "list"}>
          <header class="v2-depth-header">
            <button
              type="button"
              class="v2-file-avatar"
              onClick={openAccount}
              aria-label="Open storage settings"
            >
              {initials()}
            </button>
            <button
              type="button"
              class="v2-icon-action"
              onClick={() => setView("create")}
              aria-label="Add file"
            >
              <V2Icon name="plus" />
            </button>
          </header>

          <div class="v2-depth-scroll">
            <label class="v2-search-field">
              <V2Icon name="search" />
              <input
                type="search"
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
                placeholder="Search files"
                aria-label="Search files"
              />
            </label>

            <div class="v2-files-scope" aria-label="File ownership">
              <span>Personal</span>
              <small>Files in the selected real workspace</small>
            </div>

            <p class="v2-directory-letter">Recent</p>
            <div class="v2-file-list">
              <Switch>
                <Match
                  when={artifactsQuery.isPending || artifactsQuery.isLoading}
                >
                  <div class="v2-directory-state" role="status">
                    Loading files…
                  </div>
                </Match>
                <Match
                  when={artifactsQuery.isError && artifacts().length === 0}
                >
                  <div class="v2-directory-state is-error">
                    Files could not be loaded.
                  </div>
                </Match>
                <Match when={artifacts().length === 0}>
                  <div class="v2-directory-state">
                    {query().trim()
                      ? "No matching files."
                      : "No files in this workspace yet."}
                  </div>
                </Match>
                <Match when={artifacts().length > 0}>
                  <For each={artifacts()}>
                    {(artifact) => (
                      <button
                        type="button"
                        class="v2-file-row"
                        onClick={() => openArtifact(artifact)}
                      >
                        <span class="v2-file-kind">{fileKind(artifact)}</span>
                        <span class="v2-person-copy">
                          <strong>
                            {artifact.title ||
                              artifact.originalFilename ||
                              artifact.path}
                          </strong>
                          <small>
                            {formatUpdatedAt(
                              artifact.updatedAt || artifact.createdAt
                            )}
                          </small>
                        </span>
                        <V2Icon name="forward" />
                      </button>
                    )}
                  </For>
                </Match>
              </Switch>
            </div>
          </div>
        </Match>

        <Match when={view() === "create"}>
          <V2FileCreate
            busy={createArtifact.isPending}
            onBack={() => setView("list")}
            onCreate={() => void createDocument()}
            onUpload={() => uploadInputRef?.click()}
          />
        </Match>

        <Match when={view() === "editor" && selectedArtifact()}>
          {(artifact) => (
            <V2FileEditor
              artifact={artifact()}
              onBack={() => setView("list")}
            />
          )}
        </Match>
      </Switch>

      <input
        ref={setUploadInputRef}
        class="v2-visually-hidden"
        type="file"
        multiple
        onChange={(event) => void uploadFiles(event.currentTarget.files)}
        aria-label="Upload files from device"
      />
    </section>
  )
}

function V2FileCreate(props: {
  busy: boolean
  onBack: () => void
  onCreate: () => void
  onUpload: () => void
}) {
  return (
    <>
      <header class="v2-depth-header">
        <button type="button" class="v2-header-back" onClick={props.onBack}>
          <V2Icon name="back" />
          <span>Files</span>
        </button>
      </header>
      <div class="v2-depth-scroll">
        <div class="v2-file-actions">
          <button type="button" disabled={props.busy} onClick={props.onCreate}>
            <span>
              <V2Icon name="doc" />
            </span>
            <span class="v2-person-copy">
              <strong>New document</strong>
              <small>Start with a blank editable page</small>
            </span>
          </button>
          <button type="button" disabled={props.busy} onClick={props.onUpload}>
            <span>
              <V2Icon name="send" />
            </span>
            <span class="v2-person-copy">
              <strong>Upload from device</strong>
              <small>Documents, images, audio, or video</small>
            </span>
          </button>
        </div>
        <p class="v2-source-note">
          Scan and connected-drive import are omitted here until a real local
          capability is available.
        </p>
      </div>
    </>
  )
}

function V2FileEditor(props: { artifact: AgentArtifact; onBack: () => void }) {
  const [draft, setDraft] = createSignal("")
  const [shareOpen, setShareOpen] = createSignal(false)
  const readQuery = useAgentArtifactRead(
    () => props.artifact.agentId,
    () => props.artifact.id,
    () => true
  )
  const updateArtifact = useUpdateAgentArtifactContent()
  const detail = createMemo(() =>
    readQuery.isPending || readQuery.isLoading ? undefined : readQuery.data
  )
  const artifact = createMemo(() => detail()?.artifact ?? props.artifact)
  const isText = createMemo(
    () =>
      artifact().editable ||
      artifact().contentType.startsWith("text/") ||
      [
        "md",
        "markdown",
        "txt",
        "csv",
        "json",
        "html",
        "css",
        "js",
        "ts",
      ].includes(artifact().fileType.toLowerCase())
  )

  createEffect(() => {
    const content = detail()?.content
    if (content !== undefined) setDraft(content)
  })

  const save = (): void => {
    const current = detail()
    if (!current) return
    updateArtifact.mutate({
      agentId: artifact().agentId,
      artifactId: artifact().id,
      content: draft(),
      baseRevision: current.revision,
    })
  }

  return (
    <>
      <header class="v2-depth-header v2-editor-header">
        <button type="button" class="v2-header-back" onClick={props.onBack}>
          <V2Icon name="back" />
          <span>Files</span>
        </button>
        <button
          type="button"
          class="v2-text-action"
          onClick={() => setShareOpen(true)}
        >
          Share
        </button>
      </header>

      <div class="v2-editor-tools" aria-label="Manual editing tools">
        <button type="button" class="is-active">
          Text
        </button>
        <button type="button" disabled>
          Highlight
        </button>
        <button type="button" disabled>
          Comment
        </button>
        <button type="button" disabled aria-label="More editing tools">
          •••
        </button>
      </div>

      <div class="v2-editor-canvas">
        <Switch>
          <Match when={readQuery.isPending || readQuery.isLoading}>
            <div class="v2-directory-state" role="status">
              Opening file…
            </div>
          </Match>
          <Match when={readQuery.isError}>
            <div class="v2-directory-state is-error">
              This file could not be opened.
            </div>
          </Match>
          <Match when={isText()}>
            <textarea
              value={draft()}
              onInput={(event) => setDraft(event.currentTarget.value)}
              readOnly={!artifact().editable}
              aria-label={`Edit ${artifact().title || "file"}`}
            />
          </Match>
          <Match when={!isText()}>
            <div class="v2-binary-file">
              <span class="v2-file-kind">{fileKind(artifact())}</span>
              <strong>{artifact().title || artifact().originalFilename}</strong>
              <small>{artifact().contentType || "File"}</small>
              <Show
                when={
                  artifact().previewURL ||
                  artifact().downloadURL ||
                  artifact().fileURL
                }
              >
                {(url) => (
                  <a href={url()} target="_blank" rel="noreferrer">
                    Open file
                  </a>
                )}
              </Show>
            </div>
          </Match>
        </Switch>
      </div>

      <footer class="v2-editor-footer">
        <span>{updateArtifact.isPending ? "Saving…" : "Saved locally"}</span>
        <Show when={artifact().editable && isText()}>
          <button
            type="button"
            disabled={updateArtifact.isPending}
            onClick={save}
          >
            Save
          </button>
        </Show>
      </footer>

      <Show when={shareOpen()}>
        <V2FileShare
          artifact={artifact()}
          onClose={() => setShareOpen(false)}
        />
      </Show>
    </>
  )
}

function V2FileShare(props: { artifact: AgentArtifact; onClose: () => void }) {
  const shareQuery = useAgentArtifactShare(
    () => props.artifact.agentId,
    () => props.artifact.id
  )
  const publish = usePublishAgentArtifactShare()
  const unpublish = useUnpublishAgentArtifactShare()
  const share = createMemo(() =>
    shareQuery.isPending || shareQuery.isLoading ? undefined : shareQuery.data
  )
  const currentVisibility = createMemo(() =>
    !share()?.published ? "private" : share()?.visibility || "public"
  )

  const setVisibility = (visibility: "private" | ShareVisibility): void => {
    const input = {
      agentId: props.artifact.agentId,
      artifactId: props.artifact.id,
    }
    if (visibility === "private") {
      if (share()?.published) unpublish.mutate(input)
      return
    }
    publish.mutate({ ...input, visibility })
  }

  return (
    <div
      class="v2-sheet-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Share file"
    >
      <button
        type="button"
        class="v2-sheet-scrim"
        onClick={props.onClose}
        aria-label="Close share settings"
      />
      <section class="v2-share-sheet">
        <header>
          <strong>Share</strong>
          <button type="button" onClick={props.onClose}>
            Done
          </button>
        </header>
        <p>General access</p>
        <div class="v2-share-options">
          <For
            each={[
              { id: "private" as const, label: "Private", detail: "Only you" },
              {
                id: "friends" as const,
                label: "Friends",
                detail: "Your Ditto friends",
              },
              {
                id: "public" as const,
                label: "Public",
                detail: "Anyone with the link",
              },
            ]}
          >
            {(option) => (
              <button
                type="button"
                aria-pressed={currentVisibility() === option.id}
                classList={{ "is-active": currentVisibility() === option.id }}
                disabled={
                  shareQuery.isPending ||
                  shareQuery.isLoading ||
                  publish.isPending ||
                  unpublish.isPending
                }
                onClick={() => setVisibility(option.id)}
              >
                <span class="v2-person-copy">
                  <strong>{option.label}</strong>
                  <small>{option.detail}</small>
                </span>
                <Show when={currentVisibility() === option.id}>
                  <V2Icon name="check" />
                </Show>
              </button>
            )}
          </For>
        </div>
        <Show when={share()?.publicUrl}>
          {(url) => (
            <a
              class="v2-share-link"
              href={url()}
              target="_blank"
              rel="noreferrer"
            >
              Open share link
            </a>
          )}
        </Show>
      </section>
    </div>
  )
}
