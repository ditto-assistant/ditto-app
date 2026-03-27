/**
 * KnowledgeGraphSnapshot — renders a subject network visualization as HTML/CSS.
 *
 * Shows:
 *   - Subject nodes as circles with labels
 *   - Connection lines between related subjects
 *   - Sized by pairCount (more memories = larger node)
 *
 * Pure HTML/CSS, no vis-network or canvas — just absolute-positioned divs
 * and SVG lines.
 *
 * Pure function: no hooks, no contexts, no signals.
 */

interface SubjectNode {
  id: string
  subjectText: string
  description?: string
  pairCount: number
}

export interface KnowledgeGraphSnapshotData {
  subjects: SubjectNode[]
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

// Fixed layout positions for up to 10 nodes, arranged in a visually pleasing
// organic layout. Coordinates are percentages of the container.
const NODE_POSITIONS: [number, number][] = [
  [50, 30], // center-top (largest node)
  [25, 20], // top-left
  [75, 22], // top-right
  [15, 50], // mid-left
  [60, 55], // mid-right
  [35, 65], // bottom-left-center
  [80, 48], // right
  [45, 78], // bottom-center
  [70, 75], // bottom-right
  [20, 80], // bottom-left
]

// Edges connecting related subjects (index pairs).
// These represent plausible relationships between the college student's subjects.
const EDGES: [number, number][] = [
  [0, 1], // ML <-> School Projects
  [0, 4], // ML <-> Distributed Systems (if present)
  [1, 5], // School Projects <-> Study Habits
  [2, 6], // Career <-> Technical Interviews (if present)
  [1, 2], // School Projects <-> Career
  [0, 2], // ML <-> Career
  [3, 7], // Cooking <-> Guitar (personal interests cluster)
  [5, 1], // Study Habits <-> School Projects
  [4, 0], // Distributed Systems <-> ML
]

const NODE_COLORS = [
  {
    bg: "rgba(54, 132, 201, 0.25)",
    border: "rgba(54, 132, 201, 0.7)",
    text: "#93c5fd",
  },
  {
    bg: "rgba(167, 139, 250, 0.25)",
    border: "rgba(167, 139, 250, 0.7)",
    text: "#c4b5fd",
  },
  {
    bg: "rgba(244, 114, 182, 0.25)",
    border: "rgba(244, 114, 182, 0.7)",
    text: "#f9a8d4",
  },
  {
    bg: "rgba(251, 146, 60, 0.25)",
    border: "rgba(251, 146, 60, 0.7)",
    text: "#fdba74",
  },
  {
    bg: "rgba(96, 165, 250, 0.25)",
    border: "rgba(96, 165, 250, 0.7)",
    text: "#93c5fd",
  },
  {
    bg: "rgba(74, 222, 128, 0.25)",
    border: "rgba(74, 222, 128, 0.7)",
    text: "#86efac",
  },
  {
    bg: "rgba(251, 191, 36, 0.25)",
    border: "rgba(251, 191, 36, 0.7)",
    text: "#fde68a",
  },
  {
    bg: "rgba(248, 113, 113, 0.25)",
    border: "rgba(248, 113, 113, 0.7)",
    text: "#fca5a5",
  },
  {
    bg: "rgba(129, 140, 248, 0.25)",
    border: "rgba(129, 140, 248, 0.7)",
    text: "#a5b4fc",
  },
  {
    bg: "rgba(94, 234, 212, 0.25)",
    border: "rgba(94, 234, 212, 0.7)",
    text: "#99f6e4",
  },
]

export function renderKnowledgeGraphSnapshot(
  data: KnowledgeGraphSnapshotData
): string {
  const subjects = data.subjects.slice(0, 10)
  const maxCount = Math.max(...subjects.map((s) => s.pairCount), 1)

  // Render SVG edges
  const edgeLines = EDGES.filter(
    ([a, b]) => a < subjects.length && b < subjects.length
  )
    .map(([a, b]) => {
      const [x1, y1] = NODE_POSITIONS[a]
      const [x2, y2] = NODE_POSITIONS[b]
      return `<line x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%" stroke="rgba(255,255,255,0.08)" stroke-width="1.5" />`
    })
    .join("\n")

  // Render nodes
  const nodes = subjects
    .map((subject, i) => {
      const [x, y] = NODE_POSITIONS[i]
      const color = NODE_COLORS[i % NODE_COLORS.length]
      // Scale node size: min 36px, max 64px based on pairCount
      const size = 36 + (subject.pairCount / maxCount) * 28

      return `
      <div style="position: absolute; left: ${x}%; top: ${y}%; transform: translate(-50%, -50%); display: flex; flex-direction: column; align-items: center; gap: 6px; z-index: 2;">
        <div style="width: ${size}px; height: ${size}px; border-radius: 50%; background: ${color.bg}; border: 2px solid ${color.border}; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 12px ${color.bg}, 0 0 24px ${color.bg}; transition: transform 0.2s;">
          <span style="font-size: 11px; font-weight: 600; color: ${color.text}; text-align: center; line-height: 1.1; padding: 2px;">${subject.pairCount}</span>
        </div>
        <span style="font-size: 11px; font-weight: 500; color: rgba(241, 243, 245, 0.85); text-align: center; white-space: nowrap; text-shadow: 0 1px 3px rgba(0,0,0,0.5);">${escapeHtml(subject.subjectText)}</span>
      </div>`
    })
    .join("")

  return `
  <div class="relative w-full h-full min-h-[400px] overflow-hidden" style="background: radial-gradient(ellipse at center, rgba(54, 132, 201, 0.05) 0%, transparent 70%);">
    <svg class="absolute inset-0 w-full h-full" style="z-index: 1;">
      ${edgeLines}
    </svg>
    ${nodes}
    <div class="absolute top-3 left-4 flex items-center gap-2 z-10">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-primary">
        <circle cx="12" cy="12" r="3"/><path d="M12 1v4"/><path d="M12 19v4"/><path d="M1 12h4"/><path d="M19 12h4"/><path d="m4.2 4.2 2.8 2.8"/><path d="m17 17 2.8 2.8"/><path d="m4.2 19.8 2.8-2.8"/><path d="m17 7 2.8-2.8"/>
      </svg>
      <span class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Knowledge Graph</span>
    </div>
  </div>`
}
