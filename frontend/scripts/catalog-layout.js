// 百科几种页面共用的几块：左边一条竖色带的分组、三列的名字、搜索框、返回和最上面一行。
// 只拼 HTML，不碰 DOM 和 state：详情页由服务端用同一份代码生成。
import { icon } from "./icons.js";
import { detailPath } from "./page-routes.js";
import { renderRoleIcon } from "./script-image.js";
import { typeLabels } from "./state.js";
import { escapeHtml } from "./utils.js";

// 色带上的字一个一行，四个字的「传奇角色」太长。
const bandLabels = { ...typeLabels, fabled: "传奇" };

// 一行放得下的名字：这样的一组只有一行高，色带上放不下数量。
const NAMES_PER_ROW = 3;

/**
 * 一组：左边的色带写着名字和数量，右边是内容。type：角色类型，决定颜色和名字；术语的分类没有类型，用 label。
 * name：同一页里几组共用的前缀，标题的 id 从它来。heading：几级标题。
 */
export function renderBandGroup({ type = "", label = bandLabels[type] || type, count = 0, name, body, short = false, heading = "h2" }) {
  const id = `${name}-${type || label}`;
  return `
    <section class="band-group${short ? " band-group--short" : ""}"${type ? ` data-type="${escapeHtml(type)}"` : ""} aria-labelledby="${escapeHtml(id)}">
      <${heading} class="band-title" id="${escapeHtml(id)}"><span class="band-text"><span class="band-label">${escapeHtml(label)}</span>${count ? ` <span class="band-count">${count}</span>` : ""}</span></${heading}>
      <div class="band-body">${body}</div>
    </section>
  `;
}

/**
 * 几个角色的图标和名字排成三列，点一下在下面展开 renderBox(role)（redraw-in-place.js 的 toggleRoleBox）。
 * 名字是角色页的链接：新标签页打开、没有脚本时照样能用。
 */
export function renderRoleNames(roles, renderBox, { renderName = renderRoleNameLink } = {}) {
  return `
    <ul class="role-names">
      ${roles
        .map((role) => {
          const boxId = escapeHtml(`role-box-${role.id}`);
          const attributes = `data-role-name="${escapeHtml(role.id)}" aria-expanded="false" aria-controls="${boxId}"`;
          return `<li>${renderName(role, attributes)}</li>
      <li class="role-box" id="${boxId}" hidden>${renderBox(role)}</li>`;
        })
        .join("\n      ")}
    </ul>
  `;
}

const renderRoleNameLink = (role, attributes) =>
  `<a href="${escapeHtml(detailPath("roles", role.id))}" ${attributes}>${renderRoleIcon(role)}${escapeHtml(role.name)}</a>`;

/** 一类角色的名字：renderBandGroup 加 renderRoleNames。 */
export function renderRoleNameGroup({ type, roles, name, heading, renderBox, renderName }) {
  return renderBandGroup({
    type,
    count: roles.length,
    name,
    heading,
    short: roles.length <= NAMES_PER_ROW,
    body: renderRoleNames(roles, renderBox, { renderName }),
  });
}

/** 目录和自制剧本里的搜索框，和站内搜索的框（search.css）一个样子。 */
export function renderSearchField({ id, label, value = "", placeholder }) {
  return `<label class="site-search-field">${icon("search")}<span class="visually-hidden">${label}</span><input id="${id}" type="search" value="${escapeHtml(value)}" placeholder="${placeholder}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" /></label>`;
}

/**
 * 详情页左上角的返回。宽屏上写着目录的名字，去的就是目录；手机上只有箭头，回到站内的上一页，没有上一页才去目录
 * （router.js 的 goBack）。
 */
export function renderBackLink(href, directory) {
  return `<a class="back-link" href="${href}" data-link data-back>${icon("back")}<span class="visually-hidden">返回</span><span class="back-link-label">${directory}</span></a>`;
}
