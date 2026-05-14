/**
 * generate-snapshots.ts — Bun script that generates static HTML snapshots
 * of specific Ditto views using scenario data.
 *
 * These self-contained HTML files are used as product screenshots on the
 * landing page, replacing static images with real (rendered) UI.
 *
 * Usage:
 *   bun run simulator/scripts/generate-snapshots.ts
 *   # or via package.json script:
 *   cd simulator && bun run generate:snapshots
 */

import { dirname, resolve } from "path"
import {
  type ChatSnapshotData,
  renderChatSnapshot,
} from "../snapshots/components/ChatSnapshot"
import {
  type AgentWorkspaceSnapshotData,
  renderAgentWorkspaceSnapshot,
} from "../snapshots/components/AgentWorkspaceSnapshot"
import {
  type FilesSnapshotData,
  renderFilesSnapshot,
} from "../snapshots/components/FilesSnapshot"
import {
  type LiveModeSnapshotData,
  renderLiveModeSnapshot,
} from "../snapshots/components/LiveModeSnapshot"
import {
  type MobileChatSnapshotData,
  renderMobileChatSnapshot,
} from "../snapshots/components/MobileChatSnapshot"
import {
  type MobileFilesSnapshotData,
  renderMobileFilesSnapshot,
} from "../snapshots/components/MobileFilesSnapshot"
import {
  renderTabletAgentSnapshot,
  type TabletAgentSnapshotData,
} from "../snapshots/components/TabletAgentSnapshot"

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------
const SIMULATOR_DIR = resolve(dirname(new URL(import.meta.url).pathname), "..")
const SCENARIOS_DIR = resolve(SIMULATOR_DIR, "scenarios")
const SNAPSHOTS_DIR = resolve(SIMULATOR_DIR, "snapshots")
const CSS_PATH = resolve(
  SIMULATOR_DIR,
  "../../landing-astro/src/components/DittoSimulator/dist/ditto-simulator.css"
)

// ---------------------------------------------------------------------------
// 1. Load scenario data
// ---------------------------------------------------------------------------
const scenarioName = process.env.SCENARIO ?? "college-student"
const scenarioPath = resolve(SCENARIOS_DIR, `${scenarioName}.json`)

console.log(`Loading scenario: ${scenarioPath}`)
const scenario = await Bun.file(scenarioPath).json()
console.log(`Loaded scenario: ${scenario.meta.name} (${scenario.meta.id})`)

// ---------------------------------------------------------------------------
// 2. Load CSS (optional — gracefully degrade if not built yet)
// ---------------------------------------------------------------------------
let css = ""
try {
  css = await Bun.file(CSS_PATH).text()
  console.log(`Loaded CSS from ${CSS_PATH} (${css.length} bytes)`)
} catch {
  console.warn(
    `Warning: Could not load CSS from ${CSS_PATH}. Snapshots will lack styles.`
  )
  console.warn(
    "Run the simulator build first: VITE_SIMULATOR=true vite build --config vite.config.simulator.ts --mode simulator"
  )
}

// ---------------------------------------------------------------------------
// 3. Render snapshots
// ---------------------------------------------------------------------------

// --- Chat Snapshot ---
const chatData: ChatSnapshotData = {
  memories: scenario.topMemorySubjects.memories,
  details: scenario.topMemorySubjects.details,
}
const chatHtml = renderChatSnapshot(chatData)

// --- Agents / Projects Snapshot ---
const agentsData: AgentWorkspaceSnapshotData = {
  userName: scenario.user.firstName ?? "Alex",
}
const agentsHtml = renderAgentWorkspaceSnapshot(agentsData)

// --- Tablet Agent Snapshot ---
const tabletAgentsData: TabletAgentSnapshotData = {
  userName: scenario.user.firstName ?? "Alex",
}
const tabletAgentsHtml = renderTabletAgentSnapshot(tabletAgentsData)

// --- Files Snapshot ---
const filesData: FilesSnapshotData = {
  userName: scenario.user.firstName ?? "Alex",
}
const filesHtml = renderFilesSnapshot(filesData)

// --- Live Mode Snapshot ---
const liveData: LiveModeSnapshotData = {
  userName: scenario.user.firstName ?? "Alex",
}
const liveHtml = renderLiveModeSnapshot(liveData)

// --- Mobile Chat Snapshot ---
const mobileChatData: MobileChatSnapshotData = {
  memories: scenario.topMemorySubjects.memories,
  userName: scenario.user.firstName ?? "Alex",
}
const mobileChatHtml = renderMobileChatSnapshot(mobileChatData)

// --- Mobile Files Snapshot ---
const mobileFilesData: MobileFilesSnapshotData = {
  userName: scenario.user.firstName ?? "Alex",
}
const mobileFilesHtml = renderMobileFilesSnapshot(mobileFilesData)

// ---------------------------------------------------------------------------
// 4. Write self-contained HTML files
// ---------------------------------------------------------------------------

/**
 * Wraps a rendered HTML fragment in a full HTML document with:
 *   - The extracted simulator CSS
 *   - Light and dark theme variables
 *   - CSS custom properties from the app's variable system
 */
function wrapInDocument(
  title: string,
  bodyHtml: string,
  theme: "light" | "dark",
  extraStyles = ""
): string {
  const themeClass = theme === "dark" ? "dark" : "light"

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Ditto Snapshot — ${title}</title>
  <style>
    /* Ditto Simulator CSS */
    ${css}

    .light {
      --snapshot-bg: #f7f4ed;
      --snapshot-panel: #fffaf0;
      --snapshot-card: #fffdf8;
      --snapshot-fg: #241f1a;
      --snapshot-soft: #51483d;
      --snapshot-muted: #7a6c5e;
      --snapshot-border: rgba(92, 74, 52, 0.16);
      --snapshot-rail: rgba(92, 74, 52, 0.13);
      --snapshot-accent: #2d7dd2;
      --snapshot-accent-soft: rgba(45, 125, 210, 0.13);
      --snapshot-green: #367a48;
      --snapshot-green-soft: rgba(54, 122, 72, 0.12);
      --snapshot-shadow: 0 10px 26px -22px rgba(68, 46, 20, 0.45);
      color-scheme: light;
    }

    .dark {
      --snapshot-bg: #121212;
      --snapshot-panel: #171717;
      --snapshot-card: #1e1e1e;
      --snapshot-fg: #f1f3f5;
      --snapshot-soft: rgba(255, 255, 255, 0.74);
      --snapshot-muted: rgba(255, 255, 255, 0.48);
      --snapshot-border: rgba(255, 255, 255, 0.1);
      --snapshot-rail: rgba(255, 255, 255, 0.08);
      --snapshot-accent: #5ea0df;
      --snapshot-accent-soft: rgba(94, 160, 223, 0.14);
      --snapshot-green: #34d399;
      --snapshot-green-soft: rgba(52, 211, 153, 0.12);
      --snapshot-shadow: 0 12px 30px -24px rgba(0, 0, 0, 0.8);
      --background: #121212;
      --foreground: #f1f3f5;
      --card: #1e1e1e;
      --card-foreground: #f1f3f5;
      --popover: #1e1e1e;
      --popover-foreground: #f1f3f5;
      --primary: #3684c9;
      --primary-foreground: #ffffff;
      --secondary: #3684c9;
      --secondary-foreground: #f1f3f5;
      --muted: #2d2d2d;
      --muted-foreground: #adb5bd;
      --accent: #2d2d2d;
      --accent-foreground: #f1f3f5;
      --destructive: #f87171;
      --border: rgba(255, 255, 255, 0.15);
      --input: rgba(255, 255, 255, 0.1);
      --ring: rgba(255, 255, 255, 0.3);
      color-scheme: dark;
    }

    /* Base reset for self-contained snapshots */
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

    /* Prose styling for markdown content */
    .prose { line-height: 1.6; }
    .prose p { margin-bottom: 0.75em; }
    .prose p:last-child { margin-bottom: 0; }
    .prose strong { font-weight: 600; }
    .prose ul, .prose ol { padding-left: 1.5em; margin-bottom: 0.75em; }
    .prose li { margin-bottom: 0.25em; }
    .prose h1, .prose h2, .prose h3, .prose h4 { font-weight: 600; margin-top: 1em; margin-bottom: 0.5em; }
    .prose code { background: rgba(255,255,255,0.1); padding: 0.1em 0.3em; border-radius: 3px; font-size: 0.875em; }
    .prose pre { background: rgba(255,255,255,0.05); padding: 0.75em 1em; border-radius: 6px; overflow-x: auto; margin-bottom: 0.75em; }
    .prose pre code { background: none; padding: 0; }

    .dark .prose { color: #f1f3f5; }
    .dark .prose strong { color: #f1f3f5; }
    .dark .prose h1, .dark .prose h2, .dark .prose h3, .dark .prose h4 { color: #f1f3f5; }

    /* Line clamp utilities */
    .line-clamp-1 { display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
    .line-clamp-2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }

    .snapshot-root {
      --snapshot-bg: var(--background);
      --snapshot-fg: var(--foreground);
      --snapshot-card: var(--card);
      --snapshot-panel: var(--background-secondary);
      --snapshot-soft: var(--text-secondary);
      --snapshot-muted: var(--muted-foreground);
      --snapshot-border: var(--border);
      --snapshot-accent: var(--primary);
      --snapshot-accent-soft: color-mix(in oklch, var(--primary) 15%, transparent);
      --snapshot-green: var(--status-positive);
      --snapshot-green-soft: color-mix(in oklch, var(--status-positive) 15%, transparent);
      --snapshot-shadow: var(--shadow-paper);
    }

    .snapshot-app-shell {
      width: 1120px;
      height: 700px;
      background: var(--background);
      color: var(--foreground);
      display: grid;
      grid-template-columns: 220px minmax(0, 1fr);
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      transform: scale(calc(100vw / 1120px));
      transform-origin: top left;
    }

    .snapshot-app-shell.snapshot-desktop:has(.snapshot-workspaces) {
      grid-template-columns: 220px 180px minmax(0, 1fr);
    }

    .snapshot-sidebar,
    .snapshot-workspaces,
    .snapshot-right-panel {
      background: var(--sidebar);
      border-right: 1px solid var(--border);
      min-width: 0;
    }

    .snapshot-sidebar {
      display: flex;
      flex-direction: column;
    }

    .snapshot-search,
    .snapshot-nav-item,
    .snapshot-sidebar-section,
    .snapshot-settings {
      display: flex;
      align-items: center;
      gap: 9px;
      min-height: 44px;
      padding: 0 12px;
      font-size: 13px;
    }

    .snapshot-search {
      border-bottom: 1px solid var(--border);
      color: var(--muted-foreground);
    }

    .snapshot-sidebar-toggle {
      margin-left: auto;
      color: var(--muted-foreground);
    }

    .snapshot-nav-item {
      margin: 6px;
      min-height: 36px;
      border: 1px solid transparent;
      border-radius: 7px;
    }

    .snapshot-nav-item.is-active,
    .snapshot-workspace-row.is-active {
      background: color-mix(in oklch, var(--primary) 13%, var(--card));
      border-color: color-mix(in oklch, var(--primary) 45%, var(--border));
      color: var(--foreground);
    }

    .snapshot-sidebar-section,
    .snapshot-panel-header {
      border-top: 1px solid var(--border);
      border-bottom: 1px solid var(--border);
      text-transform: uppercase;
      letter-spacing: .08em;
      font-size: 11px;
      font-weight: 700;
      color: var(--muted-foreground);
      justify-content: space-between;
    }

    .snapshot-agent-list {
      padding: 8px 10px;
      display: grid;
      gap: 4px;
    }

    .snapshot-agent-row {
      display: grid;
      grid-template-columns: 18px minmax(0, 1fr) auto;
      gap: 8px;
      align-items: center;
      min-height: 52px;
      border-bottom: 1px solid color-mix(in oklch, var(--border) 75%, transparent);
    }

    .snapshot-agent-icon,
    .snapshot-file-icon {
      color: var(--muted-foreground);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .snapshot-agent-title {
      font-size: 13px;
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .snapshot-agent-detail,
    .snapshot-file-meta {
      font-size: 11px;
      color: var(--muted-foreground);
      line-height: 1.25;
    }

    .snapshot-agent-actions {
      display: flex;
      gap: 8px;
      color: var(--muted-foreground);
    }

    .snapshot-settings {
      margin-top: auto;
      border-top: 1px solid var(--border);
      color: var(--muted-foreground);
    }

    .snapshot-workspaces {
      padding-top: 54px;
    }

    .snapshot-workspace-row {
      display: flex;
      align-items: center;
      gap: 8px;
      margin: 7px 8px;
      padding: 8px 9px;
      border: 1px solid transparent;
      border-radius: 7px;
      font-size: 13px;
    }

    .snapshot-main {
      background: var(--background);
      min-width: 0;
      overflow: hidden;
      position: relative;
    }

    .snapshot-topbar,
    .snapshot-files-topbar {
      height: 55px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      padding: 0 16px;
      gap: 12px;
      background: var(--header-background, var(--background));
    }

    .snapshot-topbar-title,
    .snapshot-files-topbar strong {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 18px;
      font-weight: 700;
    }

    .snapshot-home {
      height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 18px;
      padding: 34px 46px;
    }

    .snapshot-home-center {
      width: min(820px, 94%);
      display: grid;
      justify-items: center;
      gap: 12px;
    }

    .snapshot-avatar {
      width: 58px;
      height: 58px;
      border-radius: 999px;
      background: var(--card);
      border: 1px solid var(--border);
      box-shadow: var(--shadow-paper);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 26px;
      color: var(--foreground);
    }

    .snapshot-home h2 {
      margin: 0;
      font-family: Georgia, "Times New Roman", serif;
      font-size: 28px;
      line-height: 1.1;
    }

    .snapshot-home-context {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 7px;
      color: var(--muted-foreground);
      font-size: 12px;
    }

    .snapshot-home-context span,
    .snapshot-preview-kicker {
      border: 1px solid var(--border);
      border-radius: 999px;
      background: var(--card);
      padding: 5px 9px;
    }

    .snapshot-home-activity {
      width: min(820px, 94%);
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      margin-top: 6px;
    }

    .snapshot-home-activity article {
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--card);
      padding: 13px 15px;
      box-shadow: var(--shadow-paper);
    }

    .snapshot-home-activity strong {
      display: block;
      font-size: 13px;
      margin-bottom: 4px;
    }

    .snapshot-home-activity p {
      margin: 0;
      color: var(--muted-foreground);
      font-size: 12px;
      line-height: 1.4;
    }

    .snapshot-composer {
      width: min(750px, 92%);
      display: grid;
      gap: 8px;
    }

    .snapshot-send-pill {
      justify-self: center;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: 42px;
      padding: 0 14px;
      border: 1px solid var(--border);
      border-radius: 999px;
      background: var(--card);
      box-shadow: var(--shadow-paper);
      font-size: 12px;
      color: var(--muted-foreground);
    }

    .snapshot-send-pill strong {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: var(--foreground);
      font-size: 13px;
    }

    .snapshot-textarea {
      min-height: 70px;
      padding: 16px;
      border: 1.5px solid var(--primary);
      border-radius: 9px;
      background: var(--input);
      color: var(--muted-foreground);
      font-size: 14px;
      box-shadow: 0 12px 32px -28px var(--primary);
    }

    .snapshot-composer-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .snapshot-composer-row button {
      min-width: 40px;
      min-height: 40px;
      border: 1px solid var(--border);
      border-radius: 999px;
      background: var(--card);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 0 12px;
      box-shadow: var(--shadow-paper);
      color: var(--foreground);
    }

    .snapshot-model {
      font-size: 13px;
      font-weight: 600;
    }

    .snapshot-spacer {
      flex: 1;
    }

    .snapshot-files-topbar {
      justify-content: space-between;
    }

    .snapshot-files-topbar > div {
      display: flex;
      align-items: center;
      gap: 9px;
    }

    .snapshot-files-search {
      width: min(640px, 58%);
      height: 36px;
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 0 12px;
      background: var(--input);
      color: var(--muted-foreground);
      font-size: 14px;
    }

    .snapshot-files-body {
      height: calc(100% - 55px);
      display: grid;
      grid-template-columns: minmax(310px, 336px) minmax(0, 1fr);
    }

    .snapshot-file-list-panel {
      border-right: 1px solid var(--border);
      overflow: hidden;
    }

    .snapshot-file-panel-title {
      padding: 16px 13px 8px;
      font-family: Georgia, "Times New Roman", serif;
      font-size: 16px;
      font-weight: 700;
    }

    .snapshot-filter-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 0 13px 12px;
      border-bottom: 1px solid var(--border);
    }

    .snapshot-filter-row span {
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 5px 9px;
      font-size: 12px;
      background: var(--card);
    }

    .snapshot-filter-row .is-active {
      background: color-mix(in oklch, var(--primary) 12%, var(--card));
      border-color: color-mix(in oklch, var(--primary) 45%, var(--border));
    }

    .snapshot-file-row {
      display: grid;
      grid-template-columns: 42px minmax(0, 1fr);
      gap: 10px;
      align-items: center;
      min-height: 72px;
      padding: 10px 22px;
    }

    .snapshot-file-icon {
      width: 30px;
      height: 30px;
      border: 1px solid var(--border);
      border-radius: 7px;
      background: var(--card);
      color: var(--muted-foreground);
    }

    .snapshot-file-name {
      font-size: 14px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .snapshot-file-preview {
      padding: 28px;
      color: var(--foreground);
      background:
        linear-gradient(180deg, color-mix(in oklch, var(--card) 65%, transparent), transparent 42%),
        var(--background);
    }

    .snapshot-preview-head {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 24px;
    }

    .snapshot-file-preview h3,
    .snapshot-preview-doc h4 {
      color: var(--foreground);
      font-family: Georgia, "Times New Roman", serif;
      font-size: 18px;
      margin: 0 0 4px;
    }

    .snapshot-file-preview p,
    .snapshot-preview-doc li {
      margin: 0;
      color: var(--muted-foreground);
      font-size: 13px;
      line-height: 1.55;
    }

    .snapshot-preview-doc {
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--card);
      padding: 22px;
      box-shadow: var(--shadow-paper);
      max-width: 520px;
    }

    .snapshot-preview-kicker {
      display: inline-flex;
      color: var(--muted-foreground);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: .08em;
      margin-bottom: 12px;
    }

    .snapshot-preview-doc ul {
      margin: 16px 0 0;
      padding-left: 18px;
      display: grid;
      gap: 6px;
    }

    .snapshot-empty-icon {
      font-size: 34px;
      font-weight: 800;
      color: color-mix(in oklch, var(--muted-foreground) 45%, transparent);
    }

    .snapshot-chat {
      height: 100%;
      display: grid;
      grid-template-rows: 58px 1fr auto;
      overflow: hidden;
    }

    .snapshot-thread-header {
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 18px;
      background: var(--header-background, var(--background));
    }

    .snapshot-thread-title {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 17px;
      font-weight: 700;
    }

    .snapshot-thread-meta {
      color: var(--muted-foreground);
      font-size: 11px;
    }

    .snapshot-thread-header button {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--card);
      padding: 8px 10px;
      font-size: 12px;
    }

    .snapshot-message-list {
      overflow: hidden;
      padding: 18px 22px;
      display: grid;
      align-content: end;
      gap: 12px;
    }

    .snapshot-chat .snapshot-composer {
      width: auto;
      margin: 0 22px 18px;
    }

    .snapshot-message {
      max-width: 72%;
      padding: 11px 13px;
      border-radius: 16px;
      font-size: 13px;
      line-height: 1.45;
    }

    .snapshot-message.user {
      justify-self: end;
      background: oklch(58% 0.16 250);
      color: white;
      border-bottom-right-radius: 4px;
    }

    .snapshot-message.assistant {
      justify-self: start;
      background: var(--card);
      border: 1px solid var(--border);
      border-bottom-left-radius: 4px;
      color: var(--foreground);
    }

    .snapshot-live {
      height: 100%;
      display: grid;
      grid-template-columns: minmax(0, 1fr) 280px;
      background: var(--background);
    }

    .snapshot-live-stage {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 18px;
      border-right: 1px solid var(--border);
    }

    .snapshot-live-orb {
      width: 150px;
      height: 150px;
      border-radius: 999px;
      border: 1px solid color-mix(in oklch, var(--primary) 45%, var(--border));
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 0 70px color-mix(in oklch, var(--primary) 18%, transparent);
    }

    .snapshot-live-orb span {
      width: 96px;
      height: 96px;
      border-radius: 999px;
      background: var(--primary);
      color: var(--primary-foreground);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 34px;
      font-weight: 800;
    }

    .snapshot-live-stage h2 {
      margin: 0;
      font-family: Georgia, "Times New Roman", serif;
      font-size: 26px;
    }

    .snapshot-wave {
      height: 44px;
      display: flex;
      align-items: end;
      gap: 5px;
    }

    .snapshot-wave span {
      width: 7px;
      border-radius: 999px;
      background: var(--primary);
    }

    .snapshot-live-notes {
      background: var(--card);
      padding: 16px;
      border-left: 1px solid var(--border);
      display: grid;
      align-content: start;
      gap: 10px;
    }

    .snapshot-tablet-shell {
      width: 720px;
      height: 502px;
      background: var(--background);
      color: var(--foreground);
      display: grid;
      grid-template-columns: 170px minmax(0, 1fr);
      overflow: hidden;
      transform: scale(calc(100vw / 720px));
      transform-origin: top left;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }

    .snapshot-tablet-sidebar {
      background: var(--sidebar);
      border-right: 1px solid var(--border);
      overflow: hidden;
    }

    .snapshot-tablet-sidebar .snapshot-agent-list {
      display: contents;
    }

    .snapshot-tablet-sidebar .snapshot-agent-row {
      margin: 0 10px;
    }

    .snapshot-tablet-main {
      min-width: 0;
      padding: 20px 22px;
      display: grid;
      grid-template-rows: auto 1fr auto;
      gap: 14px;
      background: var(--background);
    }

    .snapshot-tablet-main header {
      display: flex;
      align-items: start;
      justify-content: space-between;
      gap: 12px;
    }

    .snapshot-tablet-main header span {
      color: var(--muted-foreground);
      font-size: 12px;
      font-weight: 700;
    }

    .snapshot-tablet-main h2 {
      margin: 2px 0 0;
      font-family: Georgia, "Times New Roman", serif;
      font-size: 24px;
      line-height: 1.05;
    }

    .snapshot-tablet-main header button {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--card);
      padding: 8px 10px;
      color: var(--foreground);
    }

    .snapshot-tablet-thread {
      display: grid;
      align-content: center;
      gap: 10px;
      min-height: 0;
    }

    .snapshot-tablet-thread .snapshot-message {
      max-width: 82%;
    }

    .snapshot-tablet-main .snapshot-composer {
      width: 100%;
    }

    .snapshot-note-card {
      border: 1px solid var(--border);
      border-radius: 9px;
      padding: 11px;
      background: var(--background);
      font-size: 12px;
      line-height: 1.45;
    }

    .snapshot-note-card strong {
      display: block;
      font-size: 11px;
      color: var(--muted-foreground);
      margin-bottom: 4px;
    }

    .snapshot-mobile-shell {
      width: 375px;
      height: 728px;
      margin: 0;
      background: var(--background);
      color: var(--foreground);
      display: grid;
      grid-template-rows: 34px 1fr 54px;
      overflow: hidden;
      transform: scale(calc(100vw / 375px));
      transform-origin: top left;
    }

    .snapshot-mobile-status {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 0 18px;
      font-size: 11px;
      color: var(--muted-foreground);
    }

    .snapshot-mobile-nav {
      border-top: 1px solid var(--border);
      background: var(--card);
      display: flex;
      align-items: center;
      justify-content: space-around;
      font-size: 11px;
      color: var(--muted-foreground);
    }

    .snapshot-mobile-nav .is-active {
      color: var(--primary);
      font-weight: 800;
    }

    ${extraStyles}
  </style>
</head>
<body>
  <div class="${themeClass} simulator-layout snapshot-root" style="background: var(--background); color: var(--foreground); min-height: 100vh;">
    ${bodyHtml}
  </div>
</body>
</html>`
}

const snapshots: [string, string, string][] = [
  ["chat", chatHtml, "Chat Conversation"],
  ["agents", agentsHtml, "Agent Workspace"],
  ["tablet-agents", tabletAgentsHtml, "Tablet Agent Workspace"],
  ["files", filesHtml, "Files"],
  ["live-mode", liveHtml, "Live Mode"],
  ["mobile-chat", mobileChatHtml, "Mobile Chat"],
  ["mobile-files", mobileFilesHtml, "Mobile Files"],
]

for (const [name, html, title] of snapshots) {
  for (const theme of ["light", "dark"] as const) {
    const outputPath = resolve(SNAPSHOTS_DIR, `${name}-${theme}.html`)
    const document = wrapInDocument(title, html, theme)
    await Bun.write(outputPath, document)
    console.log(`Wrote ${outputPath} (${document.length} bytes)`)
  }
}

console.log(
  `\nDone! Generated ${snapshots.length} snapshots in ${SNAPSHOTS_DIR}`
)
