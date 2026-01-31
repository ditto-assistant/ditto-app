import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New in 0.20.1",
    features: [
      {
        type: "new",
        title: "Auto-Focus Message Input",
        description:
          "On desktop, your cursor now starts in the message box when you open the app — just like Google's search bar. Start typing immediately without clicking first.",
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

const V0_20_1 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_20_1
