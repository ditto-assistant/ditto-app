;(function () {
  if (window.__dittoCopyMarkdown) return
  window.__dittoCopyMarkdown = true

  var template = document.querySelector("[data-code-toolbar]")
  document.querySelectorAll(".markdown-body pre").forEach(function (pre) {
    var code = pre.firstElementChild
    if (!code || code.tagName !== "CODE" || pre.childNodes.length !== 1) return
    var block = template.firstElementChild.cloneNode(true)
    if (code.className.startsWith("language-")) {
      block.querySelector(".code-language").textContent =
        code.className.slice(9)
    }
    pre.before(block)
    block.appendChild(pre)
  })

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      // A rejection here is usually a denied clipboard permission
      // rather than a missing API, so still try the legacy path.
      return navigator.clipboard.writeText(text).catch(function () {
        return legacyCopy(text)
      })
    }
    return legacyCopy(text)
  }

  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      var scratch = document.createElement("textarea")
      scratch.value = text
      scratch.setAttribute("readonly", "")
      scratch.style.position = "fixed"
      scratch.style.opacity = "0"
      document.body.appendChild(scratch)
      scratch.select()
      var ok = false
      try {
        ok = document.execCommand("copy")
      } catch {
        ok = false
      }
      document.body.removeChild(scratch)
      if (ok) resolve()
      else reject(new Error("copy failed"))
    })
  }

  function flash(button, message) {
    var label = button.querySelector("[data-copy-markdown-label]")
    if (!label) return
    var previous = label.dataset.previous || label.textContent
    label.dataset.previous = previous
    label.textContent = message
    window.clearTimeout(Number(button.dataset.copyResetTimer))
    button.dataset.copyResetTimer = String(
      window.setTimeout(function () {
        label.textContent = previous
      }, 2000)
    )
  }

  document.addEventListener("click", function (event) {
    var target = event.target
    if (!target || typeof target.closest !== "function") return
    var button = target.closest("[data-copy-markdown-button], [data-copy-code]")
    if (!button) return
    var isCode = button.hasAttribute("data-copy-code")
    var group = button.closest(isCode ? ".code-block" : ".copy-markdown")
    var source =
      group &&
      group.querySelector(isCode ? "pre > code" : "[data-copy-markdown-source]")
    if (!source) return
    copyText(isCode ? source.textContent : source.value).then(
      function () {
        flash(button, "Copied")
      },
      function () {
        flash(button, "Copy failed")
      }
    )
  })
})()
