import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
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
        title: "Smarter Attachment Detection",
        description:
          "Ditto is better at recognizing images, PDFs, and audio files even when your phone or browser sends a generic file type.",
      },
      {
        type: "fixed",
        title: "More Consistent Memory Ordering",
        description:
          "Memory lists now follow the intended order more reliably, which makes browsing recent context less confusing.",
      },
    ],
  },
  {
    title: "Highlights from 0.31",
    features: [
      {
        type: "new",
        title: "Welcome Home Screen",
        description:
          "Ditto greets you with recent threads, top subjects, and quick shortcuts so you can jump back into the right conversation faster.",
      },
      {
        type: "new",
        title: "Quick Search",
        description:
          "Search across memories and subjects in real time from the top bar, with instant results as you type.",
      },
      {
        type: "improved",
        title: "Cleaner Navigation",
        description:
          "The sidebar and top bar were simplified to make search, threads, memories, and apps quicker to reach on both desktop and mobile.",
      },
    ],
  },
  {
    title: "Highlights from 0.30",
    features: [
      {
        type: "improved",
        title: "Faster, Cheaper Live Mode",
        description:
          "Live voice mode now uses client-side voice activity detection, so silence wastes fewer realtime tokens and conversations feel more responsive.",
      },
      {
        type: "improved",
        title: "Smarter Threads",
        description:
          "Threads sort by latest activity and can show cached content right away, so active chats are easier to find and reopen.",
      },
      {
        type: "improved",
        title: "Better Model Picker",
        description:
          "Browsing models is easier with family-based grouping, clearer provider branding, and friendlier mobile touch targets.",
      },
    ],
  },
]

const V0_31_2 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_31_2
