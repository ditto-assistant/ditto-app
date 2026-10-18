/**
 * Manual browser oracle for Details placement (DITTO-636).
 * Copy this module into the built simulator as __details-layout-probe.js,
 * import it in an owned browser tab, and call probeChatDetailsLayout with
 * explicit seeded row IDs/kinds. It never mutates the application.
 * Run selftestChatDetailsLayoutProbe first; missing/hidden rows must fail.
 */
export function probeChatDetailsLayout({
  rows = [],
  requireWorkflow = false,
  requireImages = true,
} = {}) {
  const failures = []
  const results = []
  const counts = {
    text: 0,
    inlineImage: 0,
    generatedImage: 0,
    streaming: 0,
    images: 0,
  }
  if (!rows.length)
    failures.push({ reason: "coverage", detail: "No required rows declared" })
  const box = (element) => {
    if (!element) return null
    const r = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return {
      top: r.top,
      bottom: r.bottom,
      left: r.left,
      right: r.right,
      width: r.width,
      height: r.height,
      rendered:
        r.width > 0 &&
        r.height > 0 &&
        style.display !== "none" &&
        style.visibility !== "hidden",
    }
  }
  for (const expected of rows) {
    const row = [...document.querySelectorAll("[data-message-id]")].find(
      (el) => el.getAttribute("data-message-id") === expected.id
    )
    const root = row?.querySelector(
      ".chat-message-row:not(.is-user) .chat-message-parts"
    )
    if (!root) {
      failures.push({
        id: expected.id,
        reason: "missing-structure",
        detail: "Required assistant response missing",
      })
      results.push({ id: expected.id, measured: false })
      continue
    }
    const details = root.querySelector(".chat-response-details")
    const toggle = details?.querySelector(".chat-activity-group-trigger")
    const answer = root.querySelector(
      expected.kind === "generatedImage"
        ? ".chat-generated-image-disclosure"
        : expected.kind === "inlineImage"
          ? "img"
          : ".markdown-content"
    )
    const footer = root.querySelector('[aria-label="More actions"]')
    const billing = root.querySelector(".chat-token-usage")
    const workflow = [...root.querySelectorAll("button")].find(
      (el) => el.textContent?.trim() === "Save as workflow"
    )
    const required = {
      root,
      details,
      toggle,
      answer,
      ...(!expected.streaming ? { footer, billing } : {}),
      ...(requireWorkflow && !expected.streaming ? { workflow } : {}),
    }
    let measured = true
    const boxes = {}
    for (const [name, element] of Object.entries(required)) {
      boxes[name] = box(element)
      if (!element) {
        failures.push({
          id: expected.id,
          reason: "missing-structure",
          detail: name,
        })
        measured = false
      } else if (!boxes[name].rendered) {
        failures.push({ id: expected.id, reason: "not-rendered", detail: name })
        measured = false
      }
    }
    const image = root.querySelector("img")
    const imageBox = box(image)
    if (expected.kind !== "text" && requireImages) {
      if (!imageBox?.rendered) {
        failures.push({
          id: expected.id,
          reason: "not-rendered",
          detail: "image",
        })
        measured = false
      } else counts.images++
    }
    if (measured) {
      counts[expected.kind]++
      if (expected.streaming) counts.streaming++
      if (boxes.details.bottom > boxes.answer.top + 1)
        failures.push({
          id: expected.id,
          reason: "details-after-answer",
          detailsBottom: boxes.details.bottom,
          answerTop: boxes.answer.top,
        })
      if (!expected.streaming) {
        if (boxes.footer.top < boxes.answer.bottom - 1)
          failures.push({ id: expected.id, reason: "footer-before-answer" })
        if (boxes.billing.top < boxes.answer.bottom - 1)
          failures.push({ id: expected.id, reason: "billing-before-answer" })
      }
      if (root.querySelectorAll(".chat-response-details").length !== 1)
        failures.push({ id: expected.id, reason: "duplicate-details" })
      for (const name of ["toggle", "workflow"])
        if (boxes[name] && boxes[name].right > boxes.root.right + 1)
          failures.push({ id: expected.id, reason: "overflow", detail: name })
    }
    results.push({
      id: expected.id,
      kind: expected.kind,
      measured,
      boxes,
      image: imageBox,
    })
  }
  const measured = results.filter((row) => row.measured).length
  if (measured !== rows.length)
    failures.push({ reason: "coverage", required: rows.length, measured })
  return {
    ok: failures.length === 0 && measured > 0,
    viewport: { width: innerWidth, height: innerHeight },
    required: rows.length,
    measured,
    counts,
    failures,
    rows: results,
  }
}

/** Run only in an owned test tab. Each temporary fixture is removed afterward. */
export function selftestChatDetailsLayoutProbe() {
  const outcomes = []
  for (const mode of [
    "good",
    "bad-order",
    "empty",
    "missing-structure",
    "hidden",
  ]) {
    const host = document.createElement("div")
    host.style.cssText =
      "position:fixed;top:0;left:0;width:500px;background:white;z-index:999999"
    const detail =
      '<div class="chat-response-details" style="height:40px"><button class="chat-activity-group-trigger" style="height:40px">Details</button></div>'
    const answer =
      '<div class="markdown-content" style="height:80px">Answer</div>'
    host.innerHTML =
      mode === "empty"
        ? ""
        : `<div data-message-id="probe-selftest"><div class="chat-message-row"><div class="chat-message-parts" style="width:400px">${mode === "bad-order" ? answer + detail : detail + answer}<button aria-label="More actions" style="display:block;height:30px">More</button><div class="chat-token-usage" style="height:30px">Cost</div></div></div></div>`
    if (mode === "missing-structure")
      host.querySelector('[aria-label="More actions"]').remove()
    if (mode === "hidden")
      host.querySelector(".chat-response-details").style.display = "none"
    document.body.append(host)
    try {
      const result = probeChatDetailsLayout({
        rows: [{ id: "probe-selftest", kind: "text" }],
      })
      const expected = {
        good: null,
        "bad-order": "details-after-answer",
        empty: "missing-structure",
        "missing-structure": "missing-structure",
        hidden: "not-rendered",
      }[mode]
      const passed = expected
        ? !result.ok && result.failures.some((f) => f.reason === expected)
        : result.ok
      outcomes.push({ mode, passed, expected, failures: result.failures })
    } finally {
      host.remove()
    }
  }
  return {
    ok: outcomes.every((item) => item.passed),
    inspected: outcomes.length,
    outcomes,
  }
}
