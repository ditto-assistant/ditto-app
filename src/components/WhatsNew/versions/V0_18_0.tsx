import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Read Aloud Player",
        description:
          "HeyDitto can now read messages aloud! Look for the speaker icon on messages to hear responses in natural-sounding speech. Perfect for when you're on the go or prefer audio content.",
      },
      {
        type: "new",
        title: "Memory Links",
        description:
          "Memories now show direct links to related memories, making it easier to explore connections between your conversations and stored information.",
      },
      {
        type: "new",
        title: "Seed Memories Display",
        description:
          "See which memories were used to inform each response! Messages now display preview cards of the seed memories retrieved, complete with timestamps and quick previews.",
      },
      {
        type: "new",
        title: "Multi-Media Attachments",
        description:
          "Attach multiple images, audio files, and PDFs to your messages! The attachment system now supports various file types, with a dedicated camera button for quick image capture and a redesigned paperclip icon for clarity.",
      },
      {
        type: "new",
        title: "Research Tools",
        description:
          "HeyDitto can now search your memories, browse the web, and read links you share to provide more informed and accurate responses. Get answers backed by your conversation history and real-time information.",
      },
      {
        type: "new",
        title: "Reasoning Transparency",
        description:
          "See how HeyDitto thinks! When using advanced reasoning models, you can now view the AI's reasoning process in real-time. Look for the 'Thinking...' section with a brain icon to peek into the thought process behind each response.",
      },
    ],
  },
]

const V0_18_0 = () => (
  <div>
    {sections.map((section, index) => (
      <VersionSection key={index} {...section} />
    ))}
  </div>
)

export default V0_18_0
