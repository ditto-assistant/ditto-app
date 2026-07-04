import { createSignal } from "solid-js"

export type FilesSurfaceSelection = {
  title: string
  kind: string
  artifactId?: string | null
  agentId?: string | null
}

const [filesSurfaceSelection, setFilesSurfaceSelection] =
  createSignal<FilesSurfaceSelection>({ title: "", kind: "" })
const [filesSurfaceWorkspaceId, setFilesSurfaceWorkspaceId] = createSignal<
  string | null
>(null)

const filesSurfaceSelectionTitle = () => filesSurfaceSelection().title
const setFilesSurfaceSelectionTitle = (title: string) =>
  setFilesSurfaceSelection({ title, kind: "", artifactId: null, agentId: null })

export {
  filesSurfaceSelection,
  filesSurfaceSelectionTitle,
  filesSurfaceWorkspaceId,
  setFilesSurfaceSelection,
  setFilesSurfaceSelectionTitle,
  setFilesSurfaceWorkspaceId,
}
