import {
  Briefcase,
  Check,
  ChevronDown,
  FilePlus2,
  FolderOpen,
} from "lucide-solid"
import { type Component, createSignal, For, onMount, Show } from "solid-js"

import type { Session } from "@/api/sessions"
import { ArtifactsWorkspace } from "@/components/ArtifactsModal"
import {
  filesSurfaceWorkspaceId,
  setFilesSurfaceWorkspaceId,
} from "@/hooks/useFilesSurfaceSelection"
import { cn } from "@/lib/utils"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export const FilesSurface: Component<{
  initialWorkspaceId: string | null
  sessions: Session[]
  embedded?: boolean
}> = (props) => {
  const [searchQuery, setSearchQuery] = createSignal("")
  onMount(() => setFilesSurfaceWorkspaceId(props.initialWorkspaceId))

  const workspaceName = (threadId: string | null) => {
    if (!threadId) return "All conversations"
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
              <DropdownMenu>
                <DropdownMenuTrigger
                  class={cn(
                    "flex h-7 max-w-[190px] shrink items-center gap-1 rounded-md border border-border bg-muted/20 px-2",
                    "text-xs font-semibold text-foreground transition-colors hover:bg-muted/45",
                    "focus:outline-none focus:ring-2 focus:ring-primary/35"
                  )}
                  aria-label="Select file workspace"
                >
                  <FolderOpen class="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span class="truncate">
                    {workspaceName(filesSurfaceWorkspaceId())}
                  </span>
                  <ChevronDown class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent class="w-60">
                  <DropdownMenuItem
                    onClick={() => setFilesSurfaceWorkspaceId(null)}
                    class="flex cursor-pointer items-center justify-between gap-2"
                  >
                    <span class="min-w-0 truncate">All conversations</span>
                    <Check
                      class={cn(
                        "h-4 w-4 shrink-0 text-primary",
                        filesSurfaceWorkspaceId() === null
                          ? "opacity-100"
                          : "opacity-0"
                      )}
                    />
                  </DropdownMenuItem>
                  <For each={props.sessions}>
                    {(session) => (
                      <DropdownMenuItem
                        onClick={() => setFilesSurfaceWorkspaceId(session.id)}
                        class="flex cursor-pointer items-center justify-between gap-2"
                      >
                        <span class="min-w-0 truncate">
                          {workspaceName(session.id)}
                        </span>
                        <Check
                          class={cn(
                            "h-4 w-4 shrink-0 text-primary",
                            filesSurfaceWorkspaceId() === session.id
                              ? "opacity-100"
                              : "opacity-0"
                          )}
                        />
                      </DropdownMenuItem>
                    )}
                  </For>
                </DropdownMenuContent>
              </DropdownMenu>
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
          agentId={filesSurfaceWorkspaceId()}
          threadTitle={workspaceName(filesSurfaceWorkspaceId())}
          searchQuery={searchQuery()}
          onSearchQueryChange={setSearchQuery}
          hideBrowserTitle
          browserPaneWidth={props.embedded ? "w-[380px]" : "w-[460px]"}
        />
      </div>
    </section>
  )
}
