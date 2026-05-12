import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "improved",
        title: "Cleaner Markdown Files",
        description:
          "Markdown files now open into a calmer writing view with the extra metadata tucked away, so the document is the focus.",
      },
      {
        type: "improved",
        title: "Document-Style Editing",
        description:
          "Headings, lists, quotes, and code blocks now feel more like a document editor while still saving back to Markdown.",
      },
      {
        type: "fixed",
        title: "Safer File Saves",
        description:
          "Renaming a file while editing its contents now saves together, reducing the chance of partial updates.",
      },
      {
        type: "fixed",
        title: "Full Documents Load",
        description:
          "Long Markdown files can now load completely in Files instead of stopping at the first chunk.",
      },
    ],
  },
  {
    title: "Highlights from 0.33",
    features: [
      {
        type: "new",
        title: "Memories Browser",
        description:
          "Use Memories in the sidebar to browse subjects, filter the list, and jump into details when you need more context.",
      },
      {
        type: "new",
        title: "Dedicated File Browser",
        description:
          "Files have their own workspace for browsing documents, attachments, images, and bookmarks across agents.",
      },
      {
        type: "improved",
        title: "Easier Desktop Navigation",
        description:
          "The desktop layout keeps chat, files, dashboard, and settings within reach with a clearer sidebar and calmer spacing.",
      },
    ],
  },
]

const V0_33_2 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_33_2
