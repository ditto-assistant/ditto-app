import type { ComponentProps, JSX } from "solid-js"
import { Toaster as Sonner } from "sonner-solid"
import { useTheme } from "@/components/theme-provider"

type ToasterProps = ComponentProps<typeof Sonner>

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
