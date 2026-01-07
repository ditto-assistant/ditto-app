import { Component, JSX } from "solid-js"
import "../../styles/layouts/layout.css"

interface LayoutProps {
  children?: JSX.Element
  class: string
}

const Layout: Component<LayoutProps> = (props) => {
  return <div class={props.class}>{props.children}</div>
}

export default Layout
