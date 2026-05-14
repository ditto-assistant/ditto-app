import {
  renderDesktopShell,
  renderFilesSurface,
} from "./ProductSurfaceSnapshot"

export interface FilesSnapshotData {
  userName: string
}

export function renderFilesSnapshot(_data: FilesSnapshotData): string {
  return renderDesktopShell({
    activeNav: "files",
    workspaces: true,
    main: renderFilesSurface(),
  })
}
