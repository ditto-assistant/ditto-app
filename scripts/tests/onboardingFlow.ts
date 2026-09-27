import type { Page } from "playwright"

/**
 * Get a freshly minted account past first-run setup, the way a person would.
 *
 * Every preview test account is brand new, so after sign-in the app sends it
 * to `/onboarding`: the Terms step first (required), then optional setup. This
 * accepts the terms and skips the rest, then waits for the app shell. It is a
 * no-op when the account lands straight in the app.
 *
 * Returns whether onboarding was shown, so a smoke can report it.
 */
export async function passOnboardingIfShown(
  page: Page,
  options: { timeoutMs?: number; graceMs?: number } = {}
): Promise<boolean> {
  const timeout = options.timeoutMs ?? 30_000
  // The app shell can paint before the onboarding gate has the answers it
  // needs (terms status, onboarding record, history count) and redirects, so
  // "#main-content is visible" is not "no onboarding". Leave the sign-in page,
  // then give the gate a grace period to send the account to /onboarding.
  await page.waitForURL((url) => !/^\/(login|signup)/.test(url.pathname), {
    timeout,
  })
  const grace = options.graceMs ?? 12_000
  const shown = await page
    .locator("[data-onboarding-step]")
    .waitFor({ state: "attached", timeout: grace })
    .then(() => true)
    .catch(() => false)
  if (!shown) return false

  const acknowledgement = page.locator("#onboarding-combined-acknowledgement")
  const skip = page.getByTestId("onboarding-skip-setup")
  await acknowledgement.or(skip).first().waitFor({ state: "visible", timeout })
  if (await acknowledgement.isVisible()) {
    if (!(await acknowledgement.isChecked())) await acknowledgement.check()
    const accept = page.getByTestId("onboarding-terms-accept")
    await page.waitForFunction(
      () =>
        !document
          .querySelector<HTMLButtonElement>(
            '[data-testid="onboarding-terms-accept"]'
          )
          ?.hasAttribute("disabled"),
      undefined,
      { timeout }
    )
    await accept.click()
  }
  // A terms-only re-acceptance returns to the app by itself; a new account
  // moves on to optional setup, which a smoke skips.
  await page.waitForFunction(
    () =>
      !!document.querySelector("#main-content") ||
      !!document.querySelector('[data-testid="onboarding-skip-setup"]'),
    undefined,
    { timeout }
  )
  if (await skip.isVisible()) await skip.click()
  await page.waitForSelector("#main-content", { timeout })
  return true
}
