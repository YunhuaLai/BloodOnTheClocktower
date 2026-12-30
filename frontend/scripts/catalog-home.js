// 首页：正在进行的一局、每日推理、最近的对局、百科（搜索、数量、规则的入口、三个板子）。
import { localDay } from "./achievements/store.js";
import { isPublishedScript } from "./catalog-indexes.js";
import { getGameScriptName } from "./game-script.js";
import { icon } from "./icons.js";
import { ensureNotesState, getNotesSpaceId, onNotesSpaceChange, onNotesUnreadChange } from "./notes-state.js";
import { renderUnreadNotice } from "./notes/notes-unread-notice.js";
import { formatPhaseLabel, getAliveCount, getTotalPlayerCount } from "./notes/notes-core.js";
import { detailPath } from "./page-routes.js";
import { refreshPuzzleCard, renderHomePuzzle } from "./puzzle/puzzle-card.js";
import { scrollToHash } from "./router.js";
import { renderScriptCardImage } from "./script-image.js";
import { renderSiteSearch } from "./site-search.js";
import { app, noteModeOptions, state } from "./state.js";
import { escapeHtml } from "./utils.js";

const touchedAt = (game) => new Date(game.updatedAt || game.createdAt).getTime() || 0;
const byLastTouched = (left, right) => touchedAt(right) - touchedAt(left);

// 晚上开的局常常过了零点还没打完：早上六点才算换了一天。
// 看钟上的时间，不是减六个小时：换夏令时的那天两者差一小时。
const DAY_STARTS_AT = 6;
function gameDay(time) {
  const date = new Date(time);
  if (date.getHours() < DAY_STARTS_AT) {
    date.setDate(date.getDate() - 1);
  }
  return localDay(date);
}

/** 首页大字写的那一局：当天开始、还没结束也没归档的，有几局就是最近动过的。没有就是 null。 */
export function getCurrentGame(games, now = Date.now()) {
  const isToday = (game) => gameDay(Date.parse(game.createdAt)) === gameDay(now);
  return games.filter((game) => !game.endedAt && !game.archived && isToday(game)).sort(byLastTouched)[0] || null;
}

const gamePath = (game) => `/notes?game=${encodeURIComponent(game.id)}`;
// 首页打开时没有全部板子，/api/home 里只带了改过名的那几个。
const nameScript = (game) => getGameScriptName(game, state.scripts.length ? state.scripts : state.catalog.renamedScripts || []);
const describeProgress = (game) => [formatPhaseLabel(game.phaseType, game.phaseNumber), `存活 ${getAliveCount(game)} / ${getTotalPlayerCount(game)}`];

let shownGameId = ""; // 首屏现在写的是哪一局

// 今天有一局在进行，大字是它的时段，主按钮接着记；没有就从创建对局开始。没登录时右上角有登录，登录后回到首页。
function renderHero(games) {
  const game = getCurrentGame(games);
  shownGameId = game?.id || "";
  const [phase, alive] = game ? describeProgress(game) : [];
  const create = (className, sign = "") => `<a class="${className}" href="/notes?create=1" data-link>${sign}创建对局</a>`;
  return `
    <section class="home-hero on-cover">
      <img class="home-hero-image" src="/assets/clock-tower-night.jpg" alt="夜里亮着灯的钟楼" width="1200" height="1600" />
      <div class="home-hero-body">
        ${
          game
            ? `<div>
          <h1><span class="visually-hidden">正在进行的对局：</span>${escapeHtml(phase)}</h1>
          <p>${escapeHtml([game.title, nameScript(game), alive].filter(Boolean).join("，"))}</p>
        </div>`
            : `<div>
          <h1 class="home-hero-greeting"><span>今晚的局，</span><span>从房间开始。</span></h1>
          ${games.length ? "" : `<p class="lead">记录座位、身份声明、投票和每日信息，需要时查角色、板子和术语。</p>`}
        </div>`
        }
        <div class="home-hero-actions">
          ${game ? `<a class="primary-link" href="${gamePath(game)}" data-link>继续这一局</a>` : create("primary-link")}
          ${game ? create("secondary-link", icon("create")) : ""}
          <a class="secondary-link" href="/board" data-link>${icon("join")}加入房间</a>
          ${games.length ? "" : `<a class="secondary-link" href="/notes?import=1" data-link>${icon("import")}导入备份</a>`}
        </div>
      </div>
      ${getNotesSpaceId() ? "" : '<a class="home-login" href="/profile?return=%2F#account" data-link data-keyboard>登录</a>'}
    </section>
  `;
}

const HOME_RECENT_GAME_LIMIT = 5;

// Starred games first, then the most recently touched: the same order as the saved-games list.
export function getRecentGames(games, limit = HOME_RECENT_GAME_LIMIT) {
  return [...games]
    .sort((left, right) => Number(Boolean(right.favorite)) - Number(Boolean(left.favorite)) || byLastTouched(left, right))
    .slice(0, limit);
}

const WINNERS = { good: "善良获胜", evil: "邪恶获胜" };

function renderRecentGame(game) {
  const progress = game.endedAt ? ["已结束", WINNERS[game.settlement?.winner]] : game.archived ? ["已归档"] : describeProgress(game);
  const mode = noteModeOptions.find(({ value }) => value === game.mode)?.label || "";
  return `
        <li><a href="${gamePath(game)}" data-link>
          <span><strong>${escapeHtml(game.title)}</strong><span>${escapeHtml([nameScript(game), ...progress].filter(Boolean).join("，"))}</span></span>
          <span class="home-recent-mode">${mode}${icon("next")}</span>
        </a></li>`;
}

/** 只在宽屏上显示（home.css）：手机上今天的那一局在最上面，别的在「对局」里。 */
export function renderHomeRecentGames(games) {
  if (!games.length) {
    return "";
  }

  return `
    <section class="home-recent" aria-labelledby="homeRecentTitle">
      <div class="home-heading">
        <h2 id="homeRecentTitle">最近的对局</h2>
        ${games.length > HOME_RECENT_GAME_LIMIT ? `<a class="home-recent-all" href="/notes" data-link>全部 ${games.length} 局</a>` : ""}
      </div>
      <ul class="home-list">${getRecentGames(games).map(renderRecentGame).join("")}
      </ul>
    </section>
  `;
}

const HOME_SCRIPT_LIMIT = 3;

// The three boards come with /api/home. When the whole catalog was there first, that was never asked for.
function getHomeScripts() {
  return state.catalog.homeScripts || state.scripts.filter(isPublishedScript).slice(0, HOME_SCRIPT_LIMIT);
}

function renderHomeWiki() {
  const counts = state.catalog.counts || {};
  const directories = [
    { page: "roles", label: "角色" },
    { page: "scripts", label: "板子" },
    { page: "terms", label: "术语" },
  ];
  const scripts = getHomeScripts();
  return `
    <section class="home-wiki" aria-labelledby="homeWikiTitle">
      <h2 id="homeWikiTitle">百科</h2>
      ${renderSiteSearch("home")}
      <div class="home-counts">
        ${directories.map(({ page, label }) => `<a href="/${page}" data-link>${label} <span>${counts[page] || state[page].length}</span></a>`).join("")}
        <a href="/rules" data-link>规则</a>
      </div>
      ${
        scripts.length
          ? `<ul class="home-scripts">${scripts
              .map(
                (script) => `
        <li><a href="${escapeHtml(detailPath("scripts", script.id))}" data-link>
          ${renderScriptCardImage(script)}
          <span><strong>${escapeHtml(script.name)}</strong><span>${escapeHtml(script.text)}</span></span>
        </a></li>`,
              )
              .join("")}
      </ul>`
          : ""
      }
    </section>
  `;
}

export function renderHome() {
  const savedGames = ensureNotesState().games;
  const search = app.querySelector?.('[data-site-search="home"]');
  app.innerHTML = `
    ${renderHero(savedGames)}
    <div class="home-body">
      ${renderUnreadNotice()}
      ${renderHomePuzzle(getNotesSpaceId())}
      ${renderHomeRecentGames(savedGames)}
      ${renderHomeWiki()}
    </div>
  `;

  // Drawn again when the games or the space change, which may be while somebody is searching: keep what they typed.
  if (search?.querySelector("input").value) {
    app.querySelector('[data-site-search="home"]').replaceWith(search);
  }
  scrollToHash();
}

onNotesSpaceChange(() => {
  if (state.currentPath === "/") renderHome();
});
onNotesUnreadChange(({ added }) => {
  if (added && state.currentPath === "/") renderHome();
});
// 首页和「我的」页的入口都由这里更新。
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  refreshPuzzleCard(getNotesSpaceId());
  // 页面一直开着，过了一天：昨天的那一局不再写在最上面。
  if (state.currentPath === "/" && shownGameId !== (getCurrentGame(ensureNotesState().games)?.id || "")) renderHome();
});
