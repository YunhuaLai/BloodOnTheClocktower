// 「我的」各屏共用的几块。样式在 profile.css。
import { icon } from "../icons.js";
import { PROFILE_SCREENS } from "./screens.js";

/** 一屏的标题栏：返回、标题，右边还可以放一个按钮。返回去哪里由 routes/profile.js 管。 */
export function renderScreenHead(screen, action = "") {
  return `
    <header class="me-head">
      <a class="me-back" href="/profile" data-link data-profile-back aria-label="返回">${icon("back")}</a>
      <h1 tabindex="-1">${PROFILE_SCREENS.get(screen)}</h1>
      ${action}
    </header>`;
}

/** 列表里的一行：左边是名字，右边是现状（写好的 HTML）和箭头。以后要更新现状的给一个 id。 */
export function renderRow({ label, href, note = "", id = "" }) {
  return `<li><a class="me-row" href="${href}" data-link>
    <span>${label}</span><span class="me-row-note"${id && ` data-note="${id}"`}>${note}</span>${icon("next")}
  </a></li>`;
}

/** 几个里选一个的按钮。options：[{ id, label }]；attribute 是按钮上写着 id 的那个 data-*。 */
export function renderTabs(name, options, selected, attribute) {
  return `<div class="me-tabs" role="group" aria-label="${name}">${options.map(({ id, label }) =>
    `<button type="button" ${attribute}="${id}" aria-pressed="${id === selected}">${label}</button>`).join("")}</div>`;
}

const drawn = new WeakMap();
const describe = (control) => JSON.stringify([control.tagName, control.id, control.name, { ...control.dataset }]);

/**
 * 内容变了才换，返回换没换。焦点在里面的话放回同一个控件上，那个控件没有了就放在这一块上：不然键盘和读屏软件又从
 * 页面开头开始，正在打的字也会断。
 */
export function setContent(element, html) {
  if (drawn.get(element) === html) return false;
  drawn.set(element, html);
  const active = element.contains(document.activeElement) ? describe(document.activeElement) : "";
  element.innerHTML = html;
  if (!active) return true;
  const same = [...element.querySelectorAll("a, button, input, select")].find((control) => describe(control) === active);
  if (!same) element.tabIndex = -1;
  (same || element).focus({ preventScroll: true });
  if (same?.matches("input")) {
    // 新的输入框光标在最前面，接着打的字会插到前头。邮箱框不能用 setSelectionRange，重新填一次光标就到末尾。
    const typed = same.value;
    same.value = "";
    same.value = typed;
  }
  return true;
}

let notice = "";

/** 编辑资料关掉以后，在露出来的那一屏上说结果。 */
export function leaveNotice(text) {
  notice = text;
}

/** 一屏刚画好时调用。等一下再写进去，读屏软件才会念。 */
export function showNotice(status) {
  const text = notice;
  notice = "";
  if (text) window.setTimeout(() => { status.textContent = text; }, 60);
}
