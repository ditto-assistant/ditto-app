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

    ${extraStyles}
  </style>
</head>
<body>
  <div class="${themeClass}" style="background: var(--snapshot-bg); color: var(--snapshot-fg); min-height: 100vh;">
    ${bodyHtml}
  </div>
</body>
</html>`
}

const snapshots: [string, string, string][] = [
  ["chat", chatHtml, "Chat Conversation"],
  ["agents", agentsHtml, "Agent Workspace"],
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
