// 已上架板子的配图存在本站（frontend/assets/scripts/），草稿板子的多数是外部图床的链接，常常失效（证书过期、图被删、图床下线）。
// 打不开的，以及没有配图的板子，统一换成一块写着板名首字的色块，大小和图片一样，不留浏览器的裂图图标。
// renderScriptImage 只拼 HTML（服务端直出详情页也用它）；在浏览器里换图的是 watchScriptImages。角色页的图标也在这里。
import { escapeHtml } from "./utils.js";

/** The first letter of a name: 《》「」▲ and the like say nothing about it. */
export function getInitial(name) {
  return [...String(name || "")].find((char) => /[\p{L}\p{N}]/u.test(char)) || "?";
}

// 存在本站的配图里，标志存成 .webp（透明底），要完整显示；照片存成 .jpg，铺满裁切。
const LOGO = /^\/assets\/scripts\/[^/]+\.webp$/;

// 每张另有一份小的（scripts/generate-script-thumbs.py），给一行一张的目录用：大的平均六十多 KB，一打开就要十几张。
const STORED = /^\/assets\/(?:scripts\/)?([^/]+)$/;

function placeholderClass(className) {
  return ["script-image-missing", className].filter(Boolean).join(" ");
}

export function renderScriptImage(script, { className = "", lazy = false, small = false } = {}) {
  const image = String(script?.image || "").trim();
  const initial = escapeHtml(getInitial(script?.name));
  if (!image) {
    return `<span class="${escapeHtml(placeholderClass(className))}" aria-hidden="true">${initial}</span>`;
  }
  const classes = [className, LOGO.test(image) ? "script-image-logo" : ""].filter(Boolean).join(" ");
  const address = small ? image.replace(STORED, "/assets/scripts/small/$1") : image;
  return `<img${classes ? ` class="${escapeHtml(classes)}"` : ""} src="${escapeHtml(address)}" alt="${escapeHtml(script.name)}氛围图"
    data-initial="${initial}"${lazy ? ' loading="lazy"' : ""} decoding="async" />`;
}

/**
 * 角色页顶上的圆：图标存在本站的角色（hasIcon）显示图标，别的写名字的首字。图标打不开时和板子配图一样换成首字。
 * 名字就在旁边，图标不用再读一遍。
 */
export function renderRoleToken(role) {
  const initial = escapeHtml(getInitial(role.name));
  const content = role.hasIcon
    ? `<img src="/assets/roles/${escapeHtml(encodeURIComponent(role.id))}.webp" alt="" data-initial="${initial}" decoding="async" />`
    : initial;
  return `<span class="role-token" aria-hidden="true">${content}</span>`;
}

function replaceImage(image) {
  const placeholder = document.createElement("span");
  placeholder.className = placeholderClass(image.className);
  placeholder.setAttribute("aria-hidden", "true");
  placeholder.textContent = image.dataset.initial;
  image.replaceWith(placeholder);
}

/** Call once. An image's error event does not bubble, so it is caught on the way down. */
export function watchScriptImages() {
  document.addEventListener("error", (event) => {
    if (event.target?.matches?.("img[data-initial]")) replaceImage(event.target);
  }, true);
  // A detail page comes complete from the server: its picture may have failed before this script ran. A lazy one that
  // was not asked for yet can look the same, so neither is replaced here. Given its address again, the first fails once
  // more, now seen by the listener, and the second goes on waiting.
  document.querySelectorAll("img[data-initial]").forEach((image) => {
    if (image.complete && !image.naturalWidth) image.src = image.src;
  });
}
