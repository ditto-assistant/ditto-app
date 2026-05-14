import { createSignal } from "solid-js"

export type FilesSurfaceSelection = {
  title: string
  kind: string
}

const [filesSurfaceSelection, setFilesSurfaceSelection] =
  createSignal<FilesSurfaceSelection>({ title: "", kind: "" })

const filesSurfaceSelectionTitle = () => filesSurfaceSelection().title
const setFilesSurfaceSelectionTitle = (title: string) =>
  setFilesSurfaceSelection({ title, kind: "" })

export {
  filesSurfaceSelection,
  filesSurfaceSelectionTitle,
  setFilesSurfaceSelection,
  setFilesSurfaceSelectionTitle,
}
