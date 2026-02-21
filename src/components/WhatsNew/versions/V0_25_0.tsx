import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Memories At a Glance",
        description:
          "The Memory Dashboard now shows your memories and top subjects right on the home screen. See stats, browse top subjects as clickable chips, and scroll through your recent memories — no more digging through graphs to find what you're looking for.",
      },
      {
        type: "new",
        title: "Unified Search Across Memories & Subjects",
        description:
          "One search bar, all results. Type a query and get matching subjects and memories together in a clean vertical list. No more switching between separate search modes.",
      },
      {
        type: "new",
        title: "Subject Profile View",
        description:
          "Click any subject to see its full profile — description, linked memory count, and all associated memories. Edit the subject's name or description right from the profile. It's like a dedicated page for each topic in your memory.",
      },
      {
        type: "new",
        title: "Sort by Recency or Relevance",
        description:
          "Every memory list now has a sort toggle. Switch between most recent and most relevant results with one tap — whether you're on the home screen, in search results, or viewing a subject's memories.",
      },
      {
        type: "new",
        title: "Subjects Browser",
        description:
          'A new "Subjects" button on the dashboard opens the full subjects browser with search, editing, and management tools. Available on both mobile and desktop.',
      },
      {
        type: "new",
        title: "Memory Network on Mobile",
        description:
          'A new "Graph" button on the dashboard lets you explore your top subjects as an interactive network graph — previously only accessible on desktop. Tap the center node to open the subjects browser.',
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Streamlined Desktop Sidebar",
        description:
          "The widescreen sidebar has been simplified from four tabs to three: Dashboard, Graph, and Personality. The Dashboard tab replaces the old Subjects and Chats tabs with a richer, more useful view.",
      },
      {
        type: "improved",
        title: "Default Graph Shows Your Top Subjects",
        description:
          'The Graph tab on desktop now shows your top subjects network by default instead of an empty "No memory selected" screen. Click the center node to browse all subjects.',
      },
      {
        type: "improved",
        title: "Subject Descriptions Load Properly",
        description:
          "Subject descriptions now appear correctly when viewing a subject profile. Previously, descriptions would show as empty even when one existed in the database.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Accurate Memory Counts",
        description:
          'Subject profiles now show the correct number of linked memories instead of sometimes displaying "0 memories" even when memories were listed below.',
      },
      {
        type: "fixed",
        title: "Lighter, Faster Dashboard",
        description:
          "Under the hood, the memory dashboard code has been significantly reduced — over 1,600 lines of legacy graph, card slider, and minimap code removed — making the interface snappier and more reliable.",
      },
    ],
  },
  {
    title: "Highlights from 0.24",
    features: [
      {
        type: "new",
        title: "External Memories in the Graph",
        description:
          "Memories saved from tools like Cursor, Claude Code, and other MCP clients appear as diamond-shaped nodes in your Memory Network. Your knowledge graph now spans beyond Ditto conversations.",
      },
      {
        type: "new",
        title: "Bookmarks & Library (0.23)",
        description:
          "Save your favorite conversations with the bookmark icon and organize them into collections. Access everything from the Library button in the top bar.",
      },
    ],
  },
]

const V0_25_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_25_0
