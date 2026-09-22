#!/usr/bin/env bun
/**
 * Exercise real WebKit selection with the shipped styles. No native bridge or
 * account is needed; device QA still owns the iOS long-press menu itself.
 * Run: bun scripts/tests/native-ios-selection-smoke.ts
 */
import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { webkit } from "playwright"

const browser = await webkit.launch({ headless: true })
try {
  const page = await browser.newPage()
  await page.setContent(`
    <body class="platform-native platform-ios">
      <nav><span id="sidebar">Main chat</span></nav>
      <div role="dialog"><span id="portal">App menu</span></div>
      <div class="v2-card-conversation">
        <span id="card-label">Conversation</span>
        <div class="messages-scroll-view">
          <span id="timestamp">Yesterday</span>
          <div class="chat-text-user"><p id="user">User message</p></div>
          <div class="chat-text-agent">
            <p id="agent">Assistant <strong id="nested">response</strong></p>
            <pre><code id="code">const answer = 42</code></pre>
            <button><span id="copy">Copy code</span></button>
            <span id="language" class="code-language-label">TypeScript</span>
          </div>
        </div>
      </div>
      <input id="search" type="search" value="Search Dittos">
      <textarea id="composer">Draft message</textarea>
      <div contenteditable="true"><strong id="editor">Editable document</strong></div>
      <div id="plaintext" contenteditable="plaintext-only">Plain text</div>
      <div id="empty-editor" contenteditable>Editable text</div>
      <div id="not-editor" contenteditable="false">Static label</div>
      <div class="v2-file-preview">
        <header id="file-title">File title</header>
        <div class="v2-preview-canvas">
          <article><p id="document">Document content</p></article>
          <table><tbody><tr><td id="csv">Spreadsheet value</td></tr></tbody></table>
          <button><span id="preview-action">Preview action</span></button>
          <img id="preview-image" alt="Preview image">
        </div>
      </div>
      <div class="media-viewer-container markdown"><p id="modal-document">Modal document</p></div>
      <div class="media-viewer-container csv"><span id="modal-csv">Modal cell</span></div>
      <div class="media-viewer-container image"><img id="viewer-image" class="image-viewer-img" alt="Image"></div>
    </body>
  `)
  // Include competing component rules, not just an isolated CSS declaration.
  for (const path of [
    "../../src/styles/platform/ios.css",
    "../../src/components/v2/v2.css",
    "../../src/components/modals/ImageViewer.css",
  ]) {
    const css = await readFile(new URL(path, import.meta.url), "utf8")
    await page.addStyleTag({
      // V2's relative token import cannot resolve on this isolated document.
      // Tokens do not affect selection; retain all component declarations.
      content: css.replace(/^@import\s+[^;]+;/gm, ""),
    })
  }

  const selection = (id: string) =>
    page
      .locator(`#${id}`)
      .evaluate((element) =>
        getComputedStyle(element).getPropertyValue("-webkit-user-select")
      )
  for (const id of [
    "sidebar",
    "portal",
    "card-label",
    "timestamp",
    "copy",
    "language",
    "file-title",
    "preview-action",
    "not-editor",
  ]) {
    assert.equal(await selection(id), "none", `${id} must not select`)
  }
  for (const id of [
    "user",
    "agent",
    "nested",
    "code",
    "search",
    "composer",
    "editor",
    "plaintext",
    "empty-editor",
    "document",
    "csv",
    "modal-document",
    "modal-csv",
  ]) {
    assert.equal(await selection(id), "text", `${id} must remain selectable`)
  }
  // Desktop WebKit does not implement -webkit-touch-callout. The iOS native
  // Copy/image menu remains a device QA check, not a vacuous assertion here.

  // A real gesture must respect the rules; Range.selectNodeContents would
  // bypass user-select and give a false positive for non-selectable chrome.
  for (const [id, selectable] of [
    ["sidebar", false],
    ["user", true],
    ["document", true],
  ] as const) {
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await page.locator(`#${id}`).dblclick({ position: { x: 15, y: 10 } })
    assert.equal(
      await page.evaluate(() => !!window.getSelection()?.toString()),
      selectable,
      `${id} gesture`
    )
  }
  await page.locator("#composer").focus()
  await page.keyboard.press("Home")
  await page.keyboard.press("Shift+End")
  assert(
    await page.locator("#composer").evaluate((node) => {
      const input = node as HTMLTextAreaElement
      return input.selectionEnd > input.selectionStart
    }),
    "Composer selection must still work"
  )

  for (const classes of [
    "platform-ios",
    "platform-native platform-android",
    "",
  ]) {
    await page.evaluate((value) => {
      document.body.className = value
    }, classes)
    assert.notEqual(
      await selection("sidebar"),
      "none",
      `${classes || "web"} must be unchanged`
    )
  }
  console.log(
    "PASS WebKit: chrome, messages, editors, previews, selection gestures, platform isolation"
  )
} finally {
  await browser.close()
}
