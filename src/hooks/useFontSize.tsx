import {
  createContext,
  createEffect,
  createSignal,
  JSX,
  useContext,
} from "solid-js"

type FontSize = "small" | "medium" | "large"

interface FontSizeContextType {
  fontSize: () => FontSize
  setFontSize: (size: FontSize) => void
}

const FontSizeContext = createContext<FontSizeContextType | undefined>(
  undefined
)

export const FontSizeProvider = (props: { children: JSX.Element }) => {
  const [fontSize, setFontSize] = createSignal<FontSize>(
    (localStorage.getItem("fontSizePreference") as FontSize) || "medium"
  )

  createEffect(() => {
    const size = fontSize()
    // Update localStorage and CSS variable when fontSize changes
    localStorage.setItem("fontSizePreference", size)

    const fontSizeVar =
      size === "small"
        ? "var(--font-size-small)"
        : size === "large"
          ? "var(--font-size-large)"
          : "var(--font-size-medium)"

    // variables.css declares `--font-size-default: ... !important` at
    // `:root`, so an inline style without "important" loses the cascade.
    // Pass "important" as the 3rd arg (mirror of the pre-paint script
    // in index.html).
    document.documentElement.style.setProperty(
      "--font-size-default",
      fontSizeVar,
      "important"
    )

    // Force update across all elements
    document.body.setAttribute("data-font-size", size)
  })

  const value: FontSizeContextType = {
    fontSize,
    setFontSize,
  }

  return (
    <FontSizeContext.Provider value={value}>
      {props.children}
    </FontSizeContext.Provider>
  )
}

export const useFontSize = () => {
  const context = useContext(FontSizeContext)
  if (context === undefined) {
    throw new Error("useFontSize must be used within a FontSizeProvider")
  }
  return context
}

/** @public - Used by ChatMessage, SubscriptionTabContent */
export default useFontSize
