#!/usr/bin/env bun
/**
 * Showing a reply or a document makes no outside connections before a tap.
 *
 * SIMULATOR_URL=http://127.0.0.1:5173/ node --experimental-strip-types \
 *   scripts/tests/simulator-link-requests.ts
 *
 * Every outside host resolves to a local listener, and any connection to it
 * while the "show me link previews" reply streams and settles is a failure.
 * The same holds for a document in both editors, read-only or not, and for a
 * PDF export without consent. That part imports the app's own modules, so it
 * needs the dev server.
 * The listener counts, not Playwright: Playwright hides /favicon.ico requests,
 * and aborts them itself while a route is set.
 */
import { createServer } from "node:net"
import { chromium } from "playwright"

const base = process.env.SIMULATOR_URL ?? "http://127.0.0.1:5173/"
let connections = 0
const listener = createServer((socket) => {
  connections++
  socket.on("error", () => {})
  socket.destroy()
})
await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve))
const address = listener.address()
if (!address || typeof address === "string") throw new Error("no port")

const browser = await chromium.launch({
  args: [
    `--host-resolver-rules=MAP * 127.0.0.1:${address.port}, EXCLUDE 127.0.0.1, EXCLUDE localhost`,
  ],
})
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 900 },
  })
  await page.goto(base, { waitUntil: "domcontentloaded" })
  // A plain text box comes first and the editor takes its place.
  const composer = page.locator('[contenteditable="true"]').first()
  await composer.waitFor({ state: "visible", timeout: 60_000 })
  await page.waitForTimeout(1500)
  const before = connections

  await composer.fill("show me link previews")
  await page.keyboard.press("Enter")
  await page.getByTestId("link-preview-card").waitFor({ timeout: 30_000 })
  const image = page.locator("button.markdown-load-external-image")
  await image.waitFor({ timeout: 30_000 })
  await image.scrollIntoViewIfNeeded()
  await page.waitForTimeout(3000)
  const links = await page.locator("a.chat-inline-link").count()
  const whileShown = connections - before
  if (links < 5) throw new Error(`the reply has ${links} links, expected 5`)
  if (whileShown > 0)
    throw new Error(`showing the reply made ${whileShown} connections`)

  // The listener does see the image once the person asks for it.
  await image.click()
  await page.waitForTimeout(1500)
  if (connections === before + whileShown)
    throw new Error("a click on the image did not load it")

  const quiet = async (what: string, run: () => Promise<unknown>) => {
    await page.waitForTimeout(500)
    const start = connections
    await run()
    await page.waitForTimeout(1500)
    if (connections > start)
      throw new Error(`${what} made ${connections - start} connections`)
  }
  const markdown = [
    "# Notes",
    "![Outside](https://img-a.example/a.png?d=1)",
    "Text ![inline](https://img-b.example/b.png) text",
    "![Path](//img-c.example/c.png)",
    '<img src="https://img-d.example/d.png">',
    '<div style="background-image:url(https://img-e.example/e.png)">Box</div>',
    '<video poster="https://img-f.example/f.png" src="https://img-f.example/f"></video>',
    "> # Quote\n> ![Quoted](https://img-g.example/g.png)",
    "Hard  \nbreak ![Broken](https://img-h.example/h.png)",
    "- item ![Listed](https://img-i.example/i.png)",
    "&#60;img src=https://img-j.example/j.png&#62;",
    `<p>Hi<span style="/*x*/color: var(--x, '); background-image: u\\72l(https://img-s.example/s.png); --y: (')">&#8203;</span>there</p>`,
    `<p>Hi<span style="/*x*/background-color: var(--x, '); background-image: url(https://img-t.example/t.png); --y: (')"> </span>there</p>`,
    '<?>\n\\<div style="background-image:url(https://img-q.example/q.png)">hi\\</div>\n?>',
    '<?>\n\\<table background="https://img-r.example/r.png">\\<tr>\\<td>x\\</td>\\</tr>\\</table>\n?>',
  ]
  const show = (kind: "document" | "text", editable: boolean) =>
    page.evaluate(
      async ({ kind, editable, markdown }) => {
        const load = (path: string) => import(/* @vite-ignore */ path)
        const host = document.createElement("div")
        host.id = `external-${kind}-${editable}`
        host.style.cssText =
          "position:fixed;inset:0;z-index:9999;background:white;overflow:auto"
        document.body.append(host)
        let shown = 0
        for (const text of [...markdown, markdown.join("\n\n")]) {
          const element = document.createElement("div")
          host.append(element)
          if (kind === "text") {
            const { markdownToEditableHtml } = await load(
              "/src/components/artifacts/MarkdownWysiwygEditor.tsx"
            )
            element.innerHTML = markdownToEditableHtml(text)
            shown++
            continue
          }
          const { createDocumentEditor } = await load(
            "/src/components/artifacts/documentEditorEngine.ts"
          )
          try {
            createDocumentEditor({
              element,
              markdown: text,
              editable,
              onUpdate() {},
              onSelectionUpdate() {},
              onSave() {},
            })
            shown++
          } catch {
            // Not every text fits this editor; those open as plain text.
          }
        }
        return shown
      },
      { kind, editable, markdown }
    )
  // Load the modules first: only what the documents load is counted.
  await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    await load("/src/components/artifacts/documentEditorEngine.ts")
    await load("/src/lib/artifactDownloads.ts")
  })
  for (const editable of [true, false])
    await quiet(`the document editor (editable: ${editable})`, async () => {
      const shown = await show("document", editable)
      if (shown < 4) throw new Error(`only ${shown} documents opened`)
    })
  await quiet("the text editor", () => show("text", true))
  await quiet("a PDF export", () =>
    page.evaluate(async (text) => {
      const load = (path: string) => import(/* @vite-ignore */ path)
      const { markdownToPdfBlob } = await load("/src/lib/artifactDownloads.ts")
      await markdownToPdfBlob(text, "Export")
    }, markdown.join("\n\n"))
  )
  // Pasting formatted text into the text editor's page can't load anything.
  await quiet("a formatted paste", () =>
    page.evaluate(async () => {
      const load = (path: string) => import(/* @vite-ignore */ path)
      const { insertCleanHTML } = await load(
        "/src/components/artifacts/MarkdownWysiwygEditor.tsx"
      )
      for (const html of [
        '<span style="background-image:url(https://img-k.example/k.png)">hi</span>',
        '<video poster="https://img-l.example/l.png"></video>',
        `<span style='--a:"/*";background-image:url(https://img-m.example/m.png);--b:"*/"'>hi</span>`,
        '<span style="background-image:\\75&#13;&#10;rl(https://img-o.example/o.png)">hi</span>',
        "<style>span{background:url(https://img-p.example/p.png)}</style><span>hi</span>",
      ]) {
        const host = document.createElement("div")
        host.contentEditable = "true"
        host.textContent = "x"
        document.querySelector("#external-text-true")!.append(host)
        host.focus()
        insertCleanHTML(html)
        if (!host.textContent) throw new Error("nothing was pasted")
      }
    })
  )
  await quiet("a formatted paste into a document", () =>
    page.evaluate(async () => {
      const load = (path: string) => import(/* @vite-ignore */ path)
      const { createDocumentEditor } = await load(
        "/src/components/artifacts/documentEditorEngine.ts"
      )
      for (const html of [
        '<div><style>span { font: 12px "a\\"; color: \\"; background-image: url(https://img-u.example/u.png);" }</style><span>hi</span></div>',
        "<style>span{background:url(https://img-v.example/v.png)}</style><span>hi</span>",
        `<span style="/*x*/color: var(--x, '); background-image: url(https://img-w.example/w.png); --y: (')">hi</span>`,
        '<p>hi</p><img src="https://img-x.example/x.png">',
      ]) {
        const element = document.createElement("div")
        document.querySelector("#external-document-true")!.append(element)
        const editor = createDocumentEditor({
          element,
          markdown: "Start",
          editable: true,
          onUpdate() {},
          onSelectionUpdate() {},
          onSave() {},
        })
        editor.view.pasteHTML(html, new ClipboardEvent("paste"))
        if (!element.textContent?.includes("hi"))
          throw new Error("nothing was pasted")
        // The attributes of a node, past every parser: nothing is pasted.
        for (const type of [
          ["heading", { level: 2, textAlign: "x" }],
          ["paragraph", { lineHeight: "x" }],
          ["table", null, "tableRow", null, "tableCell", { align: "x" }],
          ["table", null, "tableRow", null, "tableCell", { colwidth: ["x"] }],
        ])
          editor.view.pasteHTML(
            `<span data-pm-slice='0 0 ${JSON.stringify(type).replace(/"x"/g, '"left; background-image: url(https://img-y.example/y.png)"')}'>hi</span>`,
            new ClipboardEvent("paste")
          )
      }
    })
  )
  // Enter presses the button in an editable document, and edits nothing.
  const beforeKey = connections
  const edited = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    const { createDocumentEditor, documentEditorMarkdown } = await load(
      "/src/components/artifacts/documentEditorEngine.ts"
    )
    const element = document.createElement("div")
    element.id = "external-key"
    element.style.cssText =
      "position:fixed;inset:0;z-index:10000;background:white"
    document.body.append(element)
    const editor = createDocumentEditor({
      element,
      markdown: "Intro\n\n![Key](https://img-n.example/n.png)\n\nOutro",
      editable: true,
      onUpdate() {},
      onSelectionUpdate() {},
      onSave() {},
    })
    Object.assign(window, {
      externalKeyMarkdown: () => documentEditorMarkdown(editor),
    })
    element.querySelector<HTMLElement>("button")!.focus()
    return documentEditorMarkdown(editor) as string
  })
  await page.keyboard.press("Enter")
  await page.waitForTimeout(1500)
  if (connections === beforeKey)
    throw new Error("Enter on a document's image button did not load it")
  const afterKey = await page.evaluate(() =>
    (
      window as unknown as { externalKeyMarkdown: () => string }
    ).externalKeyMarkdown()
  )
  if (afterKey !== edited) throw new Error("Enter changed the document")
  await page.evaluate(() => document.querySelector("#external-key")!.remove())

  const beforeTap = connections
  await page
    .locator("#external-document-false [data-external-image-gate] button")
    .first()
    .evaluate((button: HTMLElement) => button.click())
  await page.waitForTimeout(1500)
  if (connections === beforeTap)
    throw new Error("a click on a document's image did not load it")

  console.log(
    `ok: ${links} links, an image, documents and a PDF: no connections until a click`
  )
} finally {
  await browser.close()
  listener.close()
}
