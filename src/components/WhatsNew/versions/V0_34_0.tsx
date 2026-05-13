import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Public File Sharing",
        description:
          "Publish Markdown files and images from the file browser, then copy a public link you can send anywhere.",
      },
      {
        type: "new",
        title: "Ditto Handles",
        description:
          "Claim a Ditto handle the first time you share, or update it later from Account settings.",
      },
    ],
  },
]

const V0_34_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_34_0
