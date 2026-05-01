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
          "Ditto now has a dedicated workspace for generated documents, images, and attachments. Search across your artifacts from one place and open them without digging through the conversation.",
      },
      {
        type: "new",
        title: "Markdown File Attachments",
        description:
          "Drop in a Markdown file or paste a long note and Ditto can treat it like an editable document instead of plain chat text.",
      },
      {
        type: "new",
        title: "Markdown Artifact Editing",
        description:
          "Markdown artifacts now open in a focused editor with preview support. On desktop, the editor lives in the right panel next to your chat.",
      },
      {
        type: "new",
        title: "Cleaner Desktop Workflow",
        description:
          "Artifacts now take over the right dashboard on wide screens, making it easier to read, edit, and compare documents while the chat remains visible.",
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
