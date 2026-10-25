/**
 * Manual browser oracle for Details placement (DITTO-636).
 * Copy this module into the built simulator as __details-layout-probe.js,
 * import it in an owned browser tab, and call probeChatDetailsLayout with
 * explicit seeded row IDs/kinds. It never mutates the application.
 * Run selftestChatDetailsLayoutProbe first; missing/hidden rows must fail.
 * Supply actionsLabel/workflowLabel for the fixture's locale (English defaults).
 */
export function probeChatDetailsLayout({
  rows = [],
  requireWorkflow = false,
  requireImages = true,
  actionsLabel = "More actions",
  workflowLabel = "Save as workflow",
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
    if (!["text", "inlineImage", "generatedImage"].includes(expected.kind)) {
      failures.push({
        id: expected.id,
        reason: "bad-kind",
        detail: expected.kind,
      })
      results.push({ id: expected.id, kind: expected.kind, measured: false })
      continue
    }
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
    const footer = [...root.querySelectorAll("[aria-label]")].find(
      (el) => el.getAttribute("aria-label") === actionsLabel
    )
    const billing = root.querySelector(".chat-token-usage")
    const workflow = [...root.querySelectorAll("button")].find(
      (el) => el.textContent?.trim() === workflowLabel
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
    const image =
      expected.kind === "inlineImage"
        ? answer
        : expected.kind === "generatedImage"
          ? answer?.querySelector("img")
          : null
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
        if (!billing.closest(".v2-response-actions"))
          failures.push({ id: expected.id, reason: "billing-outside-actions" })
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
    "unsupported-kind",
    "generated-image-good",
    "generated-image-unrelated",
    "localized-labels",
    "localized-missing-label",
  ]) {
    const host = document.createElement("div")
    host.style.cssText =
      "position:fixed;top:0;left:0;width:500px;background:white;z-index:999999"
    const detail =
      '<div class="chat-response-details" style="height:40px"><button class="chat-activity-group-trigger" style="height:40px">Details</button></div>'
    const image =
      '<img alt="Probe image" src="data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20width=%2720%27%20height=%2720%27/%3E" style="display:block;width:20px;height:20px">'
    const generated = mode.startsWith("generated-image-")
    const localized = mode.startsWith("localized-")
    const actionsLabel = localized ? "Weitere Aktionen" : "More actions"
    const workflowLabel = "Als Workflow speichern"
    const answer = generated
      ? `<div class="chat-generated-image-disclosure" style="height:80px">${mode === "generated-image-good" ? image : "Empty disclosure"}</div>`
      : `<div class="markdown-content" style="height:80px">Answer${mode === "unsupported-kind" ? image : ""}</div>`
    host.innerHTML =
      mode === "empty"
        ? ""
        : `<div data-message-id="probe-selftest"><div class="chat-message-row"><div class="chat-message-parts" style="width:400px">${localized ? `<button style="display:block;height:30px">${workflowLabel}</button>` : ""}${mode === "generated-image-unrelated" ? image : ""}${mode === "bad-order" ? answer + detail : detail + answer}<div class="v2-response-actions" style="display:flex"><button aria-label="${actionsLabel}" style="display:block;height:30px">More</button><div class="chat-token-usage" style="height:30px">Cost</div></div></div></div></div>`
    if (mode === "missing-structure")
      host.querySelector('[aria-label="More actions"]').remove()
    if (mode === "hidden")
      host.querySelector(".chat-response-details").style.display = "none"
    document.body.append(host)
    try {
      const result = probeChatDetailsLayout({
        ...(localized ? { actionsLabel, requireWorkflow: true } : {}),
        ...(mode === "localized-labels" ? { workflowLabel } : {}),
        rows: [
          {
            id: "probe-selftest",
            kind:
              mode === "unsupported-kind"
                ? "typo"
                : generated
                  ? "generatedImage"
                  : "text",
          },
        ],
      })
      const expected = {
        good: null,
        "bad-order": "details-after-answer",
        empty: "missing-structure",
        "missing-structure": "missing-structure",
        hidden: "not-rendered",
        "unsupported-kind": "bad-kind",
        "generated-image-good": null,
        "generated-image-unrelated": "not-rendered",
        "localized-labels": null,
        "localized-missing-label": "missing-structure",
      }[mode]
      const matchesExpected = expected
        ? !result.ok && result.failures.some((f) => f.reason === expected)
        : result.ok
      const coverageCorrect =
        mode === "unsupported-kind"
          ? result.measured === 0 &&
            Object.keys(result.counts).length === 5 &&
            Object.values(result.counts).every((count) => count === 0)
          : mode === "localized-missing-label"
            ? result.failures.some(
                (failure) =>
                  failure.reason === "missing-structure" &&
                  failure.detail === "workflow"
              )
            : !generated ||
              (mode === "generated-image-good"
                ? result.measured === 1 && result.counts.images === 1
                : result.measured === 0 && result.counts.images === 0)
      outcomes.push({
        mode,
        passed: matchesExpected && coverageCorrect,
        expected,
        measured: result.measured,
        counts: result.counts,
        failures: result.failures,
      })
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
