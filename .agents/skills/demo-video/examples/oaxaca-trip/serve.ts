/**
 * Serves the phone side of "One sentence to Oaxaca" for the iOS Simulator:
 *
 *   /                      site/messages.html (Theo's Google Messages render)
 *   /inbox                 site/inbox.html (the email source insert)
 *   /s/<capability>        the page Ditto saved, byte for byte the scenario's
 *                          src/simulator/scenarios/oaxacaTripPage.html
 *   /cue                   GET: the delivery step the phone should show;
 *                          POST /cue?n=1 delivers Maya's message (the
 *                          recorder's stand-in for the network; every tap and
 *                          scroll on the phone stays a real touch)
 *
 * The simulator shares the host's network, so Safari in it opens
 * http://127.0.0.1:<port>/. Loopback only; nothing here is public.
 *
 * usage: bun serve.ts [port]   (default 3051)
 */
import { readFileSync } from "node:fs"
import { join, normalize, resolve } from "node:path"
import { OAXACA_SHARE_URL } from "../../../../../src/simulator/scenarios/oaxacaTripShare"

const here = import.meta.dir
const site = join(here, "site")
const page = resolve(here, "../../../../../src/simulator/scenarios/oaxacaTripPage.html")
const port = Number(process.argv[2] ?? 3051)
const link = new URL(OAXACA_SHARE_URL).pathname

const types: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  svg: "image/svg+xml",
  js: "text/javascript; charset=utf-8",
}

let cue = 0

Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch(req) {
    const path = new URL(req.url).pathname
    const headers = { "Cache-Control": "no-store" }
    if (path === "/cue") {
      if (req.method === "POST") cue = Number(new URL(req.url).searchParams.get("n") ?? 0)
      return Response.json({ n: cue }, { headers })
    }
    if (path === link)
      return new Response(readFileSync(page), { headers: { ...headers, "Content-Type": types.html } })
    if (path === "/" || path === "/inbox") {
      const file = path === "/" ? "messages.html" : "inbox.html"
      const html = readFileSync(join(site, file), "utf8").replace("<html lang=\"en\">", `<html lang="en" data-link="${link}">`)
      return new Response(html, { headers: { ...headers, "Content-Type": types.html } })
    }
    const file = normalize(join(site, path))
    if (!file.startsWith(site)) return new Response("not found", { status: 404 })
    try {
      return new Response(readFileSync(file), {
        headers: { ...headers, "Content-Type": types[file.split(".").pop() ?? ""] ?? "application/octet-stream" },
      })
    } catch {
      return new Response("not found", { status: 404 })
    }
  },
})
console.log(`oaxaca phone site on http://127.0.0.1:${port}/`)
