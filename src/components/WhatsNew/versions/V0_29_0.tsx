import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Google Workspace App Store",
        description:
          "Connect your Google account and unlock 22 powerful tools across Gmail, Calendar, Docs, Sheets, and Drive. Ask Ditto to search your emails, create calendar events, draft documents, and more — all from the chat.",
      },
      {
        type: "new",
        title: "One-Click Google Connect",
        description:
          "Link your Google account in seconds with a secure popup sign-in. Manage multiple Google accounts and choose which services to enable from the new Apps tab in Settings.",
      },
      {
        type: "new",
        title: "Per-Service Toggles",
        description:
          "Enable only the Google services you need. Toggle Gmail, Calendar, Docs, Sheets, and Drive individually — Ditto only requests permissions for what you turn on.",
      },
    ],
  },
  {
    title: "Major Improvements",
    features: [
      {
        type: "improved",
        title: "Apps Tab in Settings",
        description:
          "A brand-new Apps tab in Settings shows all available integrations with official Google product icons, tool counts, and one-tap toggles. Free users see the apps with an upgrade prompt.",
      },
      {
        type: "improved",
        title: "Connected Apps in Sidebar",
        description:
          "Quickly see which Google services are active from the sidebar. A new Connected Apps section shows your enabled integrations at a glance with a link to manage them.",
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
]

const V0_29_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_29_0
