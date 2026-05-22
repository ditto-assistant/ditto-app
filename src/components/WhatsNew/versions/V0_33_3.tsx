import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "File Editor Updates",
    features: [
      {
        type: "improved",
        title: "One-Step Document Creation",
        description:
          "Start a new file by typing its path, then land directly in the editor.",
      },
      {
        type: "improved",
        title: "Smoother Writing Flow",
        description:
          "Markdown shortcuts, autosave, and file renaming now stay out of your way.",
      },
      {
        type: "new",
        title: "Undo and Redo for Documents",
        description:
          "Undo and redo are now available while you write, save, and rename documents.",
      },
    ],
  },
]

const V0_33_3 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_33_3
