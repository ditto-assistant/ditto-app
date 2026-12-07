/**
 * Builds site/share.html: a local render of the public share page Theo opens
 * (share.heyditto.ai/s/<id>), for the "Publish a link" demo. The markup
 * mirrors the backend's share service (cmd/share/templates/layout.templ and
 * ArtifactMarkdown in artifact.templ), styled by its compiled Tailwind build
 * (site/share.css). The document is the simulator fixture Maya publishes, so
 * both sides of the video show the same words.
 *
 * usage: bun .ditto/videos/publish-a-link/site/build.ts
 */
import { writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { marked } from "marked"

import { PUBLISH_A_LINK_TRIP } from "../../../../src/simulator/scenarios/publishALink"

const TITLE = "Oaxaca long weekend"
const USERNAME = "mayarivera"
const UPDATED = "Dec 7, 2026"

const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!
  )

const body = await marked.parse(PUBLISH_A_LINK_TRIP)

const html = `<!DOCTYPE html>
<html lang="en" data-appearance-theme="light">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>${esc(TITLE)} - Ditto</title>
<link rel="preconnect" href="https://fonts.googleapis.com"/>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lora:wght@500;600;700&display=swap"/>
<link rel="stylesheet" href="share.css"/>
</head>
<body>
<div class="mx-auto w-full max-w-[920px] flex-1 px-5 py-12 max-sm:px-4 max-sm:py-8">
  <div class="mx-auto mb-8 max-w-2xl text-center">
    <h1 class="text-3xl font-bold leading-tight max-sm:text-2xl">${esc(TITLE)}</h1>
    <p class="mt-3 text-muted-foreground">Shared by <a href="#" class="font-semibold text-link no-underline hover:text-primary">@${USERNAME}</a></p>
    <p class="mt-2 text-sm text-muted-foreground">Updated ${UPDATED}</p>
  </div>
  <div class="copy-markdown mb-3 flex justify-end">
    <button type="button" class="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-transparent px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground">
      <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path></svg>
      <span aria-live="polite">Copy markdown</span>
    </button>
  </div>
  <div class="mb-6 w-full rounded-lg border border-border bg-card p-[clamp(1.25rem,3vw,2.5rem)] shadow-paper max-sm:p-4">
    <div class="markdown-body document-body">
${body}
    </div>
  </div>
</div>
<footer class="border-t border-border bg-card px-4 py-8 text-center">
  <p class="mb-3 text-sm text-muted-foreground">Made with <a href="#" class="font-medium text-link no-underline hover:text-primary">Ditto</a></p>
  <a href="#" class="cta">Join Ditto</a>
</footer>
</body>
</html>
`

writeFileSync(resolve(import.meta.dir, "share.html"), html)
console.log("wrote share.html")
