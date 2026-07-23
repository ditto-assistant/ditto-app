import { Component, createMemo, createResource, For, Show } from "solid-js"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { getComprehensivePairDetails, type PairSubject } from "@/api/kg"

interface MindMapMemory {
  pairID: string
  parent?: string
  preview?: string
  timestamp?: string
  cosineSim?: number
  recencyScore?: number
  frequencyScore?: number
  compositeScore?: number
  sessionContinuity?: number
  neighborDensity?: number
}

interface MindMapProps {
  memories: MindMapMemory[]
}

/** Dominant signal color for a memory node */
function nodeColor(mem: MindMapMemory): string {
  const cos = mem.cosineSim ?? 0
  const rec = mem.recencyScore ?? 0
  const freq = mem.frequencyScore ?? 0
  if (cos >= rec && cos >= freq) return "#3b82f6" // blue
  if (rec >= cos && rec >= freq) return "#f59e0b" // amber
  return "#10b981" // emerald
}

function nodeFill(mem: MindMapMemory): string {
  const cos = mem.cosineSim ?? 0
  const rec = mem.recencyScore ?? 0
  const freq = mem.frequencyScore ?? 0
  if (cos >= rec && cos >= freq) return "rgba(59,130,246,0.15)"
  if (rec >= cos && rec >= freq) return "rgba(245,158,11,0.15)"
  return "rgba(16,185,129,0.15)"
}

function truncate(s: string | undefined, max: number): string {
  if (!s) return ""
  return s.length <= max ? s : s.slice(0, max) + "..."
}

function shortDate(ts: string | undefined): string {
  if (!ts) return ""
  try {
    const d = new Date(ts)
    return `${d.getMonth() + 1}/${d.getDate()}`
  } catch {
    return ""
  }
}

interface LayoutNode {
  id: string
  x: number
  y: number
  radius: number
  type: "query" | "memory" | "subject"
  label: string
  secondLabel?: string
  color: string
  fill: string
  pairID?: string // for memory nodes — clickable
  pairCount?: number // for subject nodes
}

interface LayoutEdge {
  fromX: number
  fromY: number
  toX: number
  toY: number
  dashed: boolean
  color: string
}

export const MindMapView: Component<MindMapProps> = (props) => {
  const { viewMemory, isLoading } = useMemoryViewer()

  // Fetch subjects for all memory pair IDs
  const pairIDs = createMemo(() => props.memories.map((m) => m.pairID))

  const [pairDetails] = createResource(pairIDs, async (ids) => {
    if (ids.length === 0) return {}
    const result = await getComprehensivePairDetails({ pairIDs: ids })
    if (result.err) return {}
    return result.ok
  })

  // Collect unique subjects across all memories
  const subjectMap = createMemo(() => {
    const details = pairDetails()
    if (!details)
      return {
        subjects: new Map<string, PairSubject>(),
        pairSubjects: new Map<string, string[]>(),
      }

    const subjects = new Map<string, PairSubject>()
    const pairSubjects = new Map<string, string[]>() // pairID -> subjectIDs

    for (const [pairID, detail] of Object.entries(details)) {
      const subjectIds: string[] = []
      for (const subj of detail.subjects) {
        if (!subjects.has(subj.id)) {
          subjects.set(subj.id, subj)
        }
        subjectIds.push(subj.id)
      }
      pairSubjects.set(pairID, subjectIds)
    }

    return { subjects, pairSubjects }
  })

  const layout = createMemo(() => {
    const mems = props.memories
    if (mems.length === 0)
      return {
        nodes: [] as LayoutNode[],
        edges: [] as LayoutEdge[],
        width: 0,
        height: 0,
      }

    const { subjects, pairSubjects } = subjectMap()

    const centerX = 250
    const centerY = 200
    const nodeMinR = 18
    const nodeMaxR = 30

    const sorted = [...mems].sort(
      (a, b) => (b.compositeScore ?? 0) - (a.compositeScore ?? 0)
    )

    const parentIds = new Set(
      mems.filter((m) => !m.parent).map((m) => m.pairID)
    )
    const childrenOf = new Map<string, MindMapMemory[]>()
    for (const m of mems) {
      if (m.parent && parentIds.has(m.parent)) {
        const arr = childrenOf.get(m.parent) || []
        arr.push(m)
        childrenOf.set(m.parent, arr)
      }
    }

    const roots = sorted.filter((m) => !m.parent)
    const maxScore = Math.max(...mems.map((m) => m.compositeScore ?? 0), 0.01)

    const nodes: LayoutNode[] = []
    const edges: LayoutEdge[] = []
    const memoryPositions = new Map<string, { x: number; y: number }>()

    // Place memory nodes in inner ring
    const memoryOrbit = 100 + roots.length * 10
    const angleStep = (2 * Math.PI) / Math.max(roots.length, 1)

    roots.forEach((mem, i) => {
      const angle = -Math.PI / 2 + i * angleStep
      const scoreNorm = (mem.compositeScore ?? 0) / maxScore
      const r = nodeMinR + scoreNorm * (nodeMaxR - nodeMinR)
      const x = centerX + memoryOrbit * Math.cos(angle)
      const y = centerY + memoryOrbit * Math.sin(angle)

      memoryPositions.set(mem.pairID, { x, y })
      nodes.push({
        id: mem.pairID,
        x,
        y,
        radius: r,
        type: "memory",
        label: truncate(mem.preview, 24),
        secondLabel: `${((mem.compositeScore ?? 0) * 100).toFixed(0)}% ${shortDate(mem.timestamp)}`,
        color: nodeColor(mem),
        fill: nodeFill(mem),
        pairID: mem.pairID,
      })

      // Query -> memory edge
      edges.push({
        fromX: centerX,
        fromY: centerY,
        toX: x,
        toY: y,
        dashed: false,
        color: nodeColor(mem),
      })

      // Place children
      const children = childrenOf.get(mem.pairID) || []
      const childOrbit = r + 35
      const childAngleSpan = Math.min(Math.PI * 0.5, children.length * 0.35)
      children.forEach((child, ci) => {
        const childAngle =
          angle -
          childAngleSpan / 2 +
          (children.length > 1
            ? (ci / (children.length - 1)) * childAngleSpan
            : 0)
        const childScoreNorm = (child.compositeScore ?? 0) / maxScore
        const cr = nodeMinR * 0.7 + childScoreNorm * (nodeMaxR - nodeMinR) * 0.5
        const cx = x + childOrbit * Math.cos(childAngle)
        const cy = y + childOrbit * Math.sin(childAngle)

        memoryPositions.set(child.pairID, { x: cx, y: cy })
        nodes.push({
          id: child.pairID,
          x: cx,
          y: cy,
          radius: cr,
          type: "memory",
          label: truncate(child.preview, 18),
          secondLabel: `${((child.compositeScore ?? 0) * 100).toFixed(0)}%`,
          color: nodeColor(child),
          fill: nodeFill(child),
          pairID: child.pairID,
        })

        edges.push({
          fromX: x,
          fromY: y,
          toX: cx,
          toY: cy,
          dashed: true,
          color: "currentColor",
        })
      })
    })

    // Place subject nodes in outer ring, connected to their memories
    if (subjects.size > 0) {
      // Dedupe: find which subjects connect to multiple memories (shared subjects)
      const subjectMemories = new Map<string, string[]>() // subjectID -> pairIDs
      for (const [pairID, subjIds] of pairSubjects.entries()) {
        for (const sid of subjIds) {
          const arr = subjectMemories.get(sid) || []
          arr.push(pairID)
          subjectMemories.set(sid, arr)
        }
      }

      // Only show subjects linked to 1+ recalled memories, prioritize shared ones
      const subjectEntries = Array.from(subjectMemories.entries())
        .filter(([, pids]) => pids.length > 0)
        .sort((a, b) => b[1].length - a[1].length)
        .slice(0, 15) // cap at 15 subjects to avoid clutter

      const subjectOrbit = memoryOrbit + 90
      const subjectAngleStep =
        (2 * Math.PI) / Math.max(subjectEntries.length, 1)

      subjectEntries.forEach(([subjId, linkedPairIds], i) => {
        const subj = subjects.get(subjId)
        if (!subj) return

        const angle = -Math.PI / 2 + i * subjectAngleStep + subjectAngleStep / 3
        const r = 12 + Math.min(linkedPairIds.length, 4) * 3
        const sx = centerX + subjectOrbit * Math.cos(angle)
        const sy = centerY + subjectOrbit * Math.sin(angle)

        const isShared = linkedPairIds.length > 1

        nodes.push({
          id: `subj-${subjId}`,
          x: sx,
          y: sy,
          radius: r,
          type: "subject",
          label: truncate(subj.subjectText, 20),
          secondLabel: isShared
            ? `${linkedPairIds.length} memories`
            : undefined,
          color: "#a855f7", // purple
          fill: "rgba(168,85,247,0.1)",
          pairCount: subj.pairCount,
        })

        // Connect subject to its memories
        for (const pid of linkedPairIds) {
          const memPos = memoryPositions.get(pid)
          if (memPos) {
            edges.push({
              fromX: memPos.x,
              fromY: memPos.y,
              toX: sx,
              toY: sy,
              dashed: false,
              color: isShared ? "#a855f7" : "rgba(168,85,247,0.3)",
            })
          }
        }
      })
    }

    // Compute bounding box
    const pad = 70
    const allX = [centerX, ...nodes.map((n) => n.x)]
    const allY = [centerY, ...nodes.map((n) => n.y)]
    const minX = Math.min(...allX) - pad
    const maxX = Math.max(...allX) + pad
    const minY = Math.min(...allY) - pad
    const maxY = Math.max(...allY) + pad

    const offsetX = -minX
    const offsetY = -minY
    for (const n of nodes) {
      n.x += offsetX
      n.y += offsetY
    }
    for (const e of edges) {
      e.fromX += offsetX
      e.fromY += offsetY
      e.toX += offsetX
      e.toY += offsetY
    }

    return {
      nodes,
      edges,
      centerX: centerX + offsetX,
      centerY: centerY + offsetY,
      width: maxX - minX,
      height: maxY - minY,
    }
  })

  return (
    <Show
      when={layout().nodes.length > 0}
      fallback={
        <div class="py-4 text-center text-xs text-muted-foreground">
          No memories to visualize
        </div>
      }
    >
      <div class="overflow-x-auto">
        <svg
          viewBox={`0 0 ${layout().width} ${layout().height}`}
          class="w-full min-w-[400px]"
          style={{ "max-height": "400px" }}
        >
          {/* Edges */}
          <For each={layout().edges}>
            {(edge) => (
              <line
                x1={edge.fromX}
                y1={edge.fromY}
                x2={edge.toX}
                y2={edge.toY}
                stroke={edge.color}
                stroke-opacity="0.2"
                stroke-width="1.5"
                stroke-dasharray={edge.dashed ? "3,3" : undefined}
              />
            )}
          </For>

          {/* Center query node */}
          <circle
            cx={layout().centerX}
            cy={layout().centerY}
            r={16}
            fill="rgba(147,51,234,0.15)"
            stroke="#9333ea"
            stroke-width="2"
          />
          <text
            x={layout().centerX}
            y={layout().centerY}
            text-anchor="middle"
            dominant-baseline="central"
            fill="#9333ea"
            font-size="8"
            font-weight="700"
          >
            Query
          </text>

          {/* Nodes */}
          <For each={layout().nodes}>
            {(node) => (
              <g
                class={node.type === "memory" ? "cursor-pointer" : ""}
                onClick={() => {
                  if (node.pairID) viewMemory(node.pairID)
                }}
                onKeyDown={(e: KeyboardEvent) => {
                  if (node.pairID && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault()
                    viewMemory(node.pairID)
                  }
                }}
                role={node.type === "memory" ? "button" : undefined}
                tabindex={node.type === "memory" ? 0 : undefined}
                aria-label={
                  node.type === "memory" ? `View: ${node.label}` : node.label
                }
              >
                {/* Node shape */}
                <Show
                  when={node.type === "subject"}
                  fallback={
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={node.radius}
                      fill={node.fill}
                      stroke={node.color}
                      stroke-width="1.5"
                      class="transition-all duration-150 hover:stroke-[2.5]"
                    />
                  }
                >
                  {/* Subject nodes: rounded rect (pill) */}
                  <rect
                    x={node.x - node.radius * 1.8}
                    y={node.y - node.radius}
                    width={node.radius * 3.6}
                    height={node.radius * 2}
                    rx={node.radius}
                    fill={node.fill}
                    stroke={node.color}
                    stroke-width="1"
                    stroke-dasharray="4,2"
                    class="transition-all duration-150"
                  />
                </Show>

                {/* Inner text */}
                <Show
                  when={node.type === "memory"}
                  fallback={
                    /* Subject label inside pill */
                    <>
                      <text
                        x={node.x}
                        y={node.y - (node.secondLabel ? 3 : 0)}
                        text-anchor="middle"
                        dominant-baseline="central"
                        fill={node.color}
                        font-size="7"
                        font-weight="600"
                        class="pointer-events-none"
                      >
                        {node.label}
                      </text>
                      <Show when={node.secondLabel}>
                        <text
                          x={node.x}
                          y={node.y + 8}
                          text-anchor="middle"
                          dominant-baseline="central"
                          fill={node.color}
                          fill-opacity="0.6"
                          font-size="6"
                          class="pointer-events-none"
                        >
                          {node.secondLabel}
                        </text>
                      </Show>
                    </>
                  }
                >
                  {/* Memory: score inside circle */}
                  <text
                    x={node.x}
                    y={node.y - 2}
                    text-anchor="middle"
                    dominant-baseline="central"
                    fill={node.color}
                    font-size="9"
                    font-weight="700"
                    font-family="monospace"
                  >
                    {node.secondLabel?.split(" ")[0] ?? ""}
                  </text>
                  <text
                    x={node.x}
                    y={node.y + 8}
                    text-anchor="middle"
                    dominant-baseline="central"
                    fill="currentColor"
                    fill-opacity="0.35"
                    font-size="6"
                  >
                    {node.secondLabel?.split(" ")[1] ?? ""}
                  </text>
                </Show>

                {/* Label below node (memory only) */}
                <Show when={node.type === "memory"}>
                  <text
                    x={node.x}
                    y={node.y + node.radius + 10}
                    text-anchor="middle"
                    dominant-baseline="hanging"
                    fill="currentColor"
                    fill-opacity="0.5"
                    font-size="7"
                    class="pointer-events-none"
                  >
                    {node.label}
                  </text>
                </Show>

                {/* Loading overlay */}
                <Show when={node.pairID && isLoading(node.pairID)}>
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={node.radius}
                    fill="rgba(0,0,0,0.3)"
                    class="animate-pulse"
                  />
                </Show>
              </g>
            )}
          </For>
        </svg>
      </div>

      {/* Legend */}
      <div class="flex items-center justify-center gap-3 mt-1 text-[9px] text-muted-foreground flex-wrap">
        <span class="flex items-center gap-1">
          <span class="inline-block w-2 h-2 rounded-full bg-blue-500" />
          relevance
        </span>
        <span class="flex items-center gap-1">
          <span class="inline-block w-2 h-2 rounded-full bg-amber-500" />
          recency
        </span>
        <span class="flex items-center gap-1">
          <span class="inline-block w-2 h-2 rounded-full bg-emerald-500" />
          connections
        </span>
        <span class="flex items-center gap-1">
          <span
            class="inline-block w-3 h-2 rounded-full border border-purple-500 border-dashed"
            style={{ "border-width": "1px" }}
          />
          subject
        </span>
      </div>
    </Show>
  )
}
