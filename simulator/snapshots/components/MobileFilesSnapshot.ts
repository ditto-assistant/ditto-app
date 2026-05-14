import {
  escapeHtml,
  files,
  renderFilesList,
  renderMobileShell,
} from "./ProductSurfaceSnapshot"

export interface MobileFilesSnapshotData {
  userName: string
}

export function renderMobileFilesSnapshot(
  data: MobileFilesSnapshotData
): string {
  return renderMobileShell(
    `
      <section style="overflow:hidden; display:grid; grid-template-rows:auto auto 1fr;">
        <header style="padding:18px 16px 10px;">
          <h2 style="font-family:Georgia,'Times New Roman',serif; font-size:24px; line-height:1.05; margin:0;">Files</h2>
          <p style="margin:5px 0 0; color:var(--muted-foreground); font-size:12px;">For ${escapeHtml(data.userName)}'s agents</p>
        </header>
        <div style="padding:0 16px 12px;">
          <div class="snapshot-files-search" style="width:100%;">Search files...</div>
          <div class="snapshot-filter-row" style="border:0; padding:10px 0 0;"><span class="is-active">All</span><span>Docs</span><span>Images</span></div>
        </div>
        <div style="overflow:hidden;">${renderFilesList()}</div>
      </section>
      <style>
        .snapshot-mobile-shell .snapshot-file-row { min-height:72px; padding:8px 16px; }
        .snapshot-mobile-shell .snapshot-file-row:nth-of-type(n+${files.length}) { display:none; }
      </style>`,
    "files"
  )
}
