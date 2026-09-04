// Dev-only visual review entry for the Ditto A2UI suite (not shipped).
// The production build's rollup input list does not include a2ui-demo.html.
import { render } from "solid-js/web"
import "./styles/global.css"
import A2UIDemo from "./a2ui/A2UIDemo"

const root = document.getElementById("root")
if (root) render(() => <A2UIDemo />, root)
