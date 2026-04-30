import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Artifacts Workspace",
        description:
          "Ditto now has a dedicated workspace for generated documents, images, attachments, and saved bookmarks. Search across everything from one place and filter down when you need a narrower view.",
      },
      {
        type: "new",
        title: "Presented Documents",
        description:
          "When Ditto creates or updates a document, it can now open that artifact automatically so you can review it without digging through the conversation.",
      },
      {
        type: "new",
        title: "Markdown Artifact Editing",
        description:
          "Markdown artifacts now open in a focused editor with preview support. On desktop, the editor lives in the right panel next to your chat.",
      },
    ],
  },
  {
    title: "Major Improvements",
    features: [
      {
        type: "improved",
        title: "Bookmarks Stay in Your Library",
        description:
          "Bookmarks are now part of the Artifacts workspace instead of living behind a separate tab. Your saved exchanges are still there, now alongside generated files.",
      },
      {
        type: "improved",
        title: "Links That Open the Right Thing",
        description:
          "Ditto links in messages can now open artifacts, memories, and subjects directly. Tap a linked document or memory and Ditto takes you to the right view.",
      },
      {
        type: "improved",
        title: "Cleaner Desktop Workflow",
        description:
          "Artifacts now take over the right dashboard on wide screens, making it easier to read, edit, and compare documents while the chat remains visible.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Mobile Artifact Layout",
        description:
          "The artifact view has been cleaned up on smaller screens so preview and edit controls no longer overlap.",
      },
      {
        type: "fixed",
        title: "Markdown Readability",
        description:
          "Markdown previews now have clearer headings and better spacing, so generated documents read more like documents.",
      },
      {
        type: "fixed",
        title: "More Reliable Demos",
        description:
          "The simulator now covers artifacts, bookmarks, presented documents, and Ditto links more completely, making visual testing much closer to the real app.",
      },
    ],
  },
]

const V0_32_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_32_0
