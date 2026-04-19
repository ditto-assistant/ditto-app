import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Welcome Home Screen",
        description:
          "Ditto now greets you by name when you open the app! See your memory count, recent threads, and top subjects at a glance. Click a thread to jump right back in, or tap a subject to explore what Ditto knows.",
      },
      {
        type: "new",
        title: "Quick Search",
        description:
          "Tap the search icon in the top bar to instantly search across all your memories and subjects. Results show up as you type, with quick links to view subject graphs or memory details.",
      },
      {
        type: "new",
        title: "Redesigned Sidebar",
        description:
          "The menu sidebar has been completely decluttered. Find threads faster with the new search filter, and access Memories, Artifacts, Apps, and Personality from a clean Quick Access grid.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Top Bar Navigation",
        description:
          "New thread (+) and search buttons in the top bar for quick access. The HeyDitto logo shows when you're on the home screen, and a back arrow takes you home from anywhere.",
      },
      {
        type: "improved",
        title: "Colorful Dashboard",
        description:
          "The home screen features color-coded sections — cyan for memories, emerald for threads, violet for subjects, and amber for quick-start prompts. Works beautifully in both light and dark mode.",
      },
      {
        type: "improved",
        title: "Clickable Stats",
        description:
          "Tap your memory count to open the dashboard, thread count to open the sidebar, or subject count to browse all your subjects.",
      },
      {
        type: "improved",
        title: "Subject Profile Navigation",
        description:
          "Removed the duplicate back button when viewing a subject profile in the memories modal for a cleaner experience.",
      },
    ],
  },
  {
    title: "Highlights from 0.30",
    features: [
      {
        type: "new",
        title: "Live Voice Mode",
        description:
          "Talk to Ditto in real time with an open-ended voice conversation. Ditto listens, responds naturally, and can use all your tools — hands-free.",
      },
      {
        type: "new",
        title: "Google Workspace in Voice",
        description:
          "Your connected Google apps (Gmail, Calendar, Docs, Sheets) now work in live voice mode too.",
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
          "Organize your conversations into separate threads! Create named threads to keep different topics neatly separated.",
      },
    ],
  },
]

const V0_31_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_31_0
