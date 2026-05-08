interface AgentItem {
  name: string
  role: string
  status: string
  accent: string
}

interface ProjectItem {
  title: string
  detail: string
  progress: number
}

export interface AgentWorkspaceSnapshotData {
  userName: string
}

const agents: AgentItem[] = [
  {
    name: "Research",
    role: "Pulls context from files and web",
    status: "Reviewing roadmap notes",
    accent: "#2d7dd2",
  },
  {
    name: "Ops",
    role: "Coordinates calendar and tasks",
    status: "Preparing launch checklist",
    accent: "#d89a2b",
  },
  {
    name: "Writing",
    role: "Drafts from approved context",
    status: "Updating customer brief",
    accent: "#5c8d62",
  },
]

const projects: ProjectItem[] = [
  {
    title: "Enterprise pilot",
    detail: "SOC2 packet, security FAQ, deployment notes",
    progress: 72,
  },
  {
    title: "Consumer launch",
    detail: "Creative tests, help docs, onboarding copy",
    progress: 48,
  },
  {
    title: "Miner benchmark",
    detail: "LongMemEval harness and scoring rubric",
    progress: 61,
  },
]

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

export function renderAgentWorkspaceSnapshot(
  data: AgentWorkspaceSnapshotData
): string {
  const agentCards = agents
    .map(
      (agent) => `
        <div style="padding:16px; border:1px solid var(--snapshot-border); border-radius:12px; background:var(--snapshot-card); box-shadow:var(--snapshot-shadow);">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:12px;">
            <div style="display:flex; align-items:center; gap:10px;">
              <span style="width:34px; height:34px; border-radius:10px; background:${agent.accent}; display:inline-flex; align-items:center; justify-content:center; color:#fff; font-weight:700; font-size:14px;">${escapeHtml(agent.name[0])}</span>
              <div>
                <div style="font-size:14px; font-weight:700; color:var(--snapshot-fg);">${escapeHtml(agent.name)}</div>
                <div style="font-size:11px; color:var(--snapshot-muted);">${escapeHtml(agent.role)}</div>
              </div>
            </div>
            <span style="font-size:10px; color:var(--snapshot-green); background:var(--snapshot-green-soft); border:1px solid color-mix(in oklch, var(--snapshot-green) 28%, transparent); border-radius:999px; padding:3px 8px;">Active</span>
          </div>
          <div style="font-size:12px; color:var(--snapshot-soft); line-height:1.45;">${escapeHtml(agent.status)}</div>
        </div>`
    )
    .join("")

  const projectRows = projects
    .map(
      (project) => `
        <div style="padding:13px 0; border-bottom:1px solid var(--snapshot-border);">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:16px; margin-bottom:7px;">
            <div>
              <div style="font-size:13px; font-weight:700; color:var(--snapshot-fg);">${escapeHtml(project.title)}</div>
              <div style="font-size:11px; color:var(--snapshot-muted); margin-top:2px;">${escapeHtml(project.detail)}</div>
            </div>
            <span style="font-size:12px; font-weight:700; color:var(--snapshot-fg);">${project.progress}%</span>
          </div>
          <div style="height:6px; border-radius:999px; background:var(--snapshot-rail); overflow:hidden;">
            <div style="height:100%; width:${project.progress}%; border-radius:999px; background:linear-gradient(90deg, #2d7dd2, #d89a2b);"></div>
          </div>
        </div>`
    )
    .join("")

  return `
    <div style="min-height:500px; background:var(--snapshot-bg); color:var(--snapshot-fg); font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; display:flex; flex-direction:column; border-radius:12px; overflow:hidden;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding:14px 18px; border-bottom:1px solid var(--snapshot-border); background:var(--snapshot-panel);">
        <div style="display:flex; align-items:center; gap:10px;">
          <div style="width:32px; height:32px; border-radius:10px; background:var(--snapshot-accent-soft); display:flex; align-items:center; justify-content:center; color:var(--snapshot-accent); font-weight:800;">D</div>
          <div>
            <div style="font-size:14px; font-weight:800;">${escapeHtml(data.userName)}'s workspace</div>
            <div style="font-size:11px; color:var(--snapshot-muted);">Agents, people, projects, and tasks</div>
          </div>
        </div>
        <button style="border:1px solid var(--snapshot-border); background:var(--snapshot-card); color:var(--snapshot-fg); border-radius:8px; padding:8px 11px; font-size:12px; font-weight:700;">New agent</button>
      </div>
      <div style="display:grid; grid-template-columns:1fr 0.9fr; gap:18px; padding:18px;">
        <section>
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:12px;">
            <h2 style="font-size:15px; margin:0; color:var(--snapshot-fg);">Agent roster</h2>
            <span style="font-size:11px; color:var(--snapshot-muted);">3 running</span>
          </div>
          <div style="display:grid; gap:10px;">${agentCards}</div>
        </section>
        <section style="border:1px solid var(--snapshot-border); border-radius:12px; background:var(--snapshot-card); padding:16px; box-shadow:var(--snapshot-shadow);">
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:6px;">
            <h2 style="font-size:15px; margin:0; color:var(--snapshot-fg);">Projects</h2>
            <span style="font-size:11px; color:var(--snapshot-muted);">Updated now</span>
          </div>
          ${projectRows}
          <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-top:14px;">
            <div style="padding:10px; border-radius:10px; background:var(--snapshot-panel); border:1px solid var(--snapshot-border);">
              <div style="font-size:20px; font-weight:800;">18</div>
              <div style="font-size:10px; color:var(--snapshot-muted); text-transform:uppercase;">Tasks</div>
            </div>
            <div style="padding:10px; border-radius:10px; background:var(--snapshot-panel); border:1px solid var(--snapshot-border);">
              <div style="font-size:20px; font-weight:800;">6</div>
              <div style="font-size:10px; color:var(--snapshot-muted); text-transform:uppercase;">People</div>
            </div>
            <div style="padding:10px; border-radius:10px; background:var(--snapshot-panel); border:1px solid var(--snapshot-border);">
              <div style="font-size:20px; font-weight:800;">24</div>
              <div style="font-size:10px; color:var(--snapshot-muted); text-transform:uppercase;">Files</div>
            </div>
          </div>
        </section>
      </div>
    </div>`
}
