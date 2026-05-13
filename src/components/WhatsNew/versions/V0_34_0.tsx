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
  {
    title: "Major Improvements",
    features: [
      {
        type: "improved",
        title: "Stable Share Links",
        description:
          "Shared file links keep working when you rename a file or move it into another folder.",
      },
      {
        type: "improved",
        title: "Sharing Controls in Files",
        description:
          "Turn public sharing on or off from the globe button, then use the link button when you need to copy the live share URL.",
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
