/**
 * MobileDashboardSnapshot — phone-sized dashboard view
 */

interface TopSubject {
  id: string
  title: string
  pairCount: number
}
interface Memory {
  id: string
  timestamp: string
  input: Array<{ type: string; content: string }>
  output: Array<{ type: string; content: string }>
}

export interface MobileDashboardSnapshotData {
  subjects: TopSubject[]
  memories: Memory[]
}

function escapeHtml(t: string): string {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function truncate(t: string, n: number): string {
  return t.length > n ? t.slice(0, n) + "..." : t
}

export function renderMobileDashboardSnapshot(
  data: MobileDashboardSnapshotData
): string {
  const pills = data.subjects
    .slice(0, 6)
    .map(
      (s) =>
        `<span style="display:inline-flex; align-items:center; gap:3px; padding:3px 8px; border-radius:9999px; background:rgba(217,169,56,0.15); color:#d4a937; font-size:11px; font-weight:500; white-space:nowrap;">${escapeHtml(s.title)} <span style="opacity:0.7">${s.pairCount}</span></span>`
    )
    .join("")

  const items = data.memories
    .slice(0, 4)
    .map((m) => {
      const prompt = m.input?.[0]?.content ?? ""
      return `
      <div style="padding:10px 0; border-bottom:1px solid rgba(255,255,255,0.06);">
        <div style="font-size:12px; color:rgba(255,255,255,0.85); font-weight:500; margin-bottom:2px;">${escapeHtml(truncate(prompt, 60))}</div>
        <div style="font-size:10px; color:rgba(255,255,255,0.4);">${escapeHtml(truncate(m.output?.[0]?.content ?? "", 50))}</div>
      </div>`
    })
    .join("")

  return `
    <div style="width:100%; max-width:375px; min-height:667px; background:#1e1e1e; color:#f1f3f5; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; display:flex; flex-direction:column; border-radius:12px; overflow:hidden; margin:0 auto;">
      <div style="padding:8px 16px; display:flex; justify-content:space-between; font-size:11px; color:rgba(255,255,255,0.5);">
        <span>9:41</span>
        <span style="font-weight:600; color:rgba(255,255,255,0.8);">Memories</span>
        <span>100%</span>
      </div>

      <div style="padding:10px 14px 6px;">
        <div style="display:flex; align-items:center; gap:8px; padding:8px 10px; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.1); border-radius:8px;">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
          <span style="font-size:12px; color:rgba(255,255,255,0.35);">Search memories...</span>
        </div>
      </div>

      <div style="padding:8px 14px;">
        <div style="font-size:10px; font-weight:600; color:rgba(255,255,255,0.5); text-transform:uppercase; letter-spacing:0.05em; margin-bottom:6px;">Subjects</div>
        <div style="display:flex; flex-wrap:wrap; gap:5px;">${pills}</div>
      </div>

      <div style="padding:8px 14px; flex:1;">
        <div style="font-size:10px; font-weight:600; color:rgba(255,255,255,0.5); text-transform:uppercase; letter-spacing:0.05em; margin-bottom:4px;">Recent</div>
        ${items}
      </div>

      <!-- Bottom nav -->
      <div style="padding:8px 0; border-top:1px solid rgba(255,255,255,0.06); display:flex; justify-content:space-around;">
        <div style="text-align:center; opacity:0.4;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>
          <div style="font-size:9px; margin-top:2px;">Chat</div>
        </div>
        <div style="text-align:center; color:#3684c9;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
          <div style="font-size:9px; margin-top:2px;">Memories</div>
        </div>
        <div style="text-align:center; opacity:0.4;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>
          <div style="font-size:9px; margin-top:2px;">Settings</div>
        </div>
      </div>
    </div>`
}
