import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Inline Voice Recorder",
        description:
          "Record audio right from the message bar — no more full-screen modal. A sleek soundwave visualization shows your voice in real time while you speak.",
      },
      {
        type: "new",
        title: "Voice-to-Text Transcription",
        description:
          'After recording, choose "Transcribe" to convert your voice into text instantly. Your words appear in the message box, ready to edit or send. Great for hands-free messaging.',
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Smoother Recording Experience",
        description:
          "The new recorder lives inline at the bottom of the chat, so you stay in the conversation while recording. Choose to attach audio or transcribe to text with a single tap.",
      },
      {
        type: "improved",
        title: "Haptic Feedback on Mobile",
        description:
          "Feel a subtle vibration when you start and stop recording on supported devices — a tactile confirmation that keeps you in the flow.",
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

const V0_27_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_27_0
