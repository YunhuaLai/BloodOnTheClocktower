// 「有对局存着，但不在列表里」的说明：对局列表、首页和「我的」页共用。少了几局又什么都不说，用户会以为对局没了。
// 内容从 IndexedDB 补进来、或者确定读不到时，原地更新，不重画页面。

import { ensureNotesState, getUnreadGames, onNotesUnreadChange } from "../notes-state.js";
import { app } from "../state.js";
import { escapeHtml } from "../utils.js";

/** 现在读不到的对局，按原因分开说；没有则为空字符串。 */
export function describeUnreadGames() {
  const { reading, missing, newer, broken, blocked } = getUnreadGames();
  const some = ensureNotesState().games.length ? "另有" : "有";
  return [
    blocked ? "本机原有的对局现在读不出来，没有被删除，请刷新页面再试。" : "",
    reading ? `正在读取本机的 ${reading} 局对局，请稍等……` : "",
    missing ? `${some} ${missing} 局的内容暂时读不出来。记录还在，没有被删除，请刷新页面再试。` : "",
    newer ? `${some} ${newer} 局由更新版本的应用保存，已原样保留，请刷新页面或更新应用后再看。` : "",
    broken ? `${some} ${broken} 局读不出来，已原样保留。` : "",
  ].filter(Boolean).join("");
}

/** empty：一局都没有、也没有读不到的对局时显示的文字。 */
export function renderUnreadNotice({ empty = "" } = {}) {
  const text = describeUnreadGames() || empty;
  return `<p class="unread-games" role="status" data-unread-games="${escapeHtml(empty)}"${text ? "" : " hidden"}>${escapeHtml(text)}</p>`;
}

function syncUnreadNotices() {
  app?.querySelectorAll?.("[data-unread-games]").forEach((slot) => {
    const text = describeUnreadGames() || slot.dataset.unreadGames;
    slot.textContent = text;
    slot.hidden = !text;
  });
}

onNotesUnreadChange(syncUnreadNotices);
