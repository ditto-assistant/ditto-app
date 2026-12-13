import { chromium } from "playwright";
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const port of [
    Number(process.env.GRAB_ADMIN_PORT || 3014),
    Number(process.env.GRAB_PLATFORM_PORT || 3015),
  ]) {
    const context = await browser.newContext({
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const page = await context.newPage();
    await page.goto("http://localhost:" + port + "/?scenario=org-owner&company=personal");
    const target = page.locator("h1[data-solid-source]").first();
    await target.waitFor();
    const source = await target.getAttribute("data-solid-source");
    if (!source || !(source.startsWith("packages/") || source.startsWith("apps/")))
      throw new Error("non-monorepo source: " + source);
    await page.keyboard.down("Alt");
    await target.hover();
    await target.click();
    await page.keyboard.up("Alt");
    await page.waitForFunction(() =>
      navigator.clipboard.readText().then((t) => t.includes("solid-grab context")),
    );
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    if (!copied.includes(source) || copied.includes("/Users/"))
      throw new Error("clipboard source mismatch");
    console.log(JSON.stringify({ port, source, clipboard: true }));
    await context.close();
  }
} finally {
  await browser.close();
}
