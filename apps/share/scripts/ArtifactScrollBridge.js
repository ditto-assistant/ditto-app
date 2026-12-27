;(function () {
  // Runs inside the isolated frame. Stays idle unless the wrapper asks for
  // page scrolling, which it does only inside in-app browsers.
  var parentOrigin = document.currentScript.getAttribute(
    "data-artifact-link-parent"
  )
  var scrollTo = window.scrollTo.bind(window)
  var active = false
  var applied = 0
  var sentRange = -1
  var queued = false

  function root() {
    return document.scrollingElement || document.documentElement
  }
  function send(message) {
    message.type = "ditto:artifact-scroll:v1"
    window.parent.postMessage(message, parentOrigin)
  }
  function measure() {
    queued = false
    var range = Math.max(0, root().scrollHeight - window.innerHeight)
    if (range === sentRange) return
    sentRange = range
    send({ range: range })
  }
  function queueMeasure() {
    if (queued) return
    queued = true
    window.requestAnimationFrame(measure)
  }
  function activate() {
    active = true
    var html = document.documentElement
    var body = document.body
    // The page now owns vertical panning. Hidden overflow lets a drag pass
    // through to it and still allows scrollTo. Horizontal panning stays here.
    var overflowX = window.getComputedStyle(html).overflowX
    if (body && overflowX === "visible") {
      // Body overflow applied to the viewport until now. Moving it to html
      // must not turn body into a scroll container, which breaks sticky.
      var bodyOverflowX = window.getComputedStyle(body).overflowX
      if (window.getComputedStyle(html).overflowY === "visible") {
        overflowX = bodyOverflowX
        body.style.setProperty("overflow", "visible", "important")
      }
    }
    html.style.setProperty(
      "overflow-x",
      overflowX === "visible" ? "auto" : overflowX,
      "important"
    )
    html.style.setProperty("overflow-y", "hidden", "important")
    html.style.setProperty("overscroll-behavior", "auto", "important")
    if (body) body.style.setProperty("overscroll-behavior", "auto", "important")

    window.addEventListener("resize", queueMeasure)
    window.addEventListener("load", queueMeasure, true)
    // Content can change height without resizing html or body.
    window.addEventListener("touchstart", queueMeasure, {
      capture: true,
      passive: true,
    })
    if (window.ResizeObserver) {
      var observer = new ResizeObserver(queueMeasure)
      observer.observe(html)
      if (body) observer.observe(body)
    }
    window.addEventListener("scroll", function () {
      // Authored jumps, such as a table of contents, must move the page too.
      if (Math.abs(window.scrollY - applied) <= 1) return
      applied = window.scrollY
      send({ top: applied })
    })
    applied = window.scrollY
    measure()
    if (applied > 0) send({ top: applied })
  }
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent || event.origin !== parentOrigin) return
    var data = event.data
    if (!data || data.type !== "ditto:artifact-scroll:v1") return
    event.stopImmediatePropagation()
    if (!active) activate()
    if (typeof data.top !== "number") return
    scrollTo({ left: window.scrollX, top: data.top, behavior: "instant" })
    applied = window.scrollY
    queueMeasure()
  })
})()
