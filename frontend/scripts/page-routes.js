// Which addresses are pages, and which page each one is. This is the only list: the router (router.js) draws
// what matchRoute says, and the server (backend/pages.js, which loads this same file) answers 404 for what
// it does not know. Pure module: no DOM, no state.

export const PAGE_ROUTES = [
  { page: "home", path: "/" },
  { page: "notes", path: "/notes" },
  { page: "teams", path: "/teams" },
  { page: "profile", path: "/profile" },
  { page: "board", path: "/board" },
  { page: "puzzle", path: "/puzzle" },
  { page: "roles", path: "/roles" },
  { page: "scripts", path: "/scripts" },
  { page: "terms", path: "/terms" }, // 术语目录; the terms of service are /terms-of-service
  { page: "rules", path: "/rules" }, // 规则速览
  { page: "privacy", path: "/privacy" },
  { page: "terms-of-service", path: "/terms-of-service" },
];

/** 隐私政策 and 使用条款: text only (legal-pages.js), sent complete by the server. */
export const LEGAL_PAGES = ["privacy", "terms-of-service"];

/** /<kind>/<id> is the detail page of one item. Jinxes have none: they are shown on the script pages. */
export const DETAIL_KINDS = ["roles", "scripts", "terms"];

const NOT_FOUND = { page: "not-found", path: "" };

export function detailPath(kind, id) {
  return `/${kind}/${encodeURIComponent(id)}`;
}

/**
 * The page at a URL's pathname: { page, path } and, for page "detail", also { kind, id }. path is the one
 * address the page goes by, whatever extra slashes or escapes the pathname has ("/notes/" is "/notes"), and
 * empty for an address that is no page.
 */
export function matchRoute(pathname) {
  let segments;
  try {
    segments = String(pathname || "").split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return NOT_FOUND; // a malformed escape such as /roles/%E0
  }

  if (segments.length === 2 && DETAIL_KINDS.includes(segments[0])) {
    const [kind, id] = segments;
    return { page: "detail", kind, id, path: detailPath(kind, id) };
  }
  if (segments.length > 1) {
    return NOT_FOUND;
  }
  const path = `/${segments[0] || ""}`;
  return PAGE_ROUTES.find((route) => route.path === (path === "/index.html" ? "/" : path)) || NOT_FOUND;
}

/**
 * Whether what follows # in /scripts opens 自制剧本: #studio, or #studio=… with a shared script in it. Only the browser
 * knows this part of an address; to the server it is the directory of scripts.
 */
export function isStudioHash(hash) {
  return /^#studio(=|$)/.test(hash);
}

/** The four lists of /teams, one tab each: 全部小队, 我的小队, 消息, 车队. */
export const TEAM_TABS = ["all", "mine", "inbox", "crews"];

/**
 * Which screen of /teams the query string asks for: one of TEAM_TABS, "detail", "edit", "new", or "round" (the team that
 * a game belongs to). Only the name of the screen: which team it is stays in the address.
 */
export function getTeamView(search) {
  const params = new URLSearchParams(search);
  if (params.has("round")) {
    return "round";
  }
  if (params.get("id")) {
    return params.has("edit") ? "edit" : "detail";
  }
  if (params.has("new") || params.get("again")) {
    return "new";
  }
  return TEAM_TABS.find((name) => params.has(name)) || "all";
}

/**
 * Whether an address of /notes asks for something else than the list of games (routes/notes.js): a game someone shared, the
 * form for a new one, or one of the reader's own. Whether that one is there only the browser knows.
 */
export function isNotesScreen(route, search) {
  const params = new URLSearchParams(search);
  return route.page === "notes" && (params.has("share") || params.get("create") === "1" || Boolean(params.get("game")));
}
