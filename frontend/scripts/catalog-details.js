import { renderFavoriteButton } from "./catalog-favorites.js";
import { abilityBlock, cleanText, getJinxesForRole, getJinxesForScript, getJinxRequiredRoleIds, getJinxRoleLabel, getMeaningfulText, getRoleById, getRoleOverview, getRoleTypeLabel, getScriptById, getScriptRoleIds, getScriptsForRole, getShownRoleType, getTermById, lineBreakTagPattern, renderKeywordLinks, renderLinkRows, sortScriptRoles } from "./catalog-helpers.js";
import { isPublishedScript, isRoleInPublishedScript } from "./catalog-indexes.js";
import { renderBackLink, renderRoleNameGroup } from "./catalog-layout.js";
import { isRoleNamed } from "./deduction/role-names.js";
import { icon } from "./icons.js";
import { setPageMeta } from "./page-head.js";
import { NOT_FOUND_META, createItemMeta, getLoadErrorMeta } from "./page-meta.js";
import { detailPath, matchRoute } from "./page-routes.js";
import { getEnglishDisplayName, getNightActions, getNightReminder } from "./role-texts.js";
import { getScriptArtUrl, hasScriptArt, isStripBanner, renderRoleIcon, renderRoleToken, renderScriptCover, renderScriptHeadArt, renderScriptImage } from "./script-image.js";
import { app, roleTypeOrder, state, typeLabels } from "./state.js";
import { escapeHtml } from "./utils.js";

const scriptRoleGroupTypes = ["townsfolk", "outsider", "minion", "demon", "traveller", "fabled", "token"];
// The list of a role's scripts and the jinxes of a script show this many; the rest sit behind a 展开.
const ROLE_SCRIPT_LIMIT = 8;
const SCRIPT_JINX_LIMIT = 12;
// A title longer than this is set smaller: on a phone it would take half the screen.
const LONG_TITLE_LENGTH = 8;
// What a script without a picture of its own has as its image.
const STOCK_IMAGE = "/assets/clock-tower-night.jpg";
// Tags that sort scripts by where they come from. Nearly all have the same one: it tells a reader nothing.
const SOURCE_TAGS = new Set(["官方剧本", "官方推荐", "自定义剧本", "民间剧本"]);

// The four parts of a script's page. On a phone the reader picks one, on a wide screen all of them show at once
// (catalog-detail.css). The tabs are radio buttons: they work without scripts, keep no history of their own, and the
// text of all four is on the page.
const scriptTabs = [
  { name: "roles", label: "角色" },
  { name: "first", label: "首夜" },
  { name: "other", label: "其他夜晚" },
  { name: "intro", label: "介绍" },
];

// One entry per paragraph of a text that uses "<br>" for its line breaks.
function splitParagraphs(value) {
  if (typeof value !== "string") {
    return asTextList(value);
  }

  return value.split(lineBreakTagPattern).map(cleanText).filter(Boolean);
}

function asTextList(value) {
  if (Array.isArray(value)) {
    return value.map(cleanText).filter(Boolean);
  }

  const text = cleanText(value);
  return text ? [text] : [];
}

function getScriptRoles(script, catalog) {
  const roleIds = new Set(getScriptRoleIds(script));
  return sortScriptRoles(script, catalog.roles.filter((role) => roleIds.has(role.id)));
}

function getTypeCountText(roles) {
  return roleTypeOrder
    .map((type) => {
      const count = roles.filter((role) => getShownRoleType(role) === type).length;
      return count ? `${count} ${typeLabels[type] || type}` : "";
    })
    .filter(Boolean)
    .join(" / ");
}

// For <head> only: a script without an introduction still needs a description for search engines and link previews.
// On the page it would repeat the role sheet right below.
function describeScriptRoles(script, roles) {
  const typeCountText = getTypeCountText(roles);
  const roleNames = roles.slice(0, 4).map((role) => role.name).join("、");
  return `《${script.name}》收录 ${roles.length} 个角色${typeCountText ? `：${typeCountText}` : ""}。${roleNames ? `有${roleNames}等。` : ""}`;
}

// script.additional: a list of { title: text }, or plain texts. Imported scripts repeat their introduction there.
function renderAdditionalBlocks(script, intro) {
  const shown = (text) => getMeaningfulText(script, text) && cleanText(text) !== intro;
  return [script.additional]
    .flat()
    .flatMap((entry) => (entry && typeof entry === "object" ? Object.entries(entry) : [["额外规则", entry]]))
    .filter(([, text]) => shown(text))
    .map(([title, text]) => renderTextBlock(title, splitParagraphs(text), "h3"))
    .join("");
}

// A heading with one paragraph or a list; nothing at all when there is no text.
function renderTextBlock(title, content, heading = "h2") {
  const items = asTextList(content);
  if (!items.length) {
    return "";
  }

  return `
    <section class="detail-block">
      <${heading}>${escapeHtml(title)}</${heading}>
      ${
        items.length === 1
          ? `<p>${escapeHtml(items[0])}</p>`
          : `<ul class="detail-list">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
      }
    </section>
  `;
}

function renderTitle(name, content = escapeHtml(name)) {
  return `<h1${Array.from(name).length > LONG_TITLE_LENGTH ? ' class="is-long"' : ""}>${content}</h1>`;
}

// What the title pictures leave out of a name: v2, Ver.1.0 and whatever comes after it; 2.3; what follows a colon.
const UNDRAWN_ENDS = [/^(.*[^a-z\s]\s*)(v(?:er\.?)?\s*\d.*)$/iu, /^(.*[^a-z\d.\s]\s*)(\d+(?:\.\d+)+\D*)$/iu, /^(.+?[：:])(.+)$/u];

// On a phone the picture stands for the name: .title-drawn is hidden there, but still read out, and the rest is written below.
function renderDrawnTitle(name) {
  const [, drawn, rest] = UNDRAWN_ENDS.map((end) => name.match(end)).find(Boolean) || ["", name, ""];
  return renderTitle(name, `<span class="title-drawn">${escapeHtml(drawn)}</span>${escapeHtml(rest)}`);
}

function getNightOrderRoles(orderIds, catalog) {
  return (Array.isArray(orderIds) ? orderIds : []).map((id) => getRoleById(id, catalog)).filter(Boolean);
}

// Who wakes when, with what the storyteller does then. The reminders come with the details: without them, and for a
// role that has none (role-texts.js), the row is the name alone.
function renderNightPanel({ night, title, emptyText }, script, catalog) {
  const roles = getNightOrderRoles(script.nightOrder?.[night], catalog);
  return `
      <section class="script-panel script-panel--${night}">
        <h2>${title}</h2>
        ${script.nightOrderEstimated ? '<p class="script-note">夜序为推算结果，请在开局前核对原剧本。</p>' : ""}
        ${
          roles.length
            ? `<ol class="night-rows">${roles.map((role, index) => renderNightRow(role, index + 1, night)).join("")}
        </ol>`
            : `<p class="script-note">${emptyText}</p>`
        }
      </section>`;
}

// The colour of the name is the role's type; screen readers get it as a word.
function renderNightRow(role, position, night) {
  const paragraphs = getNightReminder(role, night);
  return `
          <li data-type="${escapeHtml(getShownRoleType(role))}">
            <span class="night-position">${position}</span>
            <a href="${escapeHtml(detailPath("roles", role.id))}" data-link>${renderRoleIcon(role)}${escapeHtml(role.name)}</a>
            <span class="visually-hidden">${escapeHtml(getRoleTypeLabel(role))}</span>
            ${paragraphs.length ? `<div>${paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join("")}</div>` : ""}
          </li>`;
}

// Under the name that was clicked: what the role does, and the way to its page.
function renderRoleBox(role) {
  return `<p>${escapeHtml(cleanText(role.ability || role.summary) || "暂无能力摘要。")}</p><a href="${escapeHtml(detailPath("roles", role.id))}" data-link>查看角色详情</a>`;
}

function renderScriptRoleGroups(roles) {
  if (!roles.length) {
    return '<p class="script-note">0 个已录入角色</p>';
  }

  return scriptRoleGroupTypes
    .map((type) => ({ type, roles: roles.filter((role) => getShownRoleType(role) === type) }))
    .filter((group) => group.roles.length)
    .map(({ type, roles }) => renderRoleNameGroup({ type, roles, name: "script", heading: "h3", renderBox: renderRoleBox }))
    .join("");
}

// The first ones, and the others folded away with "其余 N …" as the line that opens them.
function renderFolded(items, limit, unit, render) {
  const rest = items.slice(limit);
  return `${render(items.slice(0, limit))}${
    rest.length ? `<details class="fold-more"><summary>其余 ${rest.length} ${unit}</summary>${render(rest)}</details>` : ""
  }`;
}

function renderJinxRows(rows) {
  return `<ul class="jinx-rows">${rows.join("")}</ul>`;
}

// Headed by the roles it is about, and by its own name too where that says something else ("偏轨启示：占星师").
function renderScriptJinx(jinx, catalog) {
  const roleLabel = getJinxRoleLabel(jinx) || jinx.name || "相克规则";
  const withoutSpaces = (text) => String(text || "").replace(/\s/g, "");
  const ownName = withoutSpaces(jinx.name) === withoutSpaces(roleLabel) ? "" : jinx.name;
  const unresolved = (jinx.unresolvedRoleNames || []).filter(Boolean);
  // roleNames go with roleIds one by one; what follows them in the label are tags and names of roles not in the library.
  const names = (jinx.roleNames || []).filter(Boolean);
  const title = names.map((name, index) => {
    const role = getRoleById(jinx.roleIds?.[index], catalog);
    return role ? `<span data-type="${escapeHtml(getShownRoleType(role))}">${renderRoleIcon(role)}${escapeHtml(name)}</span>` : escapeHtml(name);
  }).join(" & ") + escapeHtml(roleLabel.slice(names.join(" & ").length));
  return `
          <li>
            <strong>${title}</strong>${ownName ? ` <small>${escapeHtml(ownName)}</small>` : ""}
            <p>${escapeHtml(jinx.rule || "暂无规则文本。")}</p>
            ${unresolved.length ? `<p class="script-note">未解析：${escapeHtml(unresolved.join("、"))}</p>` : ""}
          </li>`;
}

function renderScriptJinxes(jinxes, catalog) {
  if (!jinxes.length) {
    return "";
  }

  return `
        <section class="script-jinxes">
          <h3>${jinxes.length} 条相克规则</h3>
          ${renderFolded(jinxes, SCRIPT_JINX_LIMIT, "条相克规则", (shown) => renderJinxRows(shown.map((jinx) => renderScriptJinx(jinx, catalog))))}
        </section>`;
}

// The sheet as it was printed. A plain link to the picture, which only then is downloaded; with scripts it opens on top of
// the page (sheet-viewer.js). It may be of another version of the script than the page: said here too, for when the
// picture opens by itself.
function renderSheetLink(script) {
  return hasScriptArt(script, "sheet")
    ? `<a class="sheet-link" href="${escapeHtml(getScriptArtUrl(script.id, "sheet"))}" data-script-sheet="${escapeHtml(script.name)}">看原版角色表<span>版本可能不同</span>${icon("next")}</a>`
    : "";
}

const detailsMissingTexts = {
  loading: { title: "详细资料还在获取", text: "网络较慢，先显示本机已有的内容，取到后会自动补全。" },
  failed: { title: "详细资料暂时没取到", text: "先显示本机已有的内容。联网后刷新，就能看到完整资料。" },
};

// In place of the texts that come with the details: "暂无资料" there would say that nobody has written them.
function renderDetailsMissing(detailsMissing) {
  const { title, text } = detailsMissingTexts[detailsMissing];
  return `
    <section class="detail-block" role="status">
      <h2>${title}</h2>
      <p>${text}</p>
    </section>
  `;
}

// The detail pages, as { html, meta }: what goes into #app and what the page says about itself in <head>
// (page-meta.js), or null when there is no such item. The server sends exactly these pages (backend/pages.js), so
// building one must not touch the DOM or `state`.
//
// `catalog` is where the item and the names it links to are looked up (getDetailCatalog). detailsMissing: it only has
// what /api/catalog says about the item; the rest is still "loading" or has "failed" to load (drawDetailRoute in
// router.js).
function buildScriptPage(id, catalog, detailsMissing) {
  const script = getScriptById(id, catalog);
  if (!script) {
    return null;
  }

  const roles = getScriptRoles(script, catalog);
  const intro = getMeaningfulText(script, script.detail?.overview, script.text, script.description);
  // Most scripts have no English name: their `en` is the Chinese one again, or the one they had before, kept for searches.
  const englishName = /[a-z]/i.test(script.en || "") ? getMeaningfulText(script, script.en) : "";
  // Not every script has one, and catalog data from an old cache may not either: then nothing is said about it.
  const author = getMeaningfulText(script, script.author);
  const tags = [script.mood, ...(script.tags || [])].map(cleanText).filter((tag) => tag && !SOURCE_TAGS.has(tag));
  // Only what the script's own YAML says. Most scripts have none of it.
  const blocks = [
    renderTextBlock("核心体验", script.detail?.playStyle, "h3"),
    renderAdditionalBlocks(script, intro),
    renderTextBlock("适合玩家", script.detail?.bestFor, "h3"),
    renderTextBlock("说书人提示", script.detail?.storytellerNotes, "h3"),
    renderTextBlock("常见坑", script.detail?.commonPitfalls, "h3"),
  ].join("");
  const cover = renderScriptCover(script, { className: "detail-image script-cover", lazy: true });
  // On a wide screen the line stands in the head: with no more than that, 介绍 would be a heading over the stock picture.
  const image = cleanText(script.image);
  const hasPicture = cover || (image && image !== STOCK_IMAGE);
  const introClass = `script-panel script-panel--intro${tags.length || blocks || hasPicture ? "" : " is-empty"}`;
  const meta = createItemMeta({
    name: script.name,
    description: intro || describeScriptRoles(script, roles),
    path: detailPath("scripts", script.id),
    noindex: !isPublishedScript(script),
    image: hasScriptArt(script, "banner") ? getScriptArtUrl(script.id, "banner") : "",
  });
  // The name is painted on all of them, so the title next to them is a small one. It stays: some pictures leave part of the name out.
  const art = renderScriptHeadArt(script);
  const hasTitle = hasScriptArt(script, "title");
  const headClass = ["detail-head", art && "has-art", art && isStripBanner(script) && "has-strip", hasTitle && "has-title"].filter(Boolean).join(" ");
  // Both are on the page twice, of which catalog-detail.css shows one: below the name and beside it on a wide screen;
  // in 介绍 and at the bottom of the screen on a phone.
  const line = `<p class="detail-line"><span>${roles.length} 个角色</span> ${author ? `<span class="script-author">作者：${escapeHtml(author)}</span> ` : ""}${englishName ? `<span lang="en">${escapeHtml(englishName)}</span> ` : ""}${intro ? `<span class="script-lead">${escapeHtml(intro)}</span>` : ""}</p>`;
  const createLink = `<a class="primary-link script-create" href="/notes?create=1&amp;script=${escapeHtml(encodeURIComponent(script.id))}" data-link>用这个板子开一局</a>`;
  const html = `
    <article class="detail script-page">
      ${scriptTabs.map(({ name }, index) => `<input class="page-tab page-tab--${name}" type="radio" name="script-tab" id="script-tab-${name}" data-page-tab${index ? "" : " checked"} />`).join("")}
      <header class="${headClass}">
        ${renderBackLink("/scripts", "板子目录")}
        ${hasTitle ? renderDrawnTitle(script.name) : renderTitle(script.name)}
        ${line}
        ${renderFavoriteButton("script", script)}
        ${createLink}${art}
      </header>
      <div class="page-tabs">${scriptTabs.map(({ name, label }) => `<label for="script-tab-${name}">${label}</label>`).join("")}</div>
      ${detailsMissing ? renderDetailsMissing(detailsMissing) : ""}
      <div class="script-panels">
      <section class="script-panel script-panel--roles">
        <h2>角色</h2>${renderSheetLink(script)}
        ${renderScriptRoleGroups(roles)}
        ${renderScriptJinxes(getJinxesForScript(script, catalog), catalog)}
      </section>
      ${renderNightPanel({ night: "first", title: "首夜", emptyText: "无固定首夜行动。" }, script, catalog)}
      ${renderNightPanel({ night: "other", title: "其他夜晚", emptyText: "无固定其他夜晚行动。" }, script, catalog)}
      <section class="${introClass}">
        <h2>介绍</h2>
        ${cover || renderScriptImage({ name: script.name, image }, { className: "detail-image", lazy: true })}
        <div class="script-intro">
          ${line}
          ${tags.length ? `<ul class="detail-tags">${tags.map((tag) => `<li>${escapeHtml(tag)}</li>`).join("")}</ul>` : ""}
          ${blocks}
        </div>
      </section>
      </div>
      <div class="page-bar">${createLink}</div>
    </article>
  `;
  return { html, meta };
}

// Published scripts first, the first few as links and the rest folded away: a base-set role is in hundreds.
function renderRoleScripts(scripts) {
  if (!scripts.length) {
    return `
        <section class="detail-links">
          <h2 class="detail-links-title">未归属板子</h2>
        </section>`;
  }

  const ordered = [...scripts.filter(isPublishedScript), ...scripts.filter((script) => !isPublishedScript(script))];
  return `
        <section class="detail-links">
          <h2 class="detail-links-title">在 ${scripts.length} 个板子里</h2>
          ${renderFolded(ordered, ROLE_SCRIPT_LIMIT, "个板子", (shown) => renderLinkRows(shown, "scripts"))}
        </section>`;
}

/**
 * The role that has taken the place of this one: in a published script, and once had this name, while no script at all
 * has this one any more (r050 热气球, now r140 气球驾驶员). The page stays for the games that were recorded with it.
 */
function getSuccessor(role, catalog) {
  if (getScriptsForRole(role, catalog).length) return null;
  const hadName = ({ formerNames }) => isRoleNamed({ formerNames }, role.name); // not who is called so now: that may be somebody else
  return catalog.roles.find((other) => other.id !== role.id && hadName(other) && isRoleInPublishedScript(other, catalog)) || null;
}

// The other terms or roles that a page points to; nothing when there are none.
function renderRelated(title, items, type) {
  return items.length
    ? `
        <section class="detail-links">
          <h2 class="detail-links-title">${title}</h2>
          ${renderLinkRows(items, type)}
        </section>`
    : "";
}

function renderNightActions(role) {
  const actions = getNightActions(role);
  if (!actions.length) {
    return "";
  }

  return `
    <section class="detail-block role-night-actions">
      <h2>夜晚行动</h2>
      ${actions
        .map(
          ({ label, paragraphs }) => `
            <div class="role-night-action">
              <h3>${escapeHtml(label)}</h3>
              ${paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join("")}
            </div>
          `,
        )
        .join("")}
    </section>
  `;
}

function getJinxPartners(jinx, role, catalog) {
  return getJinxRequiredRoleIds(jinx)
    .filter((roleId) => roleId !== role.id)
    .map((roleId) => getRoleById(roleId, catalog))
    .filter(Boolean);
}

// Headed by the other roles, as links; by its own name when it is about this role alone.
function renderRoleJinx({ jinx, partners }) {
  const others = (jinx.unresolvedRoleNames || []).filter(Boolean);
  return `
          <li>
            ${
              partners.length
                ? partners
                    .map((partner) => `<a href="${escapeHtml(detailPath("roles", partner.id))}" data-link data-type="${escapeHtml(getShownRoleType(partner))}">${renderRoleIcon(partner)}${escapeHtml(partner.name)}</a>`)
                    .join("")
                : `<strong>${escapeHtml(jinx.name || "相克规则")}</strong>`
            }${others.length ? ` <small>另有：${escapeHtml(others.join("、"))}</small>` : ""}
            <p>${escapeHtml(cleanText(jinx.rule) || "暂无规则文本。")}</p>
          </li>`;
}

// Jinxes with a role that only drafts have are folded away, as those roles are in the role index.
function renderRoleJinxes(role, catalog) {
  const entries = getJinxesForRole(role, catalog).map((jinx) => ({ jinx, partners: getJinxPartners(jinx, role, catalog) }));
  if (!entries.length) {
    return "";
  }

  const isListed = ({ partners }) => partners.every((partner) => isRoleInPublishedScript(partner, catalog));
  const listed = entries.filter(isListed);
  const drafts = entries.filter((entry) => !isListed(entry));
  const renderRows = (group) => renderJinxRows(group.map(renderRoleJinx));
  return `
    <section class="detail-block role-jinxes">
      <h2>相克规则</h2>
      ${listed.length ? renderRows(listed) : ""}
      ${
        drafts.length
          ? `<details class="fold-more">
              <summary>${listed.length ? "另有 " : ""}${drafts.length} 条与草稿板子里的角色相克</summary>
              ${renderRows(drafts)}
            </details>`
          : ""
      }
    </section>
  `;
}

function buildRolePage(id, catalog, detailsMissing) {
  const role = getRoleById(id, catalog);
  if (!role) {
    return null;
  }

  const detail = role.detail || {};
  const keywords = cleanText(role.keywords);
  const relatedRoles = (detail.relatedRoleIds || [])
    .map((roleId) => getRoleById(roleId, catalog))
    .filter(Boolean);

  const ability = cleanText(role.ability || role.summary);
  const meta = createItemMeta({
    name: role.name,
    description: `${getRoleOverview(role, catalog)}${ability ? `能力：${ability}` : ""}`,
    path: detailPath("roles", role.id),
    noindex: !isRoleInPublishedScript(role, catalog),
  });
  const englishName = getEnglishDisplayName(role);
  // The made-up overview ("…是《…》中的镇民。") only repeats the type and the list of scripts.
  const overview = cleanText(detail.overview);
  const ownOverview = overview === getRoleOverview(role, catalog) ? "" : overview;
  // What only the role's own YAML has (backend/data/catalog.js), and what is empty, is left out.
  const html = `
    <article class="detail role-page" data-type="${escapeHtml(getShownRoleType(role))}">
      <header class="detail-head">
        ${renderBackLink("/roles", "角色目录")}
        <div class="detail-title">
          ${renderRoleToken(role)}
          <div>
            ${renderTitle(role.name)}
            <p class="detail-line"><b>${escapeHtml(getRoleTypeLabel(role))}</b>${englishName ? ` <span class="role-english-name" lang="en">${escapeHtml(englishName)}</span>` : ""}</p>
          </div>
        </div>
        ${renderFavoriteButton("role", role)}
      </header>
      <div class="detail-main">
        ${abilityBlock(role, catalog.terms)}
        ${ownOverview ? `<p class="lead">${escapeHtml(ownOverview)}</p>` : ""}
        ${detailsMissing ? renderDetailsMissing(detailsMissing) : renderNightActions(role)}
        ${renderRoleJinxes(role, catalog)}
        ${renderTextBlock("玩家玩法提示", detail.playTips)}
        ${renderTextBlock("说书人注意", detail.storytellerTips)}
        ${renderTextBlock("常见误区", detail.commonMistakes)}
      </div>
      <aside class="detail-side">
        ${renderRelated("已换成", [getSuccessor(role, catalog)].filter(Boolean), "roles")}
        ${renderRoleScripts(getScriptsForRole(role, catalog))}
        ${
          keywords
            ? `
        <section class="detail-links">
          <h2 class="detail-links-title">关键词</h2>
          ${renderKeywordLinks(keywords, catalog.terms)}
        </section>`
            : ""
        }
        ${renderRelated("关联角色", relatedRoles, "roles")}
      </aside>
    </article>
  `;
  return { html, meta };
}

function buildTermPage(id, catalog, detailsMissing) {
  const term = getTermById(id, catalog);
  if (!term) {
    return null;
  }

  const detail = term.detail || {};
  const relatedTerms = (term.relatedTermIds || []).map((termId) => getTermById(termId, catalog)).filter(Boolean);
  const relatedRoles = (term.relatedRoleIds || []).map((roleId) => getRoleById(roleId, catalog)).filter(Boolean);
  const englishName = cleanText(term.englishName);
  const aliases = (term.aliases || []).map(cleanText).filter(Boolean).join("、");
  const overview = cleanText(detail.overview) || cleanText(term.summary);
  const related = renderRelated("关联术语", relatedTerms, "terms") + renderRelated("关联角色", relatedRoles, "roles");

  const meta = createItemMeta({
    name: term.name,
    description: cleanText(term.summary) || cleanText(detail.overview),
    path: detailPath("terms", term.id),
  });
  // 没有内容的小节整节不出现（和角色页一样），不留一个标题加「暂无资料。」。
  const html = `
    <article class="detail term-page">
      <header class="detail-head">
        ${renderBackLink("/terms", "术语目录")}
        <div class="detail-title">
          <div>
            ${renderTitle(term.name)}
            <p class="detail-line"><b>${escapeHtml(term.category)}</b>${englishName ? ` <span lang="en">${escapeHtml(englishName)}</span>` : ""}${aliases ? ` <span>${escapeHtml(aliases)}</span>` : ""}</p>
          </div>
        </div>
      </header>
      <div class="detail-main">
        ${overview ? `<p class="term-overview">${escapeHtml(overview)}</p>` : ""}
        ${
          detailsMissing
            ? renderDetailsMissing(detailsMissing)
            : `${renderTextBlock("规则", detail.howItWorks)}
        ${renderTextBlock("例子", detail.examples)}
        ${renderTextBlock("常见误区", detail.commonMistakes)}`
        }
      </div>
      ${related ? `<aside class="detail-side">${related}</aside>` : ""}
    </article>
  `;
  return { html, meta };
}

const detailPages = {
  scripts: { build: buildScriptPage, isListed: isPublishedScript, missing: "剧本不存在。" },
  roles: { build: buildRolePage, isListed: isRoleInPublishedScript, missing: "角色不存在。" },
  terms: { build: buildTermPage, isListed: () => true, missing: "术语不存在。" },
};

/** The addresses of the pages without noindex: the drafts and what only they use stay out of search engines. */
export function getListedPaths(kind, catalog) {
  const { isListed } = detailPages[kind];
  return catalog[kind].filter((item) => isListed(item, catalog)).map((item) => detailPath(kind, item.id));
}

/** The page of one script, role or term as { html, meta, found }; the not-found page when there is no such item. */
export function buildDetailPage(kind, id, catalog, { detailsMissing = "" } = {}) {
  const { build, missing } = detailPages[kind];
  const page = build(id, catalog, detailsMissing);
  return page ? { ...page, found: true } : { ...buildNotFoundPage(missing), found: false };
}

function showPage({ html, meta }) {
  setPageMeta(meta);
  app.innerHTML = html;
}

export function renderDetail(kind, id, catalog = state, options = {}) {
  showPage(buildDetailPage(kind, id, catalog, options));
}

// 四点零四分。六十个和十二个刻度各是一圈虚线（base.css）。
const CLOCK_AT_404 = `<svg class="not-found-clock" viewBox="-140 -140 280 280" aria-hidden="true"><circle class="not-found-minutes" r="132.5"/><circle class="not-found-hours" r="128"/><path stroke-width="7" d="M0 0 52.6 32.9"/><path stroke-width="5" d="M0 0 40.7-91.4"/><circle class="not-found-axis" r="8"/></svg>`;

export function buildNotFoundPage(message = "页面不存在。") {
  const html = `
    <section class="not-found">
      ${CLOCK_AT_404}
      <p class="eyebrow">404</p>
      <h1>${escapeHtml(message)}</h1>
      <p class="lead">请返回目录重新选择。</p>
      <div class="not-found-links">
        <a class="primary-link" href="/" data-link>回到首页</a>
        <a class="secondary-link" href="/roles" data-link>角色</a>
        <a class="secondary-link" href="/scripts" data-link>板子</a>
        <a class="secondary-link" href="/terms" data-link>术语</a>
      </div>
    </section>
  `;
  return { html, meta: NOT_FOUND_META };
}

export function renderNotFound() {
  showPage(buildNotFoundPage());
}

export function renderLoadError() {
  setPageMeta(getLoadErrorMeta(matchRoute(window.location.pathname)));
  app.innerHTML = `
    <section class="not-found">
      <p class="eyebrow">加载失败</p>
      <h1>加载失败。</h1>
      <p class="lead">刷新后再试。</p>
    </section>
  `;
}
