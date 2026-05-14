import { renderTabletAgentSurface } from "./ProductSurfaceSnapshot"

export interface TabletAgentSnapshotData {
  userName: string
}

export function renderTabletAgentSnapshot(
  data: TabletAgentSnapshotData
): string {
  return renderTabletAgentSurface(data.userName)
}
