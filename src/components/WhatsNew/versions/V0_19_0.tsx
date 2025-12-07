import React from "react"
import { VersionSection, Section } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Widescreen Memory Network Sidebar",
        description:
          "On wide screens (1280px+), HeyDitto now features a dedicated sidebar showing your memory network! Explore connections between your memories with an interactive graph that updates in real-time as you chat.",
      },
      {
        type: "new",
        title: "Fullscreen Memory Dashboard",
        description:
          "The memory dashboard now takes full advantage of your screen space with a completely redesigned fullscreen layout. Navigate your knowledge graph with improved clarity and better visual organization.",
      },
      {
        type: "new",
        title: "Resizable Memory Graph",
        description:
          "Take control of your memory visualization! The memory network graph now features resizable panels, allowing you to adjust the view to focus on what matters most to you.",
      },
      {
        type: "new",
        title: "Auto-Fit Memory Network",
        description:
          "Memory networks now automatically adjust their layout to fit perfectly in your view. No more manually zooming and panning - your memories organize themselves beautifully on screen.",
      },
    ],
  },
  {
    title: "Major Improvements",
    features: [
      {
        type: "improved",
        title: "Enhanced Subject Management",
        description:
          "Managing memory subjects is now more intuitive with improved editing capabilities. Cancel edits without losing your place, and enjoy better subject selection controls.",
      },
      {
        type: "improved",
        title: "Cleaner Memory Dashboard UI",
        description:
          "The memory dashboard has been completely refreshed with better spacing, improved typography, and a more professional appearance that scales beautifully across different screen sizes.",
      },
      {
        type: "improved",
        title: "Optimized Header Layout",
        description:
          "The header now aligns perfectly in widescreen mode with improved spacing and better visual hierarchy, creating a more polished and professional appearance.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Memory Graph Performance",
        description:
          "Fixed duplicate useEffect calls in the memory network graph that could cause unnecessary re-renders and improved overall performance.",
      },
      {
        type: "fixed",
        title: "Subject Editing Consistency",
        description:
          "Resolved an issue where canceling subject edits could leave the interface in an inconsistent state, ensuring smooth editing workflows.",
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
