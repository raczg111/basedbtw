// The only place the offline worker is registered; never in preview, dev or iframes.
const SW = "/sw.js";
function refused() {
  const host = window.location.hostname.toLowerCase();
  const first = host.split(".")[0] ?? "";
  const lovableHost = /\.(lovable\.app|gpt-eng\.com|gptengineer\.run)$/.test(host);
  return !import.meta.env.PROD || window.self !== window.top
    || (lovableHost && /^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/.test(first))
    || (lovableHost && /^project--.+-dev$/.test(first))
    || /(^|\.)lovableproject(-dev)?\.com$/.test(host) || /(^|\.)beta\.lovable\.dev$/.test(host)
    || new URLSearchParams(window.location.search).get("sw") === "off";
}
export async function registerOffline() {
  if (!("serviceWorker" in navigator)) return;
  if (refused()) {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.allSettled(regs.filter((r) => r.active?.scriptURL.endsWith(SW) || r.installing?.scriptURL.endsWith(SW) || r.waiting?.scriptURL.endsWith(SW)).map((r) => r.unregister()));
    return;
  }
  try {
    const reg = await navigator.serviceWorker.register(SW, { scope: "/" });
    const cache = await caches.open(`workbox-runtime-${reg.scope}`);
    if (!(await cache.match(location.pathname))) await cache.add(location.pathname);
  } catch { /* offline caching is optional */ }
}
