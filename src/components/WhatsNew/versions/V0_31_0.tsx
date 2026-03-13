import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Hippocampus Merge — Share Memories with Friends",
        description:
          "Add friends and share memory access! When a friend approves your request, their Ditto can search your memories (read-only) — and yours can search theirs. It's like merging hippocampuses.",
      },
      {
        type: "new",
        title: "Friend Threads",
        description:
          "Create dedicated threads for each friend. In a friend thread, Ditto automatically has access to your friend's memories alongside your own. Look for the teal badge on friend threads.",
      },
      {
        type: "new",
        title: "Thread or Global Sharing",
        description:
          "Memory sharing defaults to thread-only for privacy. Toggle to Global mode and your friend's memories become available in every thread — including your main chat.",
      },
      {
        type: "new",
        title: "Welcome Home Screen",
        description:
          "Ditto now greets you by name when you open the app! See your memory count, recent agents, and top subjects at a glance. Click an agent to jump right back in, or tap a subject to explore what Ditto knows.",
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
          "The menu sidebar has been completely decluttered. Find agents faster with the new search filter, and access Memories, Artifacts, Apps, and Personality from a clean Quick Access grid.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Friends Tab in Settings",
        description:
          "A new Friends tab in Settings lets you add friends by username or email, approve or decline incoming requests, manage memory sharing permissions, and toggle sharing scope — all in one place.",
      },
      {
        type: "improved",
        title: "Quick Friends Access",
        description:
          "A new teal Friends button in the menu gives you one-tap access to friend management. Incoming requests show up right away.",
      },
      {
        type: "improved",
        title: "Friend Thread Creation",
        description:
          "The New Thread modal now includes a Friend Thread toggle. Select a friend with shared memories and start a dedicated conversation with access to both memory networks.",
      },
      {
        type: "improved",
        title: "Top Bar Navigation",
        description:
          "New agent (+) and search buttons in the top bar for quick access. The HeyDitto logo shows when you're on the home screen, and a back arrow takes you home from anywhere.",
      },
      {
        type: "improved",
        title: "Colorful Dashboard",
        description:
          "The home screen features color-coded sections — cyan for memories, emerald for agents, violet for subjects, and amber for quick-start prompts. Works beautifully in both light and dark mode.",
      },
      {
        type: "improved",
        title: "Clickable Stats",
        description:
          "Tap your memory count to open the dashboard, agent count to open the sidebar, or subject count to browse all your subjects.",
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
        title: "Agents",
        description:
          "Organize your conversations into separate agents! Create named agents to keep different topics neatly separated.",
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
