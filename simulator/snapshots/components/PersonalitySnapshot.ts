/**
 * PersonalitySnapshot — recreates the Personality panel view.
 *
 * Shows personality assessment results with Big Five, DISC, and MBTI-style
 * trait bars and descriptions. Uses the same visual language as the real app.
 */

export interface PersonalitySnapshotData {
  name: string
}

function traitBar(
  label: string,
  value: number,
  color: string,
  description: string
): string {
  return `
    <div style="margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
        <span style="font-size:13px; color:rgba(255,255,255,0.85); font-weight:500;">${label}</span>
        <span style="font-size:12px; color:rgba(255,255,255,0.4);">${value}%</span>
      </div>
      <div style="height:6px; background:rgba(255,255,255,0.08); border-radius:3px; overflow:hidden;">
        <div style="height:100%; width:${value}%; background:${color}; border-radius:3px;"></div>
      </div>
      <div style="font-size:11px; color:rgba(255,255,255,0.4); margin-top:3px;">${description}</div>
    </div>`
}

export function renderPersonalitySnapshot(
  data: PersonalitySnapshotData
): string {
  const bigFive = [
    {
      label: "Openness",
      value: 88,
      color: "#8b5cf6",
      desc: "Highly curious and open to new experiences",
    },
    {
      label: "Conscientiousness",
      value: 76,
      color: "#3b82f6",
      desc: "Organized with strong follow-through",
    },
    {
      label: "Extraversion",
      value: 62,
      color: "#10b981",
      desc: "Balanced social energy, enjoys collaboration",
    },
    {
      label: "Agreeableness",
      value: 71,
      color: "#f59e0b",
      desc: "Cooperative while maintaining boundaries",
    },
    {
      label: "Emotional Stability",
      value: 80,
      color: "#06b6d4",
      desc: "Resilient under pressure, steady temperament",
    },
  ]

  const traits = bigFive
    .map((t) => traitBar(t.label, t.value, t.color, t.desc))
    .join("")

  return `
    <div style="min-height:500px; background:#1e1e1e; color:#f1f3f5; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; display:flex; flex-direction:column; border-radius:12px; overflow:hidden;">
      <!-- Tab bar -->
      <div style="display:flex; justify-content:center; padding:12px 16px 0;">
        <div style="display:inline-flex; background:rgba(255,255,255,0.06); border-radius:8px; border:1px solid rgba(255,255,255,0.08); overflow:hidden;">
          <div style="padding:6px 16px; font-size:12px; color:rgba(255,255,255,0.5); font-weight:500;">Dashboard</div>
          <div style="padding:6px 16px; font-size:12px; color:rgba(255,255,255,0.5); font-weight:500;">Graph</div>
          <div style="padding:6px 16px; font-size:12px; color:#fff; font-weight:600; background:rgba(255,255,255,0.1); display:flex; align-items:center; gap:4px;">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="8.5" cy="7" r="4"/><path d="M20 8v6M23 11h-6"/></svg>
            Personality
          </div>
        </div>
      </div>

      <!-- Header -->
      <div style="padding:20px 24px 12px;">
        <div style="display:flex; align-items:center; gap:12px; margin-bottom:16px;">
          <div style="width:48px; height:48px; border-radius:50%; background:linear-gradient(135deg,#8b5cf6,#6366f1); display:flex; align-items:center; justify-content:center;">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><path d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="8.5" cy="7" r="4"/><path d="M20 8v6M23 11h-6"/></svg>
          </div>
          <div>
            <h3 style="font-size:18px; font-weight:600; margin:0 0 2px; color:#fff;">${data.name}'s Personality</h3>
            <p style="font-size:12px; color:rgba(255,255,255,0.4); margin:0;">Based on conversation analysis</p>
          </div>
        </div>

        <!-- MBTI-style badge -->
        <div style="display:flex; gap:8px; margin-bottom:20px;">
          <span style="padding:4px 10px; border-radius:6px; background:rgba(139,92,246,0.15); color:#a78bfa; font-size:13px; font-weight:600;">INTJ</span>
          <span style="padding:4px 10px; border-radius:6px; background:rgba(59,130,246,0.15); color:#60a5fa; font-size:12px; font-weight:500;">The Architect</span>
          <span style="padding:4px 10px; border-radius:6px; background:rgba(16,185,129,0.15); color:#34d399; font-size:12px; font-weight:500;">Strategic Thinker</span>
        </div>

        <!-- Big Five section -->
        <div style="font-size:11px; font-weight:600; color:rgba(255,255,255,0.5); text-transform:uppercase; letter-spacing:0.05em; margin-bottom:12px;">Big Five Personality Traits</div>
        ${traits}

        <!-- Communication style -->
        <div style="margin-top:20px; padding:14px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.06); border-radius:10px;">
          <div style="font-size:12px; font-weight:600; color:rgba(255,255,255,0.7); margin-bottom:6px;">Communication Style</div>
          <div style="font-size:13px; color:rgba(255,255,255,0.55); line-height:1.5;">
            Prefers direct, structured communication. Values efficiency and depth over small talk.
            Responds well to logical arguments and appreciates when information is organized clearly.
          </div>
        </div>
      </div>
    </div>`
}
