const url = new URL(location.href)
if (
  url.origin === "https://auth.heyditto.ai" &&
  url.pathname === "/chrome-email-sign-in.html" &&
  url.searchParams.has("oobCode")
) {
  const finish = (received) => {
    // Scrub the code even when the panel is closed or rejected the link.
    history.replaceState(null, "", url.pathname)
    const status = document.getElementById("status")
    if (status)
      status.textContent =
        received === true
          ? "Return to the HeyDitto sidebar to continue."
          : "Request a new link in the HeyDitto sidebar and keep it open while you sign in."
  }
  if (url.searchParams.has("state")) {
    try {
      chrome.runtime
        .sendMessage({
          type: "heyditto.chrome-email-link",
          href: url.href,
        })
        .then(finish, () => finish(false))
    } catch {
      finish(false)
    }
  } else {
    finish(false)
  }
}
