/**
 * MobileChatSnapshot — phone-sized chat view
 * Shows a narrow conversation with memory recall indicators
 */

import { Marked } from "marked"
const marked = new Marked()

interface Memory {
  id: string
  timestamp: string
  input: Array<{ type: string; content: string }>
  output: Array<{ type: string; content: string }>
}

export interface MobileChatSnapshotData {
  memories: Memory[]
  userName: string
}

function escapeHtml(t: string): string {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function formatShort(ts: string): string {
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  })
}

export function renderMobileChatSnapshot(data: MobileChatSnapshotData): string {
  const m = data.memories[0]
  const prompt = m?.input?.[0]?.content ?? ""
  const response = m?.output?.[0]?.content ?? ""
  const responseHtml = marked.parse(response) as string

  return `
    <div style="width:100%; max-width:375px; min-height:667px; background:var(--snapshot-bg); color:var(--snapshot-fg); font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; display:flex; flex-direction:column; border-radius:12px; overflow:hidden; margin:0 auto;">
      <!-- Status bar -->
      <div style="padding:8px 16px; display:flex; justify-content:space-between; align-items:center; font-size:11px; color:var(--snapshot-muted);">
        <span>9:41</span>
        <span style="font-weight:600; color:var(--snapshot-fg);">Ditto</span>
        <span>100%</span>
      </div>

      <!-- Thread header -->
      <div style="padding:8px 12px; border-bottom:1px solid var(--snapshot-border); display:flex; align-items:center; gap:8px; background:var(--snapshot-panel);">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--snapshot-muted)" stroke-width="2"><path d="M15 18l-6-6 6-6"/></svg>
        <span style="font-size:14px; font-weight:500; color:var(--snapshot-fg);">Launch plan</span>
      </div>

      <!-- Messages -->
      <div style="flex:1; padding:12px; overflow:hidden;">
        <!-- User -->
        <div style="display:flex; justify-content:flex-end; margin-bottom:12px;">
          <div style="max-width:85%; padding:10px 14px; background:#3684c9; color:#fff; border-radius:16px 16px 4px 16px; font-size:14px; line-height:1.5;">
            ${escapeHtml(prompt)}
          </div>
        </div>
        <div style="font-size:9px; color:var(--snapshot-muted); text-align:right; margin:-8px 0 8px;">${formatShort(m.timestamp)}</div>

        <!-- Assistant -->
        <div style="display:flex; justify-content:flex-start; margin-bottom:8px;">
          <div style="max-width:90%; padding:12px 14px; background:var(--snapshot-card); border:1px solid var(--snapshot-border); border-radius:4px 16px 16px 16px; font-size:13px; line-height:1.55; color:var(--snapshot-soft);">
            <div class="snapshot-prose">${responseHtml}</div>
          </div>
        </div>
        <div style="display:flex; align-items:center; gap:4px; margin-bottom:16px; padding-left:4px;">
          <div style="width:16px; height:16px; border-radius:50%; background:linear-gradient(135deg,#059669,#10b981); display:flex; align-items:center; justify-content:center;">
            <span style="font-size:7px; color:#fff; font-weight:700;">D</span>
          </div>
          <span style="font-size:9px; color:var(--snapshot-muted);">${formatShort(m.timestamp)}</span>
        </div>
      </div>

      <!-- Input -->
      <div style="padding:10px 12px; border-top:1px solid var(--snapshot-border); background:var(--snapshot-panel);">
        <div style="display:flex; align-items:center; gap:8px; padding:10px 12px; background:var(--snapshot-card); border:1px solid var(--snapshot-border); border-radius:20px;">
          <span style="font-size:13px; color:var(--snapshot-muted); flex:1;">Message Ditto</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--snapshot-muted)" stroke-width="2"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg>
        </div>
      </div>
    </div>

    <style>
      .snapshot-prose h1,.snapshot-prose h2,.snapshot-prose h3 { color:var(--snapshot-fg); margin:0 0 6px; font-size:14px; font-weight:600; }
      .snapshot-prose p { margin:0 0 6px; } .snapshot-prose p:last-child { margin-bottom:0; }
      .snapshot-prose ul,.snapshot-prose ol { margin:4px 0 6px; padding-left:18px; }
      .snapshot-prose li { margin:2px 0; font-size:12px; }
      .snapshot-prose strong { color:var(--snapshot-fg); }
    </style>`
}
