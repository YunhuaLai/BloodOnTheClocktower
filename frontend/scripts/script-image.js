// 最早上架的 64 个板子配图存在本站（frontend/assets/scripts/），后来上架的和草稿多数是外部图床的链接，常常失效（证书过期、图被删、图床下线）。
// 打不开的，以及没有配图的板子，统一换成一块写着板名首字的色块，大小和图片一样，不留浏览器的裂图图标。
// renderScriptImage 只拼 HTML（服务端直出详情页也用它）；在浏览器里换图的是 watchScriptImages。角色的图标也在这里。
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

/** 这个板子在本站有没有这一张大图：title、banner、cover、sheet。没有大图的、旧缓存里的板子没有 art。 */
export function hasScriptArt(script, kind) {
  return Boolean(script?.art?.includes(kind));
}

export function getScriptArtUrl(id, kind) {
  return `/assets/scripts/art/${encodeURIComponent(id)}-${kind}.webp`;
}

// 最宽是这么多，原图小的不放大。
const BANNER_WIDTHS = { banner: 1080, "banner-small": 560 };

/** 横幅有约 16:9 的，也有 3.4:1 的长条。 */
export function isStripBanner(script) {
  const [width, height] = script?.bannerSize || [];
  return width > height * 2.5;
}

/**
 * 横幅，整张显示；没有横幅的返回 ""。宽高写在属性里，图没来就占好地方。small：宽 560 的那一张，给一行一张的目录用。
 * 图上画着剧名，名字又总在旁边，所以 alt 是空的；打不开时整张拿掉（removeArt），不留裂图。
 */
export function renderScriptBanner(script, { className = "script-banner", lazy = false, small = false } = {}) {
  if (!hasScriptArt(script, "banner")) {
    return "";
  }
  const kind = small ? "banner-small" : "banner";
  const [width, height] = script.bannerSize || [];
  const shown = Math.min(BANNER_WIDTHS[kind], width);
  const size = width && height ? ` width="${shown}" height="${Math.round((height * shown) / width)}"` : "";
  return `<img class="${escapeHtml(className)}" src="${escapeHtml(getScriptArtUrl(script.id, kind))}"${size} alt="" data-script-art${
    lazy ? ' loading="lazy"' : ""
  } decoding="async" />`;
}

/** 剧名图，透明底，字有深有浅：底色和大小在样式里（.script-title-art）。没有的返回 ""。 */
export function renderScriptTitleArt(script) {
  return hasScriptArt(script, "title")
    ? `<img class="script-title-art" src="${escapeHtml(getScriptArtUrl(script.id, "title"))}" alt="" data-script-art decoding="async" />`
    : "";
}

// 和 catalog-detail.css 分手机、宽屏的是同一个宽度。
const PHONE = "(max-width: 720px)";

/**
 * 板子页页头的图：宽屏放横幅，没有横幅的放剧名图；手机放描过边的剧名图，代替名字和横幅。
 * 写成 <picture>，只下载用得上的那一张。没有剧名图的板子，手机上也是横幅；两种都没有的返回 ""。
 */
export function renderScriptHeadArt(script) {
  const art = renderScriptBanner(script) || renderScriptTitleArt(script);
  return hasScriptArt(script, "title")
    ? `<picture><source media="${PHONE}" srcset="${escapeHtml(getScriptArtUrl(script.id, "title-outline"))}" />${art}</picture>`
    : art;
}

/**
 * 目录和首页里一个板子一张的图，框都是 13:5（.script-card-image）：横幅铺满，没有横幅的放剧名图，两种都没有的放配图或首字。
 * 13:5 在横幅的两种比例之间：长条裁掉一点两头，16:9 的裁掉上下，画着的剧名都还完整。打不开时换成首字，格子不会空着。
 */
export function renderScriptCardImage(script) {
  const className = "script-card-image";
  const kind = hasScriptArt(script, "banner") ? "banner-small" : hasScriptArt(script, "title") ? "title" : "";
  if (!kind) {
    return renderScriptImage(script, { className, lazy: true, small: true });
  }
  return `<img class="${className}${kind === "title" ? " script-image-logo" : ""}" src="${escapeHtml(getScriptArtUrl(script.id, kind))}" alt=""
    data-initial="${escapeHtml(getInitial(script.name))}" loading="lazy" decoding="async" />`;
}

/** 竖版封面，都是 800×1080。打不开时和配图一样换成首字。没有的返回 ""。 */
export function renderScriptCover(script, { className = "", lazy = false } = {}) {
  return hasScriptArt(script, "cover")
    ? `<img class="${escapeHtml(className)}" src="${escapeHtml(getScriptArtUrl(script.id, "cover"))}" width="800" height="1080" alt="${escapeHtml(script.name)}封面"
    data-initial="${escapeHtml(getInitial(script.name))}"${lazy ? ' loading="lazy"' : ""} decoding="async" />`
    : "";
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

/**
 * 列表里名字前面的小图标，大小在样式里（.role-icon）。没有图标的、旧缓存里没有 hasIcon 的，画同样大小的圆，写名字的首字；
 * 打不开的由 replaceImage 换成一样的。圆的颜色是角色类型的，外面要有 data-type。
 * 一页里几处用的是同一个地址，只下载一次。不写 decoding="async"：搜索时每打一个字都重画，那样图标会闪一下。
 */
export function renderRoleIcon(role) {
  const initial = escapeHtml(getInitial(role.name));
  return role.hasIcon
    ? `<img class="role-icon" src="/assets/roles/small/${escapeHtml(encodeURIComponent(role.id))}.webp" alt="" data-initial="${initial}" loading="lazy" />`
    : `<span class="${placeholderClass("role-icon")}" aria-hidden="true">${initial}</span>`;
}

function replaceImage(image) {
  const placeholder = document.createElement("span");
  placeholder.className = placeholderClass(image.className);
  placeholder.setAttribute("aria-hidden", "true");
  placeholder.textContent = image.dataset.initial;
  image.replaceWith(placeholder);
}

// A banner or a title that does not come: the page goes back to how it is without one, with the name as its title.
function removeArt(image) {
  image.closest(".has-art")?.classList.remove("has-art", "has-strip", "has-title");
  image.remove();
}

/** Call once. An image's error event does not bubble, so it is caught on the way down. */
export function watchScriptImages() {
  document.addEventListener("error", (event) => {
    if (event.target?.matches?.("img[data-initial]")) replaceImage(event.target);
    else if (event.target?.matches?.("img[data-script-art]")) removeArt(event.target);
  }, true);
  // Turned or resized across that width, a <picture> takes its other file, and says nothing when that does not come.
  // Given its address again, it does.
  globalThis.matchMedia?.(PHONE).addEventListener?.("change", () => {
    document.querySelectorAll("img[data-script-art]").forEach((image) => {
      image.src = image.src;
    });
  });
  // A detail page comes complete from the server: its picture may have failed before this script ran. A lazy one that
  // was not asked for yet can look the same, so neither is replaced here. Given its address again, the first fails once
  // more, now seen by the listener, and the second goes on waiting.
  document.querySelectorAll("img[data-initial], img[data-script-art]").forEach((image) => {
    if (image.complete && !image.naturalWidth) image.src = image.src;
  });
}
