import { type Component, createMemo, For, Match, Switch } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { DittoGlyph } from "@/components/brand"
import ErrorState from "@/components/ui/ErrorState"
import { Share2 } from "@/components/v2/V2AppIcons"
import { V2Icon } from "@/components/v2/V2Brand"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useWorkspaceDirectory } from "@/hooks/useWorkspaceDirectory"
import { track } from "@/lib/analytics"

function graphFileTitle(graph: AccessibleKnowledgeGraph): string {
  if (graph.isMain) return "Your Graph"
  return graph.name?.trim() || graph.alias.replace(/^@/, "")
}

const V2MemoryGraphFiles: Component<{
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
    if (graph.companyID) return graph.companyName || "Company graph"
    if (!graph.canWrite) return "Shared graph"
    return "Knowledge graph"
  }

  const openGraph = (graph: AccessibleKnowledgeGraph): void => {
    directory.selectWorkspace(graph)
    if (props.onOpenGraph) props.onOpenGraph()
    else surfaces.openMemories("map")
    track("memories", { action: "open_graph_file", alias: graph.alias })
  }

  const shareGraph = (graph: AccessibleKnowledgeGraph): void => {
    directory.selectWorkspace(graph)
    surfaces.openSettings("groups")
    track("memories", { action: "share_graph_file", alias: graph.alias })
  }

  return (
    <Switch>
      <Match when={directory.isPending()}>
        <div class="v2-memory-file-list" aria-label="Loading graphs">
          <For each={[0, 1, 2]}>
            {() => <div class="v2-memory-file-skeleton" aria-hidden="true" />}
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
        <div class="v2-memory-folder-empty">
          <V2Icon name="graph" size={30} />
          <strong>No knowledge graphs yet.</strong>
        </div>
      </Match>
      <Match when={graphs().length > 0}>
        <div class="v2-memory-file-list" aria-label="Knowledge graphs">
          <For each={graphs()}>
            {(graph) => (
              <article class="v2-memory-file-row">
                <button
                  type="button"
                  class="v2-memory-file-open"
                  classList={{
                    "is-selected":
                      directory.activeWorkspace()?.alias === graph.alias,
                  }}
                  onClick={() => openGraph(graph)}
                  aria-label={`Open ${graphFileTitle(graph)}`}
                >
                  <span class="v2-memory-file-thumbnail" aria-hidden="true">
                    <span class="v2-graph-file-orbit is-wide" />
                    <span class="v2-graph-file-orbit is-tall" />
                    <span class="v2-graph-file-node is-one" />
                    <span class="v2-graph-file-node is-two" />
                    <span class="v2-graph-file-mark">
                      <DittoGlyph face size={22} label="" />
                    </span>
                  </span>
                  <span class="v2-memory-file-copy">
                    <strong>{graphFileTitle(graph)}</strong>
                    <small>{graphDetail(graph)}</small>
                  </span>
                </button>
                <button
                  type="button"
                  class="v2-memory-file-share"
                  onClick={() => shareGraph(graph)}
                  aria-label={`Share ${graphFileTitle(graph)}`}
                  title={`Share ${graphFileTitle(graph)}`}
                >
                  <Share2 />
                </button>
              </article>
            )}
          </For>
        </div>
      </Match>
    </Switch>
  )
}

export default V2MemoryGraphFiles
