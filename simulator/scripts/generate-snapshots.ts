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
  type DashboardSnapshotData,
  renderDashboardSnapshot,
} from "../snapshots/components/DashboardSnapshot"
import {
  type KnowledgeGraphSnapshotData,
  renderKnowledgeGraphSnapshot,
} from "../snapshots/components/KnowledgeGraphSnapshot"
import {
  type PersonalitySnapshotData,
  renderPersonalitySnapshot,
} from "../snapshots/components/PersonalitySnapshot"
import {
  type MobileChatSnapshotData,
  renderMobileChatSnapshot,
} from "../snapshots/components/MobileChatSnapshot"
import {
  type MobileDashboardSnapshotData,
  renderMobileDashboardSnapshot,
} from "../snapshots/components/MobileDashboardSnapshot"
import {
  type HeroSnapshotData,
  renderHeroSnapshot,
} from "../snapshots/components/HeroSnapshot"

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

// --- Dashboard Snapshot ---
const dashboardData: DashboardSnapshotData = {
  subjects: scenario.topMemorySubjects.subjects,
  memories: scenario.topMemorySubjects.memories,
  details: scenario.topMemorySubjects.details,
  memoryCount:
    scenario.conversations?.length ??
    scenario.topMemorySubjects.memories.length,
}
const dashboardHtml = renderDashboardSnapshot(dashboardData)

// --- Knowledge Graph Snapshot ---
const graphData: KnowledgeGraphSnapshotData = {
  subjects: scenario.subjects.results,
}
const graphHtml = renderKnowledgeGraphSnapshot(graphData)

// --- Personality Snapshot ---
const personalityData: PersonalitySnapshotData = {
  name: scenario.user.firstName ?? "Alex",
}
const personalityHtml = renderPersonalitySnapshot(personalityData)

// --- Mobile Chat Snapshot ---
const mobileChatData: MobileChatSnapshotData = {
  memories: scenario.topMemorySubjects.memories,
  userName: scenario.user.firstName ?? "Alex",
}
const mobileChatHtml = renderMobileChatSnapshot(mobileChatData)

// --- Mobile Dashboard Snapshot ---
const mobileDashData: MobileDashboardSnapshotData = {
  subjects: scenario.topMemorySubjects.subjects,
  memories: scenario.topMemorySubjects.memories,
}
const mobileDashHtml = renderMobileDashboardSnapshot(mobileDashData)

// --- Hero (Widescreen) Snapshot ---
const heroData: HeroSnapshotData = {
  memories: scenario.topMemorySubjects.memories,
  details: scenario.topMemorySubjects.details,
  subjects: scenario.topMemorySubjects.subjects,
  userName: scenario.user.firstName ?? "Alex",
}
const heroHtml = renderHeroSnapshot(heroData)

// ---------------------------------------------------------------------------
// 4. Write self-contained HTML files
// ---------------------------------------------------------------------------

/**
 * Wraps a rendered HTML fragment in a full HTML document with:
 *   - The extracted simulator CSS
 *   - Dark theme class on the wrapper
 *   - CSS custom properties from the app's variable system
 */
function wrapInDocument(
  title: string,
  bodyHtml: string,
  extraStyles = ""
): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Ditto Snapshot — ${title}</title>
  <style>
    /* Ditto Simulator CSS */
    ${css}

    /* Dark theme variables (inline for self-containment) */
    .dark {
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
  <div class="dark" style="background: var(--background); color: var(--foreground); min-height: 100vh;">
    ${bodyHtml}
  </div>
</body>
</html>`
}

const snapshots: [string, string, string][] = [
  ["chat", chatHtml, "Chat Conversation"],
  ["dashboard", dashboardHtml, "Memory Dashboard"],
  ["knowledge-graph", graphHtml, "Knowledge Graph"],
  ["personality", personalityHtml, "Personality Insights"],
  ["mobile-chat", mobileChatHtml, "Mobile Chat"],
  ["mobile-dashboard", mobileDashHtml, "Mobile Dashboard"],
  ["hero", heroHtml, "Desktop App"],
]

for (const [name, html, title] of snapshots) {
  const outputPath = resolve(SNAPSHOTS_DIR, `${name}.html`)
  const document = wrapInDocument(title, html)
  await Bun.write(outputPath, document)
  console.log(`Wrote ${outputPath} (${document.length} bytes)`)
}

console.log(
  `\nDone! Generated ${snapshots.length} snapshots in ${SNAPSHOTS_DIR}`
)
