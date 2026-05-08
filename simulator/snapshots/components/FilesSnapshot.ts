interface FileItem {
  name: string
  kind: string
  detail: string
  accent: string
}

export interface FilesSnapshotData {
  userName: string
}

const files: FileItem[] = [
  {
    name: "security-questionnaire.pdf",
    kind: "PDF",
    detail: "Used by Research agent 4 minutes ago",
    accent: "#d85c4a",
  },
  {
    name: "launch-plan.md",
    kind: "Markdown",
    detail: "Edited from chat and saved to Files",
    accent: "#2d7dd2",
  },
  {
    name: "customer-calls.csv",
    kind: "Sheet",
    detail: "Summarized into enterprise pilot tasks",
    accent: "#5c8d62",
  },
  {
    name: "on-prem-architecture.png",
    kind: "Image",
    detail: "Attached to deployment planning thread",
    accent: "#d89a2b",
  },
]

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

export function renderFilesSnapshot(data: FilesSnapshotData): string {
  const fileRows = files
    .map(
      (file) => `
        <div style="display:grid; grid-template-columns:auto minmax(0,1fr); align-items:center; gap:10px; padding:11px 0; border-bottom:1px solid var(--snapshot-border);">
          <div style="width:34px; height:40px; border-radius:9px; background:color-mix(in oklch, ${file.accent} 18%, var(--snapshot-card)); border:1px solid color-mix(in oklch, ${file.accent} 34%, transparent); color:${file.accent}; display:flex; align-items:center; justify-content:center; font-size:9px; font-weight:800;">${escapeHtml(file.kind)}</div>
          <div style="min-width:0;">
            <div style="font-size:12px; font-weight:750; color:var(--snapshot-fg); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(file.name)}</div>
            <div style="font-size:11px; color:var(--snapshot-muted); margin-top:3px;">${escapeHtml(file.detail)}</div>
          </div>
        </div>`
    )
    .join("")

  return `
    <div style="min-height:500px; background:var(--snapshot-bg); color:var(--snapshot-fg); font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; display:flex; flex-direction:column; border-radius:12px; overflow:hidden;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding:14px 18px; border-bottom:1px solid var(--snapshot-border); background:var(--snapshot-panel);">
        <div>
          <div style="font-size:14px; font-weight:800;">Files</div>
          <div style="font-size:11px; color:var(--snapshot-muted);">Source material your agents can cite and reuse</div>
        </div>
        <button style="border:1px solid var(--snapshot-border); background:var(--snapshot-accent); color:#fff; border-radius:8px; padding:8px 12px; font-size:12px; font-weight:750;">Upload</button>
      </div>
      <div style="display:grid; grid-template-columns:minmax(0,1fr) 220px; gap:18px; padding:18px;">
        <section style="border:1px solid var(--snapshot-border); border-radius:12px; background:var(--snapshot-card); padding:16px; box-shadow:var(--snapshot-shadow);">
          <div style="display:flex; align-items:center; gap:8px; padding:9px 11px; background:var(--snapshot-panel); border:1px solid var(--snapshot-border); border-radius:9px; margin-bottom:8px;">
            <span style="font-size:14px; color:var(--snapshot-muted);">Search files, artifacts, and notes...</span>
          </div>
          ${fileRows}
        </section>
        <aside style="border:1px solid var(--snapshot-border); border-radius:12px; background:var(--snapshot-card); padding:16px; box-shadow:var(--snapshot-shadow);">
          <div style="font-size:11px; color:var(--snapshot-muted); text-transform:uppercase; letter-spacing:.08em; margin-bottom:10px;">Agent context</div>
          <div style="font-size:24px; font-weight:850; margin-bottom:4px;">24 files</div>
          <p style="font-size:12px; line-height:1.5; color:var(--snapshot-soft); margin:0 0 14px;">Ditto keeps ${escapeHtml(data.userName)}'s uploaded docs, generated artifacts, and meeting notes available to the right agent thread.</p>
          <div style="display:grid; gap:8px;">
            <div style="padding:10px; border-radius:10px; background:var(--snapshot-panel); border:1px solid var(--snapshot-border);">
              <div style="font-size:12px; font-weight:750;">Launch plan</div>
              <div style="font-size:11px; color:var(--snapshot-muted); margin-top:2px;">8 linked files</div>
            </div>
            <div style="padding:10px; border-radius:10px; background:var(--snapshot-panel); border:1px solid var(--snapshot-border);">
              <div style="font-size:12px; font-weight:750;">Enterprise pilot</div>
              <div style="font-size:11px; color:var(--snapshot-muted); margin-top:2px;">11 linked files</div>
            </div>
          </div>
        </aside>
      </div>
    </div>`
}
