/**
 * ChatSnapshot — renders a conversation view as an HTML string.
 *
 * Takes scenario memory pairs and produces chat bubbles:
 *   - User messages right-aligned with blue background
 *   - Assistant messages left-aligned with dark card background
 *   - Markdown rendered in assistant responses
 *   - Timestamps and subject tags displayed
 *
 * Pure function: no hooks, no contexts, no signals.
 */

import type { Marked } from "marked"

interface ContentPart {
  type: string
  content: string
}

interface Subject {
  id: string
  subjectText: string
  pairCount: number
  isKeySubject?: boolean
}

interface MemoryDetail {
  id: string
  firestorePairId: string
  title: string
  description: string
  timestamp: string
  subjects: Subject[]
}

interface Memory {
  id: string
  score: number
  timestamp: string
  depth: number
  input: ContentPart[]
  output: ContentPart[]
}

export interface ChatSnapshotData {
  memories: Memory[]
  details: Record<string, MemoryDetail>
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))

  if (diffDays === 0) {
    return date.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
  } else if (diffDays === 1) {
    return "Yesterday"
  } else if (diffDays < 7) {
    return date.toLocaleDateString("en-US", { weekday: "long" })
  }
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  })
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function renderSubjectTags(subjects: Subject[]): string {
  if (!subjects || subjects.length === 0) return ""
  return `<div class="flex flex-wrap gap-1.5 mt-2">${subjects
    .map(
      (s) =>
        `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
          s.isKeySubject
            ? "bg-primary/20 text-primary"
            : "bg-muted text-muted-foreground"
        }">${escapeHtml(s.subjectText)}</span>`
    )
    .join("")}</div>`
}

export function renderChatSnapshot(
  data: ChatSnapshotData,
  marked: Marked,
  count = 3
): string {
  const pairs = data.memories.slice(0, count)

  const messages = pairs
    .map((pair) => {
      const detail = data.details[pair.id]
      const userContent = pair.input
        .filter((p) => p.type === "text")
        .map((p) => p.content)
        .join("\n")
      const assistantContent = pair.output
        .filter((p) => p.type === "text")
        .map((p) => p.content)
        .join("\n")
      const subjects = detail?.subjects ?? []
      const timestamp = formatTimestamp(pair.timestamp)
      const renderedMarkdown = marked.parse(assistantContent) as string

      // User message (right-aligned)
      const userBubble = `
      <div class="flex flex-col w-full items-end">
        <div class="max-w-[85%] pt-2">
          <div class="bg-secondary text-secondary-foreground rounded-tl-2xl rounded-tr-2xl rounded-bl-2xl rounded-br-sm py-0 shadow-sm">
            <div class="p-3 sm:p-4">
              <div class="prose dark:prose-invert max-w-none text-sm">
                <p>${escapeHtml(userContent)}</p>
              </div>
            </div>
          </div>
        </div>
        <div class="mt-1.5 mb-1.5 flex items-center gap-2 w-full flex-row-reverse">
          <div class="shrink-0">
            <div class="h-7 w-7 rounded-full ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 bg-blue-600 flex items-center justify-center text-xs font-medium text-white">A</div>
          </div>
          <div class="flex items-center gap-1.5 flex-1 flex-row-reverse">
            <div class="text-xs opacity-70 shrink-0">${timestamp}</div>
          </div>
        </div>
      </div>`

      // Assistant message (left-aligned)
      const assistantBubble = `
      <div class="flex flex-col w-full items-start">
        <div class="max-w-[85%] pt-2">
          <div class="bg-card text-card-foreground rounded-tl-2xl rounded-tr-2xl rounded-br-2xl rounded-bl-sm py-0 shadow-sm border border-border">
            <div class="p-3 sm:p-4">
              <div class="prose dark:prose-invert max-w-none text-sm">
                ${renderedMarkdown}
              </div>
              ${renderSubjectTags(subjects)}
            </div>
          </div>
        </div>
        <div class="mt-1.5 mb-1.5 flex items-center gap-2 w-full flex-row">
          <div class="shrink-0">
            <div class="h-7 w-7 rounded-full ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
            </div>
          </div>
          <div class="flex items-center gap-1.5 flex-1 flex-row">
            <div class="text-xs opacity-70 shrink-0">${timestamp}</div>
          </div>
        </div>
      </div>`

      return userBubble + assistantBubble
    })
    .join("")

  return `<div class="flex flex-col gap-1 p-4 overflow-hidden">${messages}</div>`
}
