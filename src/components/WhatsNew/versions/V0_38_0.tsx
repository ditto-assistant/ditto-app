import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Canvas Mode",
    features: [
      {
        type: "new",
        title: "HTML Canvas Artifacts",
        description:
          "Ask Ditto to build an interactive app, tool, chart, or graphic and get a live HTML artifact you can preview, edit, and share instantly.",
      },
      {
        type: "new",
        title: "PDF Generation",
        description:
          "Generate polished PDF documents — reports, summaries, guides — directly in chat. View them inline or share with a link.",
      },
      {
        type: "new",
        title: "Shareable Artifacts",
        description:
          "Share any HTML or PDF artifact with a public link. HTML documents render live in the browser; PDFs open in an embedded viewer.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Scroll Stability",
        description:
          "Chat scroll position is now preserved when toggling the sidebar, switching between Files and Agent Tasks tabs, and selecting individual tasks.",
      },
      {
        type: "improved",
        title: "Artifact File Browser",
        description:
          "HTML and PDF files now appear with proper icons and metadata in the file browser alongside your other documents.",
      },
    ],
  },
  {
    title: "Previous Highlights",
    features: [
      {
        type: "new",
        title: "Coding Agent",
        description:
          "Ask Ditto to build full-stack web apps. A cloud-based coding agent writes the code, deploys it live, and hands you a working URL.",
      },
      {
        type: "improved",
        title: "Conversational File Editor",
        description:
          "Chat with Ditto about any file and get structured edits with Apply/Discard review, real-time tool indicators, and response notifications.",
      },
    ],
  },
]

const V0_38_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_38_0
