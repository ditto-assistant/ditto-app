import { Show } from "solid-js"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import "./V2StudioEntrySurface.css"

/** A real app entry for the existing document artifact flow, opt-in only. */
export default function V2StudioEntrySurface() {
  const directory = useV2FilesDirectory()
  const graph = useActiveGraphState()
  const surfaces = useSurfaceCoordinator()

  return (
    <section
      class="v2-depth-surface v2-studio-entry"
      data-main-surface="studio"
      aria-label="Studio"
    >
      <div class="v2-studio-entry-content">
        <p class="v2-studio-entry-eyebrow">Studio · internal preview</p>
        <h1>Start a document</h1>
        <p class="v2-studio-entry-intro">
          Create a document in this workspace. It opens in the existing Library
          editor, where the same artifact can be revised and exported.
        </p>
        <div class="v2-studio-entry-actions">
          <button
            type="button"
            class="v2-studio-entry-primary"
            disabled={
              !graph().ready || !graph().canWrite || directory.createPending()
            }
            onClick={() =>
              void directory.createDocument().catch(() => undefined)
            }
          >
            {directory.createPending() ? "Creating document…" : "New document"}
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
        <p class="v2-studio-entry-scope">
          This preview uses the existing document editor and Library artifact.
          Image, video, and audio creation are not available here yet.
        </p>
      </div>
    </section>
  )
}
