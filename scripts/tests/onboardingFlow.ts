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
  options: { timeoutMs?: number } = {}
): Promise<boolean> {
  const timeout = options.timeoutMs ?? 30_000
  await page.waitForFunction(
    () =>
      !!document.querySelector("#main-content") ||
      !!document.querySelector("[data-onboarding-step]"),
    undefined,
    { timeout }
  )
  if ((await page.locator("[data-onboarding-step]").count()) === 0) return false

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
