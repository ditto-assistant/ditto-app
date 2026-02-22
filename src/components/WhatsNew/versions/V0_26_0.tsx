import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Smarter, Faster Memory Recall",
        description:
          "Ditto now pre-computes summaries of your conversations so it can recall context much faster. Instead of re-reading entire conversations, your agent grabs compact summaries first and only dives deeper when needed — meaning quicker replies and more accurate context.",
      },
      {
        type: "new",
        title: "Memory Fetch in Chat",
        description:
          "When Ditto retrieves specific memories during a conversation, you'll now see them displayed as expandable cards right in the chat. Tap to expand and see the full memory details.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Lower Token Costs",
        description:
          "The new summary-based retrieval means your agent uses fewer tokens per conversation. Same quality answers, less overhead — especially noticeable in longer conversations with lots of history.",
      },
      {
        type: "improved",
        title: "Cleaner Memory Dashboard",
        description:
          "Removed redundant stats and duplicate navigation from the dashboard home. The interface is leaner and easier to scan at a glance.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Notification Positioning",
        description:
          "Update notifications now appear above the message input instead of overlapping it.",
      },
      {
        type: "fixed",
        title: "Reliability Improvements",
        description:
          "Added 71+ new tests across core components — message sending, memory utilities, and event streaming — to catch issues before they reach you.",
      },
    ],
  },
  {
    title: "Highlights from 0.25",
    features: [
      {
        type: "new",
        title: "Memory Dashboard Overhaul",
        description:
          "A completely redesigned Memory Dashboard with unified search across memories and subjects, clickable subject profiles, and sort-by-relevance or recency.",
      },
      {
        type: "new",
        title: "External Memories in the Graph",
        description:
          "Memories saved from Cursor, Claude Code, and other MCP clients now appear as diamond-shaped nodes in your Memory Network. Your knowledge graph spans beyond Ditto conversations.",
      },
    ],
  },
  {
    title: "Highlights from 0.24",
    features: [
      {
        type: "new",
        title: "Goals That Stick",
        description:
          "Set goals that Ditto remembers across sessions. They sync to the cloud so your priorities are always available, no matter which device you're on.",
      },
      {
        type: "new",
        title: "Artifacts Hub",
        description:
          "Your Library and Goals now live together in a single Artifacts button in the top bar. One tap to access everything you've saved.",
      },
      {
        type: "new",
        title: "Onboarding for New Users",
        description:
          "New users now see a friendly welcome screen with starter prompts to get the conversation going — no more blank screen on first launch.",
      },
    ],
  },
  {
    title: "Highlights from 0.23",
    features: [
      {
        type: "new",
        title: "Bookmark Library",
        description:
          "Save your favorite conversations with one click and organize them into custom collections. Access everything from the Library button in the top bar.",
      },
    ],
  },
  {
    title: "Highlights from 0.22",
    features: [
      {
        type: "new",
        title: "MCP Integration",
        description:
          "Connect Ditto to Claude Desktop with OAuth 2.1 authentication. Bring Ditto's memory and personality to any MCP-compatible app.",
      },
      {
        type: "new",
        title: "Voice Recording",
        description:
          "Record and send voice messages directly in chat. Tap and hold to capture audio — a faster, more natural way to talk to Ditto.",
      },
      {
        type: "new",
        title: "Drag-and-Drop Files",
        description:
          "Drag images, documents, and PDFs straight into the chat. No file pickers needed.",
      },
    ],
  },
]

const V0_26_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_26_0
