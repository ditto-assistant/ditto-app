import { Outlet } from "@solidjs/router"
import { JSX } from "solid-js"
import "../../styles/layouts/layout.css"

interface LayoutProps {
  children?: JSX.Element
  className: string
}

const Layout: Component<LayoutProps> = ({ children, className }) => {
  return <div className={className}>{children || <Outlet />}</div>
}

export default Layout
