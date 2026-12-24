import { type Component, createMemo, For, Match, Switch } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import ErrorState from "@/components/ui/ErrorState"
import { BrandIcon } from "@/components/shell/Brand"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useWorkspaceDirectory } from "@/hooks/useWorkspaceDirectory"
import { track } from "@/lib/analytics"

function graphFileTitle(graph: AccessibleKnowledgeGraph): string {
  if (graph.isMain) return "Personal Space"
  return graph.name?.trim() || graph.alias.replace(/^@/, "")
}

/**
 * Which kind of Space was opened, never which one (its alias is an id). Same
 * order as the row's own description: a company's first, then by write access.
 */
function graphAnalyticsKind(graph: AccessibleKnowledgeGraph): string {
  if (graph.companyID) return "company_space"
  if (graph.isMain) return "main"
  if (graph.owned) return "space"
  return graph.canWrite ? "shared_space_editor" : "shared_space"
}

const FolderShareIcon: Component = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    width="24"
    height="24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    aria-hidden="true"
  >
    <path d="M18.1574 14.171C18.4037 14.6625 18.9124 15 19.4999 15C20.3288 15 21.0007 14.3284 21.0007 13.5C21.0007 12.6716 20.3288 12 19.4999 12C18.6711 12 17.9992 12.6716 17.9992 13.5C17.9992 13.7412 18.0561 13.9691 18.1574 14.171ZM18.1574 14.171L14.8395 15.829M14.8395 15.829C14.5931 15.3375 14.0844 15 13.4969 15C12.668 15 11.9961 15.6716 11.9961 16.5C11.9961 17.3284 12.668 18 13.4969 18C14.0844 18 14.5931 17.6625 14.8395 17.171M14.8395 15.829C14.9407 16.0309 14.9976 16.2588 14.9976 16.5C14.9976 16.7412 14.9407 16.9691 14.8395 17.171M14.8395 17.171L18.1574 18.829M18.1574 18.829C18.0561 19.0309 17.9992 19.2588 17.9992 19.5C17.9992 20.3284 18.6711 21 19.4999 21C20.3288 21 21.0007 20.3284 21.0007 19.5C21.0007 18.6716 20.3288 18 19.4999 18C18.9124 18 18.4037 18.3375 18.1574 18.829Z" />
    <path
      d="M13.0244 21H12.0222C7.29769 21 4.93543 21 3.46772 19.5355C2 18.0711 2 15.714 2 11V7.94427C2 6.1278 2 5.21956 2.38116 4.53806C2.65287 4.05227 3.0546 3.65142 3.54148 3.38032C4.22449 3 5.13474 3 6.95525 3C8.12158 3 8.70475 3 9.21524 3.19101C10.3808 3.62712 10.8614 4.68358 11.3874 5.73313L12.0222 7M8.01332 7H16.7827C18.8941 7 19.9498 7 20.7081 7.50559C21.0364 7.72447 21.3183 8.00572 21.5377 8.33329C21.8193 8.75388 21.9444 9.26614 22 10"
      stroke-linecap="round"
    />
  </svg>
)

const MemoryGraphFiles: Component<{
  activeSubjectCount?: () => number
  onOpenGraph?: () => void
}> = (props) => {
  const surfaces = useSurfaceCoordinator()
  const directory = useWorkspaceDirectory()
  const graphs = createMemo(() =>
    [...directory.workspaces()].sort((left, right) => {
      if (left.isMain !== right.isMain) return left.isMain ? -1 : 1
      return graphFileTitle(left).localeCompare(graphFileTitle(right))
    })
  )

  const graphDetail = (graph: AccessibleKnowledgeGraph): string => {
    if (
      props.activeSubjectCount &&
      directory.activeWorkspace()?.alias === graph.alias
    ) {
      const total = props.activeSubjectCount()
      return `${total} ${total === 1 ? "subject" : "subjects"}`
    }
    if (graph.companyID) return graph.companyName || "Company Space"
    if (graph.isMain) return "Your own agents, chats, and memories"
    if (!graph.canWrite) return "Shared Space"
    return "Your Space"
  }

  const openGraph = (graph: AccessibleKnowledgeGraph): void => {
    directory.selectWorkspace(graph)
    if (props.onOpenGraph) props.onOpenGraph()
    else surfaces.openMemories("map")
    track("memories", {
      action: "open_graph_file",
      context: graphAnalyticsKind(graph),
    })
  }

  const shareGraph = (graph: AccessibleKnowledgeGraph): void => {
    directory.selectWorkspace(graph)
    surfaces.openSettings("groups")
    track("memories", {
      action: "share_graph_file",
      context: graphAnalyticsKind(graph),
    })
  }

  return (
    <Switch>
      <Match when={directory.isPending()}>
        <div class="memory-file-list" aria-label="Loading graphs">
          <For each={[0, 1, 2]}>
            {() => <div class="memory-file-skeleton" aria-hidden="true" />}
          </For>
        </div>
      </Match>
      <Match when={directory.error() && graphs().length === 0}>
        <ErrorState
          title="Couldn't load your graphs"
          message="Check your connection and try opening Memories again."
        />
      </Match>
      <Match when={graphs().length === 0}>
        <div class="memory-folder-empty">
          <BrandIcon name="knowledge-graph" class="knowledge-graph-icon" />
          <strong>No knowledge graphs yet.</strong>
        </div>
      </Match>
      <Match when={graphs().length > 0}>
        <div class="memory-file-list" aria-label="Memories">
          <For each={graphs()}>
            {(graph) => (
              <article class="memory-file-row">
                <button
                  type="button"
                  class={[
                    "memory-file-open",
                    {
                      "is-selected":
                        directory.activeWorkspace()?.alias === graph.alias,
                    },
                  ]}
                  onClick={() => openGraph(graph)}
                  aria-label={`Open ${graphFileTitle(graph)}`}
                >
                  <span class="memory-file-thumbnail" aria-hidden="true">
                    <BrandIcon
                      name="knowledge-graph"
                      class="knowledge-graph-icon"
                    />
                  </span>
                  <span class="memory-file-copy">
                    <strong>{graphFileTitle(graph)}</strong>
                    <small>{graphDetail(graph)}</small>
                  </span>
                </button>
                <button
                  type="button"
                  class="memory-file-share"
                  onClick={() => shareGraph(graph)}
                  aria-label={`Spaces & sharing: ${graphFileTitle(graph)}`}
                  title={`Spaces & sharing: ${graphFileTitle(graph)}`}
                >
                  <FolderShareIcon />
                </button>
              </article>
            )}
          </For>
        </div>
      </Match>
    </Switch>
  )
}

export default MemoryGraphFiles
