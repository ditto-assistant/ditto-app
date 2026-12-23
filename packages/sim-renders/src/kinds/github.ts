/**
 * Code review surfaces (stand in for GitHub): a pull request's conversation
 * page, and a single pull request comment shown large (e.g. a bot's report).
 */

import { avatar, blocks, esc, glyph } from "../html"
import { defineKind } from "../kind"
import { records, strings } from "../params"

export interface PrComment {
  author: string
  bot?: boolean
  time: string
  body: string
  reactions?: { emoji: string; count: number }[]
}

export interface PrCheck {
  name: string
  /** success | failure | pending */
  status: string
}

export interface GithubPrParams {
  owner: string
  repo: string
  number: number
  title: string
  author: string
  /** open | draft | merged | closed */
  state: string
  base: string
  head: string
  body: string
  labels: string[]
  commits: number
  filesChanged: number
  additions: number
  deletions: number
  checks: PrCheck[]
  comments: PrComment[]
  openedAgo: string
}

const PR_STATES: Record<string, { label: string; cls: string }> = {
  open: { label: "Open", cls: "ok" },
  draft: { label: "Draft", cls: "muted" },
  merged: { label: "Merged", cls: "merged" },
  closed: { label: "Closed", cls: "bad" },
}

const SHARED_CSS = `.gh-top{display:flex;align-items:center;gap:14px;padding:12px 32px;background:var(--surface-2);border-bottom:1px solid var(--border)}
.gh-top .crumb{color:var(--muted)}.gh-top .crumb strong{color:var(--text)}
.gh-wrap{max-width:1180px;margin:0 auto;padding:28px 32px}
.gh-title{font-size:28px;font-weight:500;margin:0;letter-spacing:-.01em}.gh-title span{color:var(--subtle);font-weight:400}
.gh-sub{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin:10px 0 20px;color:var(--muted)}
.gh-state{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:5px 12px;font-weight:600;color:var(--surface);font-size:13px}
.gh-state .glyph{width:15px;height:15px}.gh-state.ok{background:var(--ok)}.gh-state.bad{background:var(--bad)}.gh-state.muted{background:var(--subtle)}.gh-state.merged{background:var(--merged)}
.gh-ref{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--accent-soft);color:var(--accent);border-radius:6px;padding:2px 6px}
.gh-comment{display:flex;gap:14px;margin-bottom:18px}
.gh-box{flex:1;min-width:0;border:1px solid var(--border);border-radius:8px;background:var(--surface)}
.gh-box header{display:flex;align-items:center;gap:8px;padding:9px 14px;background:var(--surface-2);border-bottom:1px solid var(--border);border-radius:8px 8px 0 0;color:var(--muted);font-size:13px}
.gh-box header strong{color:var(--text)}.gh-bot{font-size:11px;border:1px solid var(--border);border-radius:999px;padding:0 6px;color:var(--muted)}
.gh-body{padding:14px 16px}.gh-react{display:flex;gap:6px;padding:0 16px 12px}.gh-react span{border:1px solid var(--border);border-radius:999px;padding:1px 8px;font-size:12px;color:var(--muted)}`

function stateBadge(state: string): string {
  const s = PR_STATES[state]
  if (!s) {
    throw new TypeError(
      `state must be one of ${Object.keys(PR_STATES).join(", ")}`
    )
  }
  const icon = state === "merged" ? "merge" : "branch"
  return `<span class="gh-state ${s.cls}">${glyph(icon)}${s.label}</span>`
}

function comment(c: Record<string, unknown>, size = 40): string {
  const reactions = records(c.reactions)
    .map((r) => `<span>${esc(r.emoji)} ${esc(r.count)}</span>`)
    .join("")
  return `<article class="gh-comment">${avatar(c.author, size)}<div class="gh-box">
<header><strong>${esc(c.author)}</strong>${c.bot === true ? '<span class="gh-bot">bot</span>' : ""}<span>commented ${esc(c.time)}</span></header>
<div class="gh-body">${blocks(c.body)}</div>${reactions ? `<div class="gh-react">${reactions}</div>` : ""}</div></article>`
}

function topBar(mark: string, owner: string, repo: string): string {
  return `<header class="gh-top">${mark}<span class="crumb">${esc(owner)} / <strong>${esc(repo)}</strong></span></header>`
}

const PR_DEFAULTS: GithubPrParams = {
  owner: "tidewater",
  repo: "ledger-shop",
  number: 128,
  title: "Bulk-invoice clients from a CSV",
  author: "mara-quill",
  state: "open",
  base: "main",
  head: "feat/bulk-invoices",
  body: "Adds a CSV import to the invoices page.\n\n- Parses name, email and amount columns\n- Shows a preview before anything is sent\n- Skips rows with a missing email",
  labels: ["feature", "invoices"],
  commits: 4,
  filesChanged: 7,
  additions: 312,
  deletions: 41,
  checks: [
    { name: "ci / typecheck", status: "success" },
    { name: "ci / test", status: "success" },
    { name: "simulator / videos", status: "pending" },
  ],
  comments: [
    {
      author: "jun-okafor",
      time: "2 hours ago",
      body: "Nice. Could the preview show the **total** across all rows?",
    },
  ],
  openedAgo: "3 hours ago",
}

export const githubPr = defineKind<GithubPrParams>({
  kind: "github-pr",
  service: "github",
  defaults: PR_DEFAULTS,
  title: (p) => `${p.title} · Pull request #${p.number} · ${p.owner}/${p.repo}`,
  css: `${SHARED_CSS}
.gh-tabs{display:flex;gap:4px;border-bottom:1px solid var(--border);margin-bottom:24px}
.gh-tabs span{padding:8px 14px;color:var(--muted);border-bottom:2px solid transparent}.gh-tabs span.on{color:var(--text);font-weight:600;border-color:var(--accent)}
.gh-tabs b{font-weight:500;background:var(--surface-2);border-radius:999px;padding:0 7px;margin-left:6px;font-size:12px}
.gh-grid{display:grid;grid-template-columns:1fr 260px;gap:32px}
.gh-side h4{font-size:12px;color:var(--muted);margin:0 0 8px;font-weight:600}.gh-side section{padding-bottom:14px;margin-bottom:14px;border-bottom:1px solid var(--border)}
.gh-label{display:inline-block;font-size:12px;font-weight:500;border-radius:999px;padding:1px 9px;margin:0 4px 4px 0;background:var(--accent-soft);color:var(--accent)}
.gh-diff{font-weight:600}.gh-add{color:var(--ok)}.gh-del{color:var(--bad)}
.gh-checks{border:1px solid var(--border);border-radius:8px;background:var(--surface);margin-left:54px}
.gh-checks div{display:flex;align-items:center;gap:10px;padding:9px 14px;border-top:1px solid var(--border);font-size:13px}.gh-checks div:first-child{border-top:0;font-weight:600}
.gh-dot{width:10px;height:10px;border-radius:50%;flex:none}.gh-dot.success{background:var(--ok)}.gh-dot.failure{background:var(--bad)}.gh-dot.pending{background:var(--warn)}
@media (max-width: 900px){.gh-grid{grid-template-columns:1fr}.gh-checks{margin-left:0}}`,
  body(p, ctx) {
    const checks = records(p.checks)
    const failing = checks.filter((c) => c.status === "failure").length
    const pending = checks.filter((c) => c.status === "pending").length
    const summary = failing
      ? `${failing} failing check${failing === 1 ? "" : "s"}`
      : pending
        ? `${pending} check${pending === 1 ? "" : "s"} in progress`
        : "All checks have passed"
    const checkRows = checks
      .map((c) => {
        const status = ["success", "failure", "pending"].includes(
          String(c.status)
        )
          ? String(c.status)
          : "pending"
        return `<div><span class="gh-dot ${status}" aria-hidden="true"></span><span>${esc(c.name)}</span><span style="margin-left:auto;color:var(--muted)">${status === "success" ? "Successful" : status === "failure" ? "Failing" : "In progress"}</span></div>`
      })
      .join("")
    const labels = strings(p.labels)
      .map((l) => `<span class="gh-label">${esc(l)}</span>`)
      .join("")
    const opening = { author: p.author, time: p.openedAgo, body: p.body }
    return `${topBar(ctx.brand.mark("review", "Code review"), p.owner, p.repo)}
<main class="gh-wrap">
<h1 class="gh-title">${esc(p.title)} <span>#${esc(p.number)}</span></h1>
<div class="gh-sub">${stateBadge(p.state)}<span><strong>${esc(p.author)}</strong> wants to merge ${esc(p.commits)} commit${p.commits === 1 ? "" : "s"} into <span class="gh-ref">${esc(p.base)}</span> from <span class="gh-ref">${esc(p.head)}</span></span></div>
<nav class="gh-tabs" aria-label="Pull request"><span class="on">Conversation<b>${esc(records(p.comments).length)}</b></span><span>Commits<b>${esc(p.commits)}</b></span><span>Checks<b>${esc(checks.length)}</b></span><span>Files changed<b>${esc(p.filesChanged)}</b></span></nav>
<div class="gh-grid"><div>
${comment(opening)}
${records(p.comments)
  .map((c) => comment(c))
  .join("")}
${checks.length ? `<div class="gh-checks" aria-label="Checks"><div>${esc(summary)}</div>${checkRows}</div>` : ""}
</div>
<aside class="gh-side">
<section><h4>Reviewers</h4><span style="color:var(--muted)">No reviews yet</span></section>
<section><h4>Labels</h4>${labels || '<span style="color:var(--muted)">None yet</span>'}</section>
<section><h4>Changes</h4><span class="gh-diff"><span class="gh-add">+${esc(p.additions)}</span> <span class="gh-del">−${esc(p.deletions)}</span></span> <span style="color:var(--muted)">in ${esc(p.filesChanged)} files</span></section>
</aside></div></main>`
  },
})

export interface GithubPrCommentParams {
  owner: string
  repo: string
  number: number
  title: string
  /** open | draft | merged | closed */
  state: string
  author: string
  bot: boolean
  time: string
  body: string
  reactions: { emoji: string; count: number }[]
}

export const githubPrComment = defineKind<GithubPrCommentParams>({
  kind: "github-pr-comment",
  service: "github",
  defaults: {
    owner: "tidewater",
    repo: "ledger-shop",
    number: 128,
    title: "Bulk-invoice clients from a CSV",
    state: "open",
    author: "ledgerly-bot",
    bot: true,
    time: "just now",
    body: "**Simulator check passed.** 6 of 6 demo videos still match the app.\n\n- `bulk-invoice.mp4` re-cut: the Import button moved\n- 5 videos unchanged\n\nPreview the new cut before merging.",
    reactions: [{ emoji: "🎉", count: 2 }],
  },
  title: (p) => `${p.title} · Pull request #${p.number} · ${p.owner}/${p.repo}`,
  css: `${SHARED_CSS}
.gh-focus{max-width:860px;margin:0 auto;padding:40px 32px}.gh-focus .gh-title{font-size:22px}
.gh-focus .gh-comment{margin-top:24px}.gh-focus .gh-body{font-size:15px;padding:18px 20px}`,
  body(p, ctx) {
    return `${topBar(ctx.brand.mark("review", "Code review"), p.owner, p.repo)}
<main class="gh-focus">
<h1 class="gh-title">${esc(p.title)} <span>#${esc(p.number)}</span></h1>
<div class="gh-sub">${stateBadge(p.state)}</div>
${comment({ author: p.author, bot: p.bot, time: p.time, body: p.body, reactions: p.reactions }, 44)}
</main>`
  },
})
