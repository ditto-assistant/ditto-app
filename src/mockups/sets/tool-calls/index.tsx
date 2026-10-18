import { defineMockupSet } from "../../define"
import Ticker from "./versions/Ticker"
import Tiers from "./versions/Tiers"
import Today from "./versions/Today"
import Zoom from "./versions/Zoom"
import "./tool-calls.css"

export default defineMockupSet({
  title: "Tool calls and approvals",
  issue: "DITTO-1044",
  versions: [
    {
      id: "today",
      label: "Today",
      idea: "Shipped renderer: Details collapsible under the answer; approval and feedback cards promoted out of it.",
      component: Today,
    },
    {
      id: "ticker",
      label: "Ticker",
      idea: "One line per step in a fixed-height box that follows the stream, then folds to “12 steps · 6.5s”; cards that need you break out in order.",
      component: Ticker,
    },
    {
      id: "zoom",
      label: "Zoom",
      idea: "One quiet line per phase; click to zoom in until the phase, then a single call, is the whole page. Breadcrumbs or Esc zoom out.",
      component: Zoom,
    },
    {
      id: "tiers",
      label: "Tiers",
      idea: "Research folds into counted chips, failures and code get a plain-language line, approvals are full cards; Trace opens every call's JSON.",
      component: Tiers,
    },
  ],
})
