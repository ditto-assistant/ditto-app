import { Bolt, Microchip, Moon } from "lucide-solid"
import { JSXElement } from "solid-js"
import { SiAnthropic, SiGoogle, SiOpenai, SiX } from "@/lib/brand-icons"
import { cn } from "@/lib/utils"
import { Vendor } from "@/types/llm"

export const VENDOR_COLORS: Record<Vendor, string> = {
  google: "#4285F4",
  openai: "#00A67E",
  anthropic: "#5436DA",
  mistral: "#7A88FF",
  meta: "#0668E1",
  cerebras: "#FF4B4B",
  xai: "#000000",
  moonshotai: "#1E3A5F",
}

export const getVendorIcon = (
  vendor: Vendor,
  className?: string
): JSXElement | null => {
  const props = { class: cn("w-full h-full", className) }
  switch (vendor) {
    case "google":
      return <SiGoogle {...props} />
    case "openai":
      return <SiOpenai {...props} />
    case "anthropic":
      return <SiAnthropic {...props} />
    case "xai":
      return <SiX {...props} />
    case "mistral":
      return <Bolt {...props} />
    case "meta":
      return <Bolt {...props} />
    case "cerebras":
      return <Microchip {...props} />
    case "moonshotai":
      return <Moon {...props} />
    default:
      return null
  }
}
