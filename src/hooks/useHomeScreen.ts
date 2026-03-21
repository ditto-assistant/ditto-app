import { createSignal } from "solid-js"

/**
 * isHomeVisible: read by TopBar to show branded header vs thread label.
 * Set by ChatFeed based on whether the welcome dashboard is actually rendering.
 *
 * homeRequestCount: incremented by requestHome(), watched by ChatFeed to
 * set wantsHome(true). Using a counter avoids the boolean toggle problem
 * where setting true→false in the same effect prevents re-triggering.
 */
const [isHomeVisible, setHomeVisible] = createSignal(false)
const [homeRequestCount, setHomeRequestCount] = createSignal(0)

function requestHome() {
  setHomeRequestCount((c) => c + 1)
}

/**
 * requestedDashboardView: set by WelcomeDashboard stat cards to tell
 * DesktopLayout what view to open (e.g. "home", "subjects").
 * DesktopLayout consumes and clears it when opening the sidebar.
 */
const [requestedDashboardView, setRequestedDashboardView] = createSignal<
  string | null
>(null)

/**
 * requestedSidebarTab: set by QuickSearch graph button to tell
 * DesktopLayout to switch to the "graph" tab instead of "dashboard".
 */
const [requestedSidebarTab, setRequestedSidebarTab] = createSignal<
  string | null
>(null)

export {
  isHomeVisible,
  setHomeVisible,
  homeRequestCount,
  requestHome,
  requestedDashboardView,
  setRequestedDashboardView,
  requestedSidebarTab,
  setRequestedSidebarTab,
}
