import {
  Briefcase,
  Check,
  ChevronDown,
  FolderOpen,
  ListFilter,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

export type FileSourceFilter = "all" | "generated" | "uploaded"

const fileSourceFilterOptions: Array<{
  id: FileSourceFilter
  label: string
  description: string
}> = [
  {
    id: "all",
    label: "All files",
    description: "Show generated and uploaded files.",
  },
  {
    id: "generated",
    label: "Generated",
    description: "Show files created by Ditto.",
  },
  {
    id: "uploaded",
    label: "Uploaded",
    description: "Show files you added.",
  },
]

export const FilesSurface: Component<{
  initialWorkspaceId: string | null
  sessions: Session[]
  embedded?: boolean
  sourceFilter?: FileSourceFilter
  onSourceFilterChange?: (value: FileSourceFilter) => void
  browserPanePortalEnabled?: boolean
  browserPanePortalTargetId?: string
  browserPaneEnabled?: boolean
  viewerExpanded?: boolean
  onToggleViewerExpanded?: () => void
  sidebarBrowserOnly?: boolean
}> = (props) => {
  const [searchQuery, setSearchQuery] = createSignal("")
  const [localSourceFilter, setLocalSourceFilter] =
    createSignal<FileSourceFilter>("all")
  const [sourceFilterDialogOpen, setSourceFilterDialogOpen] =
    createSignal(false)
  const sourceFilter = () => props.sourceFilter ?? localSourceFilter()
  const setSourceFilter = (value: FileSourceFilter) => {
    props.onSourceFilterChange?.(value)
    if (props.sourceFilter === undefined) setLocalSourceFilter(value)
  }
  const sourceFilterLabel = () =>
    fileSourceFilterOptions.find((option) => option.id === sourceFilter())
      ?.label ?? "All files"
  onMount(() => setFilesSurfaceWorkspaceId(props.initialWorkspaceId))

  const workspaceName = (threadId: string | null) => {
    if (!threadId) return "All conversations"
    return (
      props.sessions.find((session) => session.id === threadId)?.title ||
      "Agent"
    )
  }
  const sidebarHeader = () => (
    <div class="files-sidebar-header">
      <DropdownMenu>
        <DropdownMenuTrigger
          class={cn(
            "files-sidebar-workspace-trigger",
            "focus:outline-none focus:ring-2 focus:ring-primary/35"
          )}
          aria-label="Select file workspace"
        >
          <span class="files-sidebar-workspace-label">
            <FolderOpen class="h-3.5 w-3.5 shrink-0 text-primary" />
            <span class="min-w-0 truncate">
              {workspaceName(filesSurfaceWorkspaceId())}
            </span>
          </span>
          <ChevronDown class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent class="w-64">
          <DropdownMenuItem
            onClick={() => setFilesSurfaceWorkspaceId(null)}
            class="flex cursor-pointer items-center justify-between gap-2"
          >
            <span class="min-w-0 truncate">All conversations</span>
            <Check
              class={cn(
                "h-4 w-4 shrink-0 text-primary",
                filesSurfaceWorkspaceId() === null ? "opacity-100" : "opacity-0"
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
  )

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
            <div class="flex min-w-0 flex-1 items-center justify-center gap-1.5">
              <button
                type="button"
                class={cn(
                  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted/10 text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  sourceFilter() !== "all" &&
                    "border-primary/50 text-foreground"
                )}
                aria-label={`Filter files by source: ${sourceFilterLabel()}`}
                aria-pressed={sourceFilter() !== "all"}
                title="Filter files"
                onClick={() => setSourceFilterDialogOpen(true)}
              >
                <ListFilter class="h-3.5 w-3.5" />
              </button>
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
          </div>
        </div>
      </Show>
      <div class="main-surface-body">
        <ArtifactsWorkspace
          context={props.sidebarBrowserOnly ? "sidebar" : "modal"}
          variant="workspace"
          agentId={filesSurfaceWorkspaceId()}
          threadTitle={workspaceName(filesSurfaceWorkspaceId())}
          searchQuery={searchQuery()}
          onSearchQueryChange={setSearchQuery}
          sourceFilter={sourceFilter()}
          onSourceFilterChange={setSourceFilter}
          browserPaneHeader={
            props.browserPanePortalEnabled || props.sidebarBrowserOnly
              ? sidebarHeader()
              : undefined
          }
          showSourceFilterTabs={false}
          browserPaneControlsVariant={
            props.browserPanePortalEnabled || props.sidebarBrowserOnly
              ? "sidebar"
              : "default"
          }
          hideBrowserTitle
          hideSearchInput={
            props.browserPanePortalEnabled || props.sidebarBrowserOnly
          }
          browserPaneWidth={props.embedded ? "w-[380px]" : "w-[460px]"}
          browserPaneEnabled={props.browserPaneEnabled}
          browserPanePortalEnabled={props.browserPanePortalEnabled}
          browserPanePortalTargetId={props.browserPanePortalTargetId}
          browserOnly={props.sidebarBrowserOnly}
          viewerExpanded={props.viewerExpanded}
          onToggleViewerExpanded={props.onToggleViewerExpanded}
        />
      </div>
      <Dialog
        open={sourceFilterDialogOpen()}
        onOpenChange={setSourceFilterDialogOpen}
      >
        <DialogContent class="max-w-xs">
          <DialogHeader>
            <DialogTitle>Filter files</DialogTitle>
            <DialogDescription>
              Choose whether Files shows generated or uploaded items.
            </DialogDescription>
          </DialogHeader>
          <div class="space-y-1">
            <For each={fileSourceFilterOptions}>
              {(option) => (
                <button
                  type="button"
                  class={cn(
                    "flex w-full items-start gap-2 rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    sourceFilter() === option.id
                      ? "border-primary/50 bg-muted/50 text-foreground"
                      : "border-border bg-transparent text-muted-foreground hover:bg-muted/35 hover:text-foreground"
                  )}
                  onClick={() => {
                    setSourceFilter(option.id)
                    setSourceFilterDialogOpen(false)
                  }}
                >
                  <Check
                    class={cn(
                      "mt-0.5 h-4 w-4 shrink-0 text-primary",
                      sourceFilter() === option.id ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">
                      {option.label}
                    </span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">
                      {option.description}
                    </span>
                  </span>
                </button>
              )}
            </For>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
