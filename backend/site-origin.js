// The site's own address ("https://…"), for what needs absolute URLs: canonical links, link previews, sitemap.xml.
//
// Configured, in this order: SITE_ORIGIN (set it on a second deployment, so that both name the same address),
// or what the host tells its servers: Vercel's production domain, also on preview deployments, or Render's
// external URL. Otherwise it is worked out from the request, whose Host header anyone can make up: `fixed` is
// false then, and the response must not be stored by anything (Cache-Control: no-store).

const HOST_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?::\d{1,5})?$/i;

function toOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : "";
  } catch {
    return "";
  }
}

function getConfiguredOrigin(env) {
  const { SITE_ORIGIN, VERCEL_PROJECT_PRODUCTION_URL, RENDER_EXTERNAL_URL } = env;
  return (
    toOrigin(SITE_ORIGIN) ||
    (VERCEL_PROJECT_PRODUCTION_URL && toOrigin(`https://${VERCEL_PROJECT_PRODUCTION_URL}`)) ||
    toOrigin(RENDER_EXTERNAL_URL)
  );
}

function getRequestOrigin(request) {
  const host = String(request.headers.host || "");
  if (host.length > 255 || !HOST_PATTERN.test(host)) {
    return "";
  }
  const forwarded = String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  return toOrigin(`${forwarded === "https" ? "https" : "http"}://${host}`);
}

/** Says so, once at startup, when SITE_ORIGIN is set to something that cannot be used (say, without https://). */
function warnAboutSiteOrigin(env = process.env) {
  if (env.SITE_ORIGIN && !toOrigin(env.SITE_ORIGIN)) {
    console.warn(`SITE_ORIGIN is ignored: ${JSON.stringify(env.SITE_ORIGIN)} is not an address like https://example.com`);
  }
}

/** { origin, fixed }; origin is empty when nothing usable is known. */
function getSiteOrigin(request, env = process.env) {
  const configured = getConfiguredOrigin(env);
  return configured ? { origin: configured, fixed: true } : { origin: getRequestOrigin(request), fixed: false };
}

module.exports = { getSiteOrigin, warnAboutSiteOrigin };
