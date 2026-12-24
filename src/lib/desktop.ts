import { isDesktopApp } from "@/lib/platform"

export async function openURLForCurrentPlatform(url: string): Promise<void> {
  if (!isDesktopApp()) {
    window.location.assign(url)
    return
  }

  const result = await window.dittoDesktop?.openExternal(url)
  if (!result?.ok) {
    throw new Error(result?.error ?? "Unable to open external URL")
  }
}
