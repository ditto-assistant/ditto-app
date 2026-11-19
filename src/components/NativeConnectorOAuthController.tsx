import { App } from "@capacitor/app"
import { Capacitor } from "@capacitor/core"
import { useNavigate } from "@solidjs/router"
import { onSettled } from "solid-js"
import { nativeConnectorOAuthReturnPath } from "@/lib/connectorOAuth"

export default function NativeConnectorOAuthController() {
  const navigate = useNavigate()

  onSettled(() => {
    if (!Capacitor.isNativePlatform()) return
    let disposed = false
    let lastPath: string | null = null
    let removeListener: (() => Promise<void>) | undefined
    const handleReturn = ({ url }: { url: string }) => {
      if (disposed) return
      const path = nativeConnectorOAuthReturnPath(url)
      if (!path || path === lastPath) return
      lastPath = path
      navigate(path, { replace: true })
    }

    void (async () => {
      const listener = await App.addListener("appUrlOpen", handleReturn)
      if (disposed) {
        await listener.remove()
        return
      }
      removeListener = () => listener.remove()
      const launch = await App.getLaunchUrl()
      if (launch) handleReturn(launch)
    })().catch(() =>
      console.warn("Unable to listen for connector authorization callbacks")
    )

    return () => {
      disposed = true
      void removeListener?.()
    }
  })

  return null
}
