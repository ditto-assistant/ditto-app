import type { JSX } from "solid-js"
import { Toaster as Sonner, ToasterProps } from "sonner-solid"
import { useTheme } from "@/components/theme-provider"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme } = useTheme()

  return (
    <Sonner
      theme={theme() as ToasterProps["theme"]}
      className="toaster group"
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as JSX.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
