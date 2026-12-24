import { TranslationProvider } from "solid-translate"
import { render } from "@solidjs/web"
import SpaceGraph, { type SpaceGraphData, type SpaceNode } from "./SpaceGraph"
import css from "./standalone.css?inline"

function mount(host: HTMLElement, data: SpaceGraphData) {
  const wrapper = document.createElement("div")
  wrapper.style.height = "100%"
  const root = wrapper.attachShadow({ mode: "open" })
  const style = document.createElement("style")
  style.textContent = css.replaceAll(":root", ":host")
  const el = document.createElement("div")
  el.className = "portal-scope"
  el.style.height = "100%"
  root.append(style, el)
  host.append(wrapper)
  const notify = (detail: SpaceNode | null) =>
    host.dispatchEvent(
      new CustomEvent("ditto:space-select", { detail, bubbles: true })
    )
  const dispose = render(
    () => (
      <TranslationProvider translations={{}}>
        <SpaceGraph embedded data={data} onSelect={notify} />
      </TranslationProvider>
    ),
    el
  )
  return () => {
    dispose()
    wrapper.remove()
  }
}
Object.assign(window, { DittoSpaceGraph: { mount } })
