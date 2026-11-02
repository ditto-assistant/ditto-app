/**
 * KnowledgeGraphSnapshot — faithfully recreates the vis-network knowledge
 * graph visualization as pure HTML/SVG.
 *
 * Visual reference (from the real app):
 *   - Dark background
 *   - Three node tiers: green (small), amber/yellow (medium), purple (large central)
 *   - Solid filled circles, no outlines
 *   - Thin semi-transparent green-tinted edges, slightly curved
 *   - Force-directed organic layout radiating from center
 *   - "Top Subjects" button at top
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

// Deterministic positions for a natural-looking force-directed layout
// Based on golden angle distribution for even spacing
function getNodePositions(count: number): Array<{ x: number; y: number }> {
  const positions: Array<{ x: number; y: number }> = []
  const goldenAngle = Math.PI * (3 - Math.sqrt(5))
  const centerX = 50
  const centerY = 50

  for (let i = 0; i < count; i++) {
    if (i === 0) {
      // Central node
      positions.push({ x: centerX, y: centerY })
    } else {
      const radius = 12 + Math.sqrt(i) * 11
      const angle = i * goldenAngle
      const x = centerX + radius * Math.cos(angle)
      const y = centerY + radius * Math.sin(angle)
      // Clamp to bounds
      positions.push({
        x: Math.max(8, Math.min(92, x)),
        y: Math.max(8, Math.min(92, y)),
      })
    }
  }
  return positions
}

function getNodeColor(
  index: number,
  total: number
): { fill: string; glow: string } {
  // Top 1: purple (central), top 20%: amber/yellow, rest: green
  if (index === 0) return { fill: "#a78bfa", glow: "rgba(167,139,250,0.4)" }
  if (index < total * 0.25)
    return { fill: "#fbbf24", glow: "rgba(251,191,36,0.3)" }
  return { fill: "#34d399", glow: "rgba(52,211,153,0.25)" }
}

function getNodeSize(pairCount: number, maxCount: number): number {
  const ratio = pairCount / maxCount
  return 6 + ratio * 14 // 6px to 20px radius
}

export function renderKnowledgeGraphSnapshot(
  data: KnowledgeGraphSnapshotData
): string {
  const subjects = [...data.subjects].sort((a, b) => b.pairCount - a.pairCount)
  const maxCount = subjects[0]?.pairCount ?? 1
  const positions = getNodePositions(subjects.length)

  // Generate edges — connect each node to 1-3 nearby nodes
  const edges: string[] = []
  for (let i = 1; i < subjects.length; i++) {
    // Connect to center
    if (i < 6) {
      const p1 = positions[i]
      const p2 = positions[0]
      edges.push(
        `<line x1="${p1.x}%" y1="${p1.y}%" x2="${p2.x}%" y2="${p2.y}%" stroke="rgba(52,211,153,0.12)" stroke-width="0.5"/>`
      )
    }
    // Connect to a neighbor
    if (i > 1) {
      const p1 = positions[i]
      const neighbor = i <= 4 ? 0 : Math.max(1, i - 2 - (i % 3))
      const p2 = positions[neighbor]
      edges.push(
        `<line x1="${p1.x}%" y1="${p1.y}%" x2="${p2.x}%" y2="${p2.y}%" stroke="rgba(52,211,153,0.08)" stroke-width="0.4"/>`
      )
    }
  }

  // Generate more sparse connecting edges between non-center nodes
  for (let i = 2; i < subjects.length; i += 2) {
    const j = Math.min(subjects.length - 1, i + 1)
    if (j !== i) {
      const p1 = positions[i]
      const p2 = positions[j]
      edges.push(
        `<line x1="${p1.x}%" y1="${p1.y}%" x2="${p2.x}%" y2="${p2.y}%" stroke="rgba(52,211,153,0.06)" stroke-width="0.3"/>`
      )
    }
  }

  // Generate nodes
  const nodes = subjects.map((subject, i) => {
    const pos = positions[i]
    const color = getNodeColor(i, subjects.length)
    const size = getNodeSize(subject.pairCount, maxCount)
    const fontSize = size > 12 ? 11 : size > 8 ? 9 : 7

    return `
      <div style="position:absolute; left:${pos.x}%; top:${pos.y}%; transform:translate(-50%,-50%); text-align:center; z-index:2;">
        <div style="
          width:${size * 2}px; height:${size * 2}px;
          border-radius:50%;
          background:${color.fill};
          box-shadow: 0 0 ${size}px ${color.glow};
          margin:0 auto 4px;
        "></div>
        <div style="
          font-size:${fontSize}px;
          color:rgba(255,255,255,0.7);
          white-space:nowrap;
          text-shadow: 0 1px 3px rgba(0,0,0,0.8);
          font-weight:500;
          letter-spacing:-0.01em;
        ">${escapeHtml(subject.subjectText)}</div>
      </div>`
  })

  return `
    <div style="position:relative; width:100%; min-height:500px; height:80vh; background:#121212; overflow:hidden; border-radius:12px;">
      <!-- Tab bar -->
      <div style="position:absolute; top:0; right:0; left:0; display:flex; justify-content:center; padding:12px 16px 0; z-index:10;">
        <div style="display:inline-flex; background:rgba(255,255,255,0.06); border-radius:8px; border:1px solid rgba(255,255,255,0.08); overflow:hidden;">
          <div style="padding:6px 16px; font-size:12px; color:rgba(255,255,255,0.5); font-weight:500;">Dashboard</div>
          <div style="padding:6px 16px; font-size:12px; color:#fff; font-weight:600; background:rgba(255,255,255,0.1);">Graph</div>
          <div style="padding:6px 16px; font-size:12px; color:rgba(255,255,255,0.5); font-weight:500;">Personality</div>
        </div>
      </div>

      <!-- Top Subjects button -->
      <div style="position:absolute; top:48px; left:50%; transform:translateX(-50%); z-index:10;">
        <div style="display:inline-flex; align-items:center; gap:6px; padding:6px 14px; background:rgba(52,211,153,0.1); border:1px solid rgba(52,211,153,0.3); border-radius:20px; font-size:12px; color:#34d399; font-weight:500;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>
          Top Subjects
        </div>
      </div>

      <!-- Graph area -->
      <div style="position:absolute; inset:70px 0 0 0;">
        <svg style="position:absolute; inset:0; width:100%; height:100%; z-index:1;">
          ${edges.join("\n          ")}
        </svg>
        ${nodes.join("")}
      </div>
    </div>`
}
