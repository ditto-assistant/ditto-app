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
