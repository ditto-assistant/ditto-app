/**
 * DITTO-3034 benchmark stubs. The bench page mounts the real
 * MarkdownRenderer without the app's providers, so the hooks it calls for
 * opening artifacts, memories and subjects resolve to these no-ops
 * (vite.config.bench.ts aliases them). Rendering is untouched.
 */
export const useArtifactViewer = () => ({ viewArtifact: () => undefined })
export const useMemoryViewer = () => ({ viewMemory: async () => undefined })
export const useSubjectViewer = () => ({
  viewSubjectById: async () => undefined,
})
export const useMemoryShare = () => ({
  isSuccess: true,
  isError: false,
  isRefetchError: false,
  data: { shareId: "Ab3xYz9K2m", title: "Garden plan" },
})
export const useArtifactMention = () => ({ title: () => "photo.png" })
export const ArtifactMentionPreview = (props: { id: string }) => (
  <span data-bench-file-preview={props.id} />
)
