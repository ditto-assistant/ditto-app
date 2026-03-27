/**
 * DashboardSnapshot — renders the memory dashboard sidebar as an HTML string.
 *
 * Shows:
 *   - Static search bar
 *   - Top subjects list with memory counts
 *   - Recent memories with titles, descriptions, timestamps, and subject tags
 *
 * Pure function: no hooks, no contexts, no signals.
 */

interface Subject {
  id: string
  title?: string
  subjectText?: string
  pairCount: number
  description?: string
}

interface MemoryDetail {
  id: string
  firestorePairId: string
  title: string
  description: string
  timestamp: string
  subjects: {
    id: string
    subjectText: string
    pairCount: number
    isKeySubject?: boolean
  }[]
}

export interface DashboardSnapshotData {
  subjects: Subject[]
  details: Record<string, MemoryDetail>
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))

  if (diffDays === 0) return "Today"
  if (diffDays === 1) return "Yesterday"
  if (diffDays < 7) return `${diffDays}d ago`
  if (diffDays < 30) return `${Math.floor(diffDays / 7)}w ago`
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

function renderSearchBar(): string {
  return `
  <div class="relative mb-4">
    <div class="flex items-center gap-2 px-3 py-2.5 bg-muted/50 border border-border rounded-lg">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-muted-foreground shrink-0">
        <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
      </svg>
      <span class="text-sm text-muted-foreground">Search memories...</span>
    </div>
  </div>`
}

function renderSubjectsList(subjects: Subject[]): string {
  const items = subjects
    .slice(0, 7)
    .map((s) => {
      const name = s.title ?? s.subjectText ?? "Unknown"
      return `
      <button class="flex items-center justify-between w-full px-3 py-2 rounded-lg hover:bg-muted/50 transition-colors text-left group">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-2 h-2 rounded-full bg-primary shrink-0"></div>
          <span class="text-sm text-foreground truncate">${escapeHtml(name)}</span>
        </div>
        <span class="text-xs text-muted-foreground tabular-nums shrink-0 ml-2">${s.pairCount}</span>
      </button>`
    })
    .join("")

  return `
  <div class="mb-6">
    <div class="flex items-center justify-between mb-2 px-1">
      <h3 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Subjects</h3>
      <span class="text-xs text-muted-foreground">${subjects.length} total</span>
    </div>
    <div class="flex flex-col gap-0.5">
      ${items}
    </div>
  </div>`
}

function renderMemoriesList(details: Record<string, MemoryDetail>): string {
  const memories = Object.values(details)
    .sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    )
    .slice(0, 5)

  const items = memories
    .map((m) => {
      const subjectTags = m.subjects
        .map(
          (s) =>
            `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium ${
              s.isKeySubject
                ? "bg-primary/15 text-primary"
                : "bg-muted text-muted-foreground"
            }">${escapeHtml(s.subjectText)}</span>`
        )
        .join("")

      return `
      <div class="px-3 py-3 rounded-lg border border-border/50 bg-card/50 hover:bg-card transition-colors">
        <div class="flex items-start justify-between gap-2 mb-1">
          <h4 class="text-sm font-medium text-foreground line-clamp-1">${escapeHtml(m.title)}</h4>
          <span class="text-[10px] text-muted-foreground shrink-0">${formatRelativeTime(m.timestamp)}</span>
        </div>
        <p class="text-xs text-muted-foreground line-clamp-2 mb-2">${escapeHtml(m.description)}</p>
        <div class="flex flex-wrap gap-1">${subjectTags}</div>
      </div>`
    })
    .join("")

  return `
  <div>
    <div class="flex items-center justify-between mb-2 px-1">
      <h3 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Recent Memories</h3>
    </div>
    <div class="flex flex-col gap-2">
      ${items}
    </div>
  </div>`
}

export function renderDashboardSnapshot(data: DashboardSnapshotData): string {
  return `
  <div class="flex flex-col h-full p-4 overflow-hidden">
    <div class="flex items-center gap-2 mb-4">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-primary">
        <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z"/><path d="M12 6v6l4 2"/>
      </svg>
      <h2 class="text-base font-semibold text-foreground">Memory Dashboard</h2>
    </div>
    ${renderSearchBar()}
    ${renderSubjectsList(data.subjects)}
    ${renderMemoriesList(data.details)}
  </div>`
}
