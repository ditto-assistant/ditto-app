import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Smarter Memory Search",
        description:
          "Search now finds relevant memories through your subject graph, not just keyword matching. If Ditto knows a subject related to your search, it pulls in all linked memories automatically.",
      },
      {
        type: "improved",
        title: "Cleaner Graph View",
        description:
          "The Cards/Graph toggle has been removed in favor of a streamlined graph-only experience. Subject graphs no longer show a duplicate node for the subject you're already viewing.",
      },
      {
        type: "improved",
        title: "Graph Navigation",
        description:
          "Every graph view now has a Back button right in the header bar, making it easy to return to the dashboard on both mobile and desktop.",
      },
      {
        type: "improved",
        title: "Decluttered Mobile Top Bar",
        description:
          "The top bar on narrow screens now shows only Menu and Search — the New Thread and Brain buttons have moved to keep things clean. Create new threads from the welcome screen instead.",
      },
      {
        type: "improved",
        title: "Settings Tab Reorder",
        description:
          "Apps now appears right after Account in Settings, making your connected apps easier to find.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Quick Search Overflow",
        description:
          "Long memory titles in Quick Search no longer cause horizontal scrolling — text now truncates cleanly within the panel.",
      },
      {
        type: "fixed",
        title: "Scroll-to-Bottom Button",
        description:
          "The scroll-to-bottom button now appears on desktop when content overflows, not just on mobile devices.",
      },
      {
        type: "fixed",
        title: "Memories Quick Access",
        description:
          "Tapping Memories from Quick Access in the sidebar now always opens the dashboard home view, not the last graph you were viewing.",
      },
      {
        type: "fixed",
        title: "Widescreen Graph Tab Highlight",
        description:
          "The sidebar tab now correctly highlights Graph when viewing a subject or memory graph, instead of showing Dashboard as active.",
      },
    ],
  },
  {
    title: "Highlights from 0.31",
    features: [
      {
        type: "new",
        title: "Welcome Home Screen",
        description:
          "Ditto greets you by name with your memory count, recent threads, and top subjects at a glance. Click a thread to jump back in, or tap a subject to explore.",
      },
      {
        type: "new",
        title: "Quick Search",
        description:
          "Press Cmd/Ctrl+K or tap the search icon to instantly search across all your memories and subjects with real-time results.",
      },
    ],
  },
]

const V0_31_1 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_31_1
