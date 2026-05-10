import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Chat Stays Put When You Open Files",
        description:
          "On desktop, after you send a message, opening Files from the top bar no longer shifts the conversation or opens an extra step first. You can jump straight to your files while the chat stays where you expect it.",
      },
    ],
  },
  {
    title: "Highlights from 0.33",
    features: [
      {
        type: "new",
        title: "Dedicated File Browser",
        description:
          "Files have their own workspace so you can browse documents, attachments, images, and bookmarks across your agents without sidetracking your chat.",
      },
      {
        type: "new",
        title: "Live Mode Summaries in Threads",
        description:
          "After a live voice session, summaries can appear right in your thread so important context stays with the conversation.",
      },
      {
        type: "improved",
        title: "Easier Desktop Navigation",
        description:
          "The desktop layout keeps chat, files, dashboard, and settings within reach with a clearer sidebar and calmer spacing on wide screens.",
      },
    ],
  },
]

const V0_33_1 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_33_1
