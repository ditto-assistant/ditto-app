import { createSignal, onSettled } from "solid-js"
import { getNativeStorefrontCountryCode } from "@/lib/nativeSubscriptionManagement"
import { isNativeIOSPlatform } from "@/lib/platform"

const US_APP_STORE_COUNTRY_CODE = "USA"

export function useAppStorefront() {
  const isNativeIOS = isNativeIOSPlatform()
  const [countryCode, setCountryCode] = createSignal<string | null>(null)
  const [isLoading, setIsLoading] = createSignal(isNativeIOS)
  const [isUnavailable, setIsUnavailable] = createSignal(!isNativeIOS)

  onSettled(() => {
    if (!isNativeIOS) return

    void getNativeStorefrontCountryCode()
      .then((storefrontCountryCode) => {
        setCountryCode(storefrontCountryCode)
        setIsUnavailable(!storefrontCountryCode)
      })
      .catch((error) => {
        console.warn("[StoreKit] Unable to load App Store storefront", error)
        setCountryCode(null)
        setIsUnavailable(true)
      })
      .finally(() => setIsLoading(false))
  })

  const isUSAppStorefront = () =>
    !isLoading() && countryCode() === US_APP_STORE_COUNTRY_CODE

  return {
    countryCode,
    isLoading,
    isUnavailable,
    isUSAppStorefront,
  }
}
