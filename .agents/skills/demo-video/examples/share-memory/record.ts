/**
 * "Share your memory with a friend": Knowledge Graph Sharing, both sides.
 * Every scene is the real simulator build on SIM_URL (default 127.0.0.1:3011), ?demo. Each
 * person gets their own browser context (simulator state lives in the page,
 * and the two would otherwise share the app's persisted cache):
 *   Maya  ?scenario=share-memory         private Personal Space, Sam a friend
 *   Sam   ?scenario=share-memory-friend  Maya's share waiting in his inbox
 * See src/simulator/scenarios/shareMemory.ts. All people are fictional.
 *
 * usage: bun record.ts <work-dir>
 */
import { resolve } from "node:path"
import { launch, newContext, newPage, openDittoChat, Scene, scrollTo, setCursor, SIM_URL, sleep } from "../../../../../packages/video-engine/src/record-lib"

const W = resolve(process.argv[2] ?? ".tmp/demo-video/share-memory")
const SIM = `${SIM_URL}/`
const NOTE =
  "Remember my Lisbon picks: in Alfama, dinner at Tasca Sete Andorinhas. Get the grilled sardines and book ahead. Then sunset at Miradouro de Santa Luzia."
const QUESTION = "Where did Maya say to eat in Alfama?"

const { browser, ctx, errors } = await launch()

/** A Ditto reply bubble that has finished streaming and contains `text`. */
const reply = (page: Awaited<ReturnType<typeof newPage>>, text: string) =>
  page.locator("main").getByText(text, { exact: false }).last()

// ----- Maya -----
const maya = await newPage(ctx, errors, "maya")
await openDittoChat(maya, `${SIM}?demo&scenario=share-memory`)
await setCursor(maya, 1180, 640)

// S1: Maya tells her Ditto about Lisbon
{
  const s = new Scene(W, "s1_note", maya)
  await s.start("app.heyditto.ai")
  await s.hold(700)
  await s.click(maya.getByTestId("chat-composer-textarea"), 700)
  await s.hold(200)
  await s.type(NOTE, 22, 48)
  await s.hold(400)
  s.ev("send")
  await maya.keyboard.press("Enter")
  await reply(maya, "I'll remember it.").waitFor({ timeout: 20_000 })
  s.ev("answer")
  await s.hold(2600)
  await s.stop()
}

// S2: Settings -> Spaces & sharing, private by default
{
  const s = new Scene(W, "s2_settings", maya)
  await s.start("app.heyditto.ai")
  await s.hold(500)
  await s.click(maya.getByRole("button", { name: "Settings", exact: true }), 750)
  s.ev("url", "app.heyditto.ai/settings/account")
  await s.hold(900)
  await s.click(maya.getByText("Spaces & sharing", { exact: true }).first(), 650)
  s.ev("url", "app.heyditto.ai/settings/groups")
  await maya.getByRole("radiogroup", { name: "Space visibility" }).waitFor()
  await s.hold(700)
  await s.moveTo(maya.getByRole("radio", { name: "Private" }), 700)
  await s.hold(2600)
  await s.stop()
}

// S3: Specific friends -> @sampatel -> Share
{
  const s = new Scene(W, "s3_share", maya)
  await s.start("app.heyditto.ai/settings/groups")
  await s.hold(300)
  await s.click(maya.getByRole("radio", { name: "Specific friends" }), 650)
  const friend = maya.getByPlaceholder("@friend")
  await friend.waitFor()
  await s.hold(500)
  await s.click(friend, 600)
  await s.type("@sam", 70, 120)
  const pick = maya.getByRole("button", { name: /@sampatel/ })
  await pick.waitFor()
  await s.hold(600)
  await s.click(pick, 550)
  await s.hold(400)
  await s.click(maya.getByRole("button", { name: "Share", exact: true }), 600)
  await maya.getByRole("list", { name: "Friends your Space is shared with" }).getByText("Sam Patel").waitFor()
  s.ev("success")
  await s.hold(1600)
  await s.moveTo(maya.getByRole("button", { name: "Revoke" }), 900)
  await s.hold(1900)
  await s.stop()
}

// ----- Sam: his own browser, so nothing of Maya's tab carries over -----
const sam = await newPage(await newContext(browser), errors, "sam")
await openDittoChat(sam, `${SIM}?demo&scenario=share-memory-friend`)
await sam.getByRole("button", { name: "Settings", exact: true }).click()
await sleep(800)
await sam.getByText("Spaces & sharing", { exact: true }).first().click()
await sam.getByRole("radiogroup", { name: "Space visibility" }).waitFor()
await sleep(800)
const disclosure = sam.getByText("Shared memories", { exact: true })
await scrollTo(disclosure, "center")
await sleep(600)
await setCursor(sam, 1150, 300)

// S4: Sam's inbox -> Subscribe
{
  const s = new Scene(W, "s4_inbox", sam)
  await s.start("app.heyditto.ai/settings/groups")
  await s.hold(500)
  await s.click(disclosure, 700)
  const inbox = sam.getByRole("list", { name: "Spaces shared with you" })
  await inbox.waitFor()
  await sleep(200)
  await scrollTo(sam.getByText("Shared with you", { exact: true }).first(), "start")
  await s.hold(1400)
  await s.click(inbox.getByRole("button", { name: "Subscribe" }), 700)
  await sam.getByRole("list", { name: "Subscribed Spaces" }).getByText("Maya Rivera").waitFor()
  s.ev("success")
  await s.hold(2200)
  await s.stop()
}

// Back to a fresh Main Ditto chat between scenes, as openDittoChat does.
await sam.getByText("Back to Chats", { exact: true }).click()
await sam.getByRole("button", { name: "Ditto actions for Ditto" }).click()
await sam.getByRole("menuitem", { name: "New chat" }).click()
const composer = sam.getByTestId("chat-composer-textarea")
await composer.waitFor()
await sleep(1500)
await setCursor(sam, 1180, 640)

// S5: Sam asks his own Ditto
{
  const s = new Scene(W, "s5_ask", sam)
  await s.start("app.heyditto.ai")
  await s.hold(600)
  await s.click(composer, 650)
  await s.hold(200)
  await s.type(QUESTION, 40, 85)
  await s.hold(400)
  s.ev("send")
  await sam.keyboard.press("Enter")
  await reply(sam, "shared memory (@mayarivera)").waitFor({ timeout: 20_000 })
  s.ev("answer")
  await s.hold(400)
  // Rest the cursor beside the answer, not on it.
  const box = await reply(sam, "shared memory (@mayarivera)").boundingBox()
  await s.moveTo({ x: 1420, y: (box?.y ?? 300) - 30 }, 900)
  await s.hold(3600)
  await s.stop()
}

await browser.close()
if (errors.length) {
  console.error("page errors:\n" + errors.join("\n"))
  process.exit(1)
}
