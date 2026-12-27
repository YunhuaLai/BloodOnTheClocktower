// What the server knows about page addresses: which exist (the others are 404), what each says about itself in
// <head>, the content of the detail pages, and sitemap.xml. All of it comes from the browser's own modules, so
// the page the server sends is the page the browser would draw:
// - frontend/scripts/page-routes.js: the list of routes, the same one the router uses;
// - frontend/scripts/page-meta.js: titles, descriptions, canonical addresses, noindex;
// - frontend/scripts/catalog-details.js: the detail and not-found pages. They come with all their text, for
//   search engines, link previews and the first paint, and the browser keeps them as they are (keepServerPage in
//   router.js);
// - frontend/scripts/legal-pages.js: 隐私政策 and 使用条款, sent complete in the same way;
// - frontend/scripts/site-nav.js: how much of the header and the navigation a page shows, which entry is lit, and what
//   a screen of /notes without them shows until the browser has drawn it.
//
// None of this goes into the copy of the shell that the Service Worker stores (/v/<version>/index.html): that one
// is opened offline for every address and has to stay neutral.

const { getPageCatalog } = require("./data/page-catalog");

// ESM, which Node 18 cannot require(); loaded once, on the first page request.
let modulesPromise = null;
function loadPageModules() {
  if (!modulesPromise) {
    modulesPromise = Promise.all([
      import("../frontend/scripts/page-routes.js"),
      import("../frontend/scripts/page-meta.js"),
      import("../frontend/scripts/catalog-details.js"),
      import("../frontend/scripts/catalog-format.js"),
      import("../frontend/scripts/utils.js"),
      import("../frontend/scripts/legal-pages.js"),
      import("../frontend/scripts/site-nav.js"),
    ]).then(([routes, meta, details, format, utils, legal, siteNav]) => ({
      ...routes, ...meta, ...details, format, ...utils, ...legal, ...siteNav,
    }));
    modulesPromise.catch(() => {
      modulesPromise = null;
    });
  }
  return modulesPromise;
}

/**
 * The page at a pathname: { status, meta, html, path, bodyClasses, navSection, loading }. html is the content of #app, or
 * empty when the browser has to draw the page itself; path names the page the html is for. loading is there until the
 * browser has drawn it: only for the screens of /notes that stand without the site's navigation, which have their way back
 * from the start. The query string decides which page it is and goes no further.
 */
async function buildPage(pathname, search = "") {
  const modules = await loadPageModules();
  const route = modules.matchRoute(pathname);
  const shared = {
    path: route.path,
    bodyClasses: modules.getSiteNavClasses(modules.getSiteNavOf(route, "", search)),
    navSection: modules.getNavSection(route),
  };
  if (route.page === "not-found") {
    return { status: 404, ...shared, ...modules.buildNotFoundPage() };
  }

  const catalog = route.page === "detail" ? getPageCatalog(modules.format) : null;
  if (!catalog) {
    return {
      status: 200,
      ...shared,
      meta: modules.getPageMeta(route, search),
      html: modules.buildLegalPage(route.page), // empty for all but the legal pages, which need no data
      loading: modules.isNotesScreen(route, search) ? modules.renderPageLoading(route, "", search) : "",
    };
  }
  const { html, meta, found } = modules.buildDetailPage(route.kind, route.id, catalog);
  return { status: found ? 200 : 404, ...shared, html, meta };
}

function renderHeadTags(meta, origin, { escapeHtml, getHeadTags }) {
  return getHeadTags(meta, origin)
    .filter(({ value }) => value)
    .map(({ tag, key: [name, keyValue], attribute, value }) =>
      `<${tag} ${name}="${keyValue}" ${attribute}="${escapeHtml(value)}" />`);
}

// The places in frontend/index.html that depend on the page. tests/pages.test.js checks that each is there once.
const TITLE = /<title>[^<]*<\/title>/;
const DESCRIPTION = /<meta name="description"[^>]*>/;
const APP = /<main id="app"><\/main>/;
const BODY = /<body>/;

/** The page put into the shell. shellHtml: index.html as renderShellHtml (offline-manifest.js) returns it. */
async function renderPage(shellHtml, { meta, html, path, bodyClasses = [], navSection = "", loading = "" }, origin) {
  const modules = await loadPageModules();
  // Replacements as functions: in a string, "$&" in a role's name would mean something.
  const page = shellHtml
    .replace(TITLE, () => `<title>${modules.escapeHtml(meta.title)}</title>`)
    .replace(DESCRIPTION, () => renderHeadTags(meta, origin, modules).join("\n    "))
    .replace(BODY, () => (bodyClasses.length ? `<body class="${bodyClasses.join(" ")}">` : "<body>"))
    .replace(`data-nav="${navSection}"`, (entry) => `${entry} aria-current="page"`);
  return html
    ? page.replace(APP, () => `<main id="app" data-server-page="${modules.escapeHtml(path)}">${html}</main>`)
    : page.replace(APP, () => `<main id="app">${loading}</main>`);
}

/**
 * sitemap.xml: the index pages, the published scripts, the roles in them and the terms, that is every page
 * without noindex. null when there is no built data.
 */
async function buildSitemap(origin) {
  const modules = await loadPageModules();
  const catalog = getPageCatalog(modules.format);
  if (!catalog) {
    return null;
  }

  const paths = [
    ...modules.PAGE_ROUTES.filter((route) => !modules.getPageMeta(route).noindex).map(({ path }) => path),
    ...modules.DETAIL_KINDS.flatMap((kind) => modules.getListedPaths(kind, catalog)),
  ];
  const urls = paths.map((path) => `  <url><loc>${modules.escapeHtml(`${origin}${path}`)}</loc></url>\n`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("")}</urlset>
`;
}

/** robots.txt. Pages with noindex are not disallowed: a crawler has to open them to see that. */
function buildRobots(origin) {
  return `User-agent: *\nAllow: /\n${origin ? `\nSitemap: ${origin}/sitemap.xml\n` : ""}`;
}

module.exports = { buildPage, buildRobots, buildSitemap, loadPageModules, renderPage };
