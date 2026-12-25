import { abilityBlock, compactListLinks, detailBlock, getJinxesForScript, getJinxRequiredRoleIds, getJinxRoleLabel, getJinxesForRole, getRoleById, getRoleOverview, getScriptById, getScriptRoleIds, getScriptsForRole, getTermById, renderKeywordLinks, sortScriptRoles } from "./catalog-helpers.js";
import { getRoleScriptSummary, isPublishedScript, isRoleInPublishedScript } from "./catalog-indexes.js";
import { setPageMeta } from "./page-head.js";
import { NOT_FOUND_META, createItemMeta, getLoadErrorMeta } from "./page-meta.js";
import { detailPath, matchRoute } from "./page-routes.js";
import { getEnglishDisplayName, getNightActions } from "./role-texts.js";
import { renderScriptImage } from "./script-image.js";
import { app, roleTypeOrder, state, typeDescriptions, typeLabels } from "./state.js";
import { escapeHtml } from "./utils.js";

const scriptRoleGroupTypes = ["townsfolk", "outsider", "minion", "demon", "traveller", "fabled", "token"];
const lineBreakTagPattern = /(?:<br\s*\/?>\s*)+/gi;
// A role's 所属剧本 panel lists this many scripts; the rest sit behind a 展开.
const roleScriptListLimit = 8;

function cleanText(value) {
  if (value === undefined || value === null) {
    return "";
  }

  if (typeof value === "object") {
    return Object.entries(value)
      .map(([key, nestedValue]) => {
        const text = cleanText(nestedValue);
        return text ? `${key}: ${text}` : "";
      })
      .filter(Boolean)
      .join("；");
  }

  // Imported script texts carry literal "<br>" line breaks; escaped, they would show up as tags.
  const text = String(value).replace(lineBreakTagPattern, " ").replace(/\s+/g, " ").trim();
  return text && text !== "undefined" && text !== "null" && !text.startsWith("这里填写") ? text : "";
}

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
      const count = roles.filter((role) => role.type === type).length;
      return count ? `${count} ${typeLabels[type] || type}` : "";
    })
    .filter(Boolean)
    .join(" / ");
}

function getScriptOverview(script, roles) {
  const detailOverview = cleanText(script.detail?.overview);
  if (detailOverview) {
    return detailOverview;
  }

  const summary = cleanText(script.text) || cleanText(script.description);
  if (summary) {
    return summary;
  }

  const typeCountText = getTypeCountText(roles);
  const roleNames = roles.slice(0, 4).map((role) => role.name).join("、");
  return `《${script.name}》收录${roles.length}个已录入角色${typeCountText ? `，包括${typeCountText}` : ""}。${roleNames ? `它围绕${roleNames}等角色的能力互动展开，适合先按角色表和夜晚顺序把整体结构读清楚。` : "它适合先按角色表和夜晚顺序把整体结构读清楚。"}`;
}

function getCoreExperience(script, roles) {
  const playStyle = asTextList(script.detail?.playStyle);
  if (playStyle.length) {
    return playStyle;
  }

  const typeCountText = getTypeCountText(roles);
  return [
    `这张剧本的核心体验来自${typeCountText || `${roles.length}个角色`}之间的互证与干扰：先看信息链如何形成，再判断醉酒、中毒、配置变化或邪恶伪装是否解释得通。`,
  ];
}

function isSpecialRole(role) {
  const ability = cleanText(role.ability || role.summary);
  return (
    role.type === "fabled" ||
    role.type === "token" ||
    role.type === "traveller" ||
    role.type === "traveler" ||
    /\[[^\]]+\]/.test(ability) ||
    /疯狂|变成|阵营|复活|不会死亡|不能死亡|额外|互认|错误信息/.test(ability)
  );
}

function uniqueValues(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function getSpecialSummary(script, roles) {
  const fabledRoles = roles.filter((role) => role.type === "fabled");
  const travellerRoles = roles.filter((role) => role.type === "traveller" || role.type === "traveler");
  const tokenRoles = roles.filter((role) => role.type === "token");
  const specialRoles = uniqueValues([
    ...fabledRoles.map((role) => role.name),
    ...travellerRoles.map((role) => role.name),
    ...tokenRoles.map((role) => role.name),
    ...roles.filter(isSpecialRole).map((role) => role.name),
  ]).slice(0, 7);
  const lines = [];

  if (specialRoles.length) {
    lines.push(`特殊关注：${specialRoles.join("、")}。这些角色可能影响配置、阵营、死亡、信息可靠性或开局说明。`);
  }

  if (fabledRoles.length) {
    lines.push(`传奇角色：${fabledRoles.map((role) => role.name).join("、")}；开局前最好先说明它们如何改变规则边界。`);
  } else if (!specialRoles.length) {
    lines.push("本剧本没有单独列出的传奇角色；重点放在常规角色能力之间的互证、污染和伪装空间。");
  }

  const additionalRules = Array.isArray(script.additional)
    ? script.additional.flatMap(splitParagraphs)
    : splitParagraphs(script.additional);
  if (additionalRules.length) {
    lines.push(`额外规则：${additionalRules[0]}`, ...additionalRules.slice(1));
  }

  return lines;
}

function renderMaybeDetailBlock(title, content) {
  const items = asTextList(content);
  if (!items.length) {
    return "";
  }

  return detailBlock(title, items.length === 1 ? items[0] : items);
}

function getNightOrderRoles(orderIds, catalog) {
  return (Array.isArray(orderIds) ? orderIds : []).map((id) => getRoleById(id, catalog)).filter(Boolean);
}

function renderNightOrderColumn(title, emptyText, orderIds, catalog) {
  const roles = getNightOrderRoles(orderIds, catalog);

  return `
    <section class="script-night-column">
      <div class="script-sheet-heading">
        <p class="eyebrow">夜晚流程</p>
        <h2>${escapeHtml(title)}</h2>
      </div>
      ${
        roles.length
          ? `<ol class="script-night-list">
              ${roles
                .map(
                  (role, index) => `
                    <li>
                      <span class="script-night-index">${String(index + 1).padStart(2, "0")}</span>
                      <a href="/roles/${escapeHtml(role.id)}" data-link data-type="${escapeHtml(role.type)}">
                        <strong>${escapeHtml(role.name)}</strong>
                        <small>${escapeHtml(typeLabels[role.type] || role.type)}</small>
                      </a>
                    </li>
                  `,
                )
                .join("")}
            </ol>`
          : `<p class="muted">${escapeHtml(emptyText)}</p>`
      }
    </section>
  `;
}

function renderScriptRoleCard(role) {
  const ability = cleanText(role.ability || role.summary) || "暂无能力摘要。";

  return `
    <a class="script-role-card" href="/roles/${escapeHtml(role.id)}" data-link data-type="${escapeHtml(role.type)}">
      <header>
        <strong>${escapeHtml(role.name)}</strong>
        <small>${escapeHtml(typeLabels[role.type] || role.type)}</small>
      </header>
      <p>${escapeHtml(ability)}</p>
    </a>
  `;
}

function roleMatchesGroup(role, type) {
  if (type === "traveller") {
    return role.type === "traveller" || role.type === "traveler";
  }

  return role.type === type;
}

function renderScriptRoleSheet(roles) {
  const groups = scriptRoleGroupTypes
    .map((type) => ({
      type,
      label: typeLabels[type] || type,
      roles: roles.filter((role) => roleMatchesGroup(role, type)),
    }))
    .filter((group) => group.roles.length);

  return `
    <section class="script-role-sheet">
      <div class="script-sheet-heading script-role-sheet-heading">
        <p class="eyebrow">玩家剧本</p>
        <h2>${roles.length} 个已录入角色</h2>
      </div>
      <div class="script-role-groups">
        ${groups
          .map(
            (group) => `
              <section class="script-role-group" data-type="${escapeHtml(group.type)}">
                <div class="script-role-group-heading">
                  <h3>${escapeHtml(group.label)}</h3>
                  <span>${group.roles.length}</span>
                </div>
                <div class="script-role-grid">
                  ${group.roles.map(renderScriptRoleCard).join("")}
                </div>
              </section>
            `,
          )
          .join("")}
      </div>
    </section>
  `;
}

function renderScriptJinxRules(jinxes) {
  if (!jinxes.length) {
    return "";
  }

  return `
    <section class="script-jinx-rules">
      <div class="script-sheet-heading script-role-sheet-heading">
        <p class="eyebrow">相克规则</p>
        <h2>${jinxes.length} 条当前剧本相克</h2>
      </div>
      <div class="script-jinx-grid">
        ${jinxes
          .map((jinx) => {
            const roleLabel = getJinxRoleLabel(jinx) || jinx.name;
            const unresolved = (jinx.unresolvedRoleNames || []).filter(Boolean);
            return `
              <article class="script-jinx-card">
                <header>
                  <strong>${escapeHtml(jinx.name || roleLabel)}</strong>
                  <small>${escapeHtml(roleLabel || "相克规则")}</small>
                </header>
                <p>${escapeHtml(jinx.rule || "暂无规则文本。")}</p>
                ${
                  unresolved.length
                    ? `<div class="script-jinx-note">未解析：${escapeHtml(unresolved.join("、"))}</div>`
                    : ""
                }
              </article>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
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
  const jinxes = getJinxesForScript(script, catalog);
  const overview = getScriptOverview(script, roles);
  const heroTags = [
    cleanText(script.mood),
    ...((script.tags || []).map(cleanText).filter(Boolean)),
  ].filter(Boolean);
  const meta = createItemMeta({
    name: script.name,
    description: overview,
    path: detailPath("scripts", script.id),
    noindex: !isPublishedScript(script),
  });
  const html = `
    <section class="detail-hero">
      <a class="back-link" href="/scripts" data-link>返回板子目录</a>
      <div class="detail-hero-grid">
        <div>
          <p class="eyebrow">${escapeHtml(cleanText(script.en) || cleanText(script.englishName) || script.name)} · ${escapeHtml(cleanText(script.level) || "未分级")}</p>
          <h1>${escapeHtml(script.name)}</h1>
          <p class="lead">${escapeHtml(overview)}</p>
          ${
            heroTags.length
              ? `<div class="script-meta detail-tags">${heroTags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}</div>`
              : ""
          }
          <a class="primary-link script-create-link" href="/notes?create=1&amp;script=${escapeHtml(encodeURIComponent(script.id))}" data-link>用这个板子开一局</a>
        </div>
        ${renderScriptImage({ name: script.name, image: cleanText(script.image) }, { className: "detail-image" })}
      </div>
    </section>

    <section class="detail-layout script-detail-layout">
      <article class="detail-main">
        ${detailsMissing ? renderDetailsMissing(detailsMissing) : ""}
        ${script.nightOrderEstimated ? '<p class="script-jinx-note">夜序为推算结果，请在开局前核对原剧本。</p>' : ""}
        <div class="script-sheet-layout">
          ${renderNightOrderColumn("首夜顺序", "无固定首夜行动。", script.nightOrder?.first, catalog)}
          ${renderScriptRoleSheet(roles)}
          ${renderNightOrderColumn("其他夜晚", "无固定其他夜晚行动。", script.nightOrder?.other, catalog)}
        </div>
        ${renderScriptJinxRules(jinxes)}
      </article>

      <aside class="detail-side script-detail-side">
        ${detailsMissing ? "" : detailBlock("核心体验", getCoreExperience(script, roles))}
        ${detailBlock("特殊角色 / 规则", getSpecialSummary(script, roles))}
        ${renderMaybeDetailBlock("适合玩家", script.detail?.bestFor)}
        ${renderMaybeDetailBlock("说书人提示", script.detail?.storytellerNotes)}
        ${renderMaybeDetailBlock("常见坑", script.detail?.commonPitfalls)}
      </aside>
    </section>
  `;
  return { html, meta };
}

// Published scripts first, the first few as links and the rest folded away: a base-set role is in hundreds.
function renderRoleScriptLinks(scripts) {
  const ordered = [...scripts.filter(isPublishedScript), ...scripts.filter((script) => !isPublishedScript(script))];
  const shown = ordered.slice(0, roleScriptListLimit);
  const rest = ordered.slice(roleScriptListLimit);

  return `
    ${compactListLinks(shown, "scripts")}
    ${
      rest.length
        ? `<details class="compact-list-more">
            <summary>其余 ${rest.length} 个板子</summary>
            ${compactListLinks(rest, "scripts")}
          </details>`
        : ""
    }
  `;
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
    <article class="script-jinx-card">
      <header>
        ${
          partners.length
            ? `<div class="role-jinx-partners">${partners
                .map((partner) => `<a href="${escapeHtml(detailPath("roles", partner.id))}" data-link data-type="${escapeHtml(partner.type)}">${escapeHtml(partner.name)}</a>`)
                .join("")}</div>`
            : `<strong>${escapeHtml(jinx.name || "相克规则")}</strong>`
        }
        ${others.length ? `<small>另有：${escapeHtml(others.join("、"))}</small>` : ""}
      </header>
      <p>${escapeHtml(cleanText(jinx.rule) || "暂无规则文本。")}</p>
    </article>
  `;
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
  const renderGrid = (group) => `<div class="script-jinx-grid">${group.map(renderRoleJinx).join("")}</div>`;
  return `
    <section class="detail-block role-jinxes">
      <h2>相克规则</h2>
      ${listed.length ? renderGrid(listed) : ""}
      ${
        drafts.length
          ? `<details class="compact-list-more">
              <summary>${listed.length ? "另有 " : ""}${drafts.length} 条与草稿板子里的角色相克</summary>
              ${renderGrid(drafts)}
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
  const scripts = getScriptsForRole(role, catalog);
  const scriptSummary = getRoleScriptSummary(role, catalog);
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
  // What only the role's own YAML has (backend/data/catalog.js), and what is empty, is left out.
  const sections = [
    detailsMissing ? renderDetailsMissing(detailsMissing) : renderNightActions(role),
    renderRoleJinxes(role, catalog),
    renderMaybeDetailBlock("玩家玩法提示", detail.playTips),
    renderMaybeDetailBlock("说书人注意", detail.storytellerTips),
    renderMaybeDetailBlock("常见误区", detail.commonMistakes),
  ].filter(Boolean);
  const html = `
    <section class="detail-hero role-detail-hero" data-type="${escapeHtml(role.type)}">
      <a class="back-link" href="/roles" data-link>返回角色目录</a>
      <p class="eyebrow">${escapeHtml(scriptSummary)} · ${escapeHtml(typeLabels[role.type] || role.type)}</p>
      <div class="role-title">
        <span class="role-token" aria-hidden="true">${escapeHtml(Array.from(role.name)[0] || "")}</span>
        <div>
          <h1>${escapeHtml(role.name)}</h1>
          ${englishName ? `<p class="role-english-name" lang="en">${escapeHtml(englishName)}</p>` : ""}
        </div>
      </div>
      ${abilityBlock(role, catalog.terms)}
      <p class="lead">${escapeHtml(detail.overview || getRoleOverview(role, catalog))}</p>
      <div class="script-meta detail-tags">
        <span class="tag">${escapeHtml(typeLabels[role.type] || role.type)}</span>
        <span class="tag">${escapeHtml(typeDescriptions[role.type] || "角色资料")}</span>
      </div>
    </section>

    <section class="detail-layout${sections.length ? "" : " detail-layout--side-only"}">
      ${sections.length ? `<article class="detail-main">${sections.join("")}</article>` : ""}

      <aside class="detail-side">
        <section class="side-panel">
          <p class="eyebrow">所属剧本</p>
          ${
            scripts.length
              ? renderRoleScriptLinks(scripts)
              : `<h2>${escapeHtml(scriptSummary)}</h2>`
          }
        </section>
        ${
          cleanText(role.keywords)
            ? `<section class="side-panel">
                <p class="eyebrow">关键词</p>
                ${renderKeywordLinks(role.keywords, catalog.terms)}
              </section>`
            : ""
        }
        ${
          relatedRoles.length
            ? `<section class="side-panel">
                <p class="eyebrow">关联角色</p>
                ${compactListLinks(relatedRoles, "roles")}
              </section>`
            : ""
        }
      </aside>
    </section>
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

  const meta = createItemMeta({
    name: term.name,
    description: cleanText(term.summary) || cleanText(detail.overview),
    path: detailPath("terms", term.id),
  });
  const html = `
    <section class="detail-hero term-detail-hero">
      <a class="back-link" href="/terms" data-link>返回术语目录</a>
      <div class="detail-hero-grid">
        <div>
          <p class="eyebrow">${escapeHtml(term.category)}</p>
          <h1>${escapeHtml(term.name)}</h1>
          <p class="lead">${escapeHtml(detail.overview || term.summary || "")}</p>
          ${
            (term.aliases || []).length
              ? `<div class="script-meta detail-tags">${term.aliases.map((alias) => `<span class="tag">${escapeHtml(alias)}</span>`).join("")}</div>`
              : ""
          }
        </div>
        <div class="term-token">
          <span>${escapeHtml(term.name.slice(0, 1))}</span>
          <strong>${escapeHtml(term.category)}</strong>
        </div>
      </div>
    </section>

    <section class="detail-layout">
      <article class="detail-main">
        ${
          detailsMissing
            ? renderDetailsMissing(detailsMissing)
            : // 没有内容的小节整节不出现（和角色页一样），不留一个标题加「暂无资料。」。
              `${renderMaybeDetailBlock("怎么理解", detail.howItWorks)}
               ${renderMaybeDetailBlock("常见误区", detail.commonMistakes)}
               ${renderMaybeDetailBlock("实战提示", detail.examples)}`
        }
      </article>

      <aside class="detail-side">
        <section class="side-panel">
          <p class="eyebrow">关联术语</p>
          ${compactListLinks(relatedTerms, "terms")}
        </section>
        <section class="side-panel">
          <p class="eyebrow">关联角色</p>
          ${compactListLinks(relatedRoles, "roles")}
        </section>
      </aside>
    </section>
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

export function buildNotFoundPage(message = "页面不存在。") {
  const html = `
    <section class="not-found">
      <p class="eyebrow">404</p>
      <h1>${escapeHtml(message)}</h1>
      <p class="lead">请返回目录重新选择。</p>
      <a class="primary-link" href="/" data-link>回到百科首页</a>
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
