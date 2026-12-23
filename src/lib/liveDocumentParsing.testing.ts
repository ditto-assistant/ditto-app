/**
 * Test helper: records every parse into an element owned by the live document
 * that produced an inline event handler attribute. A live-document element
 * fetches `<img src>` and runs its `onerror` even while detached, so markup
 * must be escaped or sanitized before it gets here, or be parsed in a
 * `<template>` or an inert document instead. jsdom loads no resources, so the
 * handler itself cannot be observed; the handler reaching a live element can.
 */
export const liveDocumentHandlerParses = (run: () => void): string[] => {
  const descriptor = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "innerHTML"
  )
  if (!descriptor?.set) throw new Error("Element.prototype.innerHTML missing")
  const parses: string[] = []
  Object.defineProperty(Element.prototype, "innerHTML", {
    ...descriptor,
    set(this: Element, value: string) {
      descriptor.set!.call(this, value)
      if (this.ownerDocument !== document) return
      if (this instanceof HTMLTemplateElement) return
      for (const element of this.querySelectorAll("*")) {
        for (const name of element.getAttributeNames()) {
          if (name.toLowerCase().startsWith("on"))
            parses.push(`${element.tagName.toLowerCase()}[${name}]`)
        }
      }
    },
  })
  try {
    run()
  } finally {
    Object.defineProperty(Element.prototype, "innerHTML", descriptor)
  }
  return parses
}
