/** Regenerate the committed cards: bun scripts/render-social-cards.ts
 * Template and hex roles: brand-kit 08366191c55c, recipes/social-card.html
 * Uses the fonts, wavegrids and outlined wordmark already vendored in console.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "..");
const template = readFileSync(resolve(import.meta.dir, "assets/social-card.html"), "utf8");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const [app, theme, canvas, ink, muted] of [
    ["platform", "vermilion", "#f4edeb", "#191211", "#544745"],
    ["admin", "tide", "#e0eef5", "#021829", "#385061"],
  ]) {
    const index = readFileSync(resolve(root, `apps/${app}/index.html`), "utf8");
    const title = index.match(/<title>(.*?)<\/title>/)![1];
    const description = index.match(/name="description" content="(.*?)"/)![1];
    let html = template;
    for (const [key, value] of Object.entries({
      TITLE: title,
      DESCRIPTION: description,
      THEME: theme,
      CANVAS: canvas,
      INK: ink,
      MUTED: muted,
    })) {
      html = html.replaceAll(`__${key}__`, value);
    }
    html = html.replace(/\.\.\/\.\.\/packages\/ui\/[^")]+/g, (file) => {
      const mime = file.endsWith(".woff2") ? "font/woff2" : "image/png";
      const data = readFileSync(resolve(import.meta.dir, "assets", file));
      return `data:${mime};base64,${data.toString("base64")}`;
    });
    const page = await browser.newPage({
      viewport: { width: 1200, height: 630 },
      deviceScaleFactor: 1,
    });
    await page.setContent(html, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: resolve(root, `apps/${app}/public/og.png`) });
    await page.close();
    console.log(`${app}: rendered 1200×630 card`);
  }
} finally {
  await browser.close();
}
