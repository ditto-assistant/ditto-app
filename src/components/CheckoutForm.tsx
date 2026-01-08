import { JSX, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { useAuth, useAuthToken } from "@/hooks/useAuth"
import { routes } from "../firebaseConfig"
import "./CheckoutForm.css"

interface CheckoutFormProps {
  usd: number
  successURL: string
  cancelURL: string
}

export function CheckoutForm(props: CheckoutFormProps): JSX.Element {
  const auth = useAuth()
  const token = useAuthToken()

  return (
    <Show
      when={!auth.isLoading() && !token.loading}
      fallback={<LoadingSpinner />}
    >
      <Show
        when={!auth.error()}
        fallback={<div>Auth Error: {auth.error()?.message}</div>}
      >
        <Show
          when={!token.error}
          fallback={<div>Token Error: {token.error?.message}</div>}
        >
          <Show when={auth.user()} fallback={<div>User not found</div>}>
            {(user) => (
              <Show when={user()?.email} fallback={<div>Email not found</div>}>
                {(email) => (
                  <form
                    action={routes.checkoutSession}
                    method="post"
                    class="checkout-form"
                  >
                    <input
                      type="hidden"
                      name="product_type"
                      value={"ditto_tokens"}
                    />
                    <input
                      type="hidden"
                      name="user_id"
                      value={user()?.uid ?? ""}
                    />
                    <input type="hidden" name="email" value={email()} />
                    <input
                      type="hidden"
                      name="success_url"
                      value={props.successURL}
                    />
                    <input
                      type="hidden"
                      name="cancel_url"
                      value={props.cancelURL}
                    />
                    <input type="hidden" name="usd" value={props.usd} />
                    <input
                      type="hidden"
                      name="authorization"
                      value={`Bearer ${token() ?? ""}`}
                    />
                    <Button
                      type="submit"
                      variant="default"
                      class="purchase-button"
                    >
                      Purchase Tokens
                    </Button>
                  </form>
                )}
              </Show>
            )}
          </Show>
        </Show>
      </Show>
    </Show>
  )
}
