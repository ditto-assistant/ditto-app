/**
 * ChatSnapshot — faithfully recreates the chat conversation view.
 *
 * Visual reference (from the real app):
 *   - User messages: right-aligned, blue gradient background (#3684c9), white text
 *   - Assistant messages: left-aligned, dark card background, with Ditto avatar
 *   - Markdown rendered in assistant responses
 *   - Timestamp + subject tags below assistant messages
 *   - Action icons (copy, like, dislike) below responses
 */

import { Marked } from "marked"

const marked = new Marked()

interface SubjectTag {
  id: string
  subjectText: string
  pairCount: number
  isKeySubject: boolean
}

interface PairDetail {
  title: string | null
  subjects: SubjectTag[]
}

interface Memory {
  id: string
  timestamp: string
  input: Array<{ type: string; content: string }>
  output: Array<{ type: string; content: string }>
}

export interface ChatSnapshotData {
  memories: Memory[]
  details: Record<string, PairDetail>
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
      month: "short",
      day: "numeric",
    }) +
    " " +
    d.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
  )
}

function renderMarkdown(text: string): string {
  return marked.parse(text) as string
}

export function renderChatSnapshot(data: ChatSnapshotData): string {
  const messages = data.memories.slice(0, 4).flatMap((m) => {
    const detail = data.details[m.id]
    const subjects = detail?.subjects ?? []
    const prompt = m.input?.[0]?.content ?? ""
    const response = m.output?.[0]?.content ?? ""

    const subjectTags = subjects
      .slice(0, 3)
      .map(
        (s) => `<span style="
          display:inline-block; padding:2px 8px; border-radius:4px;
          background:rgba(217,169,56,0.15); color:#d4a937;
          font-size:10px; font-weight:500;
        ">${escapeHtml(s.subjectText)}</span>`
      )
      .join(" ")

    return `
      <!-- User message -->
      <div style="display:flex; justify-content:flex-end; padding:8px 16px;">
        <div style="max-width:75%; display:flex; flex-direction:column; align-items:flex-end;">
          <div style="
            padding:10px 14px;
            background:#3684c9;
            color:#fff;
            border-radius:16px 16px 4px 16px;
            font-size:14px; line-height:1.5;
          ">${escapeHtml(prompt)}</div>
          <div style="display:flex; align-items:center; gap:6px; margin-top:4px; padding-right:4px;">
            <span style="font-size:10px; color:rgba(255,255,255,0.3);">${formatTime(m.timestamp)}</span>
            <div style="width:20px; height:20px; border-radius:50%; background:linear-gradient(135deg,#4f46e5,#7c3aed); display:flex; align-items:center; justify-content:center;">
              <span style="font-size:9px; color:#fff; font-weight:700;">A</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Assistant message -->
      <div style="display:flex; justify-content:flex-start; padding:8px 16px;">
        <div style="max-width:80%; display:flex; flex-direction:column;">
          <div style="
            padding:12px 16px;
            background:var(--snapshot-card);
            border:1px solid var(--snapshot-border);
            border-radius:4px 16px 16px 16px;
            font-size:14px; line-height:1.6;
            color:var(--snapshot-soft);
          ">
            <div class="snapshot-prose">${renderMarkdown(response)}</div>
          </div>
          <div style="display:flex; align-items:center; gap:8px; margin-top:6px; padding-left:4px; flex-wrap:wrap;">
            <!-- Ditto avatar -->
            <div style="width:20px; height:20px; border-radius:50%; background:linear-gradient(135deg,#059669,#10b981); display:flex; align-items:center; justify-content:center;">
              <span style="font-size:9px; color:#fff; font-weight:700;">D</span>
            </div>
            <span style="font-size:10px; color:var(--snapshot-muted);">${formatTime(m.timestamp)}</span>
            <!-- Action icons -->
            <svg style="opacity:0.35;" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--snapshot-muted)" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
            <svg style="opacity:0.35;" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--snapshot-muted)" stroke-width="2"><path d="M14 9V5a3 3 0 00-3-3l-4 9v11h11.28a2 2 0 002-1.7l1.38-9a2 2 0 00-2-2.3H14z"/></svg>
            <svg style="opacity:0.35;" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--snapshot-muted)" stroke-width="2"><path d="M10 15V19a3 3 0 003 3l4-9V2H5.72a2 2 0 00-2 1.7l-1.38 9a2 2 0 002 2.3H10z"/></svg>
            <div style="display:flex; gap:4px; margin-left:4px;">${subjectTags}</div>
          </div>
        </div>
      </div>`
  })

  return `
    <div style="
      min-height:500px; background:var(--snapshot-bg);
      color:var(--snapshot-fg);
      font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
      display:flex; flex-direction:column;
      border-radius:12px; overflow:hidden;
    ">
      <!-- Header bar -->
      <div style="
        display:flex; align-items:center; justify-content:center;
        padding:10px 16px;
        background:var(--snapshot-panel);
        border-bottom:1px solid var(--snapshot-border);
        gap:8px;
      ">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--snapshot-muted)" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
        <span style="font-size:13px; color:var(--snapshot-soft); font-weight:500;">Launch plan</span>
        <span style="font-size:11px; color:var(--snapshot-muted);">+</span>
      </div>

      <!-- Messages -->
      <div style="flex:1; overflow:hidden; padding:8px 0;">
        ${messages.join("")}
      </div>

      <!-- Input bar -->
      <div style="
        padding:12px 16px;
        border-top:1px solid var(--snapshot-border);
        background:var(--snapshot-panel);
      ">
        <div style="
          display:flex; align-items:center; gap:8px;
          padding:10px 14px;
          background:var(--snapshot-card);
          border:1px solid var(--snapshot-border);
          border-radius:12px;
        ">
          <span style="font-size:13px; color:var(--snapshot-muted); flex:1;">Message Ditto</span>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--snapshot-muted)" stroke-width="2"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg>
        </div>
      </div>
    </div>

    <style>
      .snapshot-prose h1,.snapshot-prose h2,.snapshot-prose h3 { color:var(--snapshot-fg); margin:0 0 8px; font-size:15px; font-weight:600; }
      .snapshot-prose p { margin:0 0 8px; }
      .snapshot-prose p:last-child { margin-bottom:0; }
      .snapshot-prose ul,.snapshot-prose ol { margin:4px 0 8px; padding-left:20px; }
      .snapshot-prose li { margin:2px 0; }
      .snapshot-prose strong { color:var(--snapshot-fg); font-weight:600; }
      .snapshot-prose code { background:var(--snapshot-panel); padding:1px 4px; border-radius:3px; font-size:13px; }
    </style>`
}
