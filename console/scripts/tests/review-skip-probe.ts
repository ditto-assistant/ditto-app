import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import {
  assertPortsAvailable,
  buildApp,
  onExit,
  root,
  serveBuiltApp,
  startMock,
  stopAll,
  waitFor,
  type Child,
} from "../lib/sim";

const children: Child[] = [];
onExit(children);
const ports = { mock: 3483, app: 3283 };
const mockBase = `http://localhost:${ports.mock}`;
const out = join(root, ".qa/review-skip");
mkdirSync(out, { recursive: true });
let checks = 0;
function check(value: boolean, message: string) {
  if (!value) throw new Error(message);
  checks++;
}
await assertPortsAvailable([ports.mock, ports.app]);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  children.push(startMock({ port: ports.mock, quiet: true }));
  await waitFor(`${mockBase}/__sim/scenarios`);
  await buildApp({ app: "platform", apiBase: mockBase, quiet: true });
  children.push(serveBuiltApp({ app: "platform", port: ports.app, quiet: true }));
  await waitFor(`http://localhost:${ports.app}`);
  for (const width of [1440, 390]) {
    await fetch(`${mockBase}/__sim/reset?scenario=review-skip-rules`, { method: "POST" });
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.goto(
      `http://localhost:${ports.app}/review/repositories/rv-repo-console-web?scenario=review-skip-rules&company=personal`,
    );
    await page.getByTestId("pr-skip-rules").waitFor();
    check(
      (await page.getByTestId("pr-skip-rules").innerText()).includes(
        "Explicit requests from Review now, the CLI, or @ditto review override these rules.",
      ),
      `missing explicit override guidance at ${width}`,
    );
    const policy = {
      headBranches: ["dependabot/*"],
      baseBranches: ["release/*"],
      titles: ["chore(i18n):*"],
      authors: ["dependabot[bot]"],
      labels: ["skip-review"],
      bots: true,
    };
    for (const [key, values] of Object.entries(policy))
      if (Array.isArray(values)) await page.getByTestId(`skip-${key}`).fill(values.join("\n"));
    await page.getByRole("switch", { name: "Skip PRs authored by bots" }).locator("..").click();
    const saving = page.waitForResponse(
      (r) => r.request().method() === "PUT" && r.url().includes("/review/repositories"),
    );
    await page.getByTestId("save-settings").click();
    const saved = await saving;
    check(saved.ok(), `save failed at ${width}`);
    const sent = saved.request().postDataJSON();
    check(
      JSON.stringify(sent.skipRules) === JSON.stringify(policy),
      `policy body mismatch at ${width}`,
    );
    check(typeof sent.ifRevision === "number", `missing revision at ${width}`);
    await page.reload();
    await page.getByTestId("pr-skip-rules").waitFor();
    for (const [key, values] of Object.entries(policy))
      if (Array.isArray(values))
        check(
          (await page.getByTestId(`skip-${key}`).inputValue()) === values.join("\n"),
          `readback mismatch ${key}`,
        );
    check(
      await page.getByRole("switch", { name: "Skip PRs authored by bots" }).isChecked(),
      "bot readback",
    );
    check(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      `overflow ${width}`,
    );
    await page.getByTestId("pr-skip-rules").screenshot({ path: join(out, `${width}.png`) });
    await page.getByTestId("budget").fill("2");
    const unrelated = page.waitForResponse(
      (r) => r.request().method() === "PUT" && r.url().includes("/review/repositories"),
    );
    await page.getByTestId("save-settings").click();
    const response = await unrelated;
    check(
      response.ok() && !("skipRules" in response.request().postDataJSON()),
      "unrelated save rewrote policy",
    );
    check(
      JSON.stringify((await response.json()).skipRules) === JSON.stringify(policy),
      "unrelated save lost policy",
    );
    for (const key of ["headBranches", "baseBranches", "titles", "authors", "labels"])
      await page.getByTestId(`skip-${key}`).fill("");
    await page.getByRole("switch", { name: "Skip PRs authored by bots" }).locator("..").click();
    const clearing = page.waitForResponse(
      (r) => r.request().method() === "PUT" && r.url().includes("/review/repositories"),
    );
    await page.getByTestId("save-settings").click();
    const cleared = await clearing;
    const read = await cleared.json();
    check(
      cleared.ok() &&
        read.skipRules.bots === false &&
        Object.values(read.skipRules).every(
          (v) => v === false || (Array.isArray(v) && v.length === 0),
        ),
      "clear failed",
    );
    check(pageErrors.length === 0, `page errors: ${pageErrors.join("; ")}`);
    await page.close();
  }
  console.log(`PR skip rules: ${checks} checks passed at 1440 and 390 pixels`);
} finally {
  await browser.close();
  await stopAll(children);
}
