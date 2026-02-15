import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Model Context Protocol (MCP) Integration",
        description:
          "Connect Ditto to Claude Desktop with OAuth 2.1 authentication. Get comprehensive setup instructions with syntax-highlighted code blocks, making it easy to add Ditto's memory and personalization to your Claude Desktop experience.",
      },
      {
        type: "new",
        title: "Voice Recording",
        description:
          "Record and send voice messages directly in chat. Tap and hold the voice button to capture audio, then release to send — a faster, more natural way to communicate with Ditto.",
      },
      {
        type: "new",
        title: "Drag-and-Drop File Upload",
        description:
          "Simply drag files from your desktop and drop them into the chat to share with Ditto. Works with images, documents, PDFs, and more — no need to click through file pickers.",
      },
      {
        type: "new",
        title: "Message Feedback System",
        description:
          "Help improve Ditto's responses with thumbs up/down buttons on every message. Your feedback trains the system to better understand what makes a helpful response.",
      },
      {
        type: "new",
        title: "Widescreen Settings Sidebar",
        description:
          "On larger screens, settings and personality assessments now live in a dedicated left sidebar with organized tabs. Access your preferences without leaving the conversation.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Transparent Memory Retrieval Scores",
        description:
          "See exactly why Ditto chose each memory with color-coded score breakdowns showing match relevance, recency, and frequency. Full transparency into how Ditto thinks about context.",
      },
      {
        type: "improved",
        title: "Auto-Focus Message Input on Desktop",
        description:
          "Start typing immediately when the page loads — no need to click into the message box first. Keyboard-first design for power users.",
      },
      {
        type: "improved",
        title: "Better Image Viewer Gestures",
        description:
          "Pinch-to-zoom now feels more responsive and natural when viewing images. Smooth gesture handling makes inspecting details effortless.",
      },
      {
        type: "improved",
        title: "Privacy-Friendly Analytics",
        description:
          "Ditto now uses Plausible Analytics for privacy-respecting usage insights. No cookies, no personal data tracking — just anonymous aggregate metrics to improve the app.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Concurrent Image Generation Fixed",
        description:
          "Generating multiple images at once now works correctly. All images stream independently and display side by side without interfering with each other.",
      },
      {
        type: "fixed",
        title: "Memory Deletion Sync",
        description:
          "Deleting a memory now properly refreshes all related views. Memory lists, conversation context, and search results all stay in sync.",
      },
      {
        type: "fixed",
        title: "Stable Chat Scrolling",
        description:
          "Toggling sidebar sections, expanding settings, or adjusting sliders no longer causes your chat to jump or flicker. Scroll position stays put.",
      },
      {
        type: "fixed",
        title: "Code Block Copy Button Restored",
        description:
          "After the React-to-SolidJS migration, the copy button on code blocks is back and working smoothly.",
      },
      {
        type: "fixed",
        title: "Stripe Checkout Cache Update",
        description:
          "Subscription data now refreshes immediately after completing checkout — no need to refresh the page to see your new plan.",
      },
    ],
  },
]

const V0_22_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_22_0
