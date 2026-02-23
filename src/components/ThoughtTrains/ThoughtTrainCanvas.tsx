import { type Component, createEffect, on } from "solid-js"
import {
  Background,
  Controls,
  createEdgeStore,
  createNodeStore,
  type NodeTypes,
  SolidFlow,
} from "@dschz/solid-flow"
import "@dschz/solid-flow/styles"
import type { ThoughtTrain } from "@/api/thoughtTrains"
import ThoughtTrainFlowNode from "./ThoughtTrainFlowNode"

interface ThoughtTrainCanvasProps {
  train: ThoughtTrain
  onRemoveItem: (itemId: number) => void
  onUpdatePosition: (itemId: number, x: number, y: number) => void
  onConnect: (sourceItemId: number, targetItemId: number) => void
  onDeleteEdge: (edgeId: number) => void
  onDropNewItem: (item: {
    item_type: "subject" | "memory" | "note"
    reference_id: string
    label: string
    x?: number
    y?: number
    content?: string
  }) => void
  onNodeClick?: (itemId: number) => void
}

// Cast required: library's NodeTypes index signature is contravariant on props
const nodeTypes = {
  thoughtItem: ThoughtTrainFlowNode,
} as NodeTypes

const ThoughtTrainCanvas: Component<ThoughtTrainCanvasProps> = (props) => {
  const buildNodes = () =>
    props.train.items.map((item) => ({
      id: String(item.id),
      type: "thoughtItem" as const,
      position: { x: item.x, y: item.y },
      data: {
        itemType: item.item_type,
        label: item.label,
        itemId: item.id,
        content: item.content,
        onRemove: props.onRemoveItem,
      },
    }))

  const buildEdges = () =>
    props.train.edges.map((edge) => ({
      id: String(edge.id),
      source: String(edge.source_item_id),
      target: String(edge.target_item_id),
    }))

  // eslint-disable-next-line
  const [nodes, setNodes] = createNodeStore(buildNodes() as any)
  const [edges, setEdges] = createEdgeStore(buildEdges())

  // Track train ID to detect switching between trains
  let currentTrainId = props.train.id

  // Sync nodes/edges when train data changes
  createEffect(
    on(
      () =>
        [
          props.train.id,
          props.train.items.length,
          props.train.edges.length,
        ] as const,
      () => {
        const trainChanged = props.train.id !== currentTrainId
        currentTrainId = props.train.id

        if (trainChanged) {
          // Full reset on train switch
          // eslint-disable-next-line
          setNodes(buildNodes() as any)
          setEdges(buildEdges())
        } else {
          // Incremental sync: add new nodes, remove deleted ones
          const existingIds = new Set(nodes.map((n) => n.id))
          const newIds = new Set(props.train.items.map((i) => String(i.id)))

          // Add new items
          for (const item of props.train.items) {
            if (!existingIds.has(String(item.id))) {
              setNodes(
                (prev: unknown[]) =>
                  [
                    ...prev,
                    {
                      id: String(item.id),
                      type: "thoughtItem" as const,
                      position: { x: item.x, y: item.y },
                      data: {
                        itemType: item.item_type,
                        label: item.label,
                        itemId: item.id,
                        content: item.content,
                        onRemove: props.onRemoveItem,
                      },
                    },
                    // eslint-disable-next-line
                  ] as any
              )
            }
          }

          // Remove deleted items
          for (const node of nodes) {
            if (!newIds.has(node.id)) {
              setNodes(
                // eslint-disable-next-line
                ((prev: { id: string }[]) =>
                  prev.filter((n) => n.id !== node.id)) as any
              )
            }
          }

          // Sync edges
          setEdges(buildEdges())
        }
      }
    )
  )

  const handleNodeDragStop: Parameters<
    typeof SolidFlow
  >[0]["onNodeDragStop"] = ({ targetNode }) => {
    if (!targetNode) return
    const itemId = Number(targetNode.id)
    if (!isNaN(itemId)) {
      props.onUpdatePosition(
        itemId,
        targetNode.position.x,
        targetNode.position.y
      )
    }
  }

  const handleConnect = (connection: { source: string; target: string }) => {
    const sourceId = Number(connection.source)
    const targetId = Number(connection.target)
    if (!isNaN(sourceId) && !isNaN(targetId)) {
      props.onConnect(sourceId, targetId)
    }
  }

  const handleNodeClick = ({ node }: { node: { id: string } }) => {
    const itemId = Number(node.id)
    if (!isNaN(itemId) && props.onNodeClick) {
      props.onNodeClick(itemId)
    }
  }

  const handleEdgesDelete = (deletedEdges: { id: string }[]) => {
    for (const edge of deletedEdges) {
      const edgeId = Number(edge.id)
      if (!isNaN(edgeId)) {
        props.onDeleteEdge(edgeId)
      }
    }
  }

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault()
    e.dataTransfer!.dropEffect = "copy"
  }

  const handleDrop = (e: DragEvent) => {
    e.preventDefault()
    const raw = e.dataTransfer?.getData("application/x-thought-train-item")
    if (!raw) return

    try {
      const item = JSON.parse(raw)
      if (item.item_type && item.reference_id && item.label) {
        const exists = props.train.items.some(
          (i) => i.reference_id === item.reference_id
        )
        if (!exists) {
          // Calculate drop position relative to the canvas
          const bounds = (
            e.currentTarget as HTMLElement
          ).getBoundingClientRect()
          const x = e.clientX - bounds.left
          const y = e.clientY - bounds.top
          props.onDropNewItem({ ...item, x, y })
        }
      }
    } catch {
      // Invalid drag data
    }
  }

  return (
    <div
      class="flex-1 h-full min-w-0"
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <SolidFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodeDragStop={handleNodeDragStop}
        onNodeClick={handleNodeClick}
        onConnect={handleConnect}
        onEdgesDelete={handleEdgesDelete}
        fitView
      >
        <Background variant="dots" />
        <Controls
          style={{
            "border-radius": "8px",
            overflow: "hidden",
            border: "1px solid hsl(var(--border))",
            "box-shadow": "0 2px 8px rgba(0,0,0,0.15)",
          }}
          buttonBgColor="hsl(var(--background))"
          buttonBgColorHover="hsl(var(--muted))"
          buttonColor="hsl(var(--foreground))"
          buttonBorderColor="hsl(var(--border))"
        />
      </SolidFlow>
    </div>
  )
}

export default ThoughtTrainCanvas
