import type { Page } from "playwright"

/**
 * Get a freshly minted account past first-run setup, the way a person would.
 *
 * Handles all three active first-run surfaces:
 * 1. Conversational onboarding in Ditto's chat (`consent-card` / `onboarding-skip`)
 * 2. Legacy `WelcomeModal` (`welcome-modal`) when conversational onboarding is off
 * 3. Focused `/onboarding` subflows (`[data-onboarding-step]`, e.g., terms-only
 *    re-acceptance, cross-tool, or template setup)
 *
 * Returns whether any onboarding or consent step was shown, so a smoke can
 * report it.
 */
export async function passOnboardingIfShown(
  page: Page,
  options: { timeoutMs?: number; graceMs?: number } = {}
): Promise<boolean> {
  const timeout = options.timeoutMs ?? 30_000
  // Leave the sign-in page, then wait for any active onboarding/consent surface
  // to appear within the grace period. Plain /onboarding redirects to / before
  // OnboardingGate decides, so wait for an actionable surface rather than only
  // `[data-onboarding-step]`.
  await page.waitForURL((url) => !/^\/(login|signup)/.test(url.pathname), {
    timeout,
  })
  const grace = options.graceMs ?? 12_000
  const surface = page
    .locator(
      '[data-onboarding-step], [data-testid="welcome-modal"], [data-testid="consent-card"], [data-testid="onboarding-skip"]'
    )
    .first()
  const shown = await surface
    .waitFor({ state: "visible", timeout: grace })
    .then(() => true)
    .catch(() => false)
  if (!shown) return false

  // 1. Focused `/onboarding` route (terms-only re-acceptance, cross-tool, template).
  if ((await page.locator("[data-onboarding-step]").count()) > 0) {
    const acknowledgement = page.locator("#onboarding-combined-acknowledgement")
    const skip = page.getByTestId("onboarding-skip-setup")
    await acknowledgement
      .or(skip)
      .first()
      .waitFor({ state: "visible", timeout })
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

  // 2. WelcomeModal (when conversational_onboarding is off, or ConsentGate).
  const welcomeModal = page.getByTestId("welcome-modal")
  if (await welcomeModal.isVisible().catch(() => false)) {
    const consentBox = page.locator("#welcome-consent")
    if (await consentBox.isVisible().catch(() => false)) {
      if (!(await consentBox.isChecked())) await consentBox.check()
    }
    const action = page
      .getByTestId("welcome-continue")
      .or(page.getByTestId("welcome-start-chatting"))
      .first()
    await action.waitFor({ state: "visible", timeout })
    await action.click()
    await welcomeModal.waitFor({ state: "detached", timeout })
    await page.waitForSelector("#main-content", { timeout })
    return true
  }

  // 3. Conversational onboarding in Ditto's chat: agree to consent card, then
  // skip the remaining setup steps.
  const agree = page.getByTestId("consent-agree")
  if (await agree.isVisible().catch(() => false)) {
    await agree.click()
    await page.waitForFunction(
      () =>
        !document.querySelector('[data-testid="consent-card"]') ||
        !!document.querySelector('[data-testid="onboarding-skip"]'),
      undefined,
      { timeout }
    )
  }
  const chatSkip = page.getByTestId("onboarding-skip")
  if (await chatSkip.isVisible().catch(() => false)) {
    await chatSkip.click()
    await chatSkip.waitFor({ state: "detached", timeout }).catch(() => {})
  }
  await page.waitForSelector("#main-content", { timeout })
  return true
}
