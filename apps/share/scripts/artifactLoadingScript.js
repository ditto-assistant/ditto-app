;(function () {
  var content = document.currentScript.parentElement
  var stage = content.parentElement
  var loading = stage.querySelector('[data-testid="artifact-loading"]')
  var pending = true
  var started = Date.now()
  var slowTimer
  var slowAfter = 12000

  if (document.documentElement.dataset.appearanceTheme === "system") {
    loading.dataset.dittoMode = window.matchMedia(
      "(prefers-color-scheme: light)"
    ).matches
      ? "light"
      : "dark"
  }

  function showSlow() {
    if (pending) stage.dataset.artifactState = "slow"
  }

  function scheduleSlow() {
    window.clearTimeout(slowTimer)
    slowTimer = window.setTimeout(
      showSlow,
      Math.max(0, slowAfter - (Date.now() - started))
    )
  }

  function finish() {
    if (!pending) return
    pending = false
    window.clearTimeout(slowTimer)
    content.setAttribute("aria-busy", "false")
    content.inert = false
    stage.dataset.artifactState = "ready"
  }

  content.addEventListener(
    "load",
    function (event) {
      if (event.target !== content.querySelector("iframe[data-artifact-frame]"))
        return
      // No document inspection or messages from opaque user content. A
      // frame load is a rendering boundary, not proof of HTTP success.
      window.requestAnimationFrame(function () {
        window.requestAnimationFrame(finish)
      })
    },
    true
  )
  loading.querySelector("button").addEventListener("click", function () {
    // Reload the trusted wrapper to mint a fresh short-lived URL.
    window.location.reload()
  })
  window.addEventListener("pagehide", function () {
    window.clearTimeout(slowTimer)
  })
  window.addEventListener("pageshow", function (event) {
    if (event.persisted && pending) scheduleSlow()
  })
  content.setAttribute("aria-busy", "true")
  // Let the document paint behind the opaque loader, but keep it out
  // of keyboard focus and the accessibility tree until it is ready.
  content.inert = true
  stage.dataset.artifactState = "loading"
  scheduleSlow()
})()
