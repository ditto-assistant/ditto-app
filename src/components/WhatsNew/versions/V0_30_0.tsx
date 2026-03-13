import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Live Voice Mode",
        description:
          "Talk to Ditto in real time! Tap the new audio wave button in the bottom bar to start an open-ended voice conversation powered by Gemini. Ditto listens, responds naturally, and can use all your tools — search memories, browse the web, and even your connected MCP apps — all hands-free.",
      },
      {
        type: "new",
        title: "Live Transcripts & Visual Feedback",
        description:
          "See what you and Ditto are saying in real time with scrolling transcripts. A beautiful audio wave visualizer pulses with your voice and changes color to show when Ditto is listening, speaking, or thinking.",
      },
      {
        type: "new",
        title: "Usage-Based Voice Billing",
        description:
          "Live mode only charges for actual audio time — idle silence is free. Your token balance is checked in real time, and free-tier users get a friendly heads-up before starting.",
      },
    ],
  },
  {
    title: "Highlights from 0.29",
    features: [
      {
        type: "new",
        title: "Google Workspace App Store",
        description:
          "Connect your Google account and unlock 22 powerful tools across Gmail, Calendar, Docs, Sheets, and Drive — all from the chat.",
      },
    ],
  },
  {
    title: "Highlights from 0.28",
    features: [
      {
        type: "new",
        title: "Threads",
        description:
          "Organize your conversations into separate threads! Create named threads to keep different topics neatly separated. Ditto remembers the context for each thread independently.",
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
        title: "Artifacts Hub",
        description:
          "Your Library now lives in a single Artifacts button in the top bar. One tap to access everything you've saved.",
      },
    ],
  },
]

const V0_30_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_30_0
