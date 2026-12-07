// Registers the offline Service Worker (frontend/sw.js, served at /sw.js with its precache manifest; see
// backend/offline-manifest.js for how versions work). It needs no UI: a reachable server always decides
// the version a page loads, so a new deploy is picked up on the next open or refresh by itself.
//
// updateViaCache "none": the browser's update check always asks the server for /sw.js (and the server
// sends it with Cache-Control: no-cache besides), so the HTTP cache can never hold an update back.

export const SERVICE_WORKER_URL = "/sw.js";

export function registerServiceWorker() {
  const container = globalThis.navigator?.serviceWorker;
  // Service Workers need a secure context (https, or http://localhost while developing).
  if (!container || !globalThis.isSecureContext) {
    return false;
  }

  const register = () => {
    container
      .register(SERVICE_WORKER_URL, { scope: "/", updateViaCache: "none" })
      .catch((error) => console.warn("Service worker registration failed", error));
  };

  // After the load event, so installing (which re-reads every file of this version) does not compete
  // with the first render.
  if (globalThis.document?.readyState === "complete") {
    register();
  } else {
    globalThis.addEventListener("load", register, { once: true });
  }
  return true;
}
