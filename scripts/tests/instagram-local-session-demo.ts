/**
 * Drives the real Instagram page script against a fixture session and
 * screenshots the receipts. Cookies stay in the page env and must not
 * appear in the screenshot text.
 *
 * Run: bun scripts/tests/instagram-local-session-demo.ts
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import path from "node:path"
import { chromium } from "playwright"
import {
  runInstagramPageCall,
  sanitizeInstagramResult,
} from "../../desktop/instagramSession"

const CSRF = "csrf-secret-value-do-not-leak"
const SESSION = "session-secret-value-do-not-leak"
const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
const OUT =
  process.env.INSTAGRAM_DEMO_OUT ??
  path.join(process.cwd(), "artifacts", "instagram-local-session")

function fixtureFetch(kind: "single" | "carousel" | "scheduled"): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes("rupload")) return new Response("{}", { status: 200 })
    if (kind === "scheduled" && url.includes("configure")) {
      return Response.json({
        status: "fail",
        message: "schedule not available for this account",
      })
    }
    const code = kind === "carousel" ? "Caro01" : "OnePost"
    const pk = kind === "carousel" ? "77" : "42"
    return Response.json({
      status: "ok",
      media: { pk, code },
      user: { email: "hidden@example.com" },
      sessionid: SESSION,
    })
  }) as typeof fetch
}

async function publish(kind: "single" | "carousel" | "scheduled") {
  const images = [
    { name: "harbor.png", mimeType: "image/png" as const, base64: TINY_PNG },
  ]
  if (kind !== "single") {
    images.push({ name: "studio.png", mimeType: "image/png", base64: TINY_PNG })
  }
  const raw = await runInstagramPageCall(
    "publish",
    {
      caption:
        kind === "scheduled"
          ? "Scheduled from the Ditto browser profile."
          : kind === "carousel"
            ? "Carousel from the local Instagram session."
            : "Posted from the local Instagram session.",
      images,
      ...(kind === "scheduled" ? { scheduledPublishTime: 1_900_000_000 } : {}),
    },
    {
      fetch: fixtureFetch(kind),
      cookieHeader: `csrftoken=${CSRF}; sessionid=${SESSION}`,
      hostname: "www.instagram.com",
      allowedHosts: ["www.instagram.com", "instagram.com"],
    }
  )
  return sanitizeInstagramResult(raw)
}

function pageHtml(cards: { title: string; body: string }[]): string {
  const blocks = cards
    .map(
      (card) => `<article>
        <p class="kicker">Ditto browser profile · instagram.com</p>
        <h2>${card.title}</h2>
        <p>${card.body}</p>
      </article>`
    )
    .join("")
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Instagram local session</title>
  <style>
    body { font-family: Georgia, serif; background: #f6f3ee; color: #1c1917; margin: 0; }
    main { max-width: 720px; margin: 40px auto; display: grid; gap: 16px; }
    article { background: white; border: 1px solid #e7e5e4; border-radius: 16px; padding: 20px 24px; }
    .kicker { letter-spacing: .04em; text-transform: uppercase; font-size: 12px; color: #78716c; font-family: ui-sans-serif, system-ui; }
    h2 { margin: 0 0 8px; font-size: 28px; }
    p { margin: 0; line-height: 1.45; }
  </style>
</head>
<body>
  <main>${blocks}</main>
</body>
</html>`
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      if (!address || typeof address === "string") {
        reject(new Error("no port"))
        return
      }
      const { port } = address
      server.close(() => resolve(port))
    })
  })
}

const single = await publish("single")
const carousel = await publish("carousel")
const scheduled = await publish("scheduled")
const dumped = JSON.stringify({ single, carousel, scheduled })
if (
  dumped.includes(CSRF) ||
  dumped.includes(SESSION) ||
  dumped.includes("hidden@example.com")
) {
  throw new Error("receipt leaked session material")
}

mkdirSync(OUT, { recursive: true })
const html = pageHtml([
  {
    title: "Single photo",
    body: `${single.code} · ${single.permalink ?? ""}`,
  },
  {
    title: "Carousel",
    body: `${carousel.code} · ${carousel.permalink ?? ""}`,
  },
  {
    title: "Schedule held on this computer",
    body: `${scheduled.code}. Instagram would not hold the time, so Desktop keeps the post locally. No cookie left the profile.`,
  },
])
const htmlPath = path.join(OUT, "instagram-local-session.html")
writeFileSync(htmlPath, html)

const port = await freePort()
const server = Bun.serve({
  port,
  hostname: "127.0.0.1",
  fetch() {
    return new Response(html, { headers: { "content-type": "text/html" } })
  },
})

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({
  viewport: { width: 960, height: 720 },
  recordVideo: { dir: OUT, size: { width: 960, height: 720 } },
})
const page = await context.newPage()
await page.goto(`http://127.0.0.1:${port}/`)
await page.screenshot({
  path: path.join(OUT, "instagram-local-session.png"),
  fullPage: true,
})
await page.waitForTimeout(600)
const video = page.video()
await context.close()
const videoPath = video ? await video.path() : ""
await browser.close()
server.stop()
console.log(
  JSON.stringify(
    {
      single,
      carousel,
      scheduled,
      screenshot: path.join(OUT, "instagram-local-session.png"),
      video: videoPath,
    },
    null,
    2
  )
)
