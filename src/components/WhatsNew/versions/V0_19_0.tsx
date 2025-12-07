import React from "react"
import { VersionSection, Section } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Sidebar Memory Network",
        description:
          "Wide screens now show your memory network in a dedicated sidebar. Explore connections between your memories alongside conversations.",
      },
      {
        type: "new", 
        title: "Fullscreen Memory Dashboard",
        description:
          "Memory dashboard now uses your full screen for clearer navigation and better visual organization.",
      },
      {
        type: "new",
        title: "Resizable Memory Views",
        description:
          "Drag to resize memory panels and focus on what matters most.",
      },
      {
        type: "new",
        title: "Auto-Fit Layout",
        description:
          "Memory networks automatically organize to fit your screen perfectly.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Better Subject Management", 
        description:
          "Cleaner editing experience with improved cancel and selection controls.",
      },
      {
        type: "improved",
        title: "Refreshed Dashboard Design",
        description:
          "Professional new look with better spacing and typography.",
      },
      {
        type: "improved",
        title: "Cleaner Headers",
        description:
          "Better alignment and spacing for a more polished appearance.",
      },
    ],
  },
  {
    title: "Bug Fixes",
    features: [
      {
        type: "fixed",
        title: "Faster Memory Graph",
        description:
          "Improved performance and smoother interactions.",
      },
      {
        type: "fixed",
        title: "Consistent Subject Editing",
        description:
          "Fixed editing workflow to prevent interface glitches.",
      },
    ],
  },
]

const V0_19_0 = () => (
  <div>
    {sections.map((section, index) => (
      <VersionSection key={index} {...section} />
    ))}
  </div>
)

export default V0_19_0
