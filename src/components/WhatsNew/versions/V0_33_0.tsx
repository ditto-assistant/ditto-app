import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Dedicated File Browser",
        description:
          "Files now have their own full workspace, so you can browse documents, attachments, images, and bookmarks across your agents without opening a chat sidebar first.",
      },
      {
        type: "new",
        title: "Live Mode Summaries in Threads",
        description:
          "After a live voice session, Ditto can show the session summary directly in your chat thread so the important context stays with the conversation.",
      },
      {
        type: "new",
        title: "Easy New Chat",
        description:
          "Starting fresh is now a first-class action in the sidebar. Click New Chat whenever you want a clean place to ask Ditto something new.",
      },
    ],
  },
  {
    title: "Major Improvements",
    features: [
      {
        type: "improved",
        title: "Simplified UI",
        description:
          "The desktop interface has been cleaned up with a persistent left sidebar, fewer duplicate buttons, and clearer navigation between chat, files, dashboard, and settings.",
      },
      {
        type: "improved",
        title: "Improved Settings Page",
        description:
          "Settings now use the full page with a dedicated left-side settings menu, making account, personalization, billing, apps, models, memory, MCP, and developer options easier to scan.",
      },
      {
        type: "improved",
        title: "Model Name Under the Chat Box",
        description:
          "You can now see which model you are using directly under the message box, so it is always clear what Ditto will use before you send.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Better Desktop Spacing",
        description:
          "Chat and navigation surfaces now use more comfortable widths and spacing on large screens, reducing the stretched-out feeling on wide monitors.",
      },
    ],
  },
]

const V0_33_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_33_0
