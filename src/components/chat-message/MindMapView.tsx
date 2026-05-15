import { Component, createMemo, For, Show } from "solid-js"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"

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
  if (cos >= rec && cos >= freq) return "#3b82f6" // blue — meaning
  if (rec >= cos && rec >= freq) return "#f59e0b" // amber — recency
  return "#10b981" // emerald — connections
}

/** Lighter version for node fill */
function nodeFill(mem: MindMapMemory): string {
  const cos = mem.cosineSim ?? 0
  const rec = mem.recencyScore ?? 0
  const freq = mem.frequencyScore ?? 0
  if (cos >= rec && cos >= freq) return "rgba(59,130,246,0.15)"
  if (rec >= cos && rec >= freq) return "rgba(245,158,11,0.15)"
  return "rgba(16,185,129,0.15)"
}

/** Truncate text for node labels */
function truncate(s: string | undefined, max: number): string {
  if (!s) return ""
  return s.length <= max ? s : s.slice(0, max) + "..."
}

/** Format short date from timestamp string */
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
  mem: MindMapMemory
  label: string
  date: string
  score: string
}

export const MindMapView: Component<MindMapProps> = (props) => {
  const { viewMemory, isLoading } = useMemoryViewer()

  const layout = createMemo(() => {
    const mems = props.memories
    if (mems.length === 0)
      return { nodes: [] as LayoutNode[], width: 0, height: 0 }

    const centerX = 200
    const centerY = 160
    const baseRadius = 100
    const nodeMinR = 18
    const nodeMaxR = 30

    // Sort by composite score descending
    const sorted = [...mems].sort(
      (a, b) => (b.compositeScore ?? 0) - (a.compositeScore ?? 0)
    )

    // Find parent-child groups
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

    // Place root nodes in a circle around center
    const angleStep = (2 * Math.PI) / Math.max(roots.length, 1)
    const orbitRadius = baseRadius + roots.length * 8

    roots.forEach((mem, i) => {
      const angle = -Math.PI / 2 + i * angleStep
      const scoreNorm = (mem.compositeScore ?? 0) / maxScore
      const r = nodeMinR + scoreNorm * (nodeMaxR - nodeMinR)
      const x = centerX + orbitRadius * Math.cos(angle)
      const y = centerY + orbitRadius * Math.sin(angle)

      nodes.push({
        id: mem.pairID,
        x,
        y,
        radius: r,
        mem,
        label: truncate(mem.preview, 28),
        date: shortDate(mem.timestamp),
        score: `${((mem.compositeScore ?? 0) * 100).toFixed(0)}%`,
      })

      // Place children in a smaller arc around the parent
      const children = childrenOf.get(mem.pairID) || []
      const childOrbit = r + 40
      const childAngleSpan = Math.min(Math.PI * 0.6, children.length * 0.4)
      children.forEach((child, ci) => {
        const childAngle =
          angle -
          childAngleSpan / 2 +
          (children.length > 1
            ? (ci / (children.length - 1)) * childAngleSpan
            : 0)
        const childScoreNorm = (child.compositeScore ?? 0) / maxScore
        const cr = nodeMinR * 0.7 + childScoreNorm * (nodeMaxR - nodeMinR) * 0.5
        nodes.push({
          id: child.pairID,
          x: x + childOrbit * Math.cos(childAngle),
          y: y + childOrbit * Math.sin(childAngle),
          radius: cr,
          mem: child,
          label: truncate(child.preview, 20),
          date: shortDate(child.timestamp),
          score: `${((child.compositeScore ?? 0) * 100).toFixed(0)}%`,
        })
      })
    })

    // Compute bounding box
    const pad = 60
    const xs = nodes.map((n) => n.x)
    const ys = nodes.map((n) => n.y)
    const minX = Math.min(centerX, ...xs) - pad
    const maxX = Math.max(centerX, ...xs) + pad
    const minY = Math.min(centerY, ...ys) - pad
    const maxY = Math.max(centerY, ...ys) + pad

    // Shift all nodes so viewBox starts near 0
    const offsetX = -minX
    const offsetY = -minY
    for (const n of nodes) {
      n.x += offsetX
      n.y += offsetY
    }
    const adjCenterX = centerX + offsetX
    const adjCenterY = centerY + offsetY

    return {
      nodes,
      centerX: adjCenterX,
      centerY: adjCenterY,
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
          class="w-full min-w-[360px]"
          style={{ "max-height": "340px" }}
        >
          {/* Connection lines from center to each root node */}
          <For each={layout().nodes}>
            {(node) => {
              const parentNode = () => {
                if (!node.mem.parent) return null
                return layout().nodes.find((n) => n.id === node.mem.parent)
              }
              const fromX = () => parentNode()?.x ?? layout().centerX
              const fromY = () => parentNode()?.y ?? layout().centerY
              return (
                <line
                  x1={fromX()}
                  y1={fromY()}
                  x2={node.x}
                  y2={node.y}
                  stroke="currentColor"
                  stroke-opacity="0.12"
                  stroke-width="1.5"
                  stroke-dasharray={node.mem.parent ? "3,3" : undefined}
                />
              )
            }}
          </For>

          {/* Center query node */}
          <circle
            cx={layout().centerX}
            cy={layout().centerY}
            r={14}
            fill="rgba(147,51,234,0.2)"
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

          {/* Memory nodes */}
          <For each={layout().nodes}>
            {(node) => (
              <g
                class="cursor-pointer"
                onClick={() => viewMemory(node.id)}
                role="button"
                aria-label={`View memory: ${node.label}`}
              >
                {/* Node circle */}
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={node.radius}
                  fill={nodeFill(node.mem)}
                  stroke={nodeColor(node.mem)}
                  stroke-width="1.5"
                  class="transition-all duration-150 hover:stroke-[2.5]"
                />

                {/* Score badge */}
                <text
                  x={node.x}
                  y={node.y - 3}
                  text-anchor="middle"
                  dominant-baseline="central"
                  fill={nodeColor(node.mem)}
                  font-size="9"
                  font-weight="700"
                  font-family="monospace"
                >
                  {node.score}
                </text>

                {/* Date */}
                <Show when={node.date}>
                  <text
                    x={node.x}
                    y={node.y + 8}
                    text-anchor="middle"
                    dominant-baseline="central"
                    fill="currentColor"
                    fill-opacity="0.4"
                    font-size="7"
                  >
                    {node.date}
                  </text>
                </Show>

                {/* Label below node */}
                <text
                  x={node.x}
                  y={node.y + node.radius + 10}
                  text-anchor="middle"
                  dominant-baseline="hanging"
                  fill="currentColor"
                  fill-opacity="0.6"
                  font-size="7"
                  class="pointer-events-none"
                >
                  {node.label}
                </text>

                {/* Loading overlay */}
                <Show when={isLoading(node.id)}>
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
      <div class="flex items-center justify-center gap-3 mt-1 text-[9px] text-muted-foreground">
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
        <span class="text-muted-foreground/50">node size = score</span>
      </div>
    </Show>
  )
}
