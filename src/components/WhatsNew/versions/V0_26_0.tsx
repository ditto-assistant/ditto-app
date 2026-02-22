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
        title: "Goals & Artifacts (0.24)",
        description:
          "Set goals that Ditto remembers across sessions, and access your Library and Goals from the new Artifacts button in the top bar.",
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
