import { For, Show } from "solid-js"
import { AppTranslationProvider, T } from "@/i18n"
import AccountChooser from "./AccountChooser"
import AppConsent from "./AppConsent"
import Login from "./Login"
import OAuthConsent from "./OAuthConsent"
import type { AuthPageData } from "./contracts"
import "./styles.css"

function Result(props: { page: AuthPageData }) {
  return (
    <section class="auth-panel space-y-4" aria-labelledby="auth-result-title">
      <h1 id="auth-result-title" class="text-2xl font-semibold">
        <Show
          when={props.page.result?.kind !== "declined"}
          fallback={<T>Access declined</T>}
        >
          <T>You're connected</T>
        </Show>
      </h1>
      <Show when={props.page.result?.kind === "link-incomplete"}>
        <p>
          <T>The connection is ready, but these accounts could not be added:</T>
        </p>
        <ul class="list-disc pl-5">
          <For each={props.page.result?.failedAccounts || []}>
            {(account) => <li>{account}</li>}
          </For>
        </ul>
      </Show>
      <p class="auth-muted">
        <T>You can close this window and return to the application.</T>
      </p>
      <Show when={props.page.result?.redirectURL}>
        {(target) => (
          <a
            class="auth-button"
            href={target()}
            data-auth-native-return={
              props.page.result?.kind !== "link-incomplete" &&
              !/^https?:\/\//i.test(target())
                ? "true"
                : undefined
            }
          >
            <T>Return to the application</T>
          </a>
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
      <div class="auth-shell" data-testid="ditto-auth-root">
        <a class="auth-brand" href={props.page.appURL} aria-label="Ditto">
          Ditto
        </a>
        <Show when={!props.page.result} fallback={<Result page={props.page} />}>
          <AccountChooser page={props.page} />
          <Show when={!login()} fallback={<Login page={props.page} />}>
            <Show
              when={props.page.oauth}
              fallback={
                <Show
                  when={props.page.appConsent !== undefined}
                  fallback={
                    <section class="auth-panel">
                      <h1 class="text-xl font-semibold">
                        <T>You're signed in to Ditto</T>
                      </h1>
                      <a class="auth-button mt-4" href={props.page.appURL}>
                        <T>Open Ditto</T>
                      </a>
                    </section>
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
        <footer class="auth-muted mt-6 flex flex-wrap justify-center gap-4">
          <a href="https://heyditto.ai/privacy" class="underline">
            <T>Privacy policy</T>
          </a>
          <a href="https://heyditto.ai/terms" class="underline">
            <T>Terms of Service</T>
          </a>
        </footer>
      </div>
    </AppTranslationProvider>
  )
}
