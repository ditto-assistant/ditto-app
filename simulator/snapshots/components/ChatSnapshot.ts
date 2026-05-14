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
import { renderChatSurface, renderDesktopShell } from "./ProductSurfaceSnapshot"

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
      <div class="snapshot-message user">${escapeHtml(prompt)}</div>

      <!-- Assistant message -->
      <div class="snapshot-message assistant">
        <div class="snapshot-prose">${renderMarkdown(response)}</div>
          <div style="display:flex; align-items:center; gap:8px; margin-top:6px; padding-left:4px; flex-wrap:wrap;">
            <span style="font-size:10px; color:var(--snapshot-muted);">${formatTime(m.timestamp)}</span>
            <div style="display:flex; gap:4px; margin-left:4px;">${subjectTags}</div>
          </div>
      </div>`
  })

  return (
    renderDesktopShell({
      activeNav: "chat",
      main: renderChatSurface(messages.join("")),
    }) +
    `

    <style>
      .snapshot-prose h1,.snapshot-prose h2,.snapshot-prose h3 { color:var(--snapshot-fg); margin:0 0 8px; font-size:15px; font-weight:600; }
      .snapshot-prose p { margin:0 0 8px; }
      .snapshot-prose p:last-child { margin-bottom:0; }
      .snapshot-prose ul,.snapshot-prose ol { margin:4px 0 8px; padding-left:20px; }
      .snapshot-prose li { margin:2px 0; }
      .snapshot-prose strong { color:var(--snapshot-fg); font-weight:600; }
      .snapshot-prose code { background:var(--snapshot-panel); padding:1px 4px; border-radius:3px; font-size:13px; }
    </style>`
  )
}
