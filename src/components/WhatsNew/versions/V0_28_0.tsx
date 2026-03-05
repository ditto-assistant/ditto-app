import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Threads",
        description:
          "Organize your conversations into separate threads! Create named threads to keep different topics — like career advice, creative projects, or daily check-ins — neatly separated. Ditto remembers the context for each thread independently.",
      },
      {
        type: "new",
        title: "Thread-Aware AI",
        description:
          'Ditto knows which thread you\'re in and adjusts its responses accordingly. Ask "what is this thread about?" and Ditto will tell you — no confusion between topics.',
      },
      {
        type: "new",
        title: "Thread Search with Subjects & Memories",
        description:
          "When creating or editing a thread, search your subjects and memories to attach relevant context. Your thread starts with the background knowledge it needs.",
      },
    ],
  },
  {
    title: "Major Improvements",
    features: [
      {
        type: "improved",
        title: "Unified Menu Drawer",
        description:
          "The left menu now works identically on mobile and desktop — a smooth slide-out drawer with your threads, settings, and quick actions. Consistent experience everywhere.",
      },
      {
        type: "improved",
        title: "Collapsible Settings Panel",
        description:
          "Settings now tuck away behind your profile tab at the bottom of the menu. Tap your name to slide settings up, tap again to hide them — giving threads more room to breathe.",
      },
      {
        type: "improved",
        title: "Wider Memory Sidebar",
        description:
          "The desktop memory sidebar can now stretch up to 65% of the screen width. More room to explore your memory graph and dashboard.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Chat Input Positioning",
        description:
          "The message input now stays pinned to the bottom of the screen, even when there are only a few messages in the conversation.",
      },
      {
        type: "fixed",
        title: "Message Actions Overflow Menu",
        description:
          "Chat message actions are now tucked into a clean overflow menu, reducing visual clutter on each message.",
      },
    ],
  },
  {
    title: "Highlights from 0.27",
    features: [
      {
        type: "new",
        title: "Inline Voice Recorder",
        description:
          "Record audio right from the message bar with a sleek soundwave visualization. Choose to attach audio or transcribe to text with a single tap.",
      },
    ],
  },
  {
    title: "Highlights from 0.26",
    features: [
      {
        type: "new",
        title: "Smarter, Faster Memory Recall",
        description:
          "Ditto pre-computes conversation summaries so it can recall context faster with fewer tokens — quicker replies and lower costs.",
      },
      {
        type: "new",
        title: "Memory Fetch in Chat",
        description:
          "When Ditto retrieves memories during a conversation, they appear as expandable cards right in the chat.",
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
        title: "Drag-and-Drop Files",
        description:
          "Drag images, documents, and PDFs straight into the chat. No file pickers needed.",
      },
    ],
  },
]

const V0_28_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_28_0
