import { JSX } from "solid-js"
import { routes } from "@/firebaseConfig"
import { useAuth } from "@/hooks/useAuth"
import { useToken } from "@/hooks/useToken"
import { useUser } from "@/hooks/useUser"
import { isNativePlatform } from "@/lib/platform"

/**
 * Form that submits to the Stripe billing portal for subscription management.
 * Wraps children as the submit button/trigger.
 */
export default function ManageSubscriptionForm(props: {
  children: JSX.Element
  class?: string
}) {
  const { user } = useAuth()
  const token = useToken()
  const userQuery = useUser()

  // Block Stripe portal access on native platforms
  if (isNativePlatform()) return null as unknown as JSX.Element

  return (
    <form
      action={routes.createPortalSession}
      method="post"
      class={props.class ?? "inline-block"}
    >
      <input
        type="hidden"
        name="stripe_customer_id"
        value={userQuery.data?.stripeCustomerID || ""}
      />
      <input type="hidden" name="base_url" value={window.location.origin} />
      <input type="hidden" name="user_id" value={user()?.uid || ""} />
      <input
        type="hidden"
        name="authorization"
        value={`Bearer ${token.data}`}
      />
      {props.children}
    </form>
  )
}
