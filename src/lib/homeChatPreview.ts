/** Explicit opt-in for the draft preview; retained while navigating this visit. */
export const homeChatPreviewEnabled =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("homeChat") === "1"
