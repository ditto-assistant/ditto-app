export interface LiveModeSnapshotData {
  userName: string
}

export function renderLiveModeSnapshot(data: LiveModeSnapshotData): string {
  return `
    <div style="min-height:500px; background:var(--snapshot-bg); color:var(--snapshot-fg); font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; display:grid; grid-template-columns:1fr 280px; border-radius:12px; overflow:hidden;">
      <section style="display:flex; flex-direction:column; align-items:center; justify-content:center; gap:18px; padding:34px; border-right:1px solid var(--snapshot-border); background:radial-gradient(circle at 50% 35%, var(--snapshot-accent-soft), transparent 38%), var(--snapshot-bg);">
        <div style="width:168px; height:168px; border-radius:50%; border:1px solid color-mix(in oklch, var(--snapshot-accent) 38%, transparent); display:flex; align-items:center; justify-content:center; box-shadow:0 0 60px var(--snapshot-accent-soft);">
          <div style="width:112px; height:112px; border-radius:50%; background:linear-gradient(135deg, var(--snapshot-accent), #d89a2b); display:flex; align-items:center; justify-content:center; color:#fff; font-size:38px; font-weight:900;">D</div>
        </div>
        <div style="text-align:center;">
          <div style="font-size:24px; font-weight:850; margin-bottom:6px;">Live with Ditto</div>
          <div style="font-size:13px; color:var(--snapshot-muted);">Voice session running in the Launch plan thread</div>
        </div>
        <div style="display:flex; align-items:flex-end; gap:5px; height:46px;">
          ${[24, 38, 30, 44, 22, 35, 40, 28, 46, 32, 26, 37]
            .map(
              (height) =>
                `<span style="width:7px; height:${height}px; border-radius:999px; background:var(--snapshot-accent); opacity:${0.45 + height / 100};"></span>`
            )
            .join("")}
        </div>
      </section>
      <aside style="background:var(--snapshot-card); padding:18px; display:flex; flex-direction:column;">
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:18px;">
          <div>
            <div style="font-size:14px; font-weight:800;">Live notes</div>
            <div style="font-size:11px; color:var(--snapshot-muted);">${data.userName} and Ditto</div>
          </div>
          <span style="width:9px; height:9px; border-radius:50%; background:var(--snapshot-green); box-shadow:0 0 0 5px var(--snapshot-green-soft);"></span>
        </div>
        <div style="display:grid; gap:10px;">
          <div style="padding:12px; border:1px solid var(--snapshot-border); border-radius:10px; background:var(--snapshot-panel);">
            <div style="font-size:11px; color:var(--snapshot-muted); margin-bottom:4px;">Transcript</div>
            <div style="font-size:12px; line-height:1.5; color:var(--snapshot-soft);">"Turn the launch plan into an owner-by-owner checklist."</div>
          </div>
          <div style="padding:12px; border:1px solid var(--snapshot-border); border-radius:10px; background:var(--snapshot-panel);">
            <div style="font-size:11px; color:var(--snapshot-muted); margin-bottom:4px;">Context used</div>
            <div style="font-size:12px; line-height:1.5; color:var(--snapshot-soft);">launch-plan.md, customer-calls.csv, calendar</div>
          </div>
          <div style="padding:12px; border:1px solid var(--snapshot-border); border-radius:10px; background:var(--snapshot-panel);">
            <div style="font-size:11px; color:var(--snapshot-muted); margin-bottom:4px;">After call</div>
            <div style="font-size:12px; line-height:1.5; color:var(--snapshot-soft);">Summary saved to the thread with 6 follow-up tasks.</div>
          </div>
        </div>
      </aside>
    </div>`
}
