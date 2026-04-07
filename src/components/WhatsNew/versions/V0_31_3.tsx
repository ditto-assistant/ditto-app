import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Keyboard Shortcuts",
        description:
          "Ditto now has built-in shortcuts for search, settings, new threads, and fullscreen compose. Open Menu → Shortcuts any time to see the full list.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Android Screenshot Uploads",
        description:
          "Screenshots shared from Android now attach reliably instead of being rejected or uploaded with the wrong file type.",
      },
      {
        type: "fixed",
        title: "Smoother Compose Shortcuts",
        description:
          "Shortcut actions now work more consistently while you're typing. You can open a new thread, jump into fullscreen compose, and land back in the main input when you close it.",
      },
    ],
  },
  {
    title: "Highlights from 0.31",
    features: [
      {
        type: "improved",
        title: "Faster, Cheaper Live Mode",
        description:
          "Live voice mode now wastes fewer realtime tokens during silence, so conversations feel snappier and cost less to run.",
      },
      {
        type: "new",
        title: "Home Screen and Quick Search",
        description:
          "Ditto now opens with a cleaner home screen, recent threads, top subjects, and fast search so it's easier to jump back into the right conversation.",
      },
      {
        type: "improved",
        title: "Smarter Search and Navigation",
        description:
          "Memory search, graph navigation, and the sidebar were all cleaned up across 0.31 to make threads, subjects, and settings easier to find.",
      },
    ],
  },
]

const V0_31_3 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_31_3
