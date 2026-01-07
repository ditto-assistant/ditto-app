import { JSX } from "solid-js"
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

export function CheckoutForm({
  usd,
  successURL,
  cancelURL,
}: CheckoutFormProps): JSX.Element {
  const auth = useAuth()
  const token = useAuthToken()
  if (auth.isLoading || token.isLoading) {
    return <LoadingSpinner />
  }
  if (auth.error) {
    return <div>Auth Error: {auth.error.message}</div>
  }
  if (token.error) {
    return <div>Token Error: {token.error.message}</div>
  }
  if (!auth.user) {
    return <div>User not found</div>
  }
  if (!auth.user.email) {
    return <div>Email not found</div>
  }

  return (
    <form
      action={routes.checkoutSession}
      method="POST"
      className="checkout-form"
    >
      <input type="hidden" name="product_type" value={"ditto_tokens"} />
      <input type="hidden" name="user_id" value={auth.user.uid} />
      <input type="hidden" name="email" value={auth.user.email} />
      <input type="hidden" name="success_url" value={successURL} />
      <input type="hidden" name="cancel_url" value={cancelURL} />
      <input type="hidden" name="usd" value={usd} />
      <input
        type="hidden"
        name="authorization"
        value={`Bearer ${token.data}`}
      />
      <Button type="submit" variant="default" className="purchase-button">
        Purchase Tokens
      </Button>
    </form>
  )
}
