import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "improved",
        title: "Simplified File Editor",
        description:
          "Markdown files now open into a cleaner Notion-style editor, with headings, lists, quotes, and code blocks shown directly in the writing view.",
      },
      {
        type: "improved",
        title: "Autosave for File Renames",
        description:
          "Renaming a file while editing its contents now autosaves together, so file titles and document changes stay in sync.",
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
