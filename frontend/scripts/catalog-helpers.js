import { importantAbilityPhrases, oneInOneOutRoleOrder, roleTypeOrder, state, typeLabels } from "./state.js";
import { getAbilityMetaTags } from "./ability-meta.js";
import { renderRoleIcon } from "./script-image.js";
import { escapeHtml } from "./utils.js";

export const lineBreakTagPattern = /(?:<br\s*\/?>\s*)+/gi;

export function cleanText(value) {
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

/** The first of these texts of an item that says something: not its own name again, "无" or only punctuation. */
export function getMeaningfulText(item, ...texts) {
  return texts.map(cleanText).find((text) => text !== cleanText(item.name) && text !== "无" && /[\p{L}\p{N}]/u.test(text)) || "";
}

/**
 * A script's English name, or "". Most have none: their `en` is the Chinese name again, or the one they had before,
 * which is kept so that searches and old games still find them.
 */
export function getScriptEnglishName(script) {
  return /[a-z]/i.test(script?.en || "") ? getMeaningfulText(script, script.en) : "";
}

// Lookups take the catalog to look in, normally all of it (state). A detail page opened from a link only has
// the part that came with its item (getDetailCatalog in catalog-data.js).
export function getScriptById(id, catalog = state) {
  return catalog.scripts.find((script) => script.id === id);
}

export function getRoleById(id, catalog = state) {
  return catalog.roles.find((role) => role.id === id);
}

export function getTermById(id, catalog = state) {
  return catalog.terms.find((term) => term.id === id);
}

// By the array they were made from, and gone with it: a detail page may be drawn from a copy of the catalog that
// is dropped again (catalog-data.js).
const scriptIndexes = new WeakMap();

// A base-set role is in hundreds of scripts and the role index asks for all their names on every search.
function getScriptIndex(scripts) {
  if (!scriptIndexes.has(scripts)) {
    scriptIndexes.set(scripts, new Map(scripts.map((script) => [script.id, script])));
  }
  return scriptIndexes.get(scripts);
}

export function getScriptsForRole(role, catalog = state) {
  const scripts = getScriptIndex(catalog.scripts);
  return (role.scriptIds || [role.scriptId]).map((id) => scripts.get(id)).filter(Boolean);
}

// Names are only sent with the scripts. Catalog data in the older format, which may still come from this
// browser's cache, repeats them on every role.
export function getRoleScriptNames(role, catalog = state) {
  if (role.scriptNames?.length) {
    return role.scriptNames;
  }
  const names = getScriptsForRole(role, catalog).map((script) => script.name).filter(Boolean);
  return names.length ? names : [role.script].filter(Boolean);
}

export function getRoleScriptLabel(role) {
  return getRoleScriptNames(role).join(" / ") || "未归属";
}

/**
 * "占卜师是《暗流涌动》《抢凳游戏》等 326 个板子中的镇民。": the sentence the server puts in detail.overview of a
 * role whose YAML has none (makeRoleOverview in backend/data/catalog.js). /api/details leaves it out.
 */
export function getRoleOverview(role, catalog = state) {
  const typeLabel = typeLabels[role.type] || "角色";
  const names = getRoleScriptNames(role, catalog);
  if (!names.length) {
    return `${role.name}是${typeLabel}。`;
  }

  const shown = names.slice(0, 2).map((name) => `《${name}》`).join("");
  const more = names.length > 2 ? `等 ${names.length} 个板子` : "";
  return `${role.name}是${shown}${more}中的${typeLabel}。`;
}

function getTermForKeyword(keyword, terms) {
  return terms.find((term) => {
    const names = [term.name, ...(term.aliases || [])];
    return names.some((name) => name === keyword);
  });
}

function splitKeywords(keywords) {
  return String(keywords || "")
    .split(/\s+/)
    .map((keyword) => keyword.trim())
    .filter(Boolean);
}

/** Items as a list of rows, each a link to its page with a word about it on the right. */
export function renderLinkRows(items, type) {
  const rows = items.map((item) => {
    const label = getLinkLabel(item, type);
    return `
        <li><a class="link-row" href="/${type}/${escapeHtml(item.id)}" data-link${type === "roles" ? ` data-type="${escapeHtml(getShownRoleType(item))}"` : ""}>
          <span>${type === "roles" ? renderRoleIcon(item) : ""}${escapeHtml(item.name)}</span>
          ${label ? `<small>${escapeHtml(label)}</small>` : ""}
        </a></li>`;
  });
  return `
      <ul class="link-rows">${rows.join("")}
      </ul>`;
}

function getLinkLabel(item, type) {
  if (type === "roles") {
    return getRoleTypeLabel(item);
  }
  // Not every script names its author, and one from an old cache may not either.
  return type === "terms" ? item.category : getMeaningfulText(item, item.author);
}

function getRoleTypeSortValue(role) {
  const index = roleTypeOrder.indexOf(role.type);
  return index === -1 ? roleTypeOrder.length : index;
}

function getOneInOneOutSortValue(role) {
  const index = oneInOneOutRoleOrder.indexOf(role.englishName || role.id);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

/**
 * 百科里放在哪一类：资料里的 traveller2（对局里选不到的几个旅行者）也是旅行者。页面上的分组、数量、颜色和名字都用它，
 * 不直接看 role.type。
 */
export function getShownRoleType(role) {
  return ["traveller2", "traveler"].includes(role.type) ? "traveller" : role.type;
}

export function getRoleTypeLabel(role) {
  const type = getShownRoleType(role);
  return typeLabels[type] || type;
}

export function getScriptRoleIds(script) {
  return [
    ...(script?.roleIds || []),
    ...(script?.travellerIds || script?.travelerIds || []),
    ...(script?.fabledIds || []),
    ...(script?.tokenIds || []),
  ].filter(Boolean);
}

function getScriptRoleOrder(script) {
  return new Map(getScriptRoleIds(script).map((roleId, index) => [roleId, index]));
}

function getScriptRoleSortValue(role, scriptRoleOrder) {
  const ids = [role.id, role.englishName].filter(Boolean);
  const orderedId = ids.find((id) => scriptRoleOrder.has(id));
  return orderedId ? scriptRoleOrder.get(orderedId) : Number.MAX_SAFE_INTEGER;
}

export function sortScriptRoles(script, roles) {
  const scriptRoleOrder = getScriptRoleOrder(script);
  const hasScriptOrder = scriptRoleOrder.size > 0;
  const isOneInOneOut = (script.englishName || script.id) === "one-in-one-out";

  return roles
    .map((role, index) => ({ role, index }))
    .sort((left, right) => {
      if (hasScriptOrder) {
        const scriptOrderDelta =
          getScriptRoleSortValue(left.role, scriptRoleOrder) -
          getScriptRoleSortValue(right.role, scriptRoleOrder);
        if (scriptOrderDelta) {
          return scriptOrderDelta;
        }
      }

      if (isOneInOneOut) {
        const oneInOneOutDelta =
          getOneInOneOutSortValue(left.role) -
          getOneInOneOutSortValue(right.role);
        if (oneInOneOutDelta) {
          return oneInOneOutDelta;
        }
      }

      const typeDelta =
        getRoleTypeSortValue(left.role) - getRoleTypeSortValue(right.role);
      if (typeDelta) {
        return typeDelta;
      }

      return left.index - right.index;
    })
    .map(({ role }) => role);
}

export function getJinxRoleLabel(jinx) {
  return [
    ...((jinx?.roleNames || []).filter(Boolean)),
    ...((jinx?.ruleTags || []).filter(Boolean)),
    ...((jinx?.unresolvedRoleNames || []).filter(Boolean)),
  ].join(" & ");
}

export function getJinxRequiredRoleIds(jinx) {
  return (jinx?.roleIds || []).filter(Boolean);
}

function isScriptScopedJinx(jinx) {
  return String(jinx?.appliesWhen || jinx?.scope || "").toLowerCase() === "script";
}

// A house rule of one script: other scripts with the same two characters do not play by it.
export function isOwnScriptJinx(jinx) {
  return jinx?.appliesWhen === "source";
}

export function isJinxObservedForRoleIds(jinx, roleIds) {
  const roleIdSet = roleIds instanceof Set
    ? roleIds
    : new Set((Array.isArray(roleIds) ? roleIds : []).filter(Boolean));
  const jinxRoleIds = getJinxRequiredRoleIds(jinx);
  const minimumRoleCount = isScriptScopedJinx(jinx) ? 1 : 2;

  return (
    jinxRoleIds.length >= minimumRoleCount &&
    jinxRoleIds.every((roleId) => roleIdSet.has(roleId))
  );
}

export function getJinxesForRoleIds(roleIds, { sourceScriptId = "", jinxes = state.jinxes } = {}) {
  const roleIdSet = new Set((Array.isArray(roleIds) ? roleIds : []).filter(Boolean));
  const scriptId = String(sourceScriptId || "").trim();

  return (jinxes || []).filter((jinx) => {
    const jinxRoleIds = getJinxRequiredRoleIds(jinx);
    const hasResolvedMatch =
      jinxRoleIds.length >= 2 && jinxRoleIds.every((roleId) => roleIdSet.has(roleId));
    const hasScriptScopeMatch =
      isScriptScopedJinx(jinx) &&
      jinxRoleIds.length >= 1 &&
      jinxRoleIds.every((roleId) => roleIdSet.has(roleId));
    const hasSourceMatch =
      scriptId && (jinx.sourceScriptIds || []).includes(scriptId);

    if (isOwnScriptJinx(jinx)) {
      return hasSourceMatch;
    }

    return hasResolvedMatch || hasScriptScopeMatch || hasSourceMatch;
  });
}

export function getJinxesForScript(script, catalog = state) {
  return getJinxesForRoleIds(getScriptRoleIds(script), {
    sourceScriptId: script?.id || "",
    jinxes: catalog.jinxes,
  });
}

/** Every jinx a role is part of, whatever script it is played in: so without the house rules of one script. */
export function getJinxesForRole(role, catalog = state) {
  return (catalog.jinxes || []).filter((jinx) => !isOwnScriptJinx(jinx) && getJinxRequiredRoleIds(jinx).includes(role.id));
}

export function sortCatalogRoles(roles) {
  return roles
    .map((role, index) => ({ role, index }))
    .sort((left, right) => {
      const typeDelta =
        getRoleTypeSortValue(left.role) - getRoleTypeSortValue(right.role);
      if (typeDelta) {
        return typeDelta;
      }

      const oneInOneOutDelta =
        getOneInOneOutSortValue(left.role) -
        getOneInOneOutSortValue(right.role);
      if (oneInOneOutDelta) {
        return oneInOneOutDelta;
      }

      return left.index - right.index;
    })
    .map(({ role }) => role);
}

export function renderKeywordLinks(keywords, terms = state.terms) {
  const tokens = splitKeywords(keywords);
  return `
    <div class="keyword-list">
      ${tokens
        .map((keyword) => {
          const term = getTermForKeyword(keyword, terms);
          if (!term) {
            return `<span class="keyword-chip">${escapeHtml(keyword)}</span>`;
          }

          return `<a class="keyword-chip" href="/terms/${escapeHtml(term.id)}" data-link>${escapeHtml(keyword)}</a>`;
        })
        .join("")}
    </div>
  `;
}

function getInlineTermMatches(terms) {
  return terms.flatMap((term) => {
    const names = [term.name, ...(term.aliases || [])];
    return names.map((name) => ({
      text: name,
      type: "term",
      id: term.id,
    }));
  });
}

function renderRichText(value, terms) {
  const source = String(value || "");
  const candidates = [
    ...getInlineTermMatches(terms),
    ...importantAbilityPhrases.map((text) => ({ text, type: "strong" })),
  ]
    .filter((item) => item.text)
    .sort((a, b) => b.text.length - a.text.length);
  const matches = [];

  candidates.forEach((candidate) => {
    let start = source.indexOf(candidate.text);
    while (start !== -1) {
      const end = start + candidate.text.length;
      const overlaps = matches.some(
        (match) => start < match.end && end > match.start,
      );

      if (!overlaps) {
        matches.push({ ...candidate, start, end });
      }

      start = source.indexOf(candidate.text, end);
    }
  });

  matches.sort((a, b) => a.start - b.start);

  let html = "";
  let cursor = 0;
  const linked = new Set(); // A term is a link where it is first named, not every time.
  matches.forEach((match) => {
    html += escapeHtml(source.slice(cursor, match.start));
    const text = escapeHtml(source.slice(match.start, match.end));

    if (match.type === "strong") {
      html += `<strong>${text}</strong>`;
    } else if (linked.has(match.id)) {
      html += text;
    } else {
      linked.add(match.id);
      html += `<a class="inline-term" href="/terms/${escapeHtml(match.id)}" data-link>${text}</a>`;
    }

    cursor = match.end;
  });

  html += escapeHtml(source.slice(cursor));
  return html;
}

export function renderAbilityMetaTags(abilityData) {
  const { tags, hint } = getAbilityMetaTags(abilityData);
  if (!tags.length) {
    return "";
  }

  return `
    <div class="ability-meta">
      <ul class="ability-meta-tags" aria-label="能力分类">
        ${tags
          .map((tag) => `<li class="ability-meta-tag ability-meta-tag--${tag.kind}">${escapeHtml(tag.label)}</li>`)
          .join("")}
      </ul>
      ${hint ? `<small class="ability-meta-hint" title="这些分类由程序根据能力文本自动生成，尚未人工审核">${escapeHtml(hint)}</small>` : ""}
    </div>
  `;
}

export function abilityBlock(role, terms = state.terms) {
  return `
    <section class="ability-block">
      <h2 class="visually-hidden">角色能力</h2>
      <p class="ability-text">${renderRichText(role.ability || role.detail?.abilitySummary, terms)}</p>
      ${renderAbilityMetaTags(role.abilityData)}
    </section>
  `;
}
