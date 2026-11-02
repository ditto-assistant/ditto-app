import { useNavigate, useParams } from "@solidjs/router"
import { createEffect } from "solid-js"
import PageLoader from "@/components/ui/loading/PageLoader"
import { useAuth } from "@/hooks/useAuth"
import { referralSignupPath, storeReferralCode } from "@/lib/referralCode"

/**
 * /r/:code, the target of a shared referral link. Remembers the code and moves
 * on: a signed-out visitor goes to create an account (then onboarding), a
 * signed-in one goes home. The claim itself runs from ReferralClaimSync once an
 * account is signed in, so neither path claims here.
 */
export default function ReferralLanding() {
  const params = useParams<{ code: string }>()
  const navigate = useNavigate()
  const { user, isLoading } = useAuth()

  // An invalid code is dropped silently; the visitor still lands somewhere
  // useful instead of an error page.
  createEffect(
    () => ({ code: params.code, loading: isLoading(), signedIn: !!user() }),
    ({ code, loading, signedIn }) => {
      storeReferralCode(code)
      if (loading) return
      navigate(signedIn ? "/" : referralSignupPath(), { replace: true })
    }
  )

  return <PageLoader />
}
