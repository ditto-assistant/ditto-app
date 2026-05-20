import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Conversational File Editor",
    features: [
      {
        type: "new",
        title: "Edit with Ditto Chat",
        description:
          "Send messages to Ditto about any file and get structured edits with an Apply/Discard review flow.",
      },
      {
        type: "new",
        title: "Real-time Tool Indicators",
        description:
          "See what Ditto is doing while editing your file - searching the web, recalling memories, and more - with the same working cards as the main chat.",
      },
      {
        type: "new",
        title: "Response Notifications",
        description:
          "When Ditto finishes editing, a floating card previews the response with Show More to open the full chat history.",
      },
    ],
  },
  {
    title: "Widescreen File Viewer",
    features: [
      {
        type: "new",
        title: "Fullscreen Toggle",
        description:
          "Expand the file editor to fill the screen from the Files sidebar header. The left navigation stays visible for easy switching.",
      },
      {
        type: "new",
        title: "Browser Pane Collapse",
        description:
          "Hide the file list from the viewer header for a distraction-free editing experience, with a smooth slide animation.",
      },
      {
        type: "improved",
        title: "Files Stay in Sidebar",
        description:
          "Clicking a file in the sidebar opens it in-place instead of navigating away from your chat.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Violet Edit Bubbles",
        description:
          "File edit requests and responses appear as distinct violet-colored cards in the main chat feed.",
      },
      {
        type: "improved",
        title: "Cleaner UI",
        description:
          "Solid backgrounds on all floating panels, no redundant success toasts, and quieter apply/discard confirmations.",
      },
    ],
  },
]

const V0_35_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_35_0
