/**
 * HeroSnapshot — widescreen desktop layout showing chat + dashboard sidebar.
 * This is the hero image replacement — shows the full app experience.
 */

import { Marked } from "marked"
const marked = new Marked()

interface Memory {
  id: string
  timestamp: string
  input: Array<{ type: string; content: string }>
  output: Array<{ type: string; content: string }>
}
interface SubjectTag {
  id: string
  subjectText: string
  pairCount: number
  isKeySubject: boolean
}
interface PairDetail {
  id: string
  title: string | null
  subjects: SubjectTag[]
}
interface TopSubject {
  id: string
  title: string
  pairCount: number
}

export interface HeroSnapshotData {
  memories: Memory[]
  details: Record<string, PairDetail>
  subjects: TopSubject[]
  userName: string
}

function escapeHtml(t: string): string {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}
function formatTime(ts: string): string {
  const d = new Date(ts)
  return (
    d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) +
    " " +
    d.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
  )
}
function truncate(t: string, n: number): string {
  return t.length > n ? t.slice(0, n) + "..." : t
}

export function renderHeroSnapshot(data: HeroSnapshotData): string {
  // Chat messages (left panel) — first 2 conversations
  const chatMessages = data.memories
    .slice(0, 2)
    .map((m) => {
      const prompt = m.input?.[0]?.content ?? ""
      const response = m.output?.[0]?.content ?? ""
      const responseHtml = marked.parse(response) as string
      const detail = data.details[m.id]
      const tags = (detail?.subjects ?? [])
        .slice(0, 2)
        .map(
          (s) =>
            `<span style="display:inline-block; padding:2px 7px; border-radius:4px; background:rgba(217,169,56,0.15); color:#d4a937; font-size:10px; font-weight:500;">${escapeHtml(s.subjectText)}</span>`
        )
        .join(" ")

      return `
      <div style="display:flex; justify-content:flex-end; margin-bottom:8px;">
        <div style="max-width:70%; padding:10px 14px; background:#3684c9; color:#fff; border-radius:16px 16px 4px 16px; font-size:13px; line-height:1.5;">
          ${escapeHtml(prompt)}
        </div>
      </div>
      <div style="display:flex; justify-content:flex-start; margin-bottom:4px;">
        <div style="max-width:80%; padding:12px 14px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.06); border-radius:4px 16px 16px 16px; font-size:13px; line-height:1.55; color:rgba(255,255,255,0.85);">
          <div class="snapshot-prose">${responseHtml}</div>
        </div>
      </div>
      <div style="display:flex; align-items:center; gap:6px; margin-bottom:16px; padding-left:4px;">
        <div style="width:16px; height:16px; border-radius:50%; background:linear-gradient(135deg,#059669,#10b981); display:flex; align-items:center; justify-content:center;">
          <span style="font-size:7px; color:#fff; font-weight:700;">D</span>
        </div>
        <span style="font-size:9px; color:rgba(255,255,255,0.25);">${formatTime(m.timestamp)}</span>
        <svg style="opacity:0.2;" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.6)" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
        <svg style="opacity:0.2;" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.6)" stroke-width="2"><path d="M14 9V5a3 3 0 00-3-3l-4 9v11h11.28a2 2 0 002-1.7l1.38-9a2 2 0 00-2-2.3H14z"/></svg>
        ${tags}
      </div>`
    })
    .join("")

  // Sidebar subjects
  const subjectPills = data.subjects
    .slice(0, 5)
    .map(
      (s) =>
        `<span style="display:inline-flex; align-items:center; gap:3px; padding:3px 9px; border-radius:9999px; background:rgba(217,169,56,0.15); color:#d4a937; font-size:11px; font-weight:500;">${escapeHtml(s.title)} <span style="opacity:0.7">${s.pairCount}</span></span>`
    )
    .join("")

  // Sidebar memories
  const sidebarMemories = data.memories
    .slice(0, 3)
    .map((m) => {
      const detail = data.details[m.id]
      const tags = (detail?.subjects ?? [])
        .slice(0, 2)
        .map(
          (s) =>
            `<span style="display:inline-block; padding:1px 6px; border-radius:3px; background:rgba(217,169,56,0.15); color:#d4a937; font-size:9px; font-weight:500;">${escapeHtml(s.subjectText)}</span>`
        )
        .join(" ")
      return `
      <div style="padding:8px 0; border-bottom:1px solid rgba(255,255,255,0.04);">
        <div style="font-size:11px; color:rgba(255,255,255,0.8); font-weight:500; margin-bottom:2px;">${escapeHtml(truncate(m.input?.[0]?.content ?? "", 55))}</div>
        <div style="font-size:10px; color:rgba(255,255,255,0.4); margin-bottom:3px;">${escapeHtml(truncate(m.output?.[0]?.content ?? "", 50))}</div>
        <div style="display:flex; align-items:center; gap:4px;">
          <span style="font-size:9px; color:rgba(255,255,255,0.25);">${formatTime(m.timestamp)}</span>
          ${tags}
        </div>
      </div>`
    })
    .join("")

  return `
    <div style="width:100%; min-height:480px; background:#121212; color:#f1f3f5; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; display:flex; border-radius:12px; overflow:hidden;">
      <!-- Left: Chat area -->
      <div style="flex:1; display:flex; flex-direction:column; border-right:1px solid rgba(255,255,255,0.06);">
        <!-- Header -->
        <div style="padding:10px 16px; border-bottom:1px solid rgba(255,255,255,0.06); display:flex; align-items:center; justify-content:center; gap:8px;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
          <span style="font-size:13px; color:rgba(255,255,255,0.7); font-weight:500;">Main Thread</span>
          <span style="font-size:11px; color:rgba(255,255,255,0.3);">+</span>
        </div>
        <!-- Messages -->
        <div style="flex:1; padding:12px 16px; overflow:hidden;">
          ${chatMessages}
        </div>
        <!-- Input -->
        <div style="padding:10px 16px; border-top:1px solid rgba(255,255,255,0.06);">
          <div style="display:flex; align-items:center; gap:8px; padding:10px 14px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.1); border-radius:12px;">
            <span style="font-size:13px; color:rgba(255,255,255,0.3); flex:1;">Message Ditto</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="2"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg>
          </div>
        </div>
      </div>

      <!-- Right: Dashboard sidebar -->
      <div style="width:360px; flex-shrink:0; display:flex; flex-direction:column; background:#1e1e1e;">
        <!-- Tab bar -->
        <div style="display:flex; justify-content:center; padding:10px 12px 0;">
          <div style="display:inline-flex; background:rgba(255,255,255,0.06); border-radius:7px; border:1px solid rgba(255,255,255,0.08); overflow:hidden;">
            <div style="padding:5px 12px; font-size:11px; color:#fff; font-weight:600; background:rgba(255,255,255,0.1);">Dashboard</div>
            <div style="padding:5px 12px; font-size:11px; color:rgba(255,255,255,0.5);">Graph</div>
            <div style="padding:5px 12px; font-size:11px; color:rgba(255,255,255,0.5);">Personality</div>
          </div>
        </div>
        <!-- Search -->
        <div style="padding:10px 12px 6px;">
          <div style="display:flex; align-items:center; gap:6px; padding:6px 10px; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.1); border-radius:6px;">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
            <span style="font-size:11px; color:rgba(255,255,255,0.35);">Search memories...</span>
          </div>
        </div>
        <!-- Subjects -->
        <div style="padding:4px 12px 8px;">
          <div style="font-size:9px; font-weight:600; color:rgba(255,255,255,0.5); text-transform:uppercase; letter-spacing:0.05em; margin-bottom:5px;">Top Subjects</div>
          <div style="display:flex; flex-wrap:wrap; gap:4px;">${subjectPills}</div>
        </div>
        <!-- Memories -->
        <div style="padding:4px 12px; flex:1; overflow:hidden;">
          <div style="font-size:9px; font-weight:600; color:rgba(255,255,255,0.5); text-transform:uppercase; letter-spacing:0.05em; margin-bottom:4px;">Recent Memories</div>
          ${sidebarMemories}
        </div>
      </div>
    </div>

    <style>
      .snapshot-prose h1,.snapshot-prose h2,.snapshot-prose h3 { color:rgba(255,255,255,0.95); margin:0 0 6px; font-size:14px; font-weight:600; }
      .snapshot-prose p { margin:0 0 6px; } .snapshot-prose p:last-child { margin-bottom:0; }
      .snapshot-prose ul,.snapshot-prose ol { margin:4px 0 6px; padding-left:18px; }
      .snapshot-prose li { margin:2px 0; font-size:12px; }
      .snapshot-prose strong { color:rgba(255,255,255,0.95); }
    </style>`
}
