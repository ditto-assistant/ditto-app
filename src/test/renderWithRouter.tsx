import {
  createRouter,
  memoryHistory,
  type RouteDefinition,
} from "@solidjs/router"
import { untrack } from "solid-js"

/** Use memory history for explicit entry URLs, browser history for URL/back tests. */
export function TestRouter(props: { routes: RouteDefinition[]; url?: string }) {
  const Router = untrack(() =>
    createRouter({
      routes: props.routes,
      ...(props.url === undefined ? {} : { history: memoryHistory(props.url) }),
    })
  )
  return <Router />
}
