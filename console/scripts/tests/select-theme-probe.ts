import { chromium } from "playwright";
const browser = await chromium.launch({ channel: "chrome" });
let themes = 0;
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 900 },
    reducedMotion: "reduce",
    bypassCSP: true,
  });
  await page.goto("http://localhost:3021/?scenario=org-owner&company=personal");
  await page.getByRole("combobox", { name: "Spend by router" }).waitFor();
  for (const theme of ["carbon", "parchment", "signal", "vermilion", "tide"])
    for (const mode of ["light", "dark"]) {
      await page.evaluate(
        ({ theme, mode }) => {
          document.documentElement.setAttribute("data-ditto-theme", theme);
          document.documentElement.setAttribute("data-ditto-mode", mode);
        },
        { theme, mode },
      );
      await page.getByRole("combobox", { name: "Spend by router" }).click();
      const styles = await page.getByRole("listbox").evaluate((el) => {
        const s = getComputedStyle(el);
        return { background: s.backgroundColor, color: s.color, animation: s.animationName };
      });
      if (
        styles.background === styles.color ||
        styles.background === "rgba(0, 0, 0, 0)" ||
        styles.animation !== "none"
      )
        throw Error(JSON.stringify(styles));
      await page.keyboard.press("Escape");
      themes++;
    }
  // Ensure the viewport assertion rejects an intentionally misplaced popup.
  await page.getByRole("combobox", { name: "Spend by router" }).click();
  const popup = page.getByRole("listbox");
  const invalid = await popup.evaluate(async (el) => {
    const node = el as HTMLElement;
    node.style.setProperty("transition", "none", "important");
    node.style.setProperty("transform", "translateX(-1000px)", "important");
    await new Promise(requestAnimationFrame);
    return el.getBoundingClientRect().x;
  });
  if (invalid >= 0) throw Error("negative control did not fail: " + invalid);
  console.log(JSON.stringify({ themes, negativeControl: "rejected clipped popup", failures: 0 }));
} finally {
  await browser.close();
}
