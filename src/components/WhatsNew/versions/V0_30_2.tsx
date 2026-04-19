import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Gemini Realtime Voice Mode",
        description:
          "Live voice conversations with Gemini, plus voice preview in settings and voice selection for read aloud",
      },
      {
        type: "new",
        title: "Google Workspace Integration",
        description: "App Store for Workspace tools with multi-account picker",
      },
      {
        type: "new",
        title: "Threads",
        description:
          "Full conversation threading with hamburger menu, session management, and offline caching",
      },
      {
        type: "new",
        title: "Family-Based Model Picker",
        description:
          "Browse models by family with flavor variants and brand icons for new providers",
      },
      {
        type: "new",
        title: "Native Mobile",
        description: "Capacitor integration for iOS & Android builds",
      },
      {
        type: "new",
        title: "GitHub Sign-In",
        description: "Added as a login option alongside Google",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Client-Side VAD",
        description:
          "Voice activity detection reduces realtime API token usage",
      },
      {
        type: "improved",
        title: "Inline Voice Recorder",
        description: "Record and transcribe audio directly in the composer",
      },
      {
        type: "improved",
        title: "Image Compression",
        description: "Auto-compress images before upload to reduce token costs",
      },
      {
        type: "improved",
        title: "Dynamic Starter Prompts",
        description: "Contextual suggestions for new threads",
      },
    ],
  },
  {
    title: "Bug Fixes",
    features: [
      {
        type: "fixed",
        title: "Tool Call Args Display",
        description:
          "Fix tool call args showing empty {} after streaming completes — args now accumulate correctly and display in real-time",
      },
      {
        type: "fixed",
        title: "Thread Sorting",
        description:
          "Sort threads by last activity with proper relative timestamps",
      },
      {
        type: "fixed",
        title: "Thread Loading",
        description: "Fix thread loading state reactivity",
      },
      {
        type: "fixed",
        title: "Query Cache Tuning",
        description:
          "Reduce query cache defaults from 1h to 5m/15m for fresher data",
      },
      {
        type: "fixed",
        title: "Markdown Link Renderer",
        description: "Fix infinite recursion in markdown link renderer",
      },
      {
        type: "fixed",
        title: "Inline Formatting",
        description:
          "Preserve inline formatting inside Ditto memory/subject links",
      },
    ],
  },
]

const V0_30_2 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_30_2
