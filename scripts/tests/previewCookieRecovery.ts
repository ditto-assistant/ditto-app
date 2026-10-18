/** Opt-in hosted regression: synthetic cookies in owned preview contexts only. */
import type { Page, Response } from "playwright"

export async function previewCookieRecovery(
  page: Page,
  target: string,
  resource = false,
  expected = "recovery"
): Promise<string> {
  const url = new URL(target)
  if (!/^pr-[1-9][0-9]*-(app|backroom)\.heyditto\.ai$/.test(url.hostname))
    throw new Error("Recovery QA requires an owned PR app/Backroom origin")
  // A fresh URL makes the probe reach the edge/origin instead of accepting a
  // browser or CDN cache hit as evidence of recovery.
  url.searchParams.set("cookie-recovery-attempt", crypto.randomUUID())
  target = url.href
  const context = page.context()
  const baseline = await context.cookies()
  const legacyNames = new Set(
    Array.from({ length: 40 }, (_, i) => `__session_pr_${9100000 + i}`)
  )
  if (baseline.some((cookie) => legacyNames.has(cookie.name)))
    throw new Error("Recovery fixture collides with an existing cookie")
  const controls = [
    "__session",
    "__session_a_1234567890abcdef",
    "__session_pr_0",
  ]
  // Existing production sentinels are preserved rather than replaced on repeats.
  const addedControls = controls.filter(
    (name) => !baseline.some((cookie) => cookie.name === name)
  )
  await context.addCookies([
    ...[...legacyNames].map((name) => ({
      name,
      value: "synthetic".repeat(70),
      domain: ".heyditto.ai",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax" as const,
    })),
    ...[...legacyNames].slice(0, 4).map((name) => ({
      name,
      value: "hostSynthetic".repeat(40),
      url: url.origin,
      secure: true,
      httpOnly: true,
      sameSite: "Lax" as const,
    })),
    ...addedControls.map((name) => ({
      name,
      value: "syntheticPreserve".repeat(40),
      domain: ".heyditto.ai",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax" as const,
    })),
  ])
  const protectedCookies = (await context.cookies()).filter(
    (cookie) => !legacyNames.has(cookie.name)
  )
  const responses: Response[] = []
  const observe = (response: Response) => {
    if (response.url() === target) responses.push(response)
  }
  page.on("response", observe)
  try {
    if (resource) {
      await page.evaluate(async (href) => {
        const result = await fetch(href, {
          cache: "no-store",
          credentials: "include",
        })
        await result.arrayBuffer()
      }, target)
    } else {
      await page.goto(target, { waitUntil: "domcontentloaded" })
    }
    const statuses = responses.map((response) => response.status())
    const first = responses[0]
    if (!first) throw new Error("No recovery response observed")
    const cookieBytes = Buffer.byteLength(
      (await first.request().allHeaders()).cookie ?? ""
    )
    if (cookieBytes <= 16384 || cookieBytes >= 60000)
      throw new Error(
        "Synthetic jar did not exercise the bounded oversized range"
      )
    if (expected === "blocked") {
      if (statuses.join() !== "431")
        throw new Error("Old-parser control did not reproduce 431")
      return `negative control: ${cookieBytes} Cookie bytes → 431`
    }
    if (statuses.join() !== "307,307,200")
      throw new Error(`Recovery chain was ${statuses.join()}`)
    let maxDeletionHeaders = 0
    for (const response of responses.slice(0, -1)) {
      const headers = await response.headersArray()
      const deletionCount = headers.filter(
        (header) => header.name.toLowerCase() === "set-cookie"
      ).length
      maxDeletionHeaders = Math.max(maxDeletionHeaders, deletionCount)
      const headerBytes = headers.reduce(
        (sum, header) =>
          sum + Buffer.byteLength(header.name + ": " + header.value + "\r\n"),
        0
      )
      const values = await response.allHeaders()
      if (
        values.location !== target ||
        values["cache-control"] !== "no-store" ||
        deletionCount > 64 ||
        headerBytes >= 16384
      )
        throw new Error("Recovery redirect exceeded its scope or header budget")
    }
    const remaining = await context.cookies()
    if (remaining.some((cookie) => legacyNames.has(cookie.name)))
      throw new Error("Legacy cookies remained after recovery")
    for (const cookie of protectedCookies) {
      if (
        !remaining.some(
          (other) =>
            other.name === cookie.name &&
            other.domain === cookie.domain &&
            other.path === cookie.path &&
            other.value === cookie.value
        )
      )
        throw new Error("Recovery changed a protected cookie")
    }
    return `${cookieBytes} Cookie bytes → 307 → 307 → 200; 40 legacy names expired in parent/host scopes; ${protectedCookies.length} other cookies preserved; max ${maxDeletionHeaders} deletion headers`
  } finally {
    page.off("response", observe)
    // Only fixture names are removed. Real sessions stay available to later QA.
    for (const name of [...legacyNames, ...addedControls])
      await context.clearCookies({ name })
  }
}
