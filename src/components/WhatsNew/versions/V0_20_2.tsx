import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New in 0.20.2",
    features: [
      {
        type: "new",
        title: "Widescreen Sidebars",
        description:
          "On larger screens, quick Settings and Personality panels now live in dedicated sidebars. Access your preferences on the left and your personality insights on the right — all without leaving your conversation.",
      },
      {
        type: "improved",
        title: "Better Settings Modal",
        description:
          "The Settings modal is now fullscreen on mobile for easier navigation, and larger with a fixed position on desktop. More room to configure Ditto exactly how you like.",
      },
      {
        type: "improved",
        title: "Personality Sidebar with Stats",
        description:
          "The new Personality sidebar shows your assessment results with beautiful icons and detailed trait statistics at a glance.",
      },
    ],
  },
  {
    title: "Highlights from 0.20",
    features: [
      {
        type: "new",
        title: "Smart Subject Search",
        description:
          "Ditto searches through your conversation topics to find what you've talked about before, pulling up the most relevant memories.",
      },
      {
        type: "new",
        title: "Smooth Streaming & Stop Button",
        description:
          "Conversations scroll beautifully while Ditto responds, and you can tap the stop button to halt a response anytime.",
      },
      {
        type: "new",
        title: "Instant Messages & Parallel Uploads",
        description:
          "Your messages appear immediately, and multiple files upload at the same time for a much faster experience.",
      },
      {
        type: "new",
        title: "Personality Assessment",
        description:
          "Discover your personality type with an interactive assessment and beautifully designed results card.",
      },
      {
        type: "improved",
        title: "Faster App & Better iOS",
        description:
          "Significantly faster startup with smart lazy loading, plus major improvements to keyboard handling and scrolling on iOS.",
      },
    ],
  },
]

const V0_20_2 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_20_2
