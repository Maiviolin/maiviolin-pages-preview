// Cross between the live concert renderer and the archived sections with a full page load.
// This lets each document initialize its own version of the interactive forms and calendar.
(() => {
  const isLive = path => /^(?:\/(?:en|de|zh-hant))?(?:\/concerts(?:\/[^/]*)?)?\/?$/.test(path)
    || /^(?:\/(?:en|de|zh-hant))?\/(?:performance-review(?:\/|$)|commercial-transactions\/?$)/.test(path);
  window.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const link = event.target.closest?.("a[href]");
    if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    const dest = new URL(link.href);
    // Internal flyer links retain their published domain in the source and in emails.
    if (dest.origin === "https://maiviolin.com" && location.origin === "https://maiviolin-regional-form-test.netlify.app" && dest.pathname.startsWith("/concerts/")) dest.host = location.host;
    if (dest.origin !== location.origin || (!isLive(dest.pathname) && !isLive(location.pathname))) return;
    if (dest.pathname === location.pathname && dest.search === location.search && dest.hash) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    location.assign(dest.href);
  }, true);
})();
