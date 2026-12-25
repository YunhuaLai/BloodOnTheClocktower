// 成就提示：新建对局、结束对局、保存结算、解开每日推理之后重算一次，新解锁的弹一条提示。
// 同步执行、不抛错：出了任何问题都只是这次不提示，不影响对局本身。
import { ensureNotesState, getNotesSpaceId } from "../notes-state.js";
import { state } from "../state.js";
import { profiles } from "../notes/notes-roster.js";
import { collectFacts, computeAchievements } from "./catalog.js";
import { clubKey, localDay, updateClub } from "./store.js";
import { escapeHtml as h } from "../utils.js";

function friendCount(space) {
  try {
    return profiles(space).length;
  } catch {
    return 0;
  }
}

// 按当前空间的对局和成长档案重算，把今天新满足的记下来，返回新解锁的条目。
// 成长档案坏了或存不进去就当没有新成就（不覆盖坏档案，也不打扰对局）。
export function recordAchievements({ space = getNotesSpaceId(), games = ensureNotesState().games } = {}) {
  let fresh = [];
  try {
    updateClub(clubKey(space), club => {
      const facts = collectFacts({ games, club, catalog: state.roles, scripts: state.scripts, friends: friendCount(space) });
      const result = computeAchievements(facts, club, localDay());
      fresh = result.fresh;
      return fresh.length ? { ...club, unlocked: result.unlocked } : club;
    });
  } catch {
    return [];
  }
  return fresh;
}

let hideTimer = 0;

// 打开着的模态框（比如赛后结算）在顶层，提示放进它里面才看得见；它关掉时提示跟着移除。
// onView：已经在「我的」页时，「查看」不再跳转，交给它滚到成就墙；它返回 false（页面已经换了）就照常跳转。
export function showAchievementToast(fresh, { onView } = {}) {
  if (!fresh?.length) return null;
  document.querySelector(".achievement-toast")?.remove();
  window.clearTimeout(hideTimer);
  const toast = document.createElement("div");
  toast.className = "achievement-toast";
  toast.setAttribute("role", "status");
  const host = document.querySelector("dialog[open]") || document.body;
  host.append(toast);
  const close = () => {
    window.clearTimeout(hideTimer);
    toast.remove();
  };
  const later = () => {
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(close, 8000);
  };
  // 先放进页面再填内容，读屏软件才会播报。
  window.setTimeout(() => {
    toast.innerHTML = `<span class="achievement-medal" aria-hidden="true">${h(fresh[0].glyph)}</span>
      <span class="achievement-toast-text"><strong>${fresh.length > 1 ? `解锁 ${fresh.length} 项成就` : "解锁成就"}</strong>
        <span>${fresh.map(item => h(item.title)).join("、")}</span></span>
      <a href="/profile#achievements" data-link>查看</a>
      <button type="button" aria-label="关闭成就提示">×</button>`;
    toast.querySelector("button").onclick = close;
    toast.querySelector("a").addEventListener("click", event => {
      if (onView && onView() !== false) {
        // 别让 router 的全局链接处理再跳一次。
        event.preventDefault();
        event.stopPropagation();
      }
      toast.closest("dialog")?.close();
      close();
    });
  }, 30);
  // 鼠标停在上面或键盘焦点在里面时不自动消失。
  toast.addEventListener("pointerenter", () => window.clearTimeout(hideTimer));
  toast.addEventListener("pointerleave", later);
  toast.addEventListener("focusin", () => window.clearTimeout(hideTimer));
  toast.addEventListener("focusout", later);
  later();
  return toast;
}

export function announceAchievements(options) {
  let fresh = [];
  try {
    fresh = recordAchievements(options);
    showAchievementToast(fresh);
  } catch {
    // 提示失败不要紧，解锁已经记下了。
  }
  return fresh;
}
