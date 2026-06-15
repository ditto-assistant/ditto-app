import { Briefcase, FilePlus2, FolderOpen } from "lucide-solid"
import { type Component, createEffect, createSignal, Show } from "solid-js"

import type { Session } from "@/api/sessions"
import {
  type ArtifactSourceFilter,
  ArtifactsWorkspace,
} from "@/components/ArtifactsModal"
import {
  filesSurfaceWorkspaceId,
  setFilesSurfaceWorkspaceId,
} from "@/hooks/useFilesSurfaceSelection"
import { cn } from "@/lib/utils"

export const FilesSurface: Component<{
  initialWorkspaceId: string | null
  sessions: Session[]
  embedded?: boolean
}> = (props) => {
  const [searchQuery, setSearchQuery] = createSignal("")
  const [sourceFilter, setSourceFilter] =
    createSignal<ArtifactSourceFilter>("all")
  const selectedWorkspaceId = () => props.initialWorkspaceId ?? "main"

  createEffect(() => {
    setFilesSurfaceWorkspaceId(selectedWorkspaceId())
  })

  const workspaceName = (threadId: string | null | undefined) => {
    if (!threadId || threadId === "main") return "Main Agent"
    return (
      props.sessions.find((session) => session.id === threadId)?.title ||
      "Agent"
    )
  }

  return (
    <section
      class={cn(
        "main-surface-shell",
        props.embedded && "files-surface-embedded"
      )}
      aria-label="Files"
      data-main-surface="files"
      data-embedded-surface={props.embedded ? "true" : undefined}
    >
      <Show when={!props.embedded}>
        <div class="main-surface-header main-surface-header-files">
          <div class="main-surface-title flex w-full min-w-0 items-center gap-2">
            <div class="flex min-w-0 shrink-0 items-center gap-1">
              <div class="flex h-7 shrink-0 items-center gap-1 rounded-md bg-muted px-1.5 text-xs font-semibold text-foreground">
                <Briefcase class="h-3.5 w-3.5" />
                Files
              </div>
            </div>
            <div class="flex min-w-0 flex-1 items-center justify-center">
              <div class="flex h-7 max-w-[220px] shrink items-center gap-1 rounded-md border border-border bg-muted/20 px-2 text-xs font-semibold text-foreground">
                <FolderOpen class="h-3.5 w-3.5 shrink-0 text-primary" />
                <span class="truncate">
                  {workspaceName(filesSurfaceWorkspaceId())}
                </span>
              </div>
            </div>
            <div class="flex min-w-0 shrink-0 items-center justify-end">
              <button
                type="button"
                class="inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-md border border-border bg-muted/10 px-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="New Doc"
                title="New Doc"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("ditto:open-new-artifact-document")
                  )
                }
              >
                <FilePlus2 class="h-3.5 w-3.5" />
                <span>New Doc</span>
              </button>
            </div>
          </div>
        </div>
      </Show>
      <div class="main-surface-body">
        <ArtifactsWorkspace
          context="modal"
          variant="workspace"
          agentId={selectedWorkspaceId()}
          threadTitle={workspaceName(selectedWorkspaceId())}
          searchQuery={searchQuery()}
          onSearchQueryChange={setSearchQuery}
          sourceFilter={sourceFilter()}
          onSourceFilterChange={setSourceFilter}
          hideBrowserTitle
          browserPaneWidth={props.embedded ? "w-[380px]" : "w-[460px]"}
        />
      </div>
    </section>
  )
}
