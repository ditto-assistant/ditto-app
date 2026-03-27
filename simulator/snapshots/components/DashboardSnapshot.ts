/**
 * DashboardSnapshot — faithfully recreates the right-panel Dashboard view.
 *
 * Visual reference (from the real app):
 *   - Tab bar: Dashboard (active) | Graph | Personality
 *   - Search bar with magnifying glass
 *   - "# N memories" count + "≡ Subjects" toggle
 *   - TOP SUBJECTS: amber/orange rounded pills with counts
 *   - RECENT MEMORIES: cards with user prompt, assistant preview,
 *     timestamp, colored subject tags, "+N" overflow, bookmark icon
 */

interface SubjectTag {
  id: string
  subjectText: string
  pairCount: number
  isKeySubject: boolean
}

interface PairDetail {
  id: string
  firestorePairId?: string
  title: string | null
  description: string | null
  timestamp: string | null
  subjects: SubjectTag[]
}

interface Memory {
  id: string
  score: number
  timestamp: string
  input: Array<{ type: string; content: string }>
  output: Array<{ type: string; content: string }>
}

interface TopSubject {
  id: string
  title: string
  pairCount: number
}

export interface DashboardSnapshotData {
  subjects: TopSubject[]
  memories: Memory[]
  details: Record<string, PairDetail>
  memoryCount: number
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function formatTime(ts: string): string {
  const d = new Date(ts)
  return (
    d.toLocaleDateString("en-US", {
      month: "numeric",
      day: "numeric",
      year: "numeric",
    }) +
    ", " +
    d.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
  )
}

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + "..." : text
}

export function renderDashboardSnapshot(data: DashboardSnapshotData): string {
  const topSubjectPills = data.subjects
    .slice(0, 5)
    .map(
      (s) => `
      <span style="
        display:inline-flex; align-items:center; gap:4px;
        padding:4px 10px; border-radius:9999px;
        background:rgba(217,169,56,0.15);
        color:#d4a937; font-size:12px; font-weight:500;
        white-space:nowrap;
      ">${escapeHtml(s.title)} <span style="opacity:0.7">${s.pairCount}</span></span>`
    )
    .join("")

  const memoryCards = data.memories
    .slice(0, 6)
    .map((m) => {
      const detail = data.details[m.id]
      const prompt = m.input?.[0]?.content ?? ""
      const response = m.output?.[0]?.content ?? ""
      const subjects = detail?.subjects ?? []
      const visibleSubjects = subjects.slice(0, 3)
      const overflow = subjects.length - 3

      const subjectTags = visibleSubjects
        .map(
          (s) => `<span style="
            display:inline-block; padding:2px 8px; border-radius:4px;
            background:rgba(217,169,56,0.15); color:#d4a937;
            font-size:10px; font-weight:500; white-space:nowrap;
          ">${escapeHtml(s.subjectText)}</span>`
        )
        .join("")
      const overflowTag =
        overflow > 0
          ? `<span style="font-size:10px; color:rgba(255,255,255,0.4);">+${overflow}</span>`
          : ""

      return `
        <div style="padding:12px 16px; border-bottom:1px solid rgba(255,255,255,0.06);">
          <div style="display:flex; align-items:flex-start; gap:8px; margin-bottom:4px;">
            <svg style="flex-shrink:0; margin-top:2px; opacity:0.5;" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.6)" stroke-width="2"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
            <div style="font-size:13px; color:rgba(255,255,255,0.9); font-weight:500; line-height:1.4;">
              ${escapeHtml(truncate(prompt, 90))}
            </div>
          </div>
          <div style="display:flex; align-items:flex-start; gap:8px; margin-bottom:6px;">
            <svg style="flex-shrink:0; margin-top:2px; opacity:0.5;" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.6)" stroke-width="2"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>
            <div style="font-size:12px; color:rgba(255,255,255,0.5); line-height:1.4;">
              ${escapeHtml(truncate(response, 80))}
            </div>
          </div>
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <span style="font-size:10px; color:rgba(255,255,255,0.35); display:flex; align-items:center; gap:3px;">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
              ${formatTime(m.timestamp)}
            </span>
            ${subjectTags}
            ${overflowTag}
            <svg style="margin-left:auto; opacity:0.3;" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 012-2h10a2 2 0 012 2z"/></svg>
          </div>
        </div>`
    })
    .join("")

  return `
    <div style="min-height:500px; background:#1e1e1e; color:#f1f3f5; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; display:flex; flex-direction:column; border-radius:12px; overflow:hidden;">
      <div style="display:flex; justify-content:center; padding:12px 16px 0;">
        <div style="display:inline-flex; background:rgba(255,255,255,0.06); border-radius:8px; border:1px solid rgba(255,255,255,0.08); overflow:hidden;">
          <div style="padding:6px 16px; font-size:12px; color:#fff; font-weight:600; background:rgba(255,255,255,0.1); display:flex; align-items:center; gap:4px;">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
            Dashboard
          </div>
          <div style="padding:6px 16px; font-size:12px; color:rgba(255,255,255,0.5); font-weight:500;">Graph</div>
          <div style="padding:6px 16px; font-size:12px; color:rgba(255,255,255,0.5); font-weight:500;">Personality</div>
        </div>
      </div>
      <div style="padding:12px 16px 8px;">
        <div style="display:flex; align-items:center; gap:8px; padding:8px 12px; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.1); border-radius:8px;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
          <span style="font-size:13px; color:rgba(255,255,255,0.35);">Search memories and subjects...</span>
        </div>
      </div>
      <div style="padding:0 16px 8px; display:flex; align-items:center; justify-content:space-between;">
        <span style="font-size:12px; color:rgba(255,255,255,0.5);"># ${data.memoryCount} memories</span>
        <span style="font-size:11px; color:rgba(255,255,255,0.4); display:flex; align-items:center; gap:4px;">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
          Subjects
        </span>
      </div>
      <div style="padding:0 16px 10px;">
        <div style="font-size:11px; font-weight:600; color:rgba(255,255,255,0.6); text-transform:uppercase; letter-spacing:0.05em; margin-bottom:6px;">Top Subjects</div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;">${topSubjectPills}</div>
      </div>
      <div style="flex:1; overflow:hidden;">
        <div style="font-size:11px; font-weight:600; color:rgba(255,255,255,0.6); text-transform:uppercase; letter-spacing:0.05em; padding:0 16px 6px;">Recent Memories</div>
        ${memoryCards}
      </div>
    </div>`
}
