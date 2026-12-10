#!/usr/bin/env bun
/** Touch-device skill picker QA; run simulator-agent-skills.ts first for its exported skill fixture. */
import { chromium, devices } from "playwright"
import { readComposerValue } from "./composerLocator"
import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
const output = resolve(process.env.QA_OUTPUT ?? ".tmp/skills-qa")
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({
  ...devices["iPhone 13"],
  colorScheme: "dark",
  recordVideo: { dir: output, size: { width: 390, height: 844 } },
})
await context.addInitScript(() =>
  localStorage.setItem("ditto-ui-theme", "dark")
)
const page = await context.newPage()
const errors: string[] = []
page.on("pageerror", (error) => errors.push(error.message))
let passed = false
try {
  await page.goto(
    (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3013/") +
      "?scenario=workflows-docs-interactive"
  )
  await page
    .getByRole("textbox", { name: "Message Ditto", exact: true })
    .waitFor()
  await page
    .getByRole("button", { name: /^(Open navigation|Open app menu)$/ })
    .click()
  await page
    .getByRole("button", { name: "Ditto actions for Main Ditto", exact: true })
    .click()
  await page.getByRole("menuitem", { name: "Skills…", exact: true }).click()
  await page.getByText("Import a SKILL.md", { exact: true }).click()
  await page
    .getByLabel("Choose Markdown file", { exact: true })
    .setInputFiles(resolve(output, "release-review.SKILL.md"))
  await page
    .getByRole("button", { name: "Import as draft", exact: true })
    .click()
  await page
    .getByText(
      "Imported as a draft. Review it and save to add it to this Ditto.",
      { exact: true }
    )
    .waitFor()
  await page.getByRole("button", { name: "Save skills", exact: true }).click()
  await page
    .getByText("Saved. Available to this Ditto in all its chats.", {
      exact: true,
    })
    .waitFor()
  await page.getByRole("button", { name: "Close", exact: true }).click()
  await page
    .getByRole("region", { name: "Main Ditto threads", exact: true })
    .getByRole("button", { name: "Main chat", exact: true })
    .click()
  await page
    .getByRole("textbox", { name: "Message Ditto", exact: true })
    .fill("/")
  await page
    .getByRole("heading", { name: "Choose a skill or workflow", exact: true })
    .waitFor()
  const option = page.getByRole("option", { name: /^\/release-review/ })
  await option.waitFor()
  await page
    .getByRole("searchbox", {
      name: "Search skills and workflows",
      exact: true,
    })
    .fill("release")
  await option.waitFor()
  await page.waitForTimeout(1500)
  await page.screenshot({ path: resolve(output, "mobile_skill_sheet.png") })
  await option.click()
  const composer = page.getByRole("textbox", {
    name: "Message Ditto",
    exact: true,
  })
  if ((await readComposerValue(composer)) !== "/release-review ")
    throw new Error("Touch selection did not insert the skill command")
  await composer.fill(
    "/release-review Review version 1.0. Do not post anything."
  )
  await page.waitForTimeout(1000)
  if (
    (await readComposerValue(composer)) !==
    "/release-review Review version 1.0. Do not post anything."
  )
    throw new Error("Composer dropped the user's constraint text")
  await page.screenshot({ path: resolve(output, "mobile_skill_selected.png") })
  if (errors.length) throw new Error(errors.join("\n"))
  passed = true
} finally {
  const video = page.video()
  await context.close()
  await browser.close()
  if (video) {
    const path = await video.path()
    if (passed) await rename(path, resolve(output, "skills_mobile_qa.webm"))
    else await rm(path, { force: true })
  }
  await writeFile(
    resolve(output, "mobile_report.json"),
    JSON.stringify(
      {
        passed,
        errors,
        browser: "Chromium",
        device: "iPhone 13 emulation, touch",
        viewport: "390×844",
        checks: [
          "Import real SKILL.md download",
          "Save to Main catalog",
          "Search skill sheet",
          "Touch selection inserts command without sending",
          "Additional user constraints remain in composer",
        ],
      },
      null,
      2
    )
  )
}
console.log(JSON.stringify({ passed, output }))
