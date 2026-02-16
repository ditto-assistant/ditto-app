import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Bookmark Your Favorite Conversations",
        description:
          "Save meaningful moments from your conversations with Ditto! Click the bookmark icon on any message pair to save it for later. Bookmarks are organized into customizable collections, making it easy to build your personal knowledge library.",
      },
      {
        type: "new",
        title: "Library: Your Personal Conversation Archive",
        description:
          "Access all your saved conversations from the new Library button in the top bar. Browse through collections, search across all your bookmarks, and sort by date. Click any bookmark to view the full conversation thread — your best exchanges with Ditto, always at your fingertips.",
      },
      {
        type: "new",
        title: "Smart Bookmark Collections",
        description:
          "Organize bookmarks into themed collections like 'Work Ideas,' 'Learning,' or 'Personal.' Create custom collections with unique names and icons. Ditto remembers your last-used collection, so saving the next great conversation is just one click away.",
      },
      {
        type: "new",
        title: "YouTube-Style Bookmark Experience",
        description:
          "Bookmarking is effortless — just click and you're done! A toast notification lets you quickly move bookmarks between collections or jump straight to your Library. No interruptions, no extra steps, just seamless saving.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Beautiful Library Interface",
        description:
          "The Library modal features a clean, modern design with smooth gradients, proper spacing, and tasteful styling. On mobile, collections appear in a dropdown for easy access. On desktop, they live in a fixed sidebar for quick navigation.",
      },
      {
        type: "improved",
        title: "Search and Filter Your Bookmarks",
        description:
          "Find exactly what you're looking for with the built-in search bar. Filter bookmarks by text content and sort by newest or oldest. Your saved conversations are always organized just the way you want them.",
      },
      {
        type: "improved",
        title: "Long Messages Display Better",
        description:
          "Bookmark previews now truncate long messages with ellipsis (just like the Memory Network CardView), so you can scan through your library without walls of text. Click any bookmark to see the full conversation.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Bookmark Deletion Now Returns Proper Status",
        description:
          "Fixed an issue where deleting bookmarks returned a 204 No Content status, causing client-side errors. Deletion now works smoothly with proper validation.",
      },
      {
        type: "fixed",
        title: "Collection Validation Before Bookmarking",
        description:
          "The app now verifies collections exist before saving bookmarks, preventing errors when previously used collections have been deleted.",
      },
      {
        type: "fixed",
        title: "Mobile-Friendly Library Experience",
        description:
          "The Library modal is now fully responsive with optimized layouts for both mobile and desktop. Collection navigation adapts intelligently to your screen size.",
      },
    ],
  },
]

const V0_23_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_23_0
