;(function () {
  // In-app browsers such as X's put the page inside their own draggable
  // panel. They only let a drag scroll when the top document can scroll, so
  // a page whose iframe is the only scroller appears stuck. There, scroll the
  // page itself and mirror its position into the frame.
  var agent = navigator.userAgent
  var inApp =
    /; wv\)|Twitter|FBAN|FBAV|Instagram|LinkedInApp/.test(agent) ||
    (/iPhone|iPad|iPod/.test(agent) && !/Safari\//.test(agent)) ||
    /^(https:\/\/(t\.co|x\.com|twitter\.com)\/|android-app:\/\/com\.twitter\.)/.test(
      document.referrer
    )
  if (!inApp || !window.matchMedia("(pointer: coarse)").matches) return

  var stage = document.currentScript.closest('[data-testid="artifact-stage"]')
  var frame = stage.querySelector("iframe[data-artifact-frame]")
  // The spacer is parsed after this script. The frame loads after both.
  var spacer
  var type = "ditto:artifact-scroll:v1"
  var maxRange = 2000000
  var range = 0
  var fromFrame = null

  function start() {
    // Page offset at which the pinned frame reaches the top. The spacer moves
    // with the page, unlike the stage itself.
    return (
      spacer.getBoundingClientRect().top + window.scrollY - stage.offsetHeight
    )
  }
  function offset() {
    return Math.min(range, Math.max(0, window.scrollY - start()))
  }
  function post(message) {
    message.type = type
    // The frame has an opaque origin, which only "*" can address.
    frame.contentWindow.postMessage(message, "*")
  }
  frame.addEventListener("load", function () {
    // Wait for this document's bridge to answer before changing the layout.
    // A page the frame navigated to itself has none and scrolls natively.
    range = 0
    spacer = stage.parentElement.querySelector("[data-artifact-scroll-range]")
    spacer.style.height = ""
    delete document.body.dataset.artifactScroll
    post({})
  })
  window.addEventListener(
    "scroll",
    function () {
      if (document.body.dataset.artifactScroll !== "page") return
      var top = offset()
      // Echoing a jump the frame made would cancel its smooth scrolling.
      if (fromFrame !== null && Math.abs(top - fromFrame) <= 1) return
      fromFrame = null
      post({ top: top })
    },
    { passive: true }
  )
  window.addEventListener("message", function (event) {
    if (event.source !== frame.contentWindow || event.origin !== "null") return
    var data = event.data
    if (!data || data.type !== type) return
    if (Number.isFinite(data.range)) {
      range = Math.min(maxRange, Math.max(0, data.range))
      spacer.style.height = range + "px"
      document.body.dataset.artifactScroll = "page"
    }
    if (
      Number.isFinite(data.top) &&
      document.body.dataset.artifactScroll === "page"
    ) {
      fromFrame = Math.min(range, Math.max(0, data.top))
      window.scrollTo({ top: start() + fromFrame, behavior: "instant" })
    }
  })
})()
