/**
 * A web mail client (stands in for Gmail): the inbox list, and an opened
 * message with attachment chips (e.g. an emailed PDF invoice).
 */

import { avatar, blocks, esc, glyph, type Glyph } from "../html"
import type { KindContext } from "../kind"
import { defineKind } from "../kind"
import { records } from "../params"

export interface InboxRow {
  from: string
  subject: string
  snippet: string
  time: string
  unread?: boolean
  starred?: boolean
  attachment?: string
}

export interface Attachment {
  name: string
  size: string
}

export interface GmailInboxParams {
  account: string
  folder: string
  rows: InboxRow[]
  /** Row index drawn as hovered/selected, or -1 for none. */
  selected: number
}

export interface GmailMessageParams {
  account: string
  folder: string
  from: string
  fromEmail: string
  to: string
  subject: string
  time: string
  body: string
  attachments: Attachment[]
}

const FOLDERS: [Glyph, string][] = [
  ["inbox", "Inbox"],
  ["star", "Starred"],
  ["mail", "Sent"],
  ["doc", "Drafts"],
]

const SHARED_CSS = `.gm{display:grid;grid-template-columns:240px 1fr;grid-template-rows:64px 1fr;height:100vh}
.gm-top{grid-column:1/3;display:flex;align-items:center;gap:24px;padding:0 20px;border-bottom:1px solid var(--border);background:var(--surface)}
.gm-top .mark{width:216px}.gm-search{flex:1;max-width:720px;display:flex;align-items:center;gap:10px;background:var(--surface-2);border-radius:10px;padding:10px 16px;color:var(--subtle)}
.gm-acct{margin-left:auto}.gm-side{padding:12px 10px;background:var(--surface)}
.gm-compose{display:inline-flex;align-items:center;gap:8px;background:var(--accent-soft);color:var(--accent);border-radius:14px;padding:14px 22px;font-weight:600;margin:4px 0 16px}
.gm-f{display:flex;align-items:center;gap:14px;padding:6px 14px;border-radius:999px;color:var(--muted)}.gm-f.on{background:var(--accent-soft);color:var(--text);font-weight:600}
.gm-f b{margin-left:auto;font-size:12px}.gm-main{background:var(--surface);border-left:1px solid var(--border);overflow:hidden}
@media (max-width: 760px){.gm{grid-template-columns:1fr}.gm-side{display:none}.gm-top{grid-column:1}}`

function shell(
  ctx: KindContext,
  account: string,
  folder: string,
  unread: number,
  main: string
): string {
  const folders = FOLDERS.map(
    ([g, name]) =>
      `<div class="gm-f${name === folder ? " on" : ""}">${glyph(g)}<span>${esc(name)}</span>${name === "Inbox" && unread ? `<b>${unread}</b>` : ""}</div>`
  ).join("")
  return `<div class="gm"><header class="gm-top">${ctx.brand.mark("mail", "Mail")}<div class="gm-search">${glyph("search")}<span>Search mail</span></div><span class="gm-acct">${avatar(account, 32)}<span class="sr-only">${esc(account)}</span></span></header>
<nav class="gm-side" aria-label="Folders"><div class="gm-compose">${glyph("doc")}Compose</div>${folders}</nav>
<main class="gm-main">${main}</main></div>`
}

export const gmailInbox = defineKind<GmailInboxParams>({
  kind: "gmail-inbox",
  service: "gmail",
  defaults: {
    account: "rowan@harborlane.example",
    folder: "Inbox",
    selected: 0,
    rows: [
      {
        from: "Tidewater Ceramics",
        subject: "Invoice INV-0042 from Tidewater Ceramics",
        snippet: "Hi Rowan, your invoice for the glaze workshop is attached.",
        time: "9:41 AM",
        unread: true,
        attachment: "INV-0042.pdf",
      },
      {
        from: "Tidewater Ceramics",
        subject: "Receipt for INV-0042: $1,280.00 paid",
        snippet: "Thanks, Rowan. Your card payment was received.",
        time: "9:40 AM",
        unread: true,
      },
      {
        from: "Mara Quill",
        subject: "Kiln schedule for April",
        snippet: "Sharing the firing plan before Friday's open studio.",
        time: "Mar 9",
        starred: true,
      },
      {
        from: "Studio Calendar",
        subject: "Reminder: open studio on Friday",
        snippet: "Doors open at 6 PM. Bring a mug to glaze.",
        time: "Mar 8",
      },
    ],
  },
  title: (p) => `${p.folder} · ${p.account}`,
  css: `${SHARED_CSS}
.gm-bar{display:flex;align-items:center;gap:16px;padding:10px 20px;border-bottom:1px solid var(--border);color:var(--muted);font-size:13px}
.gm-row{display:grid;grid-template-columns:24px 200px 1fr auto;align-items:center;gap:14px;padding:0 20px;height:48px;border-bottom:1px solid var(--border);color:var(--muted)}
.gm-row.unread{color:var(--text);font-weight:650;background:var(--surface)}.gm-row:not(.unread){background:var(--surface-2)}
.gm-row.sel{box-shadow:inset 3px 0 0 var(--accent),0 1px 3px rgba(0,0,0,.12);position:relative}
.gm-row .glyph{width:17px;height:17px;color:var(--subtle)}.gm-row .on{color:var(--warn);fill:currentColor}
.gm-from,.gm-line{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.gm-line span{font-weight:400;color:var(--muted)}
.gm-chip{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--border);border-radius:999px;padding:2px 10px 2px 6px;font-size:12px;font-weight:500;color:var(--text);background:var(--surface)}
.gm-chip .glyph{width:14px;height:14px;color:var(--bad)}.gm-time{font-size:12.5px;text-align:right}
.gm-cell{display:flex;flex-direction:column;justify-content:center;min-width:0;gap:4px}`,
  body(p, ctx) {
    const rows = records(p.rows)
    const unread = rows.filter((r) => r.unread === true).length
    const list = rows
      .map((r, i) => {
        const chip = r.attachment
          ? `<span><span class="gm-chip">${glyph("doc")}${esc(r.attachment)}</span></span>`
          : ""
        return `<div class="gm-row${r.unread === true ? " unread" : ""}${i === p.selected ? " sel" : ""}">${glyph("star", r.starred === true ? "glyph on" : "glyph")}<span class="gm-from">${esc(r.from)}</span><span class="gm-cell"><span class="gm-line">${esc(r.subject)} <span>– ${esc(r.snippet)}</span></span>${chip}</span><span class="gm-time">${esc(r.time)}</span></div>`
      })
      .join("")
    const main = `<div class="gm-bar"><span>1–${rows.length} of ${rows.length}</span></div><section aria-label="${esc(p.folder)}">${list}</section>`
    return shell(ctx, p.account, p.folder, unread, main)
  },
})

export const gmailMessage = defineKind<GmailMessageParams>({
  kind: "gmail-message",
  service: "gmail",
  defaults: {
    account: "rowan@harborlane.example",
    folder: "Inbox",
    from: "Tidewater Ceramics",
    fromEmail: "billing@tidewater.example",
    to: "rowan@harborlane.example",
    subject: "Invoice INV-0042 from Tidewater Ceramics",
    time: "9:41 AM (2 minutes ago)",
    body: "Hi Rowan,\n\nYour invoice for the glaze workshop is attached. You can pay it by card from the link in the PDF.\n\nThanks,\nTidewater Ceramics",
    attachments: [{ name: "INV-0042.pdf", size: "84 KB" }],
  },
  title: (p) => `${p.subject} · ${p.account}`,
  css: `${SHARED_CSS}
.gm-msg{padding:24px 40px;max-width:980px}.gm-msg h1{font-size:22px;font-weight:500;margin:0 0 20px}
.gm-hdr{display:flex;gap:14px;align-items:flex-start}.gm-who{flex:1}.gm-who strong{font-size:15px}.gm-who span{color:var(--muted);font-size:13px}
.gm-who div{color:var(--muted);font-size:13px}.gm-when{color:var(--muted);font-size:13px;white-space:nowrap}
.gm-text{margin:18px 0 0 54px;font-size:15px;line-height:1.6}
.gm-atts{margin:24px 0 0 54px;padding-top:16px;border-top:1px solid var(--border)}.gm-atts h2{font-size:13px;font-weight:600;color:var(--muted);margin:0 0 12px}
.gm-att{display:inline-flex;flex-direction:column;width:200px;border:1px solid var(--border);border-radius:8px;overflow:hidden;margin:0 12px 12px 0;background:var(--surface)}
.gm-att .pv{height:96px;display:grid;place-items:center;background:var(--surface-2);color:var(--subtle)}.gm-att .pv .glyph{width:36px;height:36px}
.gm-att .nm{display:flex;align-items:center;gap:8px;padding:8px 10px;font-size:13px;font-weight:500}.gm-att .nm .glyph{width:16px;height:16px;color:var(--bad)}
.gm-att .nm span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.gm-att small{color:var(--muted);padding:0 10px 8px}`,
  body(p, ctx) {
    const atts = records(p.attachments)
      .map(
        (a) =>
          `<div class="gm-att"><div class="pv">${glyph("doc")}</div><div class="nm">${glyph("doc")}<span>${esc(a.name)}</span></div><small>${esc(a.size)}</small></div>`
      )
      .join("")
    const count = records(p.attachments).length
    const main = `<article class="gm-msg"><h1>${esc(p.subject)}</h1>
<div class="gm-hdr">${avatar(p.from, 40)}<div class="gm-who"><strong>${esc(p.from)}</strong> <span>&lt;${esc(p.fromEmail)}&gt;</span><div>to ${esc(p.to)}</div></div><span class="gm-when">${esc(p.time)}</span></div>
<div class="gm-text">${blocks(p.body)}</div>
${count ? `<section class="gm-atts" aria-label="Attachments"><h2>${glyph("clip")} ${count} attachment${count === 1 ? "" : "s"}</h2>${atts}</section>` : ""}
</article>`
    return shell(ctx, p.account, p.folder, 0, main)
  },
})
