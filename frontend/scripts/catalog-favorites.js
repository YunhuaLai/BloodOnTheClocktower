// 收藏的角色和板子：存在本机，目录和详情页用同一份。
// 服务端也用 renderFavoriteButton 拼详情页，它不知道收没收藏，星星先都是空的，由 syncFavorites 补上。
import { icon } from "./icons.js";
import { escapeHtml } from "./utils.js";

const STORAGE_KEY = "botc.catalog.favorites.v1";

/** "role:r001"、"script:s001"。 */
export const getFavoriteKey = (kind, id) => `${kind}:${id}`;

export function readFavorites() {
  try {
    const keys = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
    return new Set(Array.isArray(keys) ? keys : []);
  } catch {
    return new Set();
  }
}

export function renderFavoriteButton(kind, item, favorites = new Set()) {
  const key = getFavoriteKey(kind, item.id);
  return `<button type="button" class="star-button" data-star="${escapeHtml(key)}" aria-label="收藏${escapeHtml(item.name)}" aria-pressed="${favorites.has(key)}">${icon("star")}</button>`;
}

/** 收藏或取消收藏。存不下就说明原因，什么都不改，返回 false。 */
export function toggleFavorite(key) {
  const favorites = readFavorites();
  if (!favorites.delete(key)) {
    favorites.add(key);
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...favorites]));
    return true;
  } catch {
    window.alert("无法保存收藏，请检查本机存储权限。");
    return false;
  }
}

export function syncFavorites(root) {
  const favorites = readFavorites();
  root.querySelectorAll("[data-star]").forEach((button) => {
    button.setAttribute("aria-pressed", String(favorites.has(button.dataset.star)));
  });
}
