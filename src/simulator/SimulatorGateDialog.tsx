/**
 * SimulatorGateDialog — modal that intercepts unsupported features in
 * simulator mode and prompts users to try the real app.
 *
 * Usage:
 *   1. Wrap your tree with <SimulatorGateProvider>
 *   2. Call showSimulatorGate() from anywhere inside the provider
 *      OR use the useSimulatorGateContext() hook.
 */

import {
  Component,
  createContext,
  createSignal,
  Show,
  useContext,
} from "solid-js"
import type { JSX } from "@solidjs/web"

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

type SimulatorGateContextType = {
  showGate: () => void
}

const SimulatorGateContext = createContext<SimulatorGateContextType>()

export const useSimulatorGateContext = () => {
  const ctx = useContext(SimulatorGateContext)
  if (!ctx) {
    throw new Error(
      "useSimulatorGateContext must be used within a SimulatorGateProvider"
    )
  }
  return ctx
}

// ---------------------------------------------------------------------------
// Module-level imperative API
// ---------------------------------------------------------------------------

let _showGate: (() => void) | null = null

/** Imperatively open the gate dialog from anywhere. */
export function showSimulatorGate() {
  _showGate?.()
}

// ---------------------------------------------------------------------------
// Provider + Dialog
// ---------------------------------------------------------------------------

interface SimulatorGateProviderProps {
  children: JSX.Element
}

export const SimulatorGateProvider: Component<SimulatorGateProviderProps> = (
  props
) => {
  const [open, setOpen] = createSignal(false)

  const showGate = () => setOpen(true)
  const hideGate = () => setOpen(false)

  // Register the imperative handle
  _showGate = showGate

  const handleTryDitto = () => {
    // If we are inside an iframe, try to navigate the parent. Otherwise open
    // a new tab so we don't lose the simulator session.
    const url = "https://assistant.heyditto.ai"
    try {
      if (window.self !== window.top) {
        window.open(url, "_blank")
      } else {
        window.open(url, "_blank")
      }
    } catch {
      // Cross-origin restriction — fall back to new tab
      window.open(url, "_blank")
    }
    hideGate()
  }

  return (
    <SimulatorGateContext value={{ showGate }}>
      {props.children}

      <Show when={open()}>
        {/* Backdrop */}
        <div
          style={{
            position: "fixed",
            inset: "0",
            "z-index": "9999",
            display: "flex",
            "align-items": "center",
            "justify-content": "center",
            "background-color":
              "color-mix(in oklch, var(--background) 72%, transparent)",
            animation: "simulator-gate-fade-in 0.15s ease-out",
          }}
          onClick={hideGate}
          role="dialog"
          aria-modal="true"
          aria-label="Feature unavailable in simulator"
        >
          {/* Card */}
          <div
            style={{
              background: "var(--popover)",
              border: "1px solid var(--border)",
              "border-radius": "12px",
              padding: "28px 24px 20px",
              "max-width": "340px",
              width: "90%",
              "text-align": "center",
              "box-shadow": "var(--shadow-surface)",
              animation: "simulator-gate-scale-in 0.15s ease-out",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              style={{
                margin: "0 0 8px",
                "font-size": "18px",
                "font-weight": "600",
                color: "var(--foreground)",
              }}
            >
              Want to try this?
            </h2>

            <p
              style={{
                margin: "0 0 24px",
                "font-size": "14px",
                "line-height": "1.5",
                color: "var(--muted-foreground)",
              }}
            >
              This feature is available in the full Ditto app. Sign up free to
              unlock it.
            </p>

            <div
              style={{
                display: "flex",
                "flex-direction": "column",
                gap: "8px",
              }}
            >
              {/* Primary CTA */}
              <button
                style={{
                  padding: "10px 20px",
                  "border-radius": "8px",
                  border: "none",
                  background: "var(--primary)",
                  color: "var(--primary-foreground)",
                  "font-size": "14px",
                  "font-weight": "600",
                  cursor: "pointer",
                  transition: "opacity 0.15s ease",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.opacity = "0.9"
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.opacity = "1"
                }}
                onClick={handleTryDitto}
              >
                Try Ditto Free
              </button>

              {/* Cancel */}
              <button
                style={{
                  padding: "10px 20px",
                  "border-radius": "8px",
                  border: "none",
                  background: "transparent",
                  color: "var(--muted-foreground)",
                  "font-size": "14px",
                  "font-weight": "500",
                  cursor: "pointer",
                  transition: "color 0.15s ease",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = "var(--foreground)"
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = "var(--muted-foreground)"
                }}
                onClick={hideGate}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>

        {/* Inline keyframes — scoped to this component */}
        <style>{`
          @keyframes simulator-gate-fade-in {
            from { opacity: 0; }
            to   { opacity: 1; }
          }
          @keyframes simulator-gate-scale-in {
            from { opacity: 0; transform: scale(0.95); }
            to   { opacity: 1; transform: scale(1); }
          }
        `}</style>
      </Show>
    </SimulatorGateContext>
  )
}
