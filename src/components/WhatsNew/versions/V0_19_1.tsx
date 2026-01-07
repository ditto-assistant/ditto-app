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
        title: "Gemini 3 Flash",
        description:
          "Try Google's latest Gemini 3 Flash model for faster, more efficient conversations.",
      },
    ],
  },
  {
    title: "Bug Fixes",
    features: [
      {
        type: "fixed",
        title: "Copy Buttons Restored for Code",
        description:
          "Copy buttons are now visible on all code blocks and inline code snippets! Easily copy code with a single click - no more manual selection needed.",
      },
      {
        type: "fixed",
        title: "Multiple Account Switching",
        description:
          "Fixed an issue where switching between HeyDitto accounts would show the previous account's subscription data.",
      },
      {
        type: "fixed",
        title: "New Account Creation",
        description:
          "Resolved a race condition that could prevent terms of service acceptance when creating new accounts.",
      },
      {
        type: "fixed",
        title: "Stale Conversation Counts",
        description:
          "Fixed messages appearing lost after refresh due to optimistic update failures. Conversations now always stay in sync.",
      },
      {
        type: "fixed",
        title: "Mobile Subject Editing",
        description:
          "Edit buttons in the memory dashboard are now visible on mobile devices and touch screens.",
      },
    ],
  },
]

const V0_19_1 = () => (
  <div>
    {sections.map((section, index) => (
      <VersionSection key={index} {...section} />
    ))}
  </div>
)

export default V0_19_1
