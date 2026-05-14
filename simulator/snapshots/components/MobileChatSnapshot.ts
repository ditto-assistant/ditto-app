import { Marked } from "marked"
import {
  escapeHtml,
  renderComposer,
  renderMobileShell,
} from "./ProductSurfaceSnapshot"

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

export function renderMobileChatSnapshot(data: MobileChatSnapshotData): string {
  const m = data.memories[0]
  const prompt = m?.input?.[0]?.content ?? ""
  const response = m?.output?.[0]?.content ?? ""
  const responseHtml = marked.parse(response) as string

  return renderMobileShell(
    `
      <section class="snapshot-chat" style="grid-template-rows:48px 1fr auto;">
        <div class="snapshot-thread-header" style="padding:0 12px;">
          <div>
            <div class="snapshot-thread-title" style="font-size:15px;">Launch plan</div>
            <div class="snapshot-thread-meta">Main Agent</div>
          </div>
        </div>
        <div class="snapshot-message-list" style="padding:14px 12px;">
          <div class="snapshot-message user" style="max-width:86%;">${escapeHtml(prompt)}</div>
          <div class="snapshot-message assistant" style="max-width:90%;"><div class="snapshot-prose">${responseHtml}</div></div>
        </div>
        <div style="padding:0 12px 12px;">${renderComposer()}</div>
      </section>
      <style>
        .snapshot-mobile-shell .snapshot-chat .snapshot-composer { width:100%; margin:0; gap:6px; }
        .snapshot-mobile-shell .snapshot-send-pill { min-height:34px; }
        .snapshot-mobile-shell .snapshot-textarea { min-height:58px; }
        .snapshot-mobile-shell .snapshot-composer-row { gap:6px; min-width:0; }
        .snapshot-mobile-shell .snapshot-composer-row button { min-width:34px; min-height:34px; padding:0 8px; }
        .snapshot-mobile-shell .snapshot-composer-row button:nth-of-type(3) { display:none; }
        .snapshot-mobile-shell .snapshot-model { flex:1; min-width:0; max-width:none; overflow:hidden; white-space:nowrap; }
        .snapshot-prose p { margin:0 0 6px; }
        .snapshot-prose p:last-child { margin-bottom:0; }
      </style>`,
    "chat"
  )
}
