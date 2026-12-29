// 自制剧本（/scripts#studio）：找角色拼一个剧本，核对相克和夜序，保存、分享、导入导出、打印。
// 版本存在本浏览器的 clock-studio-v1；分享出去的链接是 /scripts#studio=name=…&ids=…。这两样的格式不能变。
import { isOwnScriptJinx } from "./catalog-helpers.js";
import { isRoleInPublishedScript } from "./catalog-indexes.js";
import { renderBackLink, renderBandGroup, renderRoleNameGroup, renderSearchField } from "./catalog-layout.js";
import { openCopyDialog } from "./copy-dialog.js";
import { copyText } from "./copy-text.js";
import { icon } from "./icons.js";
import { SCRIPT_IMPORT_MAX_BYTES, buildScriptRoleIndex, importScriptJson, normalizeScriptRoleKey } from "./notes/notes-script-import.js";
import { applyView, readView } from "./redraw-in-place.js";
import { getEnglishDisplayName } from "./role-texts.js";
import { typeLabels } from "./state.js";
import { escapeHtml } from "./utils.js";
import { isWeChat } from "./wechat.js";

const STORAGE_KEY = "clock-studio-v1";
const VERSION_LIMIT = 50;
const DEFAULT_NAME = "我的剧本";
const NAME_LENGTH = 60;
const LINK_START = "#studio=";
const RESULTS_STEP = 40;

const roleTypes = ["townsfolk", "outsider", "minion", "demon", "traveller", "fabled"];
// 每个剧本都要有的类型：一个都没有时，那一格可以点开找。
const neededTypes = ["townsfolk", "outsider", "minion", "demon"];

// 正在拼的剧本。去看一眼角色页再回来还在；刷新就没有了，要留着得保存版本。
const draft = { name: DEFAULT_NAME, ids: [] };
let openedLink = ""; // 已经读过的分享链接：回到这一页时不再用它盖掉后来的改动

/** 分享链接里 # 开始的一段。 */
export const toStudioHash = ({ name, ids }) => `${LINK_START}${new URLSearchParams({ name, ids: ids.join(",") })}`;

/** 读回来：{ name, ids }。不是分享链接就是 null。 */
export function readStudioHash(hash) {
  if (!hash.startsWith(LINK_START)) {
    return null;
  }
  const link = new URLSearchParams(hash.slice(LINK_START.length));
  return { name: link.get("name"), ids: (link.get("ids") || "").split(",").filter(Boolean) };
}

/** 保存过的版本，新的在前：[{ name, ids, time }]。里面读不懂的略过，不能让整页打不开。 */
export function readVersions() {
  try {
    const versions = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(versions) ? versions.filter((version) => Array.isArray(version?.ids)) : [];
  } catch {
    return [];
  }
}

/** 换进来的剧本（链接、保存过的版本、导入的文件），去掉重复的角色。有不认识的角色就是 null。 */
export function checkScript({ name, ids }, knownRoles) {
  if (!Array.isArray(ids) || !ids.every((id) => knownRoles.has(id))) {
    return null;
  }
  return { name: String(name || DEFAULT_NAME).slice(0, NAME_LENGTH), ids: [...new Set(ids)] };
}

/**
 * 导出的文件，和官方剧本工具的一样：一个角色写一个英文标识。照标识会认成别的角色的（自制角色常撞名）写成带名字和能力的一项：
 * 我们按里面的编号认回来，别的工具把它当自制角色。
 */
export function toScriptJson(name, chosen, allRoles) {
  const index = buildScriptRoleIndex(allRoles);
  const isFound = (role) => index.get(normalizeScriptRoleKey(role.englishName))?.id === role.id;
  return JSON.stringify([
    { id: "_meta", name },
    ...chosen.map((role) => (isFound(role) ? role.englishName : { id: role.id, name: role.name, team: role.type, ability: role.ability })),
  ]);
}

/** 剧本里的角色两两（或更多）相克的规则，不含别的剧本自己的房规。 */
function findJinxes(roles, jinxes) {
  const ids = new Set(roles.map((role) => role.id));
  return jinxes.filter((jinx) => !isOwnScriptJinx(jinx) && jinx.roleIds?.length >= 2 && jinx.roleIds.every((id) => ids.has(id)));
}

/** 夜序照着和它共同角色最多的板子排，只列剧本里有的角色。 */
function findNightOrder(roles, scripts) {
  const chosen = new Map(roles.map((role) => [role.id, role]));
  const countShared = (script) => (script.roleIds || []).filter((id) => chosen.has(id)).length;
  const base = scripts.filter((script) => script.nightOrder).sort((left, right) => countShared(right) - countShared(left))[0];
  const pick = (night) => (base?.nightOrder?.[night] || []).map((id) => chosen.get(id)).filter(Boolean);
  return { base, first: pick("first"), other: pick("other") };
}

const listNames = (roles) => roles.map((role) => escapeHtml(role.name)).join(" → ") || "—";

/** 打印的内容。 */
export function sheet(roles, jinxes, scripts) {
  const night = findNightOrder(roles, scripts);
  const groups = roleTypes.map((type) => {
    const list = roles.filter((role) => role.type === type);
    return `<h4>${typeLabels[type]} · ${list.length}</h4>${list
      .map((role) => `<p data-role="${escapeHtml(role.id)}"><b>${escapeHtml(role.name)}</b> ${escapeHtml(role.ability)}</p>`)
      .join("")}`;
  });
  const rules = findJinxes(roles, jinxes).map((jinx) => `<p>${escapeHtml(jinx.name)} · ${escapeHtml(jinx.rule)}</p>`);
  return `${groups.join("")}
    ${roles.some((role) => role.type === "demon") ? "" : "<strong>缺少恶魔，请检查配置</strong>"}
    <h4>相克核对</h4>${rules.join("") || "未匹配到已收录相克"}
    <h4>夜序参考 · ${escapeHtml(night.base?.name)}</h4>仅列该板子所含角色，跨剧本角色请手动核对。
    <p>首夜 ${listNames(night.first)}</p><p>其他夜 ${listNames(night.other)}</p>`;
}

/** 能放进剧本的角色：导出和导入都按英文标识认。 */
export const getStudioRoles = (roles) => roles.filter((role) => role.englishName && roleTypes.includes(role.type));

export function mountStudio(root, state) {
  const roles = getStudioRoles(state.roles);
  const lookup = new Map(roles.map((role) => [role.id, role]));
  // 找角色的先后：已上架板子里的在前，再按类型。
  const searchable = roles
    .map((role) => ({ role, order: (isRoleInPublishedScript(role) ? 0 : roleTypes.length) + roleTypes.indexOf(role.type) }))
    .sort((left, right) => left.order - right.order)
    .map(({ role }) => role);
  let versions = []; // 菜单里列着的
  let resultLimit = RESULTS_STEP;

  root.innerHTML = `
    <section class="studio">
      <header class="studio-head">
        ${renderBackLink("/scripts", "板子目录")}
        <h1>自制剧本</h1>
        <details class="studio-menu">
          <summary class="star-button">${icon("more")}<span class="visually-hidden">恢复版本、导入、导出、打印、清空</span></summary>
          <div>
            <select aria-label="恢复版本" data-studio-versions></select>
            <label>导入 JSON<input class="visually-hidden" type="file" accept=".json" data-studio-import /></label>
            <button type="button" data-studio="export">导出 JSON</button>
            <button type="button" data-studio="print">打印 / PDF</button>
            <button type="button" data-studio="clear">清空</button>
          </div>
        </details>
      </header>
      <div class="studio-name">
        <label><span class="visually-hidden">剧本名</span><input id="studioName" type="text" maxlength="${NAME_LENGTH}" autocomplete="off" /></label>
        <span data-studio-count></span>
      </div>
      <div class="studio-finder">
        <div class="directory-search">${renderSearchField({ id: "studioSearch", label: "搜索角色", placeholder: "角色名或英文名，点一下加入" })}</div>
        <div class="studio-results"></div>
      </div>
      <div class="studio-script"></div>
      <p class="script-note studio-help">点一下找到的角色就加入。点开剧本里的角色，用箭头调整同类的先后；用鼠标也可以直接拖动。版本保存在本浏览器，所有账号共用。</p>
      <div class="page-bar studio-bar">
        <p role="status"></p>
        <button type="button" class="secondary-link" data-studio="share">分享链接</button>
        <button type="button" class="primary-link" data-studio="save">保存版本</button>
      </div>
    </section>`;

  const page = root.querySelector(".studio");
  const find = (selector) => page.querySelector(selector);
  const [nameInput, searchInput, versionSelect, fileInput] = ["#studioName", "#studioSearch", "[data-studio-versions]", "[data-studio-import]"].map(find);
  const [finder, results, script, menu] = [".studio-finder", ".studio-results", ".studio-script", ".studio-menu"].map(find);
  const getChosen = () => draft.ids.map((id) => lookup.get(id));

  function say(text) {
    find('[role="status"]').textContent = text;
  }

  // 找到的角色，点一下加入，再点一下拿掉。没在找的时候宽屏列出全部，手机上不显示（studio.css）。
  function drawResults() {
    const query = searchInput.value.trim();
    const matches = query ? findRoles(searchable, query) : searchable;
    results.classList.toggle("is-browsing", !query);
    results.innerHTML = matches.length
      ? `<ul class="entry-rows">${matches.slice(0, resultLimit).map(renderResult).join("")}</ul>${
          matches.length > resultLimit ? `<button type="button" class="directory-more" data-studio="more">继续显示（还有 ${matches.length - resultLimit} 个）</button>` : ""
        }`
      : '<div class="empty-state">无匹配角色。</div>';
  }

  function renderResult(role) {
    const about = [typeLabels[role.type], getEnglishDisplayName(role)].filter(Boolean).join(" · ");
    return `
      <li class="entry-row" data-type="${escapeHtml(role.type)}">
        <button type="button" data-studio-pick="${escapeHtml(role.id)}" aria-pressed="${draft.ids.includes(role.id)}">
          <b>${escapeHtml(role.name)} <small>${escapeHtml(about)}</small></b>
          <span>${escapeHtml(role.ability)}</span>
          ${icon("create")}${icon("check")}
        </button>
      </li>`;
  }

  // 剧本里的角色，下面是相克和夜序。展开着的角色和折叠的一行重画后还开着。
  function drawScript() {
    const chosen = getChosen();
    const view = readView(script);
    script.innerHTML = roleTypes.map((type) => renderGroup(type, chosen)).join("") + (chosen.length ? renderChecks(chosen) : "");
    applyView(script, view);
    find("[data-studio-count]").textContent = `${chosen.length} 个角色`;
    results.querySelectorAll("[data-studio-pick]").forEach((button) => {
      button.setAttribute("aria-pressed", String(draft.ids.includes(button.dataset.studioPick)));
    });
  }

  function renderGroup(type, chosen) {
    const list = chosen.filter((role) => role.type === type);
    if (list.length) {
      return renderRoleNameGroup({ type, roles: list, name: "studio", renderBox: (role) => renderBox(role, list) });
    }
    if (!neededTypes.includes(type)) {
      return "";
    }
    return renderBandGroup({
      type,
      name: "studio",
      short: true,
      body: `<div class="studio-empty">
        <button type="button" data-studio-find="${typeLabels[type]}">${icon("create")}找${typeLabels[type]}</button>
        ${type === "demon" && chosen.length ? "<p>缺少恶魔，请检查配置</p>" : ""}
      </div>`,
    });
  }

  function renderBox(role, group) {
    const at = group.indexOf(role);
    const renderMove = (step, text, shape) =>
      `<button type="button" data-studio-move="${step}" data-role="${escapeHtml(role.id)}" aria-label="${text}" aria-disabled="${!group[at + step]}">${icon(shape)}</button>`;
    return `<p>${escapeHtml(role.ability)}</p>
        <div class="studio-box-actions">
          <button type="button" data-studio-remove="${escapeHtml(role.id)}">从剧本里移除</button>
          ${group.length > 1 ? renderMove(-1, "往前移", "back") + renderMove(1, "往后移", "next") : ""}
        </div>`;
  }

  function renderChecks(chosen) {
    const jinxes = findJinxes(chosen, state.jinxes);
    const night = findNightOrder(chosen, state.scripts);
    return `
      <details class="fold-more">
        <summary><span>夜序参考</span><small>首夜 ${night.first.length} 步，其他夜 ${night.other.length} 步</small></summary>
        <div class="studio-check">
          <p class="script-note">${escapeHtml(night.base?.name)} · 仅列该板子所含角色，跨剧本角色请手动核对。</p>
          <p><b>首夜</b> ${listNames(night.first)}</p>
          <p><b>其他夜</b> ${listNames(night.other)}</p>
        </div>
      </details>
      ${
        jinxes.length
          ? `<details class="fold-more">
        <summary><span>相克核对</span><small>${jinxes.length} 条</small></summary>
        <ul class="jinx-rows studio-check">${jinxes
          .map((jinx) => `<li><strong>${escapeHtml(jinx.name)}</strong><p>${escapeHtml(jinx.rule)}</p></li>`)
          .join("")}</ul>
      </details>`
          : '<p class="link-row studio-check-none"><span>相克核对</span><small>未匹配到已收录相克</small></p>'
      }`;
  }

  const describeVersion = ({ name, time }) => [name || DEFAULT_NAME, time].filter(Boolean).join(" · ");

  function drawVersions() {
    versions = readVersions();
    versionSelect.disabled = !versions.length;
    versionSelect.innerHTML = `<option value="">${versions.length ? "恢复版本" : "还没有保存过版本"}</option>${versions
      .map((version, index) => `<option value="${index}">${escapeHtml(describeVersion(version))}</option>`)
      .join("")}`;
  }

  /** 换成另一个剧本。有不认识的角色就什么都不换，返回 false。 */
  function load(other) {
    const next = checkScript(other, lookup);
    if (!next) {
      say("包含未收录角色，未载入");
      return false;
    }
    Object.assign(draft, next);
    nameInput.value = draft.name;
    drawScript();
    return true;
  }

  function search(query = searchInput.value) {
    searchInput.value = query;
    resultLimit = RESULTS_STEP;
    drawResults();
    // 找到的比原来少，或清空了：从头看起，搜索框还在最上面。
    if (finder.getBoundingClientRect().top < 0) {
      finder.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }

  // 把一个角色挪到另一个的位置上。
  function move(id, target) {
    const from = draft.ids.indexOf(id);
    const to = draft.ids.indexOf(target);
    if (from >= 0 && to >= 0 && from !== to) {
      draft.ids.splice(to, 0, ...draft.ids.splice(from, 1));
      drawScript();
    }
  }

  const actions = {
    more() {
      const shown = resultLimit;
      resultLimit += RESULTS_STEP;
      drawResults();
      results.querySelectorAll("[data-studio-pick]")[shown]?.focus({ preventScroll: true });
    },
    save() {
      // 加在现在存着的前面，不是打开这一页时读到的：别的标签页可能也存过。
      const next = [{ name: draft.name, ids: [...draft.ids], time: new Date().toLocaleString() }, ...readVersions()].slice(0, VERSION_LIMIT);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        say("保存失败，请导出备份");
        return;
      }
      drawVersions();
      say(`已保存，保留最近 ${VERSION_LIMIT} 版`);
    },
    async share() {
      const url = `${location.origin}${location.pathname}${toStudioHash(draft)}`;
      if (await copyText(url)) {
        say("链接已复制");
      } else {
        window.prompt("复制剧本链接", url);
      }
    },
    export() {
      const text = toScriptJson(draft.name, getChosen(), state.roles);
      if (isWeChat()) {
        openCopyDialog({ text, how: "创建对局时选「自选角色」，打开「导入剧本 JSON」粘贴就能用；官方剧本工具也认得。" });
        return;
      }
      const link = document.createElement("a");
      link.download = `${draft.name}.json`;
      link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    },
    print() {
      if (isWeChat()) {
        say("微信里不能打印。先点「分享链接」复制，到浏览器里打开再打印。");
        return;
      }
      const printed = window.open("", "_blank");
      if (!printed) {
        say("请允许打印窗口");
        return;
      }
      const { body } = printed.document;
      printed.document.title = draft.name;
      body.innerHTML = `<h3>${escapeHtml(draft.name)} · ${draft.ids.length} 个角色</h3>${sheet(getChosen(), state.jinxes, state.scripts)}`;
      // 空白窗口沿用这一页的 CSP，<style> 会被拦下，打印的样式只能走 CSSOM。
      body.style.font = "12pt sans-serif";
      body.querySelectorAll("p").forEach((line) => {
        line.style.breakInside = "avoid";
        line.style.margin = "4px";
      });
      printed.print();
    },
    clear() {
      const isEmpty = !draft.ids.length && draft.name === DEFAULT_NAME;
      const isSaved = readVersions().some(({ name, ids }) => name === draft.name && ids.join() === draft.ids.join());
      if (isEmpty || isSaved || window.confirm("正在拼的剧本还没有保存过，清空后找不回来。确定清空吗？")) {
        load({ name: DEFAULT_NAME, ids: [] });
        say("已清空");
      }
    },
  };

  page.addEventListener("click", (event) => {
    if (!event.target.closest(".studio-menu")) {
      menu.open = false;
    }
    const button = event.target.closest("button");
    if (!button) {
      return;
    }

    const { studio, studioPick, studioFind, studioRemove, studioMove, role } = button.dataset;
    say("");
    if (studio) {
      menu.open = false;
      actions[studio]();
    } else if (studioPick) {
      draft.ids = draft.ids.includes(studioPick) ? draft.ids.filter((id) => id !== studioPick) : [...draft.ids, studioPick];
      drawScript();
    } else if (studioFind) {
      search(studioFind);
      searchInput.focus({ preventScroll: true });
    } else if (studioRemove) {
      removeRole(studioRemove);
    } else if (studioMove) {
      const group = getChosen().filter((other) => other.type === lookup.get(role).type);
      const neighbour = group[group.findIndex((other) => other.id === role) + Number(studioMove)];
      if (neighbour) {
        move(role, neighbour.id);
        script.querySelector(`[data-studio-move="${studioMove}"][data-role="${role}"]`)?.focus({ preventScroll: true });
      }
    }
  });

  // 键盘接着停在同一类的下一个名字上，没有了就回到搜索框。
  function removeRole(id) {
    const group = getChosen().filter((role) => role.type === lookup.get(id).type);
    const next = group[group.findIndex((role) => role.id === id) + 1] || group[group.length - 2];
    draft.ids = draft.ids.filter((other) => other !== id);
    drawScript();
    (next ? script.querySelector(`[data-role-name="${next.id}"]`) : searchInput).focus({ preventScroll: true });
  }

  nameInput.addEventListener("input", () => {
    draft.name = nameInput.value;
  });
  searchInput.addEventListener("input", () => search());

  versionSelect.addEventListener("change", () => {
    const version = versions[versionSelect.value];
    versionSelect.value = "";
    menu.open = false;
    if (version && load(version)) {
      say(`已恢复「${describeVersion(version)}」`);
    }
  });

  fileInput.addEventListener("change", async () => {
    const [file] = fileInput.files;
    fileInput.value = "";
    menu.open = false;
    if (!file) {
      return;
    }
    if (file.size > SCRIPT_IMPORT_MAX_BYTES) {
      say("文件过大");
      return;
    }
    try {
      const result = importScriptJson(await file.text(), roles);
      if (!result.ok || result.unknown.length) {
        say(result.error || "存在未知角色，未替换当前版本");
        return;
      }
      const ids = [...result.customRoleIds, ...result.fabledRoleIds, ...result.travellerRoles.map((role) => role.id)];
      if (load({ name: result.scriptName, ids })) {
        say(`已载入，忽略条目 ${result.skipped}`);
      }
    } catch (error) {
      say(error.message);
    }
  });

  // 别的标签页刚存的也列出来。
  menu.addEventListener("toggle", () => {
    if (menu.open) {
      drawVersions();
    }
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });

  // 拖一个名字到同类的另一个上面。手机和键盘用展开后的两个箭头。
  let dragged = "";
  const getRoleId = (event) => event.target.closest?.("[data-role-name]")?.dataset.roleName || "";
  script.addEventListener("dragstart", (event) => {
    dragged = getRoleId(event);
    if (dragged) {
      event.dataTransfer.setData("text/plain", lookup.get(dragged).name);
      event.dataTransfer.effectAllowed = "move";
    }
  });
  script.addEventListener("dragover", (event) => {
    if (dragged && lookup.get(getRoleId(event))?.type === lookup.get(dragged).type) {
      event.preventDefault();
    }
  });
  script.addEventListener("drop", (event) => {
    event.preventDefault();
    move(dragged, getRoleId(event));
    dragged = "";
  });

  nameInput.value = draft.name;
  drawVersions();
  drawResults();
  drawScript();
  const shared = readStudioHash(location.hash);
  if (shared && location.hash !== openedLink) {
    openedLink = location.hash;
    load(shared);
  }
}

// 写类型（「恶魔」）先列出这一类；再是中文名或英文名正好是它的、名字开头对得上的、名字里有的，最后按英文名同样来一遍。
export function findRoles(roles, query) {
  const text = query.toLowerCase();
  const rank = (role) => {
    const name = role.name.toLowerCase();
    const english = role.englishName.toLowerCase();
    const spellings = [english, english.replaceAll("-", " ")];
    if (text.length > 1 && typeLabels[role.type].startsWith(text)) return 0;
    if (name === text || spellings.includes(text)) return 1;
    if (name.startsWith(text)) return 2;
    if (name.includes(text)) return 3;
    if (spellings.some((spelling) => spelling.startsWith(text))) return 4;
    return spellings.some((spelling) => spelling.includes(text)) ? 5 : -1;
  };
  return roles
    .map((role) => ({ role, rank: rank(role) }))
    .filter((match) => match.rank >= 0)
    .sort((left, right) => left.rank - right.rank)
    .map(({ role }) => role);
}
