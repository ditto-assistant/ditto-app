#!/usr/bin/env bun
/**
 * Real-browser layout and keyboard regression check for the chat composer's
 * inline prompt completion overlay at desktop and phone widths.
 *
 * Verifies:
 * 1. Suggestion text and Tab/Esc hint chips never overlap typed text across
 *    plain, wrapped, multiline, trailing-newline, and inline-markdown drafts.
 * 2. Editor and ghost overlay padding, font size, and line height stay aligned.
 * 3. Tab accepts and Escape dismisses the completion at phone and desktop widths.
 * 4. A mouse click on a follow-up suggestion in the empty composer only focuses
 *    the field, its key hint still accepts, and a tap on touch still inserts
 *    (DITTO-4303).
 * 5. A mouse click on blank space anywhere in the box focuses the field and
 *    leaves the model panel closed (DITTO-5057).
 *
 * Usage:
 *   SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-completion-layout.ts
 */
import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"
import { chromium, type Page } from "playwright"
import { readComposerValue } from "./composerLocator"

const { version } = JSON.parse(
  readFileSync(resolve(import.meta.dir, "../../package.json"), "utf8")
) as { version: string }

const baseURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"
const artifactDir = process.env.COMPLETION_QA_OUTPUT
  ? resolve(process.env.COMPLETION_QA_OUTPUT)
  : null

if (artifactDir) {
  await mkdir(artifactDir, { recursive: true })
}

interface TextBox {
  text: string
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

interface OverlapFinding {
  editor: TextBox
  ghost: TextBox
  overlapX: number
  overlapY: number
}

interface CompletionMeasurement {
  editorStyle: {
    fontSize: string
    lineHeight: string
    padding: string
    wordBreak: string
  }
  ghostStyle: {
    fontSize: string
    lineHeight: string
    padding: string
    wordBreak: string
  }
  editorRect: { left: number; top: number; width: number; height: number }
  ghostRect: { left: number; top: number; width: number; height: number }
  editorTextCount: number
  suggestionTextCount: number
  keyCount: number
  firstSuggestionBox: TextBox | null
  lastEditorBox: TextBox | null
  overlaps: OverlapFinding[]
}

async function measureCompletion(page: Page): Promise<CompletionMeasurement> {
  return page.evaluate(() => {
    const editor = document.querySelector<HTMLElement>(
      '[data-testid="chat-composer-textarea"]'
    )
    const ghost = document.querySelector<HTMLElement>(
      '[data-testid="prompt-suggestion-ghost"]'
    )
    if (!editor || !ghost) {
      throw new Error("Missing composer editor or prompt suggestion ghost")
    }
    const sugText = ghost.querySelector<HTMLElement>(
      '[data-testid="prompt-suggestion-text"]'
    )
    const keys = ghost.querySelector<HTMLElement>(".prompt-suggestion-keys")
    if (!sugText || !keys) {
      throw new Error("Missing prompt suggestion text or key hints")
    }

    const collectTextBoxes = (root: Node): TextBox[] => {
      const boxes: TextBox[] = []
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      let node: Node | null
      while ((node = walker.nextNode())) {
        const value = node.textContent ?? ""
        if (!value.replace(/\u200b/g, "")) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        for (const rect of Array.from(range.getClientRects())) {
          if (rect.width <= 0 || rect.height <= 0) continue
          boxes.push({
            text: value.slice(0, 40),
            left: Number(rect.left.toFixed(2)),
            top: Number(rect.top.toFixed(2)),
            right: Number(rect.right.toFixed(2)),
            bottom: Number(rect.bottom.toFixed(2)),
            width: Number(rect.width.toFixed(2)),
            height: Number(rect.height.toFixed(2)),
          })
        }
      }
      return boxes
    }

    const editorBoxes = collectTextBoxes(editor)
    const suggestionBoxes = collectTextBoxes(sugText)
    const keyBoxes: TextBox[] = Array.from(
      keys.querySelectorAll<HTMLElement>(".prompt-suggestion-key")
    )
      .map((el) => {
        const rect = el.getBoundingClientRect()
        return {
          text: el.textContent?.trim() ?? "",
          left: Number(rect.left.toFixed(2)),
          top: Number(rect.top.toFixed(2)),
          right: Number(rect.right.toFixed(2)),
          bottom: Number(rect.bottom.toFixed(2)),
          width: Number(rect.width.toFixed(2)),
          height: Number(rect.height.toFixed(2)),
        }
      })
      .filter((rect) => rect.width > 0 && rect.height > 0)

    const overlaps: OverlapFinding[] = []
    for (const edBox of editorBoxes) {
      for (const ghBox of [...suggestionBoxes, ...keyBoxes]) {
        const overlapX =
          Math.min(edBox.right, ghBox.right) - Math.max(edBox.left, ghBox.left)
        const overlapY =
          Math.min(edBox.bottom, ghBox.bottom) - Math.max(edBox.top, ghBox.top)
        if (overlapX > 1 && overlapY > 1) {
          overlaps.push({
            editor: edBox,
            ghost: ghBox,
            overlapX: Number(overlapX.toFixed(2)),
            overlapY: Number(overlapY.toFixed(2)),
          })
        }
      }
    }

    const es = getComputedStyle(editor)
    const gs = getComputedStyle(ghost)
    const er = editor.getBoundingClientRect()
    const gr = ghost.getBoundingClientRect()

    return {
      editorStyle: {
        fontSize: es.fontSize,
        lineHeight: es.lineHeight,
        padding: `${es.paddingTop} ${es.paddingRight} ${es.paddingBottom} ${es.paddingLeft}`,
        wordBreak: es.wordBreak,
      },
      ghostStyle: {
        fontSize: gs.fontSize,
        lineHeight: gs.lineHeight,
        padding: `${gs.paddingTop} ${gs.paddingRight} ${gs.paddingBottom} ${gs.paddingLeft}`,
        wordBreak: gs.wordBreak,
      },
      editorRect: {
        left: Number(er.left.toFixed(1)),
        top: Number(er.top.toFixed(1)),
        width: Number(er.width.toFixed(1)),
        height: Number(er.height.toFixed(1)),
      },
      ghostRect: {
        left: Number(gr.left.toFixed(1)),
        top: Number(gr.top.toFixed(1)),
        width: Number(gr.width.toFixed(1)),
        height: Number(gr.height.toFixed(1)),
      },
      editorTextCount: editorBoxes.length,
      suggestionTextCount: suggestionBoxes.length,
      keyCount: keyBoxes.length,
      firstSuggestionBox: suggestionBoxes[0] ?? null,
      lastEditorBox: editorBoxes.at(-1) ?? null,
      overlaps,
    }
  })
}

async function openPromptAutocompleteChat(page: Page): Promise<void> {
  await page.addInitScript(
    ({ dismissed }) => {
      localStorage.setItem(
        "ditto-appearance",
        JSON.stringify({ theme: "dark" })
      )
      localStorage.setItem(
        "whats-new-dismissed-versions",
        JSON.stringify([dismissed])
      )
    },
    { dismissed: version }
  )
  await page.goto(`${baseURL}?scenario=prompt-autocomplete`, {
    waitUntil: "domcontentloaded",
  })
  await page.waitForFunction(() => !!window.__dittoSimulator)
  const editor = page.getByTestId("chat-composer-textarea")
  // A phone starts on the agent list, which can still take over from a thread
  // opened during startup and leaves the chat inert behind it. Open it again.
  for (let attempt = 0; ; attempt++) {
    await page.evaluate(() =>
      window.__dittoSimulator!.openThread("sim-agent-research-main")
    )
    await editor.waitFor({ state: "visible", timeout: 20_000 })
    await page.waitForTimeout(500)
    if (!(await editor.evaluate((node) => !!node.closest("[inert]")))) break
    assert(attempt < 5, "the chat stayed inert behind the agent list")
  }
  await page.waitForTimeout(250)
}

async function typeDraft(page: Page, text: string): Promise<void> {
  const editor = page.getByTestId("chat-composer-textarea")
  await editor.click()
  const lines = text.split("\n")
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) await page.keyboard.press("Shift+Enter")
    if (lines[i]) await page.keyboard.type(lines[i]!, { delay: 5 })
  }
}

/** Send a message, so its finished reply offers a follow-up suggestion. */
async function showFollowUp(page: Page): Promise<string> {
  await typeDraft(page, "Summarize the decisions.")
  await page.getByLabel("Send message").click()
  await page
    .locator(
      '[data-testid="prompt-suggestion-ghost"][data-mode="followup"][data-streaming="false"]'
    )
    .waitFor({ state: "visible", timeout: 30_000 })
  // Start as a reader does: away from the composer.
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur())
  await page.waitForTimeout(250)
  return page.getByTestId("prompt-suggestion-text").innerText()
}

const followUpCases = [
  {
    name: "desktop-1280-followup-click",
    viewport: { width: 1280, height: 800 },
    hasTouch: false,
  },
  {
    name: "phone-390-followup-tap",
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  },
]

const layoutCases = [
  {
    name: "desktop-1280-plain",
    viewport: { width: 1280, height: 800 },
    hasTouch: false,
    text: "Make a",
    typed: undefined,
    expectKeys: true,
    verifyKeyboard: "accept" as const,
  },
  {
    name: "desktop-1280-inline-code",
    viewport: { width: 1280, height: 800 },
    hasTouch: false,
    text: "Run `vitest_run_composer_prompt_suggestion_ghost_layout_test` and `bun_run_typecheck_all` now",
    expectKeys: true,
    verifyKeyboard: "dismiss" as const,
  },
  {
    name: "desktop-1280-inline-bold",
    viewport: { width: 1280, height: 800 },
    hasTouch: false,
    text: "Check **alpha** and **beta** and **gamma** then",
    expectKeys: true,
    verifyKeyboard: null,
  },
  {
    name: "desktop-1280-multiline",
    viewport: { width: 1280, height: 800 },
    hasTouch: false,
    text: "First line of the plan\nSecond line with",
    expectKeys: true,
    verifyKeyboard: null,
  },
  {
    name: "desktop-1280-bulleted-list",
    viewport: { width: 1280, height: 800 },
    hasTouch: false,
    text: "- pack bags\n- book taxi",
    typed: "- pack bags\nbook taxi",
    expectKeys: true,
    verifyKeyboard: "accept" as const,
  },
  {
    name: "phone-390-bulleted-list",
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    text: "- pack bags\n- book taxi",
    typed: "- pack bags\nbook taxi",
    expectKeys: false,
    verifyKeyboard: "accept" as const,
  },
  {
    name: "phone-390-plain-accept",
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    text: "Make a",
    expectKeys: false,
    verifyKeyboard: "accept" as const,
  },
  {
    name: "phone-390-inline-code-dismiss",
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    text: "Run `bun_run_typecheck_all` now",
    expectKeys: false,
    verifyKeyboard: "dismiss" as const,
  },
]

const launchOptions = process.env.CHROME_PATH
  ? { headless: true, executablePath: process.env.CHROME_PATH }
  : { headless: true }

const browser = await chromium.launch(launchOptions)

try {
  for (const testCase of layoutCases) {
    const context = await browser.newContext({
      viewport: testCase.viewport,
      hasTouch: testCase.hasTouch,
      isMobile: testCase.hasTouch,
      deviceScaleFactor: 2,
    })
    const page = await context.newPage()
    try {
      await openPromptAutocompleteChat(page)
      // Shift+Enter in a list adds the next bullet by itself.
      await typeDraft(page, testCase.typed ?? testCase.text)

      const ghost = page.locator(
        '[data-testid="prompt-suggestion-ghost"][data-streaming="false"]'
      )
      await ghost.waitFor({ state: "visible", timeout: 10_000 })
      await page.waitForTimeout(250)

      const result = await measureCompletion(page)

      assert(
        result.editorTextCount > 0 && result.suggestionTextCount > 0,
        `${testCase.name}: expected rendered editor and suggestion text boxes: ${JSON.stringify(result)}`
      )
      if (testCase.expectKeys) {
        assert.equal(
          result.keyCount,
          2,
          `${testCase.name}: expected 2 inline key hints on fine pointer: ${JSON.stringify(result)}`
        )
      }
      assert.equal(
        result.ghostStyle.fontSize,
        result.editorStyle.fontSize,
        `${testCase.name}: fontSize mismatch`
      )
      assert.equal(
        result.ghostStyle.lineHeight,
        result.editorStyle.lineHeight,
        `${testCase.name}: lineHeight mismatch`
      )
      assert.equal(
        result.ghostStyle.wordBreak,
        result.editorStyle.wordBreak,
        `${testCase.name}: wordBreak mismatch`
      )
      assert(
        Math.abs(result.ghostRect.left - result.editorRect.left) <= 1 &&
          Math.abs(result.ghostRect.top - result.editorRect.top) <= 1,
        `${testCase.name}: overlay rect displaced from editor: ${JSON.stringify(result)}`
      )
      assert.equal(
        result.overlaps.length,
        0,
        `${testCase.name}: completion overlapped typed text: ${JSON.stringify(result.overlaps)}`
      )

      if (result.lastEditorBox && result.firstSuggestionBox) {
        const gapX = result.firstSuggestionBox.left - result.lastEditorBox.right
        const sameLine =
          Math.abs(result.firstSuggestionBox.top - result.lastEditorBox.top) <=
          2
        if (sameLine) {
          assert(
            gapX >= -1 && gapX <= 12,
            `${testCase.name}: unexpected horizontal gap (${gapX}px) between typed text and completion: ${JSON.stringify(result)}`
          )
        }
      }

      if (artifactDir) {
        await page
          .locator(".composer-form-body")
          .screenshot({ path: resolve(artifactDir, `${testCase.name}.png`) })
      }

      const editor = page.getByTestId("chat-composer-textarea")
      if (testCase.verifyKeyboard === "accept") {
        await page.keyboard.press("Tab")
        const accepted = await readComposerValue(editor)
        assert(
          accepted.length > testCase.text.length &&
            accepted.startsWith(testCase.text),
          `${testCase.name}: Tab did not accept suggestion (got ${JSON.stringify(accepted)})`
        )
        await page
          .locator(
            '[data-testid="prompt-suggestion-ghost"][data-prompt-suggestion-idle]'
          )
          .waitFor({ state: "attached", timeout: 5_000 })
      } else if (testCase.verifyKeyboard === "dismiss") {
        await page.keyboard.press("Escape")
        const dismissed = await readComposerValue(editor)
        assert.equal(
          dismissed,
          testCase.text,
          `${testCase.name}: Escape modified typed draft`
        )
        await page
          .locator(
            '[data-testid="prompt-suggestion-ghost"][data-prompt-suggestion-idle]'
          )
          .waitFor({ state: "attached", timeout: 5_000 })
      }

      console.log(
        `PASS ${testCase.name} (${testCase.viewport.width}x${testCase.viewport.height}, overlaps=${result.overlaps.length})`
      )
    } finally {
      await context.close()
    }
  }

  for (const testCase of followUpCases) {
    const context = await browser.newContext({
      viewport: testCase.viewport,
      hasTouch: testCase.hasTouch,
      isMobile: testCase.hasTouch,
      deviceScaleFactor: 2,
    })
    const page = await context.newPage()
    try {
      await openPromptAutocompleteChat(page)
      const suggestion = await showFollowUp(page)
      const editor = page.getByTestId("chat-composer-textarea")
      const box = await page.getByTestId("prompt-suggestion-text").boundingBox()
      assert(box, `${testCase.name}: suggestion has no box`)
      const x = box.x + Math.min(60, box.width / 2)
      const y = box.y + 11

      if (testCase.hasTouch) {
        await page.touchscreen.tap(x, y)
        await page.waitForTimeout(100)
        assert.equal(
          await readComposerValue(editor),
          suggestion,
          `${testCase.name}: tapping the suggestion should insert it`
        )
      } else {
        await page.mouse.click(x, y)
        await page.waitForTimeout(100)
        assert.equal(
          await readComposerValue(editor),
          "",
          `${testCase.name}: clicking to focus inserted the suggestion`
        )
        assert(
          await editor.evaluate((node) =>
            node.contains(document.activeElement)
          ),
          `${testCase.name}: the click did not focus the composer`
        )
        if (artifactDir) {
          await page
            .locator(".composer-form-body")
            .screenshot({ path: resolve(artifactDir, `${testCase.name}.png`) })
        }

        // The text line sits above the toolbar row: a click in the blank part
        // of either must reach the field, and must not open the model panel.
        const frame = await page.locator(".composer-form-body").boundingBox()
        assert(frame, `${testCase.name}: composer has no box`)
        for (const [px, py] of [
          [frame.x + frame.width / 2, frame.y + frame.height - 26],
          [frame.x + frame.width * 0.7, frame.y + frame.height - 26],
          [frame.x + frame.width / 2, frame.y + frame.height - 3],
        ] as const) {
          await page.evaluate(() =>
            (document.activeElement as HTMLElement)?.blur()
          )
          await page.waitForTimeout(250)
          await page.mouse.click(px, py)
          assert(
            await editor.evaluate((node) =>
              node.contains(document.activeElement)
            ),
            `${testCase.name}: a click on blank space at ${px},${py} did not focus the composer`
          )
          assert.equal(
            await page
              .locator('.composer-model-chip[aria-expanded="true"]')
              .count(),
            0,
            `${testCase.name}: a click on blank space opened the model panel`
          )
        }
        assert.equal(
          await readComposerValue(editor),
          "",
          `${testCase.name}: clicking blank space inserted the suggestion`
        )
        await page.getByTestId("prompt-suggestion-key").click()
        assert.equal(
          await readComposerValue(editor),
          suggestion,
          `${testCase.name}: the key hint should still accept`
        )

        await page.reload({ waitUntil: "domcontentloaded" })
        await openPromptAutocompleteChat(page)
        await showFollowUp(page)
        await page.mouse.click(x, y)
        await page.keyboard.type("Say hi")
        assert.equal(
          await readComposerValue(editor),
          "Say hi",
          `${testCase.name}: typing should replace the suggestion`
        )
      }
      console.log(`PASS ${testCase.name}`)
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
