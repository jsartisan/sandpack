// Runs before almostnode's service worker, which is appended below.
//
// almostnode forwards a request such as /src/main.jsx to the preview's
// virtual server when its referrer is a /__virtual__/<port>/ page, but the
// module keeps its unprefixed URL. Its own relative imports then resolve
// outside /__virtual__/ and miss the server. Redirecting instead gives the
// module its prefixed URL, so relative imports resolve inside it.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/__virtual__/")) return;
  if (event.request.mode === "navigate" || !event.request.referrer) return;

  const referrer = new URL(event.request.referrer);
  const prefix = referrer.pathname.match(/^\/__virtual__\/\d+/);
  if (!prefix) return;

  event.stopImmediatePropagation();
  event.respondWith(
    Response.redirect(url.origin + prefix[0] + url.pathname + url.search, 307),
  );
});
