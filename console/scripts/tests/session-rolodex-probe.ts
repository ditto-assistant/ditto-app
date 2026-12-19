import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
const base = process.env.ROLODEX_BASE_URL || "http://localhost:3021";
const out = "/tmp/session-rolodex-probe";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
let measured = 0;
try {
  for (const scenario of ["org-owner", "personal", "empty-org"]) {
    for (const width of [375, 600, 768, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(base + "/?scenario=" + scenario + "&company=personal");
      const root = page.getByTestId("session-rolodex");
      await root.waitFor({ timeout: 10000 });
      if (await root.locator(".session-card-index").count())
        throw new Error("decorative card numbers remain");
      // The existing overview entrance animation moves its entire coordinate space.
      await root.evaluate(async (el) => {
        await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished));
      });
      await page.waitForTimeout(550);
      if ((await root.locator(".session-rolodex-card").count()) !== 7)
        throw new Error("missing stats");
      await page.waitForFunction(
        () => !document.querySelector(".session-rolodex")?.classList.contains("is-flat"),
      );
      for (let i = 0; i < 7; i++) {
        await root.evaluate(
          (el, index) =>
            window.scrollBy({
              top:
                el.getBoundingClientRect().top -
                24 +
                index * Math.max(160, Math.min(240, innerHeight * 0.24)),
              behavior: "instant",
            }),
          i,
        );
        await page.waitForFunction(
          (index) =>
            document.querySelectorAll('.session-rolodex-card[data-active="true"]')[0] ===
            document.querySelectorAll(".session-rolodex-card")[index],
          i,
        );
        const geometry = await root.evaluate((el) => {
          const card = el.querySelector('.session-rolodex-card[data-active="true"]')!;
          const box = card.getBoundingClientRect();
          const stage = el.querySelector(".session-rolodex-stage")!.getBoundingClientRect();
          const text = card.querySelector("p")!.getBoundingClientRect();
          return {
            width: box.width,
            left: box.left,
            right: box.right,
            bottom: box.bottom,
            textBottom: text.bottom,
            stageTop: stage.top,
            overflow: document.documentElement.scrollWidth > innerWidth + 1,
            visible: el.querySelectorAll('.session-rolodex-card:not([aria-hidden="true"])').length,
          };
        });
        if (
          geometry.width <= 0 ||
          geometry.left < 0 ||
          geometry.right > width + 1 ||
          geometry.overflow ||
          geometry.visible !== 1 ||
          Math.abs(geometry.stageTop - 24) > 2 ||
          geometry.textBottom > geometry.bottom
        )
          throw new Error(JSON.stringify({ scenario, width, i, geometry }));
        measured++;
        if (scenario === "org-owner" && (i === 0 || i === 4))
          await page.screenshot({ path: out + "/" + width + "-" + i + ".png" });
      }
      await page.getByRole("button", { name: "Previous session stat" }).click();
      await page.waitForFunction(
        () =>
          document.querySelectorAll(".session-rolodex-card")[5].getAttribute("data-active") ===
          "true",
      );
      await page.getByRole("button", { name: "Show all", exact: true }).click();
      if (!(await root.evaluate((el) => el.classList.contains("is-flat"))))
        throw new Error("show all failed");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForFunction(() =>
        document.querySelector(".session-rolodex button")?.hasAttribute("hidden"),
      );
      if (await root.locator('.session-rolodex-card[aria-hidden="true"]').count())
        throw new Error("reduced motion hides stats");
      await page.getByText("A little context goes a long way.").scrollIntoViewIfNeeded();
      await page.getByText("A little context goes a long way.").waitFor({ state: "visible" });
      if (errors.length) throw new Error(errors.join("; "));
      await page.close();
    }
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(base + "/?scenario=org-owner&company=personal");
  const root = page.getByTestId("session-rolodex");
  await root.waitFor();
  await page.waitForFunction(
    () => !document.querySelector(".session-rolodex")?.classList.contains("is-flat"),
  );
  await root.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 24));
  await page.mouse.move(900, 350);
  await page.mouse.wheel(0, 216);
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".session-rolodex-card")[1].getAttribute("data-active") === "true",
  );
  await page.mouse.wheel(0, 1600);
  await page.waitForFunction(
    () =>
      document.querySelector(".session-rolodex-stage")!.getBoundingClientRect().bottom <
      innerHeight,
  );
  await page.close();
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await phone.goto(base + "/?scenario=personal");
  const phoneRoot = phone.getByTestId("session-rolodex");
  await phoneRoot.waitFor();
  await phone.waitForFunction(
    () => !document.querySelector(".session-rolodex")?.classList.contains("is-flat"),
  );
  await phoneRoot.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 24));
  const cdp = await phone.context().newCDPSession(phone);
  await cdp.send("Input.synthesizeScrollGesture", {
    x: 195,
    y: 450,
    yDistance: -220,
    gestureSourceType: "touch",
    speed: 600,
  });
  await phone.waitForFunction(
    () =>
      document.querySelectorAll(".session-rolodex-card")[0].getAttribute("data-active") === "false",
  );
  await phone.emulateMedia({ reducedMotion: "reduce" });
  await phone.waitForFunction(() =>
    document.querySelector(".session-rolodex")?.classList.contains("is-flat"),
  );
  if (await phoneRoot.locator('.session-rolodex-card[aria-hidden="true"]').count())
    throw new Error("reduced mode left hidden stats");
  const transforms = await phoneRoot
    .locator(".session-rolodex-card")
    .evaluateAll((cards) => cards.map((card) => getComputedStyle(card).transform));
  if (transforms.some((t) => t !== "none"))
    throw new Error(
      "reduced mode still animated: " +
        JSON.stringify(
          await phoneRoot.locator(".session-rolodex-card").evaluateAll((cards) =>
            cards.map((card) => ({
              style: card.getAttribute("style"),
              transform: getComputedStyle(card).transform,
              animation: getComputedStyle(card).animationName,
            })),
          ),
        ),
    );
  await phone.close();
  console.log(
    JSON.stringify({
      measured,
      widths: [375, 600, 768, 1440],
      scenarios: 3,
      wheel: true,
      controls: true,
      reducedMotion: true,
      failures: 0,
    }),
  );
} finally {
  await browser.close();
}
