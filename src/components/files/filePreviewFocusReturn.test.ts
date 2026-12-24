import { afterEach, describe, expect, it, vi } from "vitest"
import {
  cancelFilePreviewFocusReturn,
  captureFilePreviewReturnFocusOrigin,
  clearPendingFilePreviewReturnFocusOrigin,
  findFilePreviewReturnFocusTarget,
  rememberFilePreviewReturnFocusOrigin,
  scheduleFilePreviewFocusReturn,
} from "./filePreviewFocusReturn"

const mounted: HTMLElement[] = []

function mountMarkup(html: string): HTMLElement {
  const container = document.createElement("div")
  container.innerHTML = html
  document.body.append(container)
  mounted.push(container)
  return container
}

afterEach(() => {
  cancelFilePreviewFocusReturn()
  clearPendingFilePreviewReturnFocusOrigin()
  while (mounted.length > 0) {
    mounted.pop()?.remove()
  }
  vi.restoreAllMocks()
})

describe("filePreviewFocusReturn", () => {
  it("captures the row opener before the workspace hides and ignores elements inside the preview pane", () => {
    const host = mountMarkup(`
      <section class="files-surface">
        <div class="files-workspace">
          <ul>
            <li data-layout-key='ditto:["main","pdf-1"]'>
              <button type="button" class="library-row-main">Open qa1621.pdf</button>
            </li>
          </ul>
        </div>
        <aside class="files-document-pane">
          <div class="file-preview">
            <button type="button" class="preview-back">Close file preview</button>
          </div>
        </aside>
      </section>
    `)
    const rowBtn = host.querySelector<HTMLButtonElement>(".library-row-main")!
    const closeBtn = host.querySelector<HTMLButtonElement>(".preview-back")!

    rowBtn.focus()
    const origin = rememberFilePreviewReturnFocusOrigin({
      requireFilesSurface: true,
    })
    expect(origin?.element).toBe(rowBtn)
    expect(origin?.layoutKey).toBe('ditto:["main","pdf-1"]')

    closeBtn.focus()
    const fromPreview = captureFilePreviewReturnFocusOrigin({
      requireFilesSurface: true,
    })
    expect(fromPreview?.element).toBeNull()
    expect(fromPreview?.layoutKey).toBeNull()
  })

  it("prefers the closed file row over an unrelated focused search input", () => {
    const host = mountMarkup(`
      <section class="files-surface">
        <input type="search" aria-label="Search files" />
        <ul>
          <li data-layout-key='ditto:["main","md-1"]'>
            <button type="button" class="library-row-main">Open note1220.md</button>
          </li>
        </ul>
      </section>
    `)
    const search = host.querySelector<HTMLInputElement>("input[type='search']")!
    const rowBtn = host.querySelector<HTMLButtonElement>(".library-row-main")!

    search.focus()
    const origin = captureFilePreviewReturnFocusOrigin({
      requireFilesSurface: true,
    })
    const target = findFilePreviewReturnFocusTarget({
      origin,
      identities: [{ agentId: "main", artifactId: "md-1" }],
    })
    expect(target).toBe(rowBtn)
  })

  it("retries across animation frames until the workspace is visible again after closing", async () => {
    const host = mountMarkup(`
      <section class="files-surface">
        <div class="files-workspace" style="display: none;">
          <ul>
            <li data-layout-key='ditto:["main","pdf-2"]'>
              <button type="button" class="library-row-main">Open qa1621.pdf</button>
            </li>
          </ul>
        </div>
        <aside class="files-document-pane">
          <div class="file-preview" tabindex="-1"></div>
        </aside>
      </section>
    `)
    const surface = host.querySelector<HTMLElement>(".files-surface")!
    const workspace = host.querySelector<HTMLElement>(".files-workspace")!
    const rowBtn = host.querySelector<HTMLButtonElement>(".library-row-main")!
    const pane = host.querySelector<HTMLElement>(".files-document-pane")!
    const preview = host.querySelector<HTMLElement>(".file-preview")!

    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      frames.push(cb)
      return frames.length
    })
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {})

    preview.focus()
    scheduleFilePreviewFocusReturn({
      source: "preview",
      scope: surface,
      closingRoot: pane,
      identities: [{ agentId: "main", artifactId: "pdf-2" }],
    })

    // First microtask runs while pane is still attached and workspace is hidden.
    await Promise.resolve()
    expect(document.activeElement).not.toBe(rowBtn)
    expect(frames.length).toBe(1)

    // Detach pane, keep workspace hidden for one more frame.
    pane.remove()
    frames.shift()!(16)
    expect(document.activeElement).not.toBe(rowBtn)
    expect(frames.length).toBe(1)

    // Reveal workspace, run next frame -> focus restores to triggering row.
    workspace.style.display = "flex"
    frames.shift()!(32)
    expect(document.activeElement).toBe(rowBtn)
  })
})
