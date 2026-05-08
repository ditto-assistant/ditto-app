export interface MobileFilesSnapshotData {
  userName: string
}

const mobileFiles = [
  "launch-plan.md",
  "customer-calls.csv",
  "security-questionnaire.pdf",
  "on-prem-architecture.png",
]

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

export function renderMobileFilesSnapshot(
  data: MobileFilesSnapshotData
): string {
  const rows = mobileFiles
    .map(
      (name) => `
        <div style="display:flex; align-items:center; gap:10px; padding:11px 0; border-bottom:1px solid var(--snapshot-border);">
          <div style="width:34px; height:38px; border-radius:8px; background:var(--snapshot-accent-soft); color:var(--snapshot-accent); display:flex; align-items:center; justify-content:center; font-size:10px; font-weight:850;">FILE</div>
          <div style="min-width:0;">
            <div style="font-size:12px; font-weight:750; color:var(--snapshot-fg); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(name)}</div>
            <div style="font-size:10px; color:var(--snapshot-muted); margin-top:2px;">Available to agents</div>
          </div>
        </div>`
    )
    .join("")

  return `
    <div style="width:100%; max-width:375px; min-height:667px; background:var(--snapshot-bg); color:var(--snapshot-fg); font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; display:flex; flex-direction:column; border-radius:12px; overflow:hidden; margin:0 auto;">
      <div style="padding:8px 16px; display:flex; justify-content:space-between; font-size:11px; color:var(--snapshot-muted);">
        <span>9:41</span>
        <span style="font-weight:700; color:var(--snapshot-fg);">Files</span>
        <span>100%</span>
      </div>
      <div style="padding:14px;">
        <div style="font-size:22px; font-weight:850; margin-bottom:4px;">Work files</div>
        <div style="font-size:12px; color:var(--snapshot-muted);">For ${escapeHtml(data.userName)}'s agents</div>
      </div>
      <div style="padding:0 14px 10px;">
        <div style="display:flex; align-items:center; gap:8px; padding:9px 11px; background:var(--snapshot-panel); border:1px solid var(--snapshot-border); border-radius:10px;">
          <span style="font-size:12px; color:var(--snapshot-muted);">Search files...</span>
        </div>
      </div>
      <div style="padding:0 14px; flex:1;">${rows}</div>
      <div style="padding:9px 0; border-top:1px solid var(--snapshot-border); display:flex; justify-content:space-around; background:var(--snapshot-panel);">
        <div style="text-align:center; color:var(--snapshot-muted); font-size:10px;">Chat</div>
        <div style="text-align:center; color:var(--snapshot-accent); font-size:10px; font-weight:800;">Files</div>
        <div style="text-align:center; color:var(--snapshot-muted); font-size:10px;">Agents</div>
      </div>
    </div>`
}
