interface SidebarItem {
  title: string
  detail: string
  active?: boolean
}

interface DesktopShellOptions {
  activeNav?: "chat" | "files"
  main: string
  right?: string
  title?: string
  workspaces?: boolean
}

interface FileItem {
  name: string
  type: string
  meta: string
  icon?: "doc" | "bookmark" | "image"
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

const sessions: SidebarItem[] = [
  { title: "Main Agent", detail: "All conversations", active: true },
  { title: "Launch plan", detail: "Today" },
  { title: "Long Scroll Fixture", detail: "4/29/2026" },
]

export const files: FileItem[] = [
  {
    name: "Simulator Artifact QA",
    type: "Markdown",
    meta: "436 lines   Apr 29, 8:00 PM",
    icon: "doc",
  },
  {
    name: "Quick Notes",
    type: "Markdown",
    meta: "3 lines   Apr 29, 8:00 PM",
    icon: "doc",
  },
  {
    name: "Can you summarize the artifact wor...",
    type: "Bookmark",
    meta: "Apr 29, 8:00 PM",
    icon: "bookmark",
  },
  {
    name: "Simulator image preview",
    type: "Image",
    meta: "Apr 29, 8:00 PM",
    icon: "image",
  },
]

function icon(name: string, size = 16): string {
  const common = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`
  switch (name) {
    case "search":
      return `<svg ${common}><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>`
    case "compose":
      return `<svg ${common}><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`
    case "files":
      return `<svg ${common}><path d="M6 3h9l3 3v15H6z"/><path d="M14 3v4h4"/><path d="M9 13h6M9 17h4"/></svg>`
    case "home":
      return `<svg ${common}><path d="m3 11 9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg>`
    case "briefcase":
      return `<svg ${common}><path d="M10 6V5a2 2 0 0 1 2-2h0a2 2 0 0 1 2 2v1"/><rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 12h18"/></svg>`
    case "panel":
      return `<svg ${common}><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M14 4v16"/></svg>`
    case "plus":
      return `<svg ${common}><path d="M12 5v14M5 12h14"/></svg>`
    case "edit":
      return `<svg ${common}><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`
    case "trash":
      return `<svg ${common}><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m9 11 .5 7M14.5 18l.5-7"/><path d="M6 6l1 15h10l1-15"/></svg>`
    case "send":
      return `<svg ${common}><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>`
    case "mic":
      return `<svg ${common}><path d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3Z"/><path d="M19 11a7 7 0 0 1-14 0"/><path d="M12 18v3"/></svg>`
    case "wave":
      return `<svg ${common}><path d="M4 12v.01M8 8v8M12 5v14M16 8v8M20 12v.01"/></svg>`
    case "paperclip":
      return `<svg ${common}><path d="m21.4 11.6-8.5 8.5a6 6 0 0 1-8.5-8.5l8.5-8.5a4 4 0 0 1 5.7 5.7l-8.5 8.5a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>`
    case "open":
      return `<svg ${common}><path d="M7 17 17 7"/><path d="M8 7h9v9"/></svg>`
    case "doc":
      return `<svg ${common}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/></svg>`
    case "bookmark":
      return `<svg ${common}><path d="M19 21 12 17 5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2Z"/></svg>`
    default:
      return `<svg ${common}><circle cx="12" cy="12" r="9"/></svg>`
  }
}

function sidebarRows(): string {
  return sessions
    .map(
      (item) => `
        <div class="snapshot-agent-row ${item.active ? "is-active" : ""}">
          <div class="snapshot-agent-icon">${icon(item.active ? "home" : "briefcase", 14)}</div>
          <div class="snapshot-agent-copy">
            <div class="snapshot-agent-title">${escapeHtml(item.title)}</div>
            <div class="snapshot-agent-detail">${escapeHtml(item.detail)}</div>
          </div>
          ${
            item.active
              ? ""
              : `<div class="snapshot-agent-actions">${icon("edit", 14)}${icon("trash", 14)}</div>`
          }
        </div>`
    )
    .join("")
}

export function renderDesktopShell(options: DesktopShellOptions): string {
  const workspaces = options.workspaces
    ? `<section class="snapshot-workspaces">
        <header class="snapshot-panel-header">Workspaces</header>
        ${sessions
          .map(
            (item) => `
              <div class="snapshot-workspace-row ${item.active ? "is-active" : ""}">
                ${icon("files", 15)}
                <span>${escapeHtml(item.detail === "All conversations" ? "All conversations" : item.title)}</span>
              </div>`
          )
          .join("")}
      </section>`
    : ""

  return `
    <div class="snapshot-app-shell snapshot-desktop">
      <aside class="snapshot-sidebar">
        <div class="snapshot-search">${icon("search", 15)}<span>Search</span><span class="snapshot-sidebar-toggle">${icon("panel", 14)}</span></div>
        <div class="snapshot-nav-item ${options.activeNav === "chat" ? "is-active" : ""}">${icon("compose", 15)}<span>New chat</span></div>
        <div class="snapshot-nav-item ${options.activeNav === "files" ? "is-active" : ""}">${icon("files", 15)}<span>Files</span></div>
        <div class="snapshot-sidebar-section"><span>Agents</span>${icon("plus", 15)}</div>
        <div class="snapshot-agent-list">${sidebarRows()}</div>
        <div class="snapshot-settings">Settings</div>
      </aside>
      ${workspaces}
      <main class="snapshot-main">
        ${options.title ? `<div class="snapshot-topbar"><div class="snapshot-topbar-title">${options.title}</div></div>` : ""}
        ${options.main}
      </main>
      ${options.right ? `<aside class="snapshot-right-panel">${options.right}</aside>` : ""}
    </div>`
}

export function renderComposer(): string {
  return `
    <div class="snapshot-composer">
      <div class="snapshot-send-pill">Send to <strong>${icon("briefcase", 12)} Main Agent</strong>⌄ <span>${icon("open", 14)}</span></div>
      <div class="snapshot-textarea">Message Ditto</div>
      <div class="snapshot-composer-row">
        <button>${icon("paperclip", 16)}</button>
        <button class="snapshot-model">◎ GPT-5.4 Mini</button>
        <span class="snapshot-spacer"></span>
        <button>${icon("wave", 16)}</button>
        <button>${icon("mic", 16)}</button>
        <button>${icon("send", 16)}</button>
      </div>
    </div>`
}

export function renderHomeSurface(userName: string): string {
  return `
    <section class="snapshot-home">
      <div class="snapshot-home-center">
        <div class="snapshot-avatar">◉</div>
        <h2>Good morning, ${escapeHtml(userName)}</h2>
        <div class="snapshot-home-context">
          <span>Launch plan</span>
          <span>3 files attached</span>
          <span>4 saved exchanges</span>
        </div>
        ${renderComposer()}
      </div>
      <div class="snapshot-home-activity">
        <article>
          <strong>Continue from Launch plan</strong>
          <p>Customer calls, security notes, and the Friday agenda are ready.</p>
        </article>
        <article>
          <strong>Recent artifact</strong>
          <p>Simulator Artifact QA was generated from the current thread.</p>
        </article>
      </div>
    </section>`
}

export function renderChatSurface(messages: string): string {
  return `
    <section class="snapshot-chat">
      <div class="snapshot-thread-header">
        <div>
          <div class="snapshot-thread-title">Launch plan</div>
          <div class="snapshot-thread-meta">Main Agent · 4 saved exchanges</div>
        </div>
        <button>${icon("files", 16)} Files</button>
      </div>
      <div class="snapshot-message-list">${messages}</div>
      ${renderComposer()}
    </section>`
}

export function renderFilesList(): string {
  return files
    .map(
      (file) => `
        <article class="snapshot-file-row">
          <div class="snapshot-file-icon">${icon(file.icon ?? "doc", 18)}</div>
          <div>
            <div class="snapshot-file-name">${escapeHtml(file.name)}</div>
            <div class="snapshot-file-meta">${escapeHtml(file.type)} &nbsp; ${escapeHtml(file.meta)}</div>
          </div>
        </article>`
    )
    .join("")
}

export function renderFilesSurface(): string {
  return `
    <div class="snapshot-files-topbar">
      <div>${icon("files", 17)}<strong>Files</strong></div>
      <div class="snapshot-files-search">${icon("search", 16)} Search files...</div>
    </div>
    <div class="snapshot-files-body">
      <section class="snapshot-file-list-panel">
        <div class="snapshot-file-panel-title">Main Agent</div>
        <div class="snapshot-filter-row"><span class="is-active">All</span><span>Docs</span><span>Attachments</span><span>Images</span><span>Bookmarks</span></div>
        ${renderFilesList()}
      </section>
      <section class="snapshot-file-preview">
        <div class="snapshot-preview-head">
          <div class="snapshot-file-icon">${icon("doc", 18)}</div>
          <div>
            <h3>Simulator Artifact QA</h3>
            <p>Markdown · 436 lines · Main Agent</p>
          </div>
        </div>
        <div class="snapshot-preview-doc">
          <div class="snapshot-preview-kicker">Artifact summary</div>
          <h4>Snapshot polish pass</h4>
          <p>The renderer now mirrors the app shell, uses the current thread context, and keeps files available inside the active agent workspace.</p>
          <ul>
            <li>Light and night modes are generated from the same surface.</li>
            <li>Files, bookmarks, and artifacts stay searchable together.</li>
            <li>Preview content is visible before opening the full artifact.</li>
          </ul>
        </div>
      </section>
    </div>`
}

export function renderTabletAgentSurface(userName: string): string {
  return `
    <div class="snapshot-tablet-shell">
      <aside class="snapshot-tablet-sidebar">
        <div class="snapshot-search">${icon("search", 14)}<span>Search</span></div>
        <div class="snapshot-nav-item is-active">${icon("compose", 14)}<span>New chat</span></div>
        <div class="snapshot-nav-item">${icon("files", 14)}<span>Files</span></div>
        <div class="snapshot-sidebar-section"><span>Agents</span>${icon("plus", 14)}</div>
        ${sidebarRows()}
      </aside>
      <main class="snapshot-tablet-main">
        <header>
          <div>
            <span>Main Agent</span>
            <h2>Good morning, ${escapeHtml(userName)}</h2>
          </div>
          <button>${icon("files", 15)} Files</button>
        </header>
        <section class="snapshot-tablet-thread">
          <div class="snapshot-message user">Turn the launch notes into an owner-by-owner checklist.</div>
          <div class="snapshot-message assistant">
            <strong>Ready to continue.</strong>
            <p>I found the customer calls, security notes, and launch plan. I can turn them into tasks with owners and dates.</p>
          </div>
        </section>
        ${renderComposer()}
      </main>
    </div>`
}

export function renderMobileShell(main: string, active = "chat"): string {
  return `
    <div class="snapshot-mobile-shell">
      <div class="snapshot-mobile-status"><span>9:41</span><strong>Ditto</strong><span>100%</span></div>
      ${main}
      <nav class="snapshot-mobile-nav"><span class="${active === "chat" ? "is-active" : ""}">Chat</span><span class="${active === "files" ? "is-active" : ""}">Files</span><span>Agents</span></nav>
    </div>`
}
