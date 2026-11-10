import { Component } from "solid-js"
import "../../styles/layouts/layout.css"
import type { JSX } from "@solidjs/web"

interface LayoutProps {
  children?: JSX.Element
  class: string
}

const Layout: Component<LayoutProps> = (props) => {
  return <div class={props.class}>{props.children}</div>
}

export default Layout
