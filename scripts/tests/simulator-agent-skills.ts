#!/usr/bin/env bun
/** Real local UI QA for DITTO-650. Records successful flows and validates actual
 * downloaded files. The simulator covers UI contracts; PostgreSQL tests and
 * the isolated preview cover backend ownership and real model invocation.
 * SIMULATOR_URL=http://127.0.0.1:3013 QA_OUTPUT=.tmp/skills-qa bun scripts/tests/simulator-agent-skills.ts
 */
import { chromium } from "playwright"
import { readComposerValue } from "./composerLocator"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
const output = resolve(process.env.QA_OUTPUT ?? ".tmp/skills-qa")
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  colorScheme: "dark",
  recordVideo: { dir: output, size: { width: 1440, height: 1000 } },
  acceptDownloads: true,
})
await context.addInitScript(() =>
  localStorage.setItem("ditto-ui-theme", "dark")
)
const page = await context.newPage()
const errors: string[] = []
page.on("pageerror", (error) => errors.push(error.message))
const assertions: string[] = []
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
  assertions.push(message)
}
const button = (name: string) => page.getByRole("button", { name, exact: true })
async function skills(name = "Main Ditto") {
  await button(`Ditto actions for ${name}`).click()
  await page.getByRole("menuitem", { name: "Skills…", exact: true }).click()
  await page.getByRole("dialog", { name: `Skills · ${name}` }).waitFor()
}
async function download(name: string, path: string) {
  const pending = page.waitForEvent("download")
  await button("Download SKILL.md").click()
  const file = await pending
  check(
    file.suggestedFilename() === name,
    "Download has the portable SKILL.md filename"
  )
  await file.saveAs(resolve(output, path))
  return readFile(resolve(output, path), "utf8")
}
async function palette(query: string) {
  await page
    .getByRole("textbox", { name: "Message Ditto", exact: true })
    .fill(query)
  await page
    .getByRole("listbox", { name: "Skills and workflows", exact: true })
    .waitFor()
}
let passed = false
try {
  await page.goto(
    (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3013/") +
      "?scenario=workflows-docs-interactive",
    { waitUntil: "domcontentloaded" }
  )
  await button("Expand Ditto chats").click()
  await skills()
  await button("New skill").click()
  await page.getByLabel("Name", { exact: true }).fill("release-review")
  await page
    .getByLabel("When to use it", { exact: true })
    .fill("Review release changes and blockers before publishing")
  const body =
    "# Release review\nSummarize release changes and blockers. Ask which release if none is supplied. Use connected apps only when requested. Ask before publishing anything."
  await page.getByLabel("Markdown instructions", { exact: true }).fill(body)
  const appsInput = page.getByLabel("Required apps (comma separated)", {
    exact: true,
  })
  await appsInput.fill("")
  await appsInput.pressSequentially("jira,")
  check(
    (await appsInput.inputValue()) === "jira,",
    "Required-app separators remain editable"
  )
  await appsInput.pressSequentially(" gmail")
  page.once("dialog", (dialog) => dialog.dismiss())
  await button("Close").click()
  check(
    (await page
      .getByLabel("Markdown instructions", { exact: true })
      .inputValue()) === body,
    "Cancelling Close preserves the unsaved draft"
  )
  page.once("dialog", (dialog) => dialog.dismiss())
  await button("Reload saved skills").click()
  check(
    (await page
      .getByLabel("Markdown instructions", { exact: true })
      .inputValue()) === body,
    "Cancelling Reload preserves the unsaved draft"
  )
  await button("Save skills").click()
  await page
    .getByText("Saved. Available to this Ditto in all its chats.", {
      exact: true,
    })
    .waitFor()
  const native = await download(
    "release-review.SKILL.md",
    "release-review.SKILL.md"
  )
  check(
    native.endsWith(body) && native.includes('requiredApps: ["jira","gmail"]'),
    "Native export preserves Markdown and app hints"
  )
  await page.waitForTimeout(1200) // Keep recorded QA checkpoints readable.
  await page.screenshot({ path: resolve(output, "skill_editor_export.png") })
  await button("New skill").click()
  await page.getByLabel("Name", { exact: true }).fill("hidden-skill")
  await page
    .getByLabel("Markdown instructions", { exact: true })
    .fill("Disabled context")
  await page
    .getByRole("checkbox", { name: "Available to this Ditto", exact: true })
    .uncheck()
  await button("Save skills").click()
  await page
    .getByText("Saved. Available to this Ditto in all its chats.", {
      exact: true,
    })
    .waitFor()
  await button("Close").click()
  await palette("/release")
  await page.getByRole("option", { name: /^\/release-review/ }).waitFor()
  await page.waitForTimeout(1200) // Keep recorded QA checkpoints readable.
  await page.screenshot({ path: resolve(output, "slash_skill_picker.png") })
  await page
    .getByRole("textbox", { name: "Message Ditto", exact: true })
    .press("Enter")
  check(
    (await readComposerValue(
      page.getByRole("textbox", { name: "Message Ditto", exact: true })
    )) === "/release-review ",
    "Enter selects the skill without sending the chat"
  )
  await palette("/hidden")
  await page
    .getByText("No matching skills or workflows", { exact: true })
    .waitFor()
  check(
    (await page.getByRole("option").count()) === 0,
    "Disabled skills are excluded"
  )
  await page
    .getByRole("textbox", { name: "Message Ditto", exact: true })
    .fill("")
  await button("Image Gallery QA").click()
  await palette("/release")
  await page.getByRole("option", { name: /^\/release-review/ }).waitFor()
  check(true, "A child chat discovers its owning Main agent's skill")
  await page
    .getByRole("textbox", { name: "Message Ditto", exact: true })
    .fill("")
  await button("Expand Research agent threads").click()
  await page
    .getByRole("region", { name: "Research agent threads", exact: true })
    .locator("button[data-chat-thread-id]")
    .first()
    .click()
  await palette("/release")
  await page
    .getByText("No matching skills or workflows", { exact: true })
    .waitFor()
  check(
    (await page.getByRole("option").count()) === 0,
    "Another agent does not inherit Main's skill"
  )
  await page
    .getByRole("textbox", { name: "Message Ditto", exact: true })
    .fill("")
  // Workflows is a Settings page; Customize is gone (DITTO-2472).
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("workflows")
  )
  await page.getByRole("button", { name: /^Trip packing coach 1 step/ }).click()
  await button("Download SKILL.md").waitFor({ state: "visible" })
  const guide = await download(
    "trip-packing-coach.SKILL.md",
    "trip-packing-coach.SKILL.md"
  )
  check(
    guide.includes("one question at a time") &&
      !/autoApproveTools|allowedTools|recipeId/.test(guide),
    "Guide export preserves instructions without Ditto runtime grants"
  )
  await page.waitForTimeout(1200) // Keep recorded QA checkpoints readable.
  await page.screenshot({ path: resolve(output, "guide_export.png") })
  await button("Back to workflows").click()
  await page
    .getByRole("button", {
      name: /^Weekly review, with a few questions 3 steps/,
    })
    .click()
  check(
    (await button("Download SKILL.md").count()) === 0,
    "Automated workflows are not falsely exported as portable guides"
  )
  await button("Back to workflows").click()
  await button("New workflow").click()
  await page
    .getByText(
      "Turn a Markdown skill into saved steps, or a guide followed in chat. To keep it as reusable agent instructions, open that Ditto’s Skills menu instead.",
      { exact: true }
    )
    .waitFor()
  check(true, "Workflow import explains the agent-skill alternative")
  await page.getByRole("link", { name: "Chats", exact: true }).click()
  await skills()
  await page.getByText("Import a SKILL.md", { exact: true }).click()
  await page
    .getByLabel("Choose Markdown file", { exact: true })
    .setInputFiles(resolve(output, "trip-packing-coach.SKILL.md"))
  await button("Import as draft").click()
  await page
    .getByText(
      "Imported as a draft. Review it and save to add it to this Ditto.",
      { exact: true }
    )
    .waitFor()
  check(
    (await page.getByLabel("Name", { exact: true }).inputValue()) ===
      "trip-packing-coach",
    "Exported guide imports into the agent catalog"
  )
  check(
    (
      await page
        .getByLabel("Markdown instructions", { exact: true })
        .inputValue()
    ).includes("one question at a time"),
    "Guide instructions survive the import"
  )
  await button("Save skills").click()
  await page
    .getByText("Saved. Available to this Ditto in all its chats.", {
      exact: true,
    })
    .waitFor()
  await page.waitForTimeout(1200) // Keep recorded QA checkpoints readable.
  await page.screenshot({
    path: resolve(output, "guide_imported_as_agent_skill.png"),
  })
  await button("Close").click()
  await page
    .getByRole("region", { name: "Main Ditto threads", exact: true })
    .getByRole("button", { name: "Main chat", exact: true })
    .click()
  await palette("/trip")
  await page.getByRole("option", { name: /^\/trip-packing-coach/ }).waitFor()
  check(true, "Imported guide is available through slash invocation")
  await page
    .getByRole("textbox", { name: "Message Ditto", exact: true })
    .fill("")
  await page.setViewportSize({ width: 390, height: 844 })
  await palette("/trip")
  await page.getByRole("option", { name: /^\/trip-packing-coach/ }).waitFor()
  await page.waitForTimeout(1200) // Keep recorded QA checkpoints readable.
  await page.screenshot({ path: resolve(output, "narrow_skill_picker.png") })
  await page
    .getByRole("textbox", { name: "Message Ditto", exact: true })
    .press("Enter")
  check(
    (await readComposerValue(
      page.getByRole("textbox", { name: "Message Ditto", exact: true })
    )) === "/trip-packing-coach ",
    "Narrow layout selects a skill without sending"
  )
  check(errors.length === 0, `No browser runtime errors: ${errors.join("; ")}`)
  passed = true
} finally {
  const video = page.video()
  await context.close()
  await browser.close()
  if (video) {
    const path = await video.path()
    if (passed) await rename(path, resolve(output, "skills_local_qa.webm"))
    else await rm(path, { force: true })
  }
  await writeFile(
    resolve(output, "report.json"),
    JSON.stringify(
      {
        passed,
        mode: "local production simulator",
        viewport: "1440×1000",
        theme: "dark",
        assertions,
        errors,
      },
      null,
      2
    )
  )
}
console.log(JSON.stringify({ passed, assertions: assertions.length, output }))
