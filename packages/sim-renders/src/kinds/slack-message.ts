/**
 * A team-chat channel (stands in for Slack) with an app or bot message made
 * of blocks: header, section (with fields), context, divider and actions.
 */

import { avatar, blocks, esc, glyph, inline } from "../html"
import { defineKind } from "../kind"
import { records, strings } from "../params"

export interface SlackBlock {
  type: "header" | "section" | "context" | "divider" | "actions"
  text?: string
  fields?: { label: string; value: string }[]
  buttons?: { text: string; style?: "primary" | "danger" }[]
}

export interface SlackMessage {
  author: string
  /** An app or bot: square avatar and an "App" tag. */
  app?: boolean
  time: string
  text?: string
  blocks?: SlackBlock[]
}

export interface SlackMessageParams {
  workspace: string
  channel: string
  channels: string[]
  topic: string
  messages: SlackMessage[]
  /** Highlights the newest message, as when it has just arrived. */
  highlightLast: boolean
}

export const slackMessage = defineKind<SlackMessageParams>({
  kind: "slack-message",
  service: "slack",
  defaults: {
    workspace: "Tidewater Ceramics",
    channel: "payments",
    channels: ["general", "payments", "studio", "wholesale"],
    topic: "Payment alerts from Ledgerly",
    messages: [
      {
        author: "Mara Quill",
        time: "9:12 AM",
        text: "Morning! Still waiting on the glaze workshop invoice.",
      },
      {
        author: "Ledgerly",
        app: true,
        time: "9:41 AM",
        blocks: [
          { type: "header", text: "Payment received" },
          {
            type: "section",
            text: "*Harbor Lane Studio* paid invoice *INV-0042*.",
            fields: [
              { label: "Amount", value: "$1,280.00" },
              { label: "Method", value: "Card ending 4242" },
            ],
          },
          {
            type: "actions",
            buttons: [
              { text: "View invoice", style: "primary" },
              { text: "Send receipt" },
            ],
          },
          { type: "context", text: "Ledgerly · Glaze workshop, March session" },
        ],
      },
    ],
    highlightLast: true,
  },
  title: (p) => `#${p.channel} · ${p.workspace}`,
  css: `.sl{display:grid;grid-template-columns:260px 1fr;height:100vh}
.sl-side{background:var(--surface-2);border-right:1px solid var(--border);padding:16px 10px;overflow:hidden}
.sl-ws{display:flex;align-items:center;gap:10px;padding:4px 8px 16px;font-weight:650;font-size:16px}
.sl-side h3{font-size:12px;font-weight:600;color:var(--muted);margin:14px 8px 6px;text-transform:uppercase;letter-spacing:.05em}
.sl-ch{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:6px;color:var(--muted)}.sl-ch .glyph{width:15px;height:15px}
.sl-ch.on{background:var(--accent);color:var(--accent-text);font-weight:600}
.sl-main{display:flex;flex-direction:column;min-width:0}
.sl-head{display:flex;align-items:baseline;gap:12px;padding:14px 24px;border-bottom:1px solid var(--border);background:var(--surface)}
.sl-head strong{font-size:17px}.sl-head span{color:var(--muted);font-size:13px}
.sl-feed{flex:1;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end;padding:12px 0;background:var(--surface)}
.sl-msg{display:flex;gap:12px;padding:10px 24px}.sl-msg.new{background:var(--warn-soft);box-shadow:inset 3px 0 0 var(--warn)}
.sl-meta{display:flex;align-items:baseline;gap:8px}.sl-meta strong{font-size:15px}.sl-meta time{color:var(--subtle);font-size:12px}
.sl-tag{font-size:10px;font-weight:600;color:var(--muted);background:var(--surface-2);border:1px solid var(--border);border-radius:4px;padding:0 4px;text-transform:uppercase}
.sl-body{min-width:0;flex:1}.sl-body p{margin:2px 0}
.sl-blocks{margin-top:6px;border-left:3px solid var(--accent);padding:4px 0 4px 14px;display:grid;gap:10px;max-width:640px}
.sl-h{font-size:16px;font-weight:700}.sl-fields{display:grid;grid-template-columns:1fr 1fr;gap:8px 24px;margin-top:8px}
.sl-fields b{display:block;font-size:13px}.sl-ctx{color:var(--muted);font-size:12.5px}.sl-div{border:0;border-top:1px solid var(--border);margin:2px 0}
.sl-acts{display:flex;gap:8px}.sl-btn{border:1px solid var(--border);background:var(--surface);color:var(--text);border-radius:6px;padding:5px 12px;font-weight:600;font-size:13px}
.sl-btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-text)}.sl-btn.danger{color:var(--bad)}
.sl-compose{margin:0 24px 20px;border:1px solid var(--border);border-radius:10px;padding:12px 14px;color:var(--subtle);background:var(--surface)}
@media (max-width: 760px){.sl{grid-template-columns:1fr}.sl-side{display:none}}`,
  body(p, ctx) {
    const channels = strings(p.channels)
    const list = (
      channels.includes(p.channel) ? channels : [...channels, p.channel]
    )
      .map(
        (c) =>
          `<div class="sl-ch${c === p.channel ? " on" : ""}">${glyph("hash")}<span>${esc(c)}</span></div>`
      )
      .join("")
    const msgs = records(p.messages)
    const items = msgs
      .map((m, i) => {
        const isApp = m.app === true
        const isNew = p.highlightLast && i === msgs.length - 1
        const text = m.text ? blocks(m.text, { star: true }) : ""
        const bl = records(m.blocks).map(renderBlock).join("")
        return `<article class="sl-msg${isNew ? " new" : ""}">${avatar(m.author, 38, isApp)}<div class="sl-body">
<div class="sl-meta"><strong>${esc(m.author)}</strong>${isApp ? '<span class="sl-tag">App</span>' : ""}<time>${esc(m.time)}</time></div>
${text}${bl ? `<div class="sl-blocks">${bl}</div>` : ""}</div></article>`
      })
      .join("")
    return `<div class="sl"><nav class="sl-side" aria-label="Channels">
<div class="sl-ws">${ctx.brand.mark("chat", p.workspace)}</div>
<h3>Channels</h3>${list}</nav>
<main class="sl-main"><header class="sl-head"><strong>#${esc(p.channel)}</strong><span>${esc(p.topic)}</span></header>
<section class="sl-feed" aria-label="Messages" aria-live="polite">${items}</section>
<div class="sl-compose" aria-hidden="true">Message #${esc(p.channel)}</div></main></div>`
  },
})

function renderBlock(b: Record<string, unknown>): string {
  switch (b.type) {
    case "header":
      return `<div class="sl-h">${esc(b.text)}</div>`
    case "section": {
      const fields = records(b.fields)
        .map(
          (f) =>
            `<div><b>${esc(f.label)}</b>${inline(f.value, { star: true })}</div>`
        )
        .join("")
      return `<div>${b.text ? blocks(b.text, { star: true }) : ""}${fields ? `<div class="sl-fields">${fields}</div>` : ""}</div>`
    }
    case "context":
      return `<div class="sl-ctx">${inline(b.text, { star: true })}</div>`
    case "divider":
      return `<hr class="sl-div">`
    case "actions":
      return `<div class="sl-acts">${records(b.buttons)
        .map((btn) => {
          const style =
            btn.style === "primary" || btn.style === "danger"
              ? ` ${btn.style}`
              : ""
          return `<span class="sl-btn${style}">${esc(btn.text)}</span>`
        })
        .join("")}</div>`
    default:
      return ""
  }
}
