// What a page says about itself in <head>: title, description, canonical address, whether search engines may
// list it. Used by the server for the HTML it sends (backend/pages.js) and by the browser when the page changes
// (page-head.js), so the two always agree. Pure module: no DOM, no state. The pages of single items
// describe themselves in catalog-details.js.
//
// A page's meta: { title, description, path, type, noindex, image }. path is set only for pages of the encyclopedia,
// the daily puzzle, 隐私政策 and 使用条款. The others have no canonical address on purpose: theirs may carry the token of a shared game
// or a team (/notes?share=…, /teams?id=…), and nothing taken from a query string is ever written into <head>.

import { isStudioHash } from "./page-routes.js";
import { PROFILE_SCREENS, getProfileScreen } from "./profile/screens.js";

export const SITE_NAME = "血染钟楼";
export const SITE_DESCRIPTION =
  "血染钟楼中文百科与对局笔记：角色、板子、术语、相克规则，记录对局并推理世界线。";
const APP_TITLE = "血染钟楼对局房间";
const ENCYCLOPEDIA_TITLE = "血染钟楼百科";
// The site's own icon, for the pages without a picture of their own (a script's banner). Always one stored here: link
// previews must not depend on pictures of other sites, and page-head.js reads the site's address from it.
const PREVIEW_IMAGE = "/assets/icons/icon-512.png";
const DESCRIPTION_LENGTH = 160;

const PAGES = {
  home: { title: APP_TITLE, description: SITE_DESCRIPTION, path: "/" },
  roles: {
    title: `角色目录 · ${ENCYCLOPEDIA_TITLE}`,
    description: "血染钟楼角色目录：镇民、外来者、爪牙、恶魔、旅行者和传奇角色的中文能力，可按身份、能力关键词或所属板子查找。",
    path: "/roles",
  },
  scripts: {
    title: `板子目录 · ${ENCYCLOPEDIA_TITLE}`,
    description: "血染钟楼板子（剧本）目录：剧本介绍、角色表、首夜与其他夜晚的行动顺序和相克规则。",
    path: "/scripts",
  },
  terms: {
    title: `术语目录 · ${ENCYCLOPEDIA_TITLE}`,
    description: "血染钟楼术语目录：中毒、醉酒、疯狂、在场、当作、处决这些词是什么意思，附规则、例子和常见误区。",
    path: "/terms",
  },
  rules: {
    title: `规则速览 · ${ENCYCLOPEDIA_TITLE}`,
    description: "血染钟楼规则速览：胜负条件，5 到 15 人的角色配置，白天和夜晚的流程，提名、投票和处决，死亡、醉酒和中毒，旅行者和流放。",
    path: "/rules",
  },
  // The puzzle of today; past ones are /puzzle?day=…, the same page to a search engine.
  puzzle: {
    title: `每日推理 · ${APP_TITLE}`,
    description: "血染钟楼每日推理：用暗流涌动的真角色出题，一天一道。听一桌人各说各的，找出谁是恶魔、谁是爪牙，附提示、讲解和往日题。",
    path: "/puzzle",
  },
  privacy: {
    title: `隐私政策 · ${APP_TITLE}`,
    description: "血染钟楼对局房间存了你的哪些内容、放在哪里、谁看得到、保留多久，以及怎么删除对局、账号和云端内容。",
    path: "/privacy",
  },
  "terms-of-service": {
    title: `使用条款 · ${APP_TITLE}`,
    description: "血染钟楼对局房间的使用条款：非官方网站，内容仅供参考，你对自己填写和分享的内容负责。",
    path: "/terms-of-service",
  },
  // The notes page changes its title itself as the user moves between its screens (notes/notes-shell.js).
  notes: {
    title: "对局房间",
    description: "记录血染钟楼对局：座位、身份声明、投票和每晚信息，支持玩家和说书人两种模式。",
    noindex: true,
  },
  teams: {
    title: `组队大厅 · ${APP_TITLE}`,
    description: "血染钟楼组队：查看活动的时间、地点、剧本和空位，报名或招募玩家与说书人。",
    noindex: true,
  },
  profile: {
    title: `我的 · ${APP_TITLE}`,
    description: "血染钟楼个人档案：对局统计、成就和角色图鉴。",
    noindex: true,
  },
  board: {
    title: `加入房间 · ${APP_TITLE}`,
    description: "血染钟楼公共圆桌：用邀请码加入房间，查看座位、提名和计时。",
    noindex: true,
  },
};

// What follows # never reaches the server, which always sends the page for joining a room, the script index, or the first
// page of 我的.
const BOARD_TITLE = "公共屏幕";
const STUDIO_TITLE = `自制剧本 · ${ENCYCLOPEDIA_TITLE}`;

const SHARED_GAME = {
  title: "收到的对局 · 对局房间",
  description: "有人分享了一局血染钟楼对局。打开后先预览，确认后才会保存到本机。",
  noindex: true,
};

export const NOT_FOUND_META = {
  title: `未找到 · ${ENCYCLOPEDIA_TITLE}`,
  description: SITE_DESCRIPTION,
  noindex: true,
};

/**
 * The meta of a route from page-routes.js, from the address alone: what a single item's page says about the item is
 * in its own meta (createItemMeta). hash is known to the browser only.
 */
export function getPageMeta(route, search = "", hash = "") {
  if (route.page === "detail") {
    return { title: APP_TITLE, description: SITE_DESCRIPTION, path: route.path };
  }
  if (route.page === "notes" && new URLSearchParams(search).has("share")) {
    return SHARED_GAME;
  }
  if (route.page === "board" && hash.length > 1) {
    return { ...PAGES.board, title: BOARD_TITLE };
  }
  if (route.page === "scripts" && isStudioHash(hash)) {
    return { ...PAGES.scripts, title: STUDIO_TITLE };
  }
  const screen = route.page === "profile" && PROFILE_SCREENS.get(getProfileScreen(hash));
  if (screen) {
    return { ...PAGES.profile, title: `${screen} · ${APP_TITLE}` };
  }
  return PAGES[route.page] || NOT_FOUND_META;
}

/** The same page when what it shows could not be loaded. */
export function getLoadErrorMeta(route) {
  return { ...getPageMeta(route), title: `资料加载失败 · ${ENCYCLOPEDIA_TITLE}` };
}

/** The meta of one item's page. */
export function createItemMeta({ name, description, path, noindex = false, image = "" }) {
  const characters = Array.from(description); // not cut in the middle of a surrogate pair
  return {
    title: `${name} · ${ENCYCLOPEDIA_TITLE}`,
    description: characters.length > DESCRIPTION_LENGTH
      ? `${characters.slice(0, DESCRIPTION_LENGTH - 1).join("")}…`
      : description || SITE_DESCRIPTION,
    path,
    type: "article",
    noindex,
    ...(image ? { image } : {}),
  };
}

/**
 * The tags of <head> that depend on the page, except <title>: { tag, key: [attribute, value], attribute, value }.
 * An empty value means that the page has no such tag. origin is the site's ("https://…"); without one the
 * tags that need an absolute address are left out.
 */
export function getHeadTags({ title, description, path = "", type = "website", noindex = false, image = PREVIEW_IMAGE }, origin) {
  const address = origin && path ? `${origin}${path}` : "";
  const meta = (attribute, name, value) => ({ tag: "meta", key: [attribute, name], attribute: "content", value });
  return [
    meta("name", "description", description),
    { tag: "link", key: ["rel", "canonical"], attribute: "href", value: address },
    meta("name", "robots", noindex ? "noindex" : ""),
    meta("property", "og:site_name", SITE_NAME),
    meta("property", "og:type", type),
    meta("property", "og:title", title),
    meta("property", "og:description", description),
    meta("property", "og:url", address),
    meta("property", "og:image", origin ? `${origin}${image}` : ""),
  ];
}
