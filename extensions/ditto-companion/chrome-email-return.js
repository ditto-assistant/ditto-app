const url = new URL(location.href)
if (
  url.origin === "https://auth.heyditto.ai" &&
  url.pathname === "/chrome-email-sign-in.html" &&
  url.searchParams.has("oobCode") &&
  url.searchParams.has("state")
) {
  chrome.runtime
    .sendMessage({
      type: "heyditto.chrome-email-link",
      href: url.href,
    })
    .then((received) => {
      if (received !== true) return
      history.replaceState(null, "", url.pathname)
      const status = document.getElementById("status")
      if (status)
        status.textContent = "Return to the HeyDitto sidebar to continue."
    })
    .catch(() => {
      // Only the open sidebar that initiated this sign-in can accept the link.
    })
}
