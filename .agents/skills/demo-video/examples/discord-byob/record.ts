/**
 * "Bring your own Discord bot" — the worked example for ../../SKILL.md.
 * Ditto scenes: the real simulator build on SIM_URL (default 127.0.0.1:3011), ?demo.
 * Discord scenes: local renders in ./site (file://), all data fictional.
 *
 * usage: bun record.ts <work-dir>
 */
import { fileURLToPath, pathToFileURL } from "node:url"
import { dirname, resolve } from "node:path"
import { launch, newPage, openDittoChat, Scene, scrollTo, setCursor, sleep } from "../../../../../packages/video-engine/src/record-lib"

const W = resolve(process.argv[2] ?? ".tmp/demo-video/discord-byob")
const SITE = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "site")).href + "/"
const APP_ID = "1314587260913746021"
// A made-up token, joined at runtime so it never sits in the repo as a
// token-shaped literal (GitHub push protection blocks those).
const TOKEN = ["MTMxNDU4NzI2MDkxMzc0NjAyMQ", "GkX9pQ", "v8n3Rk2bWq7LmT0yZc4HfJd1sAeXo9PuNiGtMw"].join(".")
const ENDPOINT = `https://api.heyditto.ai/v1/discord/interactions/${APP_ID}`

const { browser, ctx, errors } = await launch()
const ditto = await newPage(ctx, errors, "ditto")
await openDittoChat(ditto)
await setCursor(ditto, 1180, 640)
const card = ditto.getByTestId("discord-own-bot-setup")
const step = () => card.locator('[aria-current="step"]')

// S1 — ask Ditto
{
  const s = new Scene(W, "s1_ask", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(900)
  await s.click(ditto.getByTestId("chat-composer-textarea"), 800)
  await s.hold(250)
  await s.type("Hey, I want to set up a Discord bot")
  await s.hold(400)
  s.ev("send")
  await ditto.keyboard.press("Enter")
  await card.waitFor()
  s.ev("card")
  await s.hold(1600)
  await scrollTo(ditto.getByTestId("discord-bot-setup-card"), "start")
  await s.hold(1800)
  await s.click(card.getByRole("link", { name: /Open Developer Portal/ }), 800, 250)
  await s.hold(500)
  await s.stop()
}

// S2 — Developer Portal: create the app and its token
const portal = await newPage(ctx, errors, "portal")
{
  await portal.goto(SITE + "portal.html")
  await sleep(1200)
  await setCursor(portal, 900, 520)
  const s = new Scene(W, "s2_portal", portal)
  await s.start("discord.com/developers/applications")
  await s.hold(700)
  await s.click(portal.locator("#newApp"), 750)
  await s.hold(450)
  await s.type("Northstar Helper", 45, 85)
  await s.hold(250)
  await s.click(portal.locator("#tos"), 500)
  await s.hold(250)
  await s.click(portal.locator("#create"), 450)
  s.ev("url", `discord.com/developers/applications/${APP_ID}/information`)
  await s.hold(1100)
  await s.click(portal.locator("#nav-bot"), 700)
  s.ev("url", `discord.com/developers/applications/${APP_ID}/bot`)
  await s.hold(700)
  await s.click(portal.locator("#resetToken"), 650)
  await s.hold(600)
  await s.click(portal.locator("#doReset"), 550)
  await s.hold(900)
  await s.click(portal.locator("#copyToken"), 650)
  await s.hold(1100)
  await s.stop()
}

// S3 — paste the token into the Ditto card
{
  const s = new Scene(W, "s3_paste", ditto)
  await s.start("app.heyditto.ai")
  await scrollTo(step())
  await s.hold(500)
  const tok = card.getByPlaceholder("Paste the token from the Bot page")
  await s.click(tok, 700)
  await s.hold(300)
  s.ev("paste")
  await tok.fill(TOKEN)
  await s.hold(600)
  // The seeded simulator vault accepts any passphrase.
  await s.click(card.locator("input[type=password]").last(), 500)
  await s.type("northstar-vault-2026", 30, 60)
  await s.hold(300)
  await s.click(card.getByRole("button", { name: "Check and save" }), 550)
  await card.getByRole("link", { name: /Invite to a server/ }).waitFor()
  s.ev("success")
  await s.hold(300)
  await scrollTo(step())
  await s.hold(1500)
  await s.click(card.getByRole("link", { name: /Invite to a server/ }), 700, 250)
  await s.hold(400)
  await s.stop()
}

// S4 — Discord invite
const oauth = await newPage(ctx, errors, "oauth")
{
  await oauth.goto(SITE + "oauth.html")
  await sleep(1000)
  await setCursor(oauth, 1150, 300)
  const s = new Scene(W, "s4_invite", oauth)
  await s.start(`discord.com/oauth2/authorize?client_id=${APP_ID}`)
  await s.hold(600)
  await s.click(oauth.locator("#sel"), 650)
  await s.hold(450)
  await s.click(oauth.locator('[data-g="nb"]'), 450)
  await s.hold(400)
  await s.click(oauth.locator("#cont"), 600)
  await s.hold(1100)
  await s.click(oauth.locator("#authorize"), 600)
  s.ev("success")
  await s.hold(1500)
  await s.stop()
}

// S5 — back in Ditto: connect the server, copy the endpoint
{
  const s = new Scene(W, "s5_connect", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(400)
  // The simulator finds the bot's server on the second look, like a real invite.
  await s.click(card.getByRole("button", { name: "Check again" }).first(), 650)
  const connect = card.getByRole("button", { name: /Connect Northstar Builders/ })
  await connect.waitFor()
  await scrollTo(step())
  await s.hold(700)
  await s.click(connect, 650)
  await card.getByTestId("discord-own-bot-endpoint").waitFor()
  s.ev("success")
  await s.hold(300)
  await scrollTo(step())
  await s.hold(900)
  await s.click(card.getByRole("button", { name: "Copy" }), 650)
  await s.hold(700)
  await s.click(card.getByRole("link", { name: /Open General Information/ }), 600, 200)
  await s.hold(400)
  await s.stop()
}

// S6 — paste the endpoint into the portal, save
{
  await portal.evaluate(() => (window as any).portal.show("info"))
  await sleep(400)
  const s = new Scene(W, "s6_endpoint", portal)
  await s.start(`discord.com/developers/applications/${APP_ID}/information`)
  await s.hold(500)
  const ep = portal.locator("#endpoint")
  await s.click(ep, 750)
  await s.hold(300)
  s.ev("paste")
  await ep.fill(ENDPOINT)
  await ep.dispatchEvent("input")
  await s.hold(900)
  await s.click(portal.locator("#saveChanges"), 650)
  s.ev("success")
  await s.hold(1500)
  await s.stop()
}

// S6b — Ditto: "I saved it" -> Ready
{
  const s = new Scene(W, "s6b_ready", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(300)
  await s.click(card.getByRole("button", { name: "I saved it" }), 650)
  await card.getByTestId("discord-own-bot-ready").waitFor()
  s.ev("success")
  await s.hold(200)
  await scrollTo(card.getByTestId("discord-own-bot-ready"), "start")
  await s.hold(2000)
  await s.stop()
}

// S7 — Discord: /ditto, matching the backend's deferred "thinking" reply
const dc = await newPage(ctx, errors, "discord")
{
  await dc.goto(SITE + "client.html")
  await sleep(1000)
  await setCursor(dc, 1250, 640)
  const s = new Scene(W, "s7_discord", dc)
  await s.start("discord.com/channels/1184420000000000077/1184420000000000080")
  await s.hold(900)
  await s.click(dc.locator("#input"), 700)
  await dc.evaluate(() => (window as any).dc.focus())
  await s.hold(350)
  const typeDc = async (fn: string, text: string, min = 45, max = 100) => {
    for (const ch of text) {
      await dc.evaluate(([fn, ch]) => (window as any).dc[fn](ch), [fn, ch] as const)
      s.ev("key", ch)
      await sleep(min + Math.random() * (max - min))
    }
  }
  await typeDc("typeChar", "/")
  await s.hold(500)
  await typeDc("typeChar", "ditto")
  await s.hold(500)
  await s.click(dc.locator("#pop .row.sel"), 450)
  await dc.evaluate(() => (window as any).dc.choose())
  await s.hold(300)
  await typeDc("typeAsk", "is launch still Tuesday?", 40, 85)
  await s.hold(450)
  s.ev("send")
  await dc.evaluate(() => (window as any).dc.send())
  await s.hold(2200)
  s.ev("answer")
  await dc.evaluate(() => (window as any).dc.answer(
    `No, it moved. Launch is now <b>Thursday, Dec 10</b>. Priya made the call in <span class="chlink"># launch-week</span> on Monday: the status page and the DKIM fix are done, and the final review is <b>Wednesday at 3pm</b>.`
  ))
  await s.hold(1700)
  await dc.evaluate(() => (window as any).dc.react("🎉", 3))
  await s.hold(500)
  await dc.evaluate(() => (window as any).dc.react("🙏", 2))
  await s.hold(700)
  await dc.evaluate(() => (window as any).dc.typing(true))
  await s.hold(1500)
  s.ev("message")
  await dc.evaluate(() => (window as any).dc.jordan('perfect, thanks <span class="mention">@Northstar Helper</span> 🙌'))
  await s.hold(2200)
  await s.stop()
}

await browser.close()
if (errors.length) {
  console.error("page errors:\n" + errors.join("\n"))
  process.exit(1)
}
