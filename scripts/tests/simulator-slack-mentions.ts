/** DITTO-2715: run the real connector renderer against Slack group-DM entities. */
import { chromium } from "playwright"

const base = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) {
  throw new Error("Simulator only")
}
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
  args: ["--no-sandbox"],
})
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  })
  await page.goto(`${base}/?scenario=large-account`, {
    waitUntil: "domcontentloaded",
  })
  await page.waitForFunction(() => !!window.__dittoSimulator?.openThread)
  const session = "external:slack-sim-frontend"
  await page.evaluate(async (session) => {
    window.__dittoSimulator!.setEndpointOverride(
      new RegExp(`connector-threads/${encodeURIComponent(session)}/messages`),
      {
        method: "GET",
        status: 200,
        body: {
          messages: [
            {
              id: "mention-report",
              messageId: "Ggroup:1.0",
              senderId: "UPEYTON",
              senderName: "Peyton",
              isFromSelf: true,
              sentAt: "2026-11-06T19:24:00Z",
              text: "<@U0B08KTL8FN> <@U0B030MQMGE> re-review request: <https://github.com/ditto-assistant/heyditto-stack/pull/173|PR>\n\n`<@U0B08KTL8FN>` <@UUNKNOWN>",
              mentionNames: {
                U0B08KTL8FN: "Omar Barazanji",
                U0B030MQMGE: "Nick Anderson",
              },
            },
          ],
          hasMore: false,
        },
      }
    )
    await window.__dittoSimulator!.openThread(session)
  }, session)
  const bubble = page.locator(
    '[data-message-id="Ggroup:1.0"] .connector-bubble'
  )
  await bubble.waitFor({ state: "visible" })
  const text = await bubble.innerText()
  if (!text.includes("@Omar Barazanji @Nick Anderson re-review request:"))
    throw new Error(`names missing: ${text}`)
  if (!text.includes("@UUNKNOWN"))
    throw new Error("unresolved ID fallback missing")
  if ((await bubble.locator("code").innerText()) !== "<@U0B08KTL8FN>")
    throw new Error("code was rewritten")
  if (
    (await bubble.locator("a").getAttribute("href")) !==
    "https://github.com/ditto-assistant/heyditto-stack/pull/173"
  )
    throw new Error("link changed")
  await page.screenshot({
    path: process.env.QA_SCREENSHOT ?? "/tmp/group-mentions-fixed.png",
  })
  console.log(
    "PASS: real Slack chat renders Omar and Nick, preserves code and PR link, retains unknown-ID fallback"
  )
} finally {
  await browser.close()
}
