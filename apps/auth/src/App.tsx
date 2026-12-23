import { For, Show } from "solid-js"
import DittoLogo from "@/components/brand/DittoLogo"
import { Button } from "@/components/ui/button"
import { AppTranslationProvider, T } from "@/i18n"
import AccountChooser from "./AccountChooser"
import AppConsent from "./AppConsent"
import CLIDeviceSignIn from "./CLIDeviceSignIn"
import DesktopSignIn from "./DesktopSignIn"
import Login from "./Login"
import OAuthConsent from "./OAuthConsent"
import TermsConsent from "./TermsConsent"
import type { AuthPageData } from "./contracts"
import "./styles.css"

function Result(props: { page: AuthPageData }) {
  return (
    <section class="auth-panel space-y-4" aria-labelledby="auth-result-title">
      <h1 id="auth-result-title" class="auth-title text-center">
        <Show
          when={props.page.result?.kind !== "declined"}
          fallback={<T>Access declined</T>}
        >
          <T>You're connected</T>
        </Show>
      </h1>
      <Show when={(props.page.result?.failedAccounts || []).length > 0}>
        <p>
          <T>The connection is ready, but these accounts could not be added:</T>
        </p>
        <ul class="list-disc pl-5">
          <For each={props.page.result?.failedAccounts || []}>
            {(account) => <li>{account}</li>}
          </For>
        </ul>
      </Show>
      {/* Each account agrees to the Terms for itself (DITTO-2792). */}
      <Show when={(props.page.result?.consentAccounts || []).length > 0}>
        <p data-testid="auth-link-needs-consent">
          <T>
            The connection is ready, but these accounts have not agreed to
            Ditto's Terms of Service and AI processing yet, so Ditto did not add
            them. Open Ditto signed in as each one, agree, then add it again:
          </T>
        </p>
        <ul class="list-disc pl-5">
          <For each={props.page.result?.consentAccounts || []}>
            {(account) => <li>{account}</li>}
          </For>
        </ul>
      </Show>
      <p class="auth-muted">
        <T>You can close this window and return to the application.</T>
      </p>
      <Show when={props.page.result?.redirectURL}>
        {(target) => (
          <Button
            as="a"
            class="h-11 w-full font-semibold"
            href={target()}
            data-auth-native-return={
              props.page.result?.kind !== "link-incomplete" &&
              !/^https?:\/\//i.test(target())
                ? "true"
                : undefined
            }
          >
            <T>Return to the application</T>
          </Button>
        )}
      </Show>
    </section>
  )
}

export default function App(props: { page: AuthPageData }) {
  const login = () =>
    props.page.path === "/login" ||
    props.page.path === "/signup" ||
    !props.page.session?.canAccess
  return (
    <AppTranslationProvider>
      <div class="auth-shell portal-scope" data-testid="ditto-auth-root">
        <div
          class="auth-column"
          data-width={
            !props.page.result &&
            !login() &&
            (props.page.oauth ||
              props.page.appConsent !== undefined ||
              (props.page.device?.context?.permissions.length ?? 0) > 0)
              ? "wide"
              : undefined
          }
        >
          <div class="auth-card">
            <a class="auth-brand" href={props.page.appURL} aria-label="Ditto">
              <DittoLogo class="wordmark" label="" />
            </a>
            <Show
              when={!props.page.result}
              fallback={<Result page={props.page} />}
            >
              <AccountChooser page={props.page} />
              <Show when={!login()} fallback={<Login page={props.page} />}>
                {/* A decision the backend refused for missing Terms + AI
                    consent shows that step first (DITTO-2792). */}
                <Show
                  when={!props.page.consentStep}
                  fallback={<TermsConsent page={props.page} />}
                >
                  <Show
                    when={!props.page.device}
                    fallback={<CLIDeviceSignIn page={props.page} />}
                  >
                    <Show
                      when={props.page.oauth}
                      fallback={
                        <Show
                          when={props.page.appConsent !== undefined}
                          fallback={
                            <Show
                              when={
                                props.page.desktopHandoff ||
                                props.page.desktopSignIn ||
                                props.page.path === "/desktop-sign-in"
                              }
                              fallback={
                                <section class="auth-panel text-center">
                                  <h1 class="auth-title">
                                    <T>You're signed in to Ditto</T>
                                  </h1>
                                  <Button
                                    as="a"
                                    class="mt-5 h-11 w-full font-semibold"
                                    href={
                                      props.page.appReturn
                                        ? new URL(
                                            props.page.appReturn,
                                            props.page.appURL
                                          ).href
                                        : props.page.appURL
                                    }
                                  >
                                    <T>Open Ditto</T>
                                  </Button>
                                </section>
                              }
                            >
                              <DesktopSignIn page={props.page} />
                            </Show>
                          }
                        >
                          <AppConsent page={props.page} />
                        </Show>
                      }
                    >
                      <OAuthConsent page={props.page} />
                    </Show>
                  </Show>
                </Show>
              </Show>
            </Show>
          </div>
          <footer class="auth-muted auth-footer">
            <a href="https://heyditto.ai/privacy" class="underline">
              <T>Privacy policy</T>
            </a>
            <a href="https://heyditto.ai/terms" class="underline">
              <T>Terms of Service</T>
            </a>
          </footer>
        </div>
      </div>
    </AppTranslationProvider>
  )
}
