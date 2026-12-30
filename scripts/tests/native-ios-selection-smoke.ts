#!/usr/bin/env bun
/**
 * Exercise real WebKit selection with the shipped styles. The source checks
 * keep this fixture tied to the app's real class names instead of allowing a
 * hand-written DOM to drift away from production markup. No native bridge or
 * account is needed; device QA still owns the iOS long-press menu itself.
 * Run: bun run test:native-ios-selection
 */
import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { webkit } from "playwright"

const browser = await webkit.launch({ headless: true })
try {
  for (const [path, markers] of [
    [
      "../../src/components/shell/Shell.tsx",
      [
        'class="desktop-sidebar"',
        'class="mobile-sidebar is-app-menu"',
        'class="shell-header"',
        'class="header-context-drawer"',
        "<ContextRightPane\n              headerDrawer\n",
      ],
    ],
    [
      "../../src/components/shell/ConnectorChatSurface.tsx",
      ['class="connector-bubble"'],
    ],
    [
      "../../src/components/agent-tasks/AgentJobDetail.tsx",
      ["<MarkdownRenderer"],
    ],
    ["../../src/components/SubjectSurface.tsx", ["<MarkdownRenderer"]],
    [
      "../../src/components/files/FilesSurface.tsx",
      ['<aside class="files-document-pane"', "<FilePreview"],
    ],
    [
      "../../src/components/files/FilesRightPane.tsx",
      ["<aside", 'data-testid="v2-files-right-pane"', "<FilePreview"],
    ],
    [
      "../../src/components/files/FilePreview.tsx",
      ['class="preview-canvas"', 'class="plain-text-preview"'],
    ],
    ["../../src/components/MCPKeys/NewKeyDisplay.tsx", ["select-all"]],
    [
      "../../src/components/shell/ContextRightPane.tsx",
      ['id="v2-context-panel-files"', "<FilesRightPaneContent"],
    ],
  ] as const) {
    const source = await readFile(new URL(path, import.meta.url), "utf8")
    for (const marker of markers)
      assert(
        source.includes(marker),
        `${path} must retain the production marker ${marker}`
      )
  }

  const page = await browser.newPage()
  await page.setContent(`
    <body class="platform-native platform-ios">
      <style>.select-all { -webkit-user-select: all; user-select: all; }</style>
      <nav class="desktop-sidebar"><span id="sidebar">Main chat</span></nav>
      <div role="dialog" class="mobile-sidebar is-app-menu" style="pointer-events: none"><span id="portal">App menu</span></div>
      <header class="shell-header"><span id="shell-title">Chat</span></header>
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
      <input id="search" type="search" value="Search Dittos">
      <textarea id="composer">Draft message</textarea>
      <div contenteditable="true"><strong id="editor">Editable document</strong></div>
      <div id="plaintext" contenteditable="plaintext-only">Plain text</div>
      <div id="empty-editor" contenteditable>Editable text</div>
      <div id="not-editor" contenteditable="false">Static label</div>
      <aside class="files-document-pane" aria-label="Selected file">
      <div class="file-preview">
        <header class="preview-bar"><button id="file-title" class="preview-title">File title</button></header>
        <div class="preview-canvas">
          <article><p id="document">Document content</p></article>
          <pre id="file-plaintext" class="plain-text-preview">Plain text file content</pre>
          <table><tbody><tr><td id="csv">Spreadsheet value</td></tr></tbody></table>
          <button><span id="preview-action">Preview action</span></button>
          <div class="media-preview"><button><img id="preview-image" alt="Preview image"></button></div>
        </div>
      </div>
      </aside>
      <aside data-testid="v2-files-right-pane" role="complementary">
        <div class="file-preview"><div class="preview-canvas">
          <pre id="right-pane-plaintext" class="plain-text-preview">Right pane file content</pre>
        </div></div>
      </aside>
      <header class="shell-header">
        <section class="header-context-drawer" style="position: static; visibility: visible; opacity: 1; transform: none; height: auto; width: 600px; max-height: none; pointer-events: auto">
          <div id="v2-context-panel-files"><div class="file-preview">
            <header class="preview-bar"><button id="drawer-title" class="preview-title">Drawer file title</button></header>
            <div class="preview-canvas">
              <pre id="drawer-plaintext" class="plain-text-preview">Drawer file text</pre>
              <article><p id="drawer-document">Drawer document content</p></article>
              <button id="drawer-action">Preview action</button>
            </div>
          </div></div>
        </section>
      </header>
      <article><header id="content-header">Document heading</header></article>
      <code id="key" class="select-all">key-example-copy-all</code>
      <div class="media-viewer-container markdown"><p id="modal-document">Modal document</p></div>
      <div class="media-viewer-container csv"><span id="modal-csv">Modal cell</span></div>
      <div class="media-viewer-container image"><img id="viewer-image" class="image-viewer-img" alt="Image"></div>
      <div class="connector-bubble"><p id="connector-message">A connector message with a URL</p></div>
      <section class="agent-job-detail"><p id="task-output">Agent task output</p></section>
      <section class="subject-surface"><p id="subject-prose">Subject prose</p></section>
    </body>
  `)
  // Include competing component rules, not just an isolated CSS declaration.
  for (const path of [
    "../../src/styles/platform/ios.css",
    "../../src/components/shell/app.css",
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
    "shell-title",
    "timestamp",
    "copy",
    "language",
    "file-title",
    "preview-action",
    "drawer-title",
    "drawer-action",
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
    "not-editor",
    "document",
    "file-plaintext",
    "right-pane-plaintext",
    "drawer-plaintext",
    "drawer-document",
    "content-header",
    "csv",
    "modal-document",
    "modal-csv",
    "connector-message",
    "task-output",
    "subject-prose",
  ]) {
    assert.equal(await selection(id), "text", `${id} must remain selectable`)
  }
  assert.equal(
    await selection("key"),
    "all",
    "Explicit select-all keeps copying keys usable"
  )
  // Desktop WebKit does not implement -webkit-touch-callout. The iOS native
  // Copy/image menu remains a device QA check, not a vacuous assertion here.

  // A real gesture must respect the rules; Range.selectNodeContents would
  // bypass user-select and give a false positive for non-selectable chrome.
  for (const [id, selectable] of [
    ["sidebar", false],
    ["user", true],
    ["connector-message", true],
    ["task-output", true],
    ["document", true],
    ["file-plaintext", true],
    ["right-pane-plaintext", true],
    ["drawer-plaintext", true],
    ["drawer-document", true],
    ["content-header", true],
    ["key", true],
  ] as const) {
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await page.locator(`#${id}`).dblclick({ position: { x: 15, y: 10 } })
    assert.equal(
      await page.evaluate(() => !!window.getSelection()?.toString()),
      selectable,
      `${id} gesture`
    )
  }
  assert.equal(
    await page.evaluate(() => window.getSelection()?.toString()),
    "key-example-copy-all",
    "Selecting a key selects its full value"
  )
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
    "PASS WebKit: real chrome markers, chat and non-chat prose, editors, previews, selection gestures, platform isolation"
  )
} finally {
  await browser.close()
}
