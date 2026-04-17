import { JSX, Match, Show, Switch } from "solid-js"
import { Button } from "@/components/ui/button"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { useAuth } from "@/hooks/useAuth"
import { useToken } from "@/hooks/useToken"
import { isNativePlatform } from "@/lib/platform"
import { routes } from "../firebaseConfig"
import "./CheckoutForm.css"

interface CheckoutFormProps {
  usd: number
  successURL: string
  cancelURL: string
}

export function CheckoutForm(props: CheckoutFormProps): JSX.Element {
  const auth = useAuth()
  const token = useToken()

  // Block all payment forms on native platforms — Stripe checkout is web-only.
  return (
    <Show when={!isNativePlatform()}>
      <Switch>
        {/* Loading state */}
        <Match when={auth.isLoading() || token.isLoading}>
          <LoadingSpinner />
        </Match>

        {/* Auth error state */}
        <Match when={auth.error()}>
          <div>Auth Error: {auth.error()?.message}</div>
        </Match>

        {/* Token error state */}
        <Match when={token.error}>
          <div>Token Error: {token.error?.message}</div>
        </Match>

        {/* No user state */}
        <Match when={!auth.user()}>
          <div>User not found</div>
        </Match>

        {/* No email state */}
        <Match when={!auth.user()?.email}>
          <div>Email not found</div>
        </Match>

        {/* Success state - has user with email */}
        <Match when={auth.user()?.email}>
          <form
            action={routes.checkoutSession}
            method="post"
            class="checkout-form"
          >
            <input type="hidden" name="product_type" value={"ditto_tokens"} />
            <input
              type="hidden"
              name="user_id"
              value={auth.user()?.uid ?? ""}
            />
            <input
              type="hidden"
              name="email"
              value={auth.user()?.email ?? ""}
            />
            <input type="hidden" name="success_url" value={props.successURL} />
            <input type="hidden" name="cancel_url" value={props.cancelURL} />
            <input type="hidden" name="usd" value={props.usd} />
            <input
              type="hidden"
              name="authorization"
              value={`Bearer ${token.data ?? ""}`}
            />
            <Button type="submit" variant="default" class="purchase-button">
              Purchase Tokens
            </Button>
          </form>
        </Match>
      </Switch>
    </Show>
  )
}
