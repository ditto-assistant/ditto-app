import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "External Memories in the Graph",
        description:
          "Memories saved from external tools like Cursor, Claude Code, and other MCP clients now appear as diamond-shaped nodes in your Memory Network graph. See source badges, similarity scores, and full content — your knowledge graph now spans beyond Ditto conversations.",
      },
      {
        type: "new",
        title: "Search in Widescreen Graph",
        description:
          "The right-hand graph pane in desktop mode now includes the full search header. Search your neural memories, see what query is active, and reset to top subjects — all without leaving the widescreen layout.",
      },
      {
        type: "new",
        title: "Cards/Graph Toggle in Widescreen",
        description:
          "Switch between Card view and Graph view directly in the widescreen sidebar. Browse your memories as cards or explore them as an interactive network — your choice, always one click away.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Smarter External Memory Filtering",
        description:
          "External memories only appear in the graph when their similarity score exceeds 50%, keeping your network clean and relevant. Low-confidence matches are filtered out automatically.",
      },
      {
        type: "improved",
        title: "Streamlined Widescreen Sidebar",
        description:
          "The widescreen sidebar now features a cleaner tab layout with Subjects, Graph, and Personality views. The interface is more focused and easier to navigate.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Memory Graph Opens Reliably on Desktop",
        description:
          "Clicking the memory graph icon on a chat message now always switches to the graph view, even when the sidebar is already open on a different tab. Previously, it only worked when the sidebar was closed.",
      },
    ],
  },
]

const V0_24_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_24_0
