/** Explicit build opt-in for the document-first Studio integration review. */
export const studioPreviewEnabled =
  import.meta.env.VITE_STUDIO_INTERNAL_PREVIEW === "true"
