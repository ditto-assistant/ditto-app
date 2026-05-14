import { escapeHtml, renderDesktopShell } from "./ProductSurfaceSnapshot"

export interface LiveModeSnapshotData {
  userName: string
}

export function renderLiveModeSnapshot(data: LiveModeSnapshotData): string {
  return renderDesktopShell({
    activeNav: "chat",
    main: `
      <section class="snapshot-live">
        <div class="snapshot-live-stage">
          <div class="snapshot-live-orb"><span>D</span></div>
          <div style="text-align:center;">
            <h2>Live with Ditto</h2>
            <p style="margin:6px 0 0; color:var(--muted-foreground); font-size:13px;">Voice session running in the Launch plan thread</p>
          </div>
          <div class="snapshot-wave">
            ${[24, 38, 30, 44, 22, 35, 40, 28, 46, 32, 26, 37]
              .map((height) => `<span style="height:${height}px"></span>`)
              .join("")}
          </div>
        </div>
        <aside class="snapshot-live-notes">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <div>
              <strong style="font-size:14px;">Live notes</strong>
              <div style="font-size:11px; color:var(--muted-foreground);">${escapeHtml(data.userName)} and Ditto</div>
            </div>
            <span style="width:9px; height:9px; border-radius:50%; background:var(--status-positive); box-shadow:0 0 0 5px color-mix(in oklch, var(--status-positive) 15%, transparent);"></span>
          </div>
          <div class="snapshot-note-card"><strong>Transcript</strong>"Turn the launch plan into an owner-by-owner checklist."</div>
          <div class="snapshot-note-card"><strong>Context used</strong>launch-plan.md, customer-calls.csv, calendar</div>
          <div class="snapshot-note-card"><strong>After call</strong>Summary saved to the thread with 6 follow-up tasks.</div>
        </aside>
      </section>`,
  })
}
