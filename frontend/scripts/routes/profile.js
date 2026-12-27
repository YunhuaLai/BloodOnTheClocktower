// 「我的」：主页和它下面的几屏，用井号后面的名字打开（/profile#friends，见 profile/screens.js）。换一屏就是一次普通的站内
// 跳转，router.js 每次都从这里重新挂上，所以返回键不用另外管。
import { setLoginReturn } from "../google-login.js";
import { getNotesSpaceId, onNotesSpaceChange, onNotesUnreadChange } from "../notes-state.js";
import { getCloudState, onCloudChange } from "../notes/notes-cloud.js";
import { mountAccount } from "../profile/account.js";
import { mountAchievements } from "../profile/achievements.js";
import { mountCodex } from "../profile/codex.js";
import { mountEdit } from "../profile/edit.js";
import { mountFriends } from "../profile/friends.js";
import { mountHome } from "../profile/home.js";
import { mountPlayers } from "../profile/players.js";
import { PROFILE_EDIT, getProfileScreen } from "../profile/screens.js";
import { mountStatisticsScreen } from "../profile/statistics.js";
import { mountBackup, mountStorage } from "../profile/storage.js";

// 每一屏：mount(app) 画出来，返回 { update(), close() }。
const SCREENS = {
  account: mountAccount,
  friends: mountFriends,
  statistics: mountStatisticsScreen,
  achievements: mountAchievements,
  codex: mountCodex,
  players: mountPlayers,
  backup: mountBackup,
  storage: mountStorage,
};

// 离开一屏时滚到哪里、点的是哪个链接，{ 哪一屏: { top, link } }：返回时放回去。
const places = new Map();
let leftAt = 0;
let leftAddress = ""; // 上一次离开的是哪一屏

// /profile?return=<站内路径>：从别处来登录的，登录后回到那里。只认本站路径（以单个 / 开头、解析后仍是本站）。
export function readReturnPath(search, origin) {
  const value = new URLSearchParams(search).get("return") || "";
  if (!/^\/(?![/\\])/.test(value) || /[\s\u0000-\u001f]/.test(value)) return "";
  try {
    const url = new URL(value, origin);
    return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : "";
  } catch {
    return "";
  }
}

/** 换掉当前这条历史记录再按新地址画（router.js 听 popstate）：返回键不会又回到这里。 */
function replaceAddress(address) {
  window.history.replaceState(window.history.state, "", address);
  window.dispatchEvent(new Event("popstate"));
}

/** 标题栏的返回、关掉编辑资料：退回来的那一页。直接打开的没有上一页，去主页。 */
function goBack() {
  if (Date.now() - leftAt < 1000) return; // 连点两下只退一步
  leftAt = Date.now();
  if (window.history.state?.inside) window.history.back();
  else replaceAddress("/profile");
}

/** returning：用返回键（或页面上的返回）回来的，router.js 说的。 */
export function mountProfile(app, { returning = false } = {}) {
  leftAt = 0;
  const cameFrom = leftAddress;
  const requested = readReturnPath(window.location.search, window.location.origin);
  // 地址里写着登录后回哪里的，是来登录的。从对局里过来时 router.js 会当成返回，光标就不进邮箱框。
  if (requested) returning = false;
  const screen = getProfileScreen(window.location.hash);
  const isEditing = screen === PROFILE_EDIT;
  const home = !screen || isEditing;
  const place = { top: 0, link: "", ...((returning || isEditing) && places.get(home ? "" : screen)) };
  let returnTo = getCloudState().signedIn ? "" : requested;
  // 地址里只留是哪一屏：之后刷新不会带着旧的返回地址。
  const address = `/profile${screen && `#${screen}`}`;
  if (window.location.search || window.location.hash !== (screen && `#${screen}`)) {
    window.history.replaceState(window.history.state, "", address);
  }
  setLoginReturn(returnTo); // 去 Google 登录会离开这一页，回来时要知道

  let view = null;
  let edit = null;
  let shown = "";
  function draw() {
    const { signedIn, guestImport } = getCloudState();
    // 登录成功就回去；「导入游客对局？」要先在这里选好再回去。旧版对局的认领随时可以回来做，不挡着。
    if (returnTo && signedIn && !guestImport) {
      const target = returnTo;
      returnTo = "";
      setLoginReturn("");
      setTimeout(() => {
        if (window.location.pathname !== "/profile") return;
        // 就是从那一屏过来的（好友）：退回去，不然它在历史记录里有两条，要按两次返回才离开。
        if (target === cameFrom && window.history.state?.inside) window.history.back();
        else replaceAddress(target);
      });
    }
    // 换了账号或空间，整屏重画；别的变化（云同步拉到新对局……）只更新有变的地方，正在填的东西不动。
    const space = `${getNotesSpaceId()} ${signedIn}`;
    if (shown === space) {
      view.update();
      return;
    }
    const isFirst = !shown;
    shown = space;
    view?.close();
    edit?.close();
    view = home ? mountHome(app) : SCREENS[screen](app);
    edit = isEditing ? mountEdit(app, goBack) : null;
    if (!isFirst && !isEditing) app.querySelector("h1")?.focus({ preventScroll: true });
  }

  const onScroll = () => { place.top = window.scrollY; };
  const onClick = (event) => {
    const back = event.target.closest('[data-profile-back], [data-notes-action="profile-edit-close"]');
    if (back && !(event.ctrlKey || event.metaKey || event.shiftKey)) {
      event.preventDefault();
      event.stopPropagation(); // 不再当成普通的链接，也不用交给对局页
      goBack();
      return;
    }
    const link = event.target.closest("a[href]");
    if (link) place.link = link.getAttribute("href");
  };

  places.set(home ? "" : screen, place);
  const { top, link } = place;
  draw();
  window.scrollTo({ top, behavior: "instant" });
  if (returning && !isEditing) {
    const left = [...app.querySelectorAll("a[href]")].find((each) => each.getAttribute("href") === link);
    (left || (home ? null : app.querySelector("h1")))?.focus({ preventScroll: true });
  } else if (screen === "account" && !getCloudState().signedIn) {
    // 就是来登录的：光标直接放进邮箱框，点按时叫出的键盘也交给它（keyboard-proxy.js）。
    app.querySelector("[data-cloud-field]")?.focus({ preventScroll: true });
  } else if (!home) {
    app.querySelector("h1").focus({ preventScroll: true });
  }
  app.addEventListener("click", onClick);
  window.addEventListener("scroll", onScroll, { passive: true });
  const stops = [onCloudChange(draw), onNotesSpaceChange(draw), onNotesUnreadChange(draw)];
  return () => {
    stops.forEach((stop) => stop());
    app.removeEventListener("click", onClick);
    window.removeEventListener("scroll", onScroll);
    view.close();
    edit?.close();
    setLoginReturn("");
    leftAddress = address;
  };
}
