// 板子页的「看原版角色表」：角色表铺满整屏，点一下放大，再点一下缩回。没有脚本时那个链接直接打开图片。
//
// 打开它是同一页的另一个地址（/scripts/s001#sheet），返回键就能关掉。这里只看地址画出来或收起来（syncSheetViewer，由 router.js
// 在地址变了、页面画好以后调用）；关闭按钮和 Esc 也只是把地址退回去。图片点开才下载，下载完就是一张普通的图，能长按保存。
// 图可能是别的版本，角色和本站的资料不一样，所以标题下面写着以板子页为准。
import { markNewScreen } from "./double-tap.js";
import { icon } from "./icons.js";
import { escapeHtml } from "./utils.js";

const SHEET_HASH = "#sheet";
const LINK = "a[data-script-sheet]";

let viewer = null; // 打开着的 <dialog>
let leaving = false; // 已经在退回去了：连点两下关闭只退一步

/** 地址里写着要看角色表，或者它还开着：这时地址变了，是同一页里的一步。 */
export const isSheetStep = () => Boolean(viewer) || window.location.hash === SHEET_HASH;

/** 打开角色表的地址；点的不是这个链接时返回 ""。 */
export function getSheetAddress(target) {
  return target.closest(LINK) ? `${window.location.pathname}${window.location.search}${SHEET_HASH}` : "";
}

function render({ name, address }) {
  return `
    <header class="sheet-viewer-head">
      <button type="button" data-sheet-close aria-label="关闭">${icon("back")}</button>
      <p><strong>原版角色表</strong><span>版本可能不同，角色以板子页为准</span><span>点图片放大<span class="sheet-viewer-touch">，长按可以保存</span></span></p>
      <button type="button" data-sheet-zoom aria-pressed="false" disabled>放大</button>
    </header>
    <div class="sheet-viewer-body" tabindex="0" role="group" aria-label="《${escapeHtml(name)}》原版角色表">
      <p class="sheet-viewer-note" role="status">正在加载角色表…</p>
      <img src="${escapeHtml(address)}" width="1200" height="1620" alt="《${escapeHtml(name)}》原版角色表" />
    </div>`;
}

/** 放大或缩回，点着的那一处（没有就是正中间）留在原来的位置。 */
function toggleZoom(dialog, point) {
  const body = dialog.querySelector(".sheet-viewer-body");
  const image = dialog.querySelector("img");
  const button = dialog.querySelector("[data-sheet-zoom]");
  const frame = body.getBoundingClientRect();
  const { x, y } = point || { x: frame.left + frame.width / 2, y: frame.top + frame.height / 2 };
  const before = image.getBoundingClientRect();
  const across = (x - before.left) / before.width;
  const down = (y - before.top) / before.height;

  const isZoomed = dialog.classList.toggle("is-zoomed");
  button.setAttribute("aria-pressed", String(isZoomed));
  const after = image.getBoundingClientRect();
  body.scrollLeft += after.left + across * after.width - x;
  body.scrollTop += after.top + down * after.height - y;
  markNewScreen(); // 习惯连点两下放大的人，第二下不会又缩回去
}

function leave() {
  if (leaving) return;
  leaving = true;
  // 从页面上点开的，退回去就是那一页；直接打开这个地址的没有上一步，只把井号后面的去掉。
  if (window.history.state?.inside) {
    window.history.back();
    return;
  }
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  syncSheetViewer();
}

function open(sheet) {
  const dialog = document.createElement("dialog");
  dialog.className = "sheet-viewer on-cover";
  dialog.setAttribute("aria-label", "原版角色表");
  dialog.innerHTML = render(sheet);

  const image = dialog.querySelector("img");
  const note = dialog.querySelector(".sheet-viewer-note");
  const zoom = dialog.querySelector("[data-sheet-zoom]");
  image.addEventListener("load", () => {
    note.hidden = true;
    zoom.disabled = false;
  });
  image.addEventListener("error", () => {
    image.hidden = true;
    note.hidden = false;
    note.innerHTML = '角色表没有加载出来，可能是网络断开了。<button type="button" data-sheet-retry>再试一次</button>';
  });

  dialog.addEventListener("click", (event) => {
    if (event.target.closest("[data-sheet-close]")) {
      leave();
    } else if (event.target.closest("[data-sheet-retry]")) {
      // 按钮这就没了：焦点放到要出现图片的地方，用键盘的人接着就能滚动，不用从头找起。
      dialog.querySelector(".sheet-viewer-body").focus({ preventScroll: true });
      note.textContent = "正在加载角色表…";
      image.hidden = false;
      image.src = sheet.address;
    } else if (event.target.closest("[data-sheet-zoom]")) {
      toggleZoom(dialog);
    } else if (event.target === image && !zoom.disabled) {
      toggleZoom(dialog, { x: event.clientX, y: event.clientY });
    }
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    leave();
  });
  // 有的浏览器用返回手势直接关掉对话框，不问 cancel：地址跟着退回去。
  dialog.addEventListener("close", () => {
    if (viewer === dialog) leave();
  });

  document.body.append(dialog);
  viewer = dialog;
  leaving = false;
  dialog.showModal();
  markNewScreen();
}

/** 去了别的页面：直接收起来，不动地址。 */
export function closeSheetViewer() {
  if (!viewer) return;
  const dialog = viewer;
  viewer = null;
  leaving = false;
  dialog.close();
  dialog.remove();
  markNewScreen();
}

/** 按现在的地址打开或收起。app 里要已经是这个板子的页面；没有角色表的板子不理会地址里写的。 */
export function syncSheetViewer(app = document) {
  if (window.location.hash !== SHEET_HASH) {
    closeSheetViewer();
    return;
  }
  const link = app.querySelector(LINK);
  if (link && !viewer) {
    open({ name: link.dataset.scriptSheet, address: link.getAttribute("href") });
  }
}
