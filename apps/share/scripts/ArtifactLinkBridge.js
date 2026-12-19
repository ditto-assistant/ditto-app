;(function () {
  var parentOrigin = document.currentScript.getAttribute(
    "data-artifact-link-parent"
  )
  var shadowLinks = new WeakMap()
  var fragmentEvents = new WeakSet()
  function defaultTarget() {
    // Preserve an authored base target. Add our default only after the
    // complete head has parsed, before the wrapper enables interaction.
    if (!document.querySelector("base[target]")) {
      var base = document.createElement("base")
      base.target = "_blank"
      document.head.appendChild(base)
    }
  }
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", defaultTarget, { once: true })
  else defaultTarget()
  function targetFor(link) {
    var base = document.querySelector("base[target]")
    return (
      link.getAttribute("target") ||
      (base && base.getAttribute("target")) ||
      "_self"
    )
  }
  function isSelfTarget(target) {
    return (
      target.toLowerCase() === "_self" || (target && target === window.name)
    )
  }
  function isFragment(destination) {
    return (
      destination.href.indexOf("#") !== -1 &&
      destination.href.split("#")[0] === window.location.href.split("#")[0]
    )
  }
  function findLink(event) {
    return event.composedPath().find(function (node) {
      return (
        node.matches &&
        node.matches("a, area") &&
        (node.hasAttribute("href") ||
          node.hasAttributeNS("http://www.w3.org/1999/xlink", "href"))
      )
    })
  }
  function follow(event) {
    if (event.defaultPrevented || !event.isTrusted) return
    var link = shadowLinks.get(event)
    if (!link) return
    var href =
      link.getAttribute("href") ||
      link.getAttributeNS("http://www.w3.org/1999/xlink", "href")
    if (!href || href.trim().charAt(0) === "#") return
    // Explicit self-navigation is authored behavior, like location.href.
    if (isSelfTarget(targetFor(link))) return
    var destination
    try {
      destination = new URL(href, document.baseURI)
    } catch (_) {
      return
    }
    if (isFragment(destination)) return
    if (destination.protocol !== "https:" && destination.protocol !== "http:")
      return
    if (destination.username || destination.password) return
    window.parent.postMessage(
      { type: "ditto:artifact-open-link:v1", url: destination.href },
      parentOrigin
    )
  }
  function remember(event) {
    var link = findLink(event)
    if (!link) return
    shadowLinks.set(event, link)
    var selfTarget = isSelfTarget(targetFor(link))
    var href =
      link.getAttribute("href") ||
      link.getAttributeNS("http://www.w3.org/1999/xlink", "href")
    var local = href && href.trim().charAt(0) === "#"
    try {
      var destination = new URL(href, document.baseURI)
      local =
        local ||
        isFragment(destination) ||
        (destination.protocol !== "https:" && destination.protocol !== "http:")
    } catch (_) {}
    if (local && !fragmentEvents.has(event)) {
      fragmentEvents.add(event)
      var target = link.getAttribute("target")
      link.setAttribute("target", "_self")
      window.setTimeout(function () {
        if (link.getAttribute("target") === "_self") {
          if (target === null) link.removeAttribute("target")
          else link.setAttribute("target", target)
        }
        fragmentEvents.delete(event)
      }, 0)
    }
    // SVG anchors do not inherit the HTML base target.
    if (
      !local &&
      !selfTarget &&
      link.namespaceURI === "http://www.w3.org/2000/svg" &&
      !link.getAttribute("target")
    ) {
      var svgTarget = link.getAttribute("target")
      link.setAttribute("target", "_blank")
      window.setTimeout(function () {
        if (link.getAttribute("target") === "_blank") {
          if (svgTarget === null) link.removeAttribute("target")
          else link.setAttribute("target", svgTarget)
        }
      }, 0)
    }
    if (href && !local && !selfTarget) {
      if (link.relList) link.relList.add("noopener", "noreferrer")
      else
        link.setAttribute(
          "rel",
          (link.getAttribute("rel") || "") + " noopener noreferrer"
        )
    }
  }
  function request(event) {
    remember(event)
    // The base target's native popup is denied by the unchanged sandbox.
    // Observe the final cancellation state after ALL authored handlers,
    // including stopPropagation and window-level handlers, have run.
    if (
      (event.button === 0 ||
        (event.type === "auxclick" && event.button === 1)) &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey
    ) {
      window.setTimeout(function () {
        follow(event)
      }, 0)
    }
  }
  window.addEventListener("click", request, true)
  window.addEventListener("auxclick", request, true)
  // Closed roots hide their link from the window's composed path.
  // Register inside roots created by authored components as well.
  var attachShadow = Element.prototype.attachShadow
  Element.prototype.attachShadow = function (options) {
    var root = attachShadow.call(this, options)
    root.addEventListener("click", remember, true)
    root.addEventListener("auxclick", remember, true)
    return root
  }
})()
