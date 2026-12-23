// 板子配图有些存在本站（frontend/assets/scripts/），多数是外部图床的链接，常常失效（证书过期、图被删、图床下线）。
// 打不开的，以及没有配图的板子，统一换成一块写着板名首字的色块，大小和图片一样，不留浏览器的裂图图标。
// renderScriptImage 只拼 HTML（服务端直出详情页也用它）；在浏览器里换图的是 watchScriptImages。
import { escapeHtml } from "./utils.js";

// 《》「」 and the like say nothing about the name.
function getInitial(name) {
  return [...String(name || "")].find((char) => /[\p{L}\p{N}]/u.test(char)) || "?";
}

function placeholderClass(className) {
  return ["script-image-missing", className].filter(Boolean).join(" ");
}

export function renderScriptImage(script, { className = "", lazy = false } = {}) {
  const image = String(script?.image || "").trim();
  const initial = escapeHtml(getInitial(script?.name));
  if (!image) {
    return `<span class="${escapeHtml(placeholderClass(className))}" aria-hidden="true">${initial}</span>`;
  }
  return `<img${className ? ` class="${escapeHtml(className)}"` : ""} src="${escapeHtml(image)}" alt="${escapeHtml(script.name)}氛围图"
    data-initial="${initial}"${lazy ? ' loading="lazy"' : ""} decoding="async" />`;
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
  // A detail page comes complete from the server: its picture may have failed before this script ran.
  document.querySelectorAll('img[data-initial]:not([loading="lazy"])').forEach((image) => {
    if (image.complete && !image.naturalWidth) replaceImage(image);
  });
}
