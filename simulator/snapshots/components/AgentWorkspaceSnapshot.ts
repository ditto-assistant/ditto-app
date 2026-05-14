import { renderDesktopShell, renderHomeSurface } from "./ProductSurfaceSnapshot"

export interface AgentWorkspaceSnapshotData {
  userName: string
}

export function renderAgentWorkspaceSnapshot(
  data: AgentWorkspaceSnapshotData
): string {
  return renderDesktopShell({
    activeNav: "chat",
    main: renderHomeSurface(data.userName),
  })
}
