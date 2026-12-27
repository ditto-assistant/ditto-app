;(function () {
  var stage = document.currentScript.closest('[data-testid="artifact-stage"]')
  var frame = stage.querySelector("iframe[data-artifact-frame]")
  var dialog = stage.querySelector('[data-testid="artifact-outbound-dialog"]')
  var open = dialog.querySelector('[data-testid="artifact-outbound-open"]')
  var destinationText = dialog.querySelector(
    '[data-testid="artifact-outbound-destination"]'
  )
  var pausedNotice = stage
    .closest(".artifact-view")
    .querySelector("[data-artifact-links-paused]")
  // A click inside the frame only reaches this document as lost focus.
  var info = stage
    .closest(".artifact-view")
    .querySelector(".artifact-info > details")
  window.addEventListener("blur", function () {
    info.open = false
  })
  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || !info.open) return
    info.open = false
    info.querySelector("summary").focus()
  })
  var paused = false
  var confirmed = false
  var restoreFrameFocus = false
  function restoreFocus() {
    // Restore keyboard reading only when this tab is active. Never
    // pull focus away from the destination the reader just opened.
    if (restoreFrameFocus && document.hasFocus()) {
      restoreFrameFocus = false
      frame.focus({ preventScroll: true })
    }
  }
  window.addEventListener("focus", restoreFocus)
  open.addEventListener("click", function () {
    confirmed = true
    dialog.close()
  })
  open.addEventListener("auxclick", function (event) {
    if (event.button === 1) {
      confirmed = true
      dialog.close()
    }
  })
  dialog.addEventListener("close", function () {
    restoreFrameFocus = confirmed
    if (!confirmed) {
      paused = true
      pausedNotice.hidden = false
      pausedNotice.querySelector("button").focus()
    }
    restoreFocus()
    open.removeAttribute("href")
    destinationText.textContent = ""
  })
  pausedNotice
    .querySelector("button")
    .addEventListener("click", function (event) {
      if (!event.isTrusted) return
      paused = false
      pausedNotice.hidden = true
      frame.focus({ preventScroll: true })
    })
  window.addEventListener("message", function (event) {
    // Opaque origin alone identifies no sender. Bind the exact frame,
    // its focus and current transient activation, never sticky activity.
    if (
      event.source !== frame.contentWindow ||
      event.origin !== "null" ||
      document.activeElement !== frame
    )
      return
    if (!navigator.userActivation || !navigator.userActivation.isActive) return
    if (dialog.open || paused) return
    var data = event.data
    if (
      !data ||
      data.type !== "ditto:artifact-open-link:v1" ||
      typeof data.url !== "string" ||
      data.url.length > 8192
    )
      return
    var destination
    try {
      destination = new URL(data.url)
    } catch (_) {
      return
    }
    if (
      (destination.protocol !== "https:" && destination.protocol !== "http:") ||
      destination.username ||
      destination.password
    )
      return
    // A gesture in authored HTML cannot prove which link the reader
    // intended. Only the native link in this trusted dialog opens a tab.
    open.href = destination.href
    destinationText.textContent = destination.href
    confirmed = false
    dialog.showModal()
  })
})()
