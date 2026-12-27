const TURNS = [
  [
    "Which flight gets me home before dinner on Thursday?",
    "The 2:40 pm nonstop lands at 5:55 pm, so you would be home by seven. The later one connects through Denver and gets in after ten.\n\n**My pick:** the 2:40. It also leaves from the terminal you prefer.",
  ],
  [
    "Hold it, and move my 3 o'clock.",
    "Done. The seat is held until tomorrow at noon.\n\n- Your 3:00 with Priya is now Friday at 10:00\n- She accepted a minute ago\n- I kept the notes attached to the invite",
  ],
  [
    "What should I pack?",
    "It will be cold and dry, around 38°F at night.\n\n1. The grey coat\n2. Two layers for the evening walk\n3. Your adapter, which is still in the blue bag",
  ],
  [
    "Remind me to check in.",
    "I'll remind you Wednesday at 2:40 pm, right when check-in opens.",
  ],
]
/** Open Travel Cross-Agent QA with a realistic history of `count` turns. */
export async function openChat(page, origin, variant, count = 24) {
  await page.goto(`${origin}/?sidebar=${variant}`)
  await page.waitForFunction(() => window.__dittoSimulator)
  await page.waitForTimeout(2200)
  if (variant !== "today") {
    await page.locator('[aria-label="Open app menu"]').tap()
    await page.waitForTimeout(700)
  }
  const id = await page.evaluate(
    () =>
      [...document.querySelectorAll("[data-agent-thread]")]
        .find((e) =>
          (e.textContent + (e.getAttribute("aria-label") ?? "")).includes(
            "Travel Cross-Agent"
          )
        )
        ?.getAttribute("data-agent-thread") ?? null
  )
  if (id)
    await page.evaluate(
      ({ id, turns, count }) => {
        const now = Date.now()
        window.__dittoSimulator.appendFeedFixture(
          id,
          Array.from({ length: count }, (_, i) => {
            const [q, a] = turns[turns.length - 1 - (i % turns.length)]
            return {
              id: "demo-" + i,
              input: [{ type: "text", content: q }],
              output: [{ type: "text", content: a }],
              timestamp: new Date(now - i * 60000).toISOString(),
              score: 1,
              vector_distance: 0,
              depth: 0,
            }
          })
        )
      },
      { id, turns: TURNS, count }
    )
  else console.log(variant, "no thread id")
  const row =
    variant === "rail"
      ? page.locator(
          '#proto-nav .studio-rail [aria-label*="Travel Cross-Agent"]'
        )
      : page.locator(`[data-agent-thread="${id}"]:visible`)
  await row.first().tap()
  await page.waitForTimeout(1500)
  if (variant === "rail")
    await page.locator('[aria-label="Close sidebar"]').tap()
  await page.waitForTimeout(800)
}
