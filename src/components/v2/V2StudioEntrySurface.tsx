import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Portal } from "solid-js/web"
import { toast } from "@/lib/toast"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import V2StudioImageWorkbench from "@/components/v2/V2StudioImageWorkbench"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  type CreativeProjectDraft,
  type CreativeProjectManifestV1,
  readCreativeProjectDraft,
  writeCreativeProjectDraft,
} from "@/lib/creativeProjectManifest"
import {
  documentProjectForArtifact,
  recentStudioDocumentDrafts,
  type StudioDocumentScope,
} from "@/lib/studioDocumentDrafts"
import "./V2StudioEntrySurface.css"

/** A real app entry for the existing document artifact flow, opt-in only. */
export default function V2StudioEntrySurface() {
  const directory = useV2FilesDirectory()
  const graph = useActiveGraphState()
  const { user } = useAuth()
  const surfaces = useSurfaceCoordinator()
  const [activeTool, setActiveTool] = createSignal<"images" | "documents">(
    "images"
  )
  const [headerHost, setHeaderHost] = createSignal<HTMLElement | null>(null)
  onMount(() => {
    const findHeader = () => {
      const host = document.getElementById("v2-studio-header-controls")
      if (host) {
        setHeaderHost(host)
        observer.disconnect()
      }
    }
    const observer = new MutationObserver(findHeader)
    observer.observe(document.body, { childList: true, subtree: true })
    findHeader()
    onCleanup(() => observer.disconnect())
  })
  const scope = (): StudioDocumentScope | null => {
    const uid = user()?.uid
    return uid && graph().ready ? { uid, graphKgID: graph().kgID } : null
  }
  const [recentRevision, setRecentRevision] = createSignal(0)
  const recent = createMemo(() => {
    void recentRevision()
    const current = scope()
    return current
      ? recentStudioDocumentDrafts(current)
      : { drafts: [], invalidCount: 0, storageUnavailable: false }
  })
  const createDocument = async (): Promise<void> => {
    const startedIn = scope()
    if (!startedIn || !graph().canWrite) return
    const priorArtifactId = directory.previewTarget()?.artifactId
    try {
      await directory.createDocument()
    } catch {
      // The shared artifact mutation already reports the server error.
      return
    }
    const current = scope()
    if (
      !current ||
      current.uid !== startedIn.uid ||
      current.graphKgID !== startedIn.graphKgID
    )
      return
    const target = directory.previewTarget()
    const artifact = target?.artifact
    if (!artifact || artifact.id === priorArtifactId) return
    const manifest = documentProjectForArtifact(current.graphKgID, artifact)
    if (!manifest) return
    const result = writeCreativeProjectDraft(
      { ...current, projectId: manifest.projectId },
      manifest,
      0
    )
    if (result.status !== "saved") {
      toast.error("Document created, but its Studio note was not saved here.")
      return
    }
    setRecentRevision((revision) => revision + 1)
  }

  return (
    <section
      class="v2-depth-surface v2-studio-entry"
      data-main-surface="studio"
      aria-label="Studio"
    >
      <Show when={headerHost()} fallback={tabs()}>
        {(host) => <Portal mount={host()}>{tabs()}</Portal>}
      </Show>
      <div class="v2-studio-tool-panel" hidden={activeTool() !== "images"}>
        <V2StudioImageWorkbench
          headerHost={headerHost()}
          active={activeTool() === "images"}
        />
      </div>
      <div class="v2-studio-tool-panel" hidden={activeTool() !== "documents"}>
        <div class="v2-studio-entry-content">
          <h2>Documents</h2>
          <p class="v2-studio-entry-intro">
            Create a document, then edit and export it in Library.
          </p>
          <div class="v2-studio-entry-actions">
            <button
              type="button"
              class="v2-studio-entry-primary"
              disabled={
                !graph().ready || !graph().canWrite || directory.createPending()
              }
              onClick={() => void createDocument()}
            >
              {directory.createPending()
                ? "Creating document…"
                : "Create document"}
            </button>
            <button
              type="button"
              class="v2-studio-entry-secondary"
              onClick={() =>
                surfaces.openFiles({
                  workspaceId: null,
                  view: "recents",
                  navigation: "browse",
                })
              }
            >
              Browse Library
            </button>
          </div>
          <Show when={graph().ready && !graph().canWrite}>
            <p role="status" class="v2-studio-entry-access">
              This workspace is read-only. You can browse its Library.
            </p>
          </Show>
          <Show when={recent().drafts.length > 0}>
            <section
              class="v2-studio-entry-recents"
              aria-label="Recent Studio documents"
            >
              <h2>Continue a document</h2>
              <For each={recent().drafts}>
                {(draft) => (
                  <StudioDocumentDraft
                    draft={draft}
                    scope={{ uid: draft.uid, graphKgID: draft.graphKgID }}
                    currentScope={scope}
                    onOpen={(agentId, artifactId) =>
                      directory.openArtifactById(artifactId, agentId)
                    }
                  />
                )}
              </For>
            </section>
          </Show>
          <Show when={recent().invalidCount > 0 || recent().storageUnavailable}>
            <p class="v2-studio-entry-access" role="status">
              Some local Studio notes could not be reopened. Their Library files
              are unchanged.
            </p>
          </Show>
          <p class="v2-studio-entry-scope">
            This preview uses the existing document editor and Library artifact.
            Video and audio creation are not available here yet.
          </p>
        </div>
      </div>
    </section>
  )

  function tabs() {
    return (
      <nav class="v2-studio-tool-nav" aria-label="Studio tools">
        <button
          type="button"
          aria-current={activeTool() === "images" ? "page" : undefined}
          onClick={() => setActiveTool("images")}
        >
          Images
        </button>
        <button
          type="button"
          aria-current={activeTool() === "documents" ? "page" : undefined}
          onClick={() => setActiveTool("documents")}
        >
          Documents
        </button>
      </nav>
    )
  }
}

function StudioDocumentDraft(props: {
  draft: CreativeProjectDraft
  scope: StudioDocumentScope
  currentScope: () => StudioDocumentScope | null
  onOpen: (agentId: string, artifactId: string) => void
}) {
  const [manifest, setManifest] = createSignal(props.draft.manifest)
  const [brief, setBrief] = createSignal(props.draft.manifest.inputs.brief)
  const [localRevision, setLocalRevision] = createSignal(
    props.draft.localRevision
  )
  const [notice, setNotice] = createSignal("")
  const [conflicted, setConflicted] = createSignal(false)
  const sameScope = () => {
    const current = props.currentScope()
    return (
      current?.uid === props.scope.uid &&
      current.graphKgID === props.scope.graphKgID
    )
  }
  const draftScope = () => ({
    ...props.scope,
    projectId: manifest().projectId,
  })
  const save = () => {
    if (!sameScope()) return
    const next: CreativeProjectManifestV1 = {
      ...manifest(),
      updatedAt: Date.now(),
      inputs: { ...manifest().inputs, brief: brief() },
    }
    const result = writeCreativeProjectDraft(
      draftScope(),
      next,
      localRevision()
    )
    if (result.status === "saved") {
      setManifest(next)
      setLocalRevision(result.localRevision)
      setConflicted(false)
      setNotice("Studio note saved on this device")
    } else if (result.status === "conflict") {
      setConflicted(true)
      setNotice("A newer local note exists. Reload it before saving.")
    } else {
      setNotice(
        result.status === "invalid"
          ? "Local Studio note is invalid. The Library file is unchanged."
          : "Local storage is unavailable. The Library file is unchanged."
      )
    }
  }
  const reload = () => {
    if (!sameScope()) return
    const result = readCreativeProjectDraft(draftScope())
    if (result.status !== "ready") {
      setNotice("Saved local note could not be reopened.")
      return
    }
    setManifest(result.draft.manifest)
    setBrief(result.draft.manifest.inputs.brief)
    setLocalRevision(result.draft.localRevision)
    setConflicted(false)
    setNotice("Loaded the newer local note")
  }
  const reopen = () => {
    if (!sameScope()) return
    const selected = manifest().selectedOutput
    if (selected?.graphKgID !== props.scope.graphKgID) return
    props.onOpen(selected.agentId, selected.artifactId)
  }

  return (
    <article class="v2-studio-entry-draft">
      <h3>{manifest().title}</h3>
      <p>Local Studio note · Library owns the document</p>
      <label>
        Project brief
        <textarea
          value={brief()}
          maxLength={10_000}
          onInput={(event) => setBrief(event.currentTarget.value)}
        />
      </label>
      <div class="v2-studio-entry-actions">
        <button type="button" onClick={save} disabled={!sameScope()}>
          Save local note
        </button>
        <button type="button" onClick={reopen} disabled={!sameScope()}>
          Reopen in Library
        </button>
        <Show when={conflicted()}>
          <button type="button" onClick={reload} disabled={!sameScope()}>
            Reload newer note
          </button>
        </Show>
      </div>
      <Show when={notice()}>
        <p role="status" class="v2-studio-entry-access">
          {notice()}
        </p>
      </Show>
    </article>
  )
}
