import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Bug Fixes & Polish",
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
        type: "fixed",
        title: "More Reliable Undo and Redo",
        description:
          "Undo and redo now keep working while you edit, save, and rename documents.",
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
