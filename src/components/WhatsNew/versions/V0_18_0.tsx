import React from "react"
import { VersionSection, Section } from "./VersionTemplate"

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
        title: "Enhanced Camera Input",
        description:
          "Capture and attach images more easily with a dedicated camera button. The attachment icon has been redesigned to a paperclip for better clarity.",
      },
      {
        type: "new",
        title: "Markdown Table Support",
        description:
          "Messages now beautifully render markdown tables with professional styling, making data and structured information easier to read.",
      },
    ],
  },
  {
    title: "Major Improvements",
    features: [
      {
        type: "improved",
        title: "Firestore Migration to Backend",
        description:
          "Conversation storage has been migrated to a more robust backend infrastructure for improved reliability and performance.",
      },
      {
        type: "improved",
        title: "Streaming UI Enhancements",
        description:
          "Real-time message streaming is now smoother with improved visual feedback, including better loading indicators and typing animations.",
      },
      {
        type: "improved",
        title: "Model Preferences Interface",
        description:
          "The model selector has been completely redesigned with a Spotify-inspired interface, making it easier to browse and select AI models with detailed information and filters.",
      },
      {
        type: "improved",
        title: "Mobile Layout Optimizations",
        description:
          "Enhanced responsive design throughout the app ensures a better experience on phones and tablets, with improved touch interactions.",
      },
      {
        type: "improved",
        title: "Memory Dashboard Polish",
        description:
          "The memory network visualization now features theme-aware styling with beautiful neon colors and improved visual hierarchy.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Image Handling",
        description:
          "Fixed issues with image capture, ordering of pasted images, and prevented attachment corruption when adding multiple images.",
      },
      {
        type: "fixed",
        title: "Memory Operations",
        description:
          "Resolved issues with memory deletion, improved error messages for missing memories, and fixed memory network rendering bugs.",
      },
      {
        type: "fixed",
        title: "Tool Streaming",
        description:
          "Fixed bugs in tool response streaming and ensured tool calls display correctly with proper labels and loading states.",
      },
      {
        type: "fixed",
        title: "Auto-Scroll Behavior",
        description:
          "You can now interrupt auto-scroll during AI response generation, giving you better control over message navigation.",
      },
      {
        type: "fixed",
        title: "Update Notifications",
        description:
          "Eliminated layout shift bugs when update notifications appear, providing a smoother user experience.",
      },
      {
        type: "fixed",
        title: "Code Block Rendering",
        description:
          "Fixed rendering issues with markdown code blocks, list formatting, and tables to ensure content displays correctly.",
      },
    ],
  },
  {
    title: "Developer Experience",
    features: [
      {
        type: "improved",
        title: "Frontend Cleanup",
        description:
          "Extensive code refactoring and cleanup for better maintainability, including removal of deprecated constants and unused dependencies.",
      },
      {
        type: "improved",
        title: "Security Updates",
        description:
          "Updated dependencies and improved security posture throughout the application.",
      },
      {
        type: "improved",
        title: "Accessibility Improvements",
        description:
          "Enhanced accessibility features, improved type safety, and prevented potential memory leaks in component lifecycle.",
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
