import type { Page } from "playwright";

/** Real layout assertions shared by simulator and production-build QA. */
export async function assertShellLayout(page: Page): Promise<string[]> {
  const findings: string[] = [];
  const viewport = page.viewportSize();
  const geometry = () =>
    page.evaluate(() => {
      const rect = (selector: string) => {
        const r = document.querySelector(selector)!.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height];
      };
      // The main column's position and width, not its height: a live page
      // (the review overview refreshes itself and ticks its relative times)
      // can re-wrap a line while a menu opens, which is content, not the
      // shell moving.
      return [...rect(".topbar"), ...rect(".main").slice(0, 3)];
    });
  const stable = (before: number[], after: number[], label: string) => {
    if (before.some((value, i) => Math.abs(value - after[i]) > 1))
      findings.push(
        `${label}: header or page geometry changed (topbar x,y,w,h then main x,y,w: ${before.map(Math.round).join(",")} → ${after.map(Math.round).join(",")})`,
      );
  };
  try {
    for (const width of [1440, 861, 860, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      // Measure from the top of the page. The topbar scrolls with the document,
      // so on a long route Playwright scrolls up to reach the account trigger —
      // comparing a scrolled "before" against that would report every tall page
      // as a layout shift, which is the harness moving, not the shell.
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(150);
      const before = await geometry();
      const account = page.getByTestId("account-menu");
      await account.click();
      stable(before, await geometry(), `account at ${width}px`);
      const menu = page.getByRole("menu", { name: "Account", exact: true });
      const box = await menu.boundingBox();
      if (!box || box.x < 0 || box.x + box.width > width)
        findings.push(`account at ${width}px: dropdown outside viewport`);
      await page.keyboard.press("Escape");
      await account.click();
      // A raw mouse click: the open menu is modal, so the page root takes the
      // pointer (that IS the outside click), and the devtools button can sit on
      // .main's top corner. Aim low and left inside .main, within the viewport.
      const mainBox = await page.locator(".main").boundingBox();
      if (mainBox) {
        const viewport = page.viewportSize();
        const bottom = Math.min(mainBox.y + mainBox.height, viewport?.height ?? 600);
        await page.mouse.click(mainBox.x + 10, bottom - 20);
      }
      if (await menu.count())
        findings.push(`account at ${width}px: outside click did not close menu`);
      const trigger = page.getByTestId("open-menu");
      if (width > 860) {
        if (await trigger.isVisible())
          findings.push(`desktop ${width}px: mobile hamburger is visible`);
        const icons = await page
          .locator('.body > .sidenav [data-testid="nav-item"]')
          .evaluateAll((links) => links.every((link) => link.querySelector("svg")));
        if (!icons) findings.push(`desktop ${width}px: sidebar icons were moved elsewhere`);
        continue;
      }
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "Menu", exact: true });
      await dialog.waitFor();
      stable(before, await geometry(), `mobile menu at ${width}px`);
      if (!(await dialog.evaluate((el) => el.contains(document.activeElement))))
        findings.push(`mobile ${width}px: focus not in menu`);
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      if (!(await dialog.evaluate((el) => el.contains(document.activeElement))))
        findings.push(`mobile ${width}px: keyboard focus escaped menu`);
      await page.keyboard.press("Escape");
      if (await dialog.isVisible()) findings.push(`mobile ${width}px: Escape did not close menu`);
      if (!(await trigger.evaluate((el) => el === document.activeElement)))
        findings.push(`mobile ${width}px: focus not restored`);
      await page.getByTestId("mobile-more").click();
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      if (await dialog.isVisible()) findings.push(`mobile ${width}px: close button failed`);
      await trigger.click();
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(150);
      if (await dialog.isVisible()) findings.push("resize to desktop: mobile menu survived");
      if (!(await page.locator(".body > .sidenav").isVisible()))
        findings.push("resize to desktop: sidebar missing");
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      await page.getByTestId("mobile-more").click();
      await dialog.getByTestId("nav-item").first().click();
      if (await dialog.isVisible())
        findings.push(`mobile ${width}px: navigation did not dismiss menu`);
    }
  } catch (error) {
    findings.push(`shell interaction: ${error instanceof Error ? error.message : error}`);
  } finally {
    await page.keyboard.press("Escape");
    if (viewport) await page.setViewportSize(viewport);
  }
  return findings;
}
