import { chromium } from "playwright"
const out = "/tmp/claude-0/-home-user/f7df0968-e5c9-53d6-9edb-71466777f22f/scratchpad"
const b = await chromium.launch({ headless: true })
const p = await b.newPage({ viewport: { width: 1280, height: 900 } })
let feats = null
p.on("response", async (r) => {
  if (r.url().includes("/api/v5/features")) { try { feats = await r.json() } catch {} }
})
await p.goto("http://127.0.0.1:3007/", { waitUntil: "domcontentloaded" })
await p.waitForTimeout(6000)
console.log("gen_ui feature:", feats?.features?.gen_ui)
const info = await p.evaluate(() => {
  const el = document.querySelector(".v2-chat-transcript-layer")
  const stage = document.querySelector(".v2-chat-card-stage")
  if (!el) return { found: false, stage: !!stage }
  const cs = getComputedStyle(el)
  return {
    found: true,
    className: el.className,
    opacity: cs.opacity,
    pointerEvents: cs.pointerEvents,
    ariaHidden: el.getAttribute("aria-hidden"),
    msgs: document.querySelectorAll(".chat-message-row").length,
  }
})
console.log(JSON.stringify(info, null, 2))
await p.screenshot({ path: `${out}/genui-black.png` })
await b.close()
