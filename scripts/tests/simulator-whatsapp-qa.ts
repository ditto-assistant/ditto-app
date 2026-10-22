/** Browser QA for catalog-only and populated WhatsApp chats in V2 Apps mode.
 * Run against `bun run simulator -- --host 127.0.0.1 --port 3027`.
 * Data is synthetic; no real WhatsApp account is used.
 */
import { chromium } from "playwright"

const baseURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3027/"
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors: string[] = []
page.on("pageerror", (error) => errors.push(error.message))

// A tiny valid PNG, returned for both synthetic peer and group photo routes.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==",
  "base64"
)
await page.route(/\/connectors\/whatsapp\/avatars\//, (route) =>
  route.fulfill({ status: 200, contentType: "image/png", body: png })
)

try {
  await page.goto(baseURL)
  await page.getByText("Chats", { exact: true }).first().waitFor()
  await page.evaluate(async () => {
    const modulePath = "/src/simulator/mockChatState.ts"
    const state = (await import(
      /* @vite-ignore */ modulePath
    )) as typeof import("../../src/simulator/mockChatState")
    const now = new Date().toISOString()
    const metadata = (threadId: string, threadKind: string) => ({
      source: "whatsapp",
      provider: "whatsapp",
      logoKey: "whatsapp",
      connector: "WhatsApp",
      threadId,
      threadKind,
    })
    state.simulatorSessions.unshift(
      {
        id: "external:whatsapp-qa-empty",
        type: "external",
        title: "Old WhatsApp DM",
        status: "active",
        pinned: false,
        metadata: metadata("15551234567@s.whatsapp.net", "dm"),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "external:whatsapp-qa-group",
        type: "external",
        title: "Project WhatsApp Group",
        status: "active",
        pinned: false,
        metadata: metadata("123456789@g.us", "group"),
        createdAt: now,
        updatedAt: now,
      }
    )
    state.simulatorConnectorThreadMessages.set(
      "external:whatsapp-qa-group",
      state.simulatorConnectorThreadMessages
        .get("external:telegram-sim-1")
        ?.slice(0, 2) ?? []
    )
    const simulator = window.__dittoSimulator
    if (!simulator) throw new Error("Simulator controls unavailable")
    simulator.setEndpointOverride("/backfill-whatsapp", {
      method: "POST",
      status: 200,
      body: { imported: 0 },
    })
    await simulator.refetchChatSidebar()
  })

  const whatsapp = page.getByRole("region", { name: "WhatsApp" })
  await whatsapp.waitFor()
  await whatsapp.getByRole("button", { name: "Expand WhatsApp chats" }).click()
  const dm = whatsapp.getByRole("button", {
    name: "Old WhatsApp DM on whatsapp",
  })
  const group = whatsapp.getByRole("button", {
    name: "Project WhatsApp Group on whatsapp",
  })
  await dm.locator("img").waitFor()
  await group.locator("img").waitFor()
  await page.screenshot({ path: "/tmp/whatsapp-qa-apps.png" })

  await dm.click()
  await page
    .getByText(/WhatsApp may not provide messages from before this connection/)
    .waitFor()
  await page.getByRole("button", { name: "Try importing history" }).waitFor()
  await page.screenshot({ path: "/tmp/whatsapp-qa-empty.png" })

  await group.click()
  await page.getByTestId("v2-connector-chat").waitFor()
  await page
    .getByText(/ok launch checklist time/)
    .first()
    .waitFor()
  await page.screenshot({ path: "/tmp/whatsapp-qa-populated.png" })

  if (errors.length) throw new Error(`Browser errors: ${errors.join(" | ")}`)
  console.log(
    "PASS: synthetic WhatsApp DM/group photos, empty recovery, populated transcript"
  )
  console.log(
    "Screenshots: /tmp/whatsapp-qa-apps.png, /tmp/whatsapp-qa-empty.png, /tmp/whatsapp-qa-populated.png"
  )
} finally {
  await browser.close()
}
