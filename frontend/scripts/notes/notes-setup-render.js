import { icon } from "../icons.js";
import { filterRoleOptions, getBaseRoleOptions, getCustomRoleOptionsFromIds, getFabledRoleOptions, getGameScript, getSetupFabledRoleOptions, isBaseRole, isCustomRoleGame, isFabledRole, isFreeRoleGame, renderAllRoleNameDatalist, renderFabledRoleNameDatalist, renderScriptNameDatalist } from "../notes-claims.js";
import { createDefaultSetupDraft, ensureNotesState, getNotesSpaceId, resolveScriptQuery } from "../notes-state.js";
import { app, CUSTOM_ROLE_SOURCE_NAME, noteModeOptions, roleTypeOrder, scriptModeOptions, state, typeLabels } from "../state.js";
import { escapeHtml } from "../utils.js";
import { renderPageBar } from "./notes-chrome.js";
import { getStandardSetup } from "./notes-core.js";
import { getSeatAngle, renderDialFace } from "./notes-dial.js";
import { renderRoster } from "./notes-roster.js";
import { renderNotesSaveAlert } from "./notes-save-alert.js";

function renderChoices({ label, options, active, action, attribute, className = "" }) {
  return `
    <div class="notes-setup-choices${className}" role="group" aria-label="${escapeHtml(label)}">
      ${options
        .map(({ value, label: text }) => {
          const selected = value === active;
          return `<button type="button" class="notes-setup-choice${selected ? " is-selected" : ""}" data-notes-action="${action}" ${attribute}="${escapeHtml(value)}" data-focus-key="${action}:${escapeHtml(value)}" aria-pressed="${selected ? "true" : "false"}">${escapeHtml(text)}</button>`;
        })
        .join("")}
    </div>
  `;
}

function renderSetupRoleSource(draft) {
  const active = scriptModeOptions.find((option) => option.value === draft.scriptMode) || scriptModeOptions[0];
  return `
    <div class="notes-setup-source">
      ${renderChoices({ label: "可选角色", options: scriptModeOptions, active: active.value, action: "set-setup-script-mode", attribute: "data-script-mode", className: " notes-setup-choices--source" })}
      <p class="notes-setup-hint">${escapeHtml(active.description)}</p>
    </div>
  `;
}

function renderCustomRoleChip(role) {
  return `
    <button
      type="button"
      class="notes-custom-role-chip notes-custom-role-chip--${escapeHtml(role.type || "unknown")}"
      data-notes-action="remove-custom-role"
      data-role-id="${escapeHtml(role.id)}"
      aria-label="${escapeHtml(`移除${role.name}`)}"
    >
      <span>${escapeHtml(role.name)}</span>
      <small>${escapeHtml(typeLabels[role.type] || role.type || "角色")}</small>
      <strong aria-hidden="true">×</strong>
    </button>
  `;
}

function renderCustomRoleGroups(draft) {
  const selectedRoles = getCustomRoleOptionsFromIds(draft.customRoleIds, isBaseRole);
  if (!selectedRoles.length) {
    return `<div class="notes-custom-role-empty">未添加角色。</div>`;
  }

  return `
    <div class="notes-custom-role-groups">
      ${roleTypeOrder
        .map((type) => {
          const roles = selectedRoles.filter((role) => role.type === type);
          if (!roles.length) {
            return "";
          }

          return `
            <section class="notes-custom-role-group notes-custom-role-group--${escapeHtml(type)}">
              <h3>${escapeHtml(typeLabels[type] || type)} <span>${roles.length}</span></h3>
              <div class="notes-custom-role-chips">
                ${roles.map(renderCustomRoleChip).join("")}
              </div>
            </section>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderSetupRolePickerResults(
  roles,
  selectedRoleIds,
  action,
  emptyText,
  limit,
) {
  const visibleRoles = roles.slice(0, limit);
  const selected = new Set(selectedRoleIds || []);
  return `
    <div class="notes-role-picker-summary">
      <span>匹配 ${roles.length} 个，显示 ${visibleRoles.length} 个</span>
      ${roles.length > limit ? `<small>请继续输入关键词缩小范围</small>` : ""}
    </div>
    <div class="notes-role-picker-results">
      ${
        visibleRoles.length
          ? visibleRoles
              .map(
                (role) => `
                  <button
                    type="button"
                    class="notes-role-picker-item notes-role-picker-item--${escapeHtml(role.type || "unknown")}${selected.has(role.id) ? " is-selected" : ""}"
                    data-notes-action="${escapeHtml(action)}"
                    data-role-id="${escapeHtml(role.id)}"
                    aria-pressed="${selected.has(role.id) ? "true" : "false"}"
                  >
                    <strong>${escapeHtml(role.name)}</strong>
                    <small>${escapeHtml(typeLabels[role.type] || role.type || "角色")}</small>
                  </button>
                `,
              )
              .join("")
          : `<p class="notes-custom-role-empty">${escapeHtml(emptyText)}</p>`
      }
    </div>
  `;
}

function renderScriptImportList(label, items) {
  if (!items?.length) {
    return "";
  }
  return `
    <div class="notes-script-import-list">
      <strong>${escapeHtml(label)}</strong>
      <ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </div>
  `;
}

function renderScriptImportSkipped(count) {
  return count > 0
    ? `<p class="notes-script-import-hint">另有 ${escapeHtml(String(count))} 项不是角色 id（格式不对），已忽略。</p>`
    : "";
}

function renderScriptImportResult(result) {
  if (!result) {
    return "";
  }

  if (!result.ok) {
    return `
      <div id="setupScriptImportResult" class="notes-script-import-result">
        <p class="notes-setup-script-status notes-setup-script-status--error" role="alert">${escapeHtml(result.error || "导入失败。")}</p>
        ${renderScriptImportList("以下角色本站暂未收录：", result.unknown)}
        ${renderScriptImportSkipped(result.skipped)}
      </div>
    `;
  }

  const parts = [`镇民/外来者/爪牙/恶魔 ${result.baseCount} 个`];
  if (result.fabledCount) {
    parts.push(`传奇 ${result.fabledCount} 个`);
  }
  const title = result.name ? `「${result.name}」${result.author ? `（${result.author}）` : ""}` : "剧本";
  return `
    <div id="setupScriptImportResult" class="notes-script-import-result" role="status">
      <p class="notes-setup-script-status notes-setup-script-status--ok">已导入${escapeHtml(title)}：${escapeHtml(parts.join("，"))}。已替换原来选的角色。</p>
      ${renderScriptImportList("以下角色本站暂未收录，没有导入：", result.unknown)}
      ${renderScriptImportList("旅行者不在这里选，开局后在对局里添加：", result.travellers)}
      ${renderScriptImportList("以下角色不能放进自选角色，已跳过：", result.others)}
      ${renderScriptImportSkipped(result.skipped)}
    </div>
  `;
}

function renderScriptImportPanel(draft) {
  // Keep the panel open across re-renders, and open it to show a result (the result is dropped on the next
  // setup action, so after that the panel stays however the player left it).
  const open = Boolean(draft.scriptImportResult) || Boolean(document.querySelector("#setupScriptImport")?.open);
  return `
    <details id="setupScriptImport" class="notes-script-import"${open ? " open" : ""}>
      <summary>
        <strong>导入剧本 JSON</strong>
        <span>剧本工具导出的文件或文本</span>
      </summary>
      <div class="notes-script-import-body">
        <label class="note-field">
          <span>粘贴剧本 JSON</span>
          <textarea
            id="scriptImportText"
            data-setup-field="scriptImportText"
            rows="3"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder='[{"id":"_meta","name":"剧本名"},"washerwoman","imp"]'
          >${escapeHtml(draft.scriptImportText || "")}</textarea>
        </label>
        <div class="notes-script-import-actions">
          <button type="button" class="note-icon-button" data-notes-action="import-script-json">导入粘贴内容</button>
          <button type="button" class="note-icon-button" data-notes-action="pick-script-json">选择 JSON 文件</button>
          <input type="file" accept=".json,application/json,text/plain" data-notes-script-import hidden />
        </div>
        <p class="notes-script-import-hint">导入会替换已选的角色和传奇，剧本名会填进"名称"。</p>
        ${renderScriptImportResult(draft.scriptImportResult)}
      </div>
    </details>
  `;
}

function renderCustomRoleBuilder(draft) {
  const allRoles = getBaseRoleOptions();
  const selectedCount = getCustomRoleOptionsFromIds(draft.customRoleIds, isBaseRole).length;
  const matches = filterRoleOptions(
    allRoles,
    draft.customRoleQuery,
    draft.customRoleType,
  );

  return `
    <section class="notes-custom-roles">
      <div class="notes-custom-role-header">
        <div>
          <strong>自选角色</strong>
          <span>${selectedCount} / ${allRoles.length}</span>
        </div>
      </div>
      <div class="notes-custom-role-copy">
        <label class="note-field">
          <span>从已有剧本复制</span>
          <input
            data-setup-field="sourceScriptName"
            value="${escapeHtml(draft.sourceScriptName || "")}"
            list="scriptNameList"
            autocomplete="off"
            placeholder="输入剧本名"
          />
        </label>
        <button type="button" class="note-icon-button" data-notes-action="copy-script-roles">复制角色</button>
      </div>
      ${renderScriptImportPanel(draft)}
      ${renderScriptNameDatalist()}
      <div class="notes-role-picker-filters">
        <label class="note-field">
          <span>搜索角色</span>
          <input
            id="customRoleInput"
            name="customRoleQuery"
            data-setup-field="customRoleQuery"
            value="${escapeHtml(draft.customRoleQuery || "")}"
            list="allRoleNameList"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="输入角色名"
          />
        </label>
        <label class="note-field">
          <span>角色类型</span>
          <select data-setup-field="customRoleType">
            <option value="all"${draft.customRoleType === "all" ? " selected" : ""}>全部类型</option>
            ${roleTypeOrder
              .filter((type) => ["townsfolk", "outsider", "minion", "demon"].includes(type))
              .map(
                (type) =>
                  `<option value="${type}"${draft.customRoleType === type ? " selected" : ""}>${escapeHtml(typeLabels[type])}</option>`,
              )
              .join("")}
          </select>
        </label>
        <button type="button" class="note-icon-button" data-notes-action="refresh-custom-role-results">筛选</button>
      </div>
      <div class="notes-role-picker-actions">
        <button type="button" class="note-icon-button" data-notes-action="add-custom-role">添加精确匹配</button>
        <button type="button" class="note-icon-button" data-notes-action="add-filtered-custom-roles" aria-label="批量添加当前显示的角色" ${matches.length ? "" : "disabled"}>批量添加</button>
        <button type="button" class="note-icon-button danger" data-notes-action="clear-custom-roles" ${selectedCount ? "" : "disabled"}>清空已选</button>
      </div>
      ${renderSetupRolePickerResults(matches, draft.customRoleIds, "toggle-setup-custom-role", "没有匹配角色。", 60)}
      ${renderAllRoleNameDatalist()}
      ${renderCustomRoleGroups(draft)}
    </section>
  `;
}

function renderFabledRoleGroups(draft) {
  const canEditFabled = isCustomRoleGame(draft) || isFreeRoleGame(draft);
  const selectedRoles = canEditFabled
    ? getCustomRoleOptionsFromIds(draft.fabledRoleIds, isFabledRole)
    : getSetupFabledRoleOptions(draft);
  if (!selectedRoles.length) {
    return `<div class="notes-custom-role-empty">未启用传奇。</div>`;
  }

  return `
    <div class="notes-custom-role-groups">
      <section class="notes-custom-role-group notes-custom-role-group--fabled">
        <h3>传奇角色 <span>${selectedRoles.length}</span></h3>
        <div class="notes-custom-role-chips">
          ${selectedRoles
            .map(
              (role) =>
                canEditFabled
                  ? `
                    <button
                      type="button"
                      class="notes-custom-role-chip notes-custom-role-chip--${escapeHtml(role.type || "unknown")}"
                      data-notes-action="remove-fabled-role"
                      data-role-id="${escapeHtml(role.id)}"
                      aria-label="${escapeHtml(`移除${role.name}`)}"
                    >
                      <span>${escapeHtml(role.name)}</span>
                      <small>${escapeHtml(typeLabels[role.type] || role.type || "角色")}</small>
                      <strong aria-hidden="true">×</strong>
                    </button>
                  `
                  : `
                    <span class="notes-custom-role-chip notes-custom-role-chip--${escapeHtml(role.type || "unknown")}">
                      <span>${escapeHtml(role.name)}</span>
                      <small>${escapeHtml(typeLabels[role.type] || role.type || "角色")}</small>
                    </span>
                  `,
            )
            .join("")}
        </div>
      </section>
    </div>
  `;
}

function renderFabledRoleBuilder(draft) {
  const canEditFabled = isCustomRoleGame(draft) || isFreeRoleGame(draft);
  const availableRoles = getSetupFabledRoleOptions(draft);
  const selectedCount = canEditFabled
    ? getCustomRoleOptionsFromIds(draft.fabledRoleIds, isFabledRole).length
    : availableRoles.length;
  const totalCount = canEditFabled ? getFabledRoleOptions().length : availableRoles.length;
  const matches = canEditFabled
    ? filterRoleOptions(availableRoles, draft.fabledRoleQuery)
    : [];

  return `
    <section class="notes-custom-roles notes-fabled-roles">
      <div class="notes-custom-role-header">
        <div>
          <strong>传奇角色</strong>
          <span>${selectedCount} / ${totalCount}</span>
        </div>
      </div>
      ${
        canEditFabled
          ? `
            <div class="notes-custom-role-control">
              <label class="note-field">
                <span>添加传奇角色</span>
                <input
                  id="fabledRoleInput"
                  name="fabledRoleQuery"
                  data-setup-field="fabledRoleQuery"
                  value="${escapeHtml(draft.fabledRoleQuery || "")}"
                  list="fabledRoleNameList"
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck="false"
                  placeholder="输入传奇角色名"
                />
              </label>
              <button type="button" class="note-icon-button" data-notes-action="refresh-fabled-role-results">筛选</button>
            </div>
            <div class="notes-role-picker-actions">
              <button type="button" class="note-icon-button" data-notes-action="add-fabled-role">添加精确匹配</button>
              <button type="button" class="note-icon-button" data-notes-action="add-filtered-fabled-roles" aria-label="批量添加当前显示的传奇角色" ${matches.length ? "" : "disabled"}>批量添加</button>
            </div>
            ${renderSetupRolePickerResults(matches, draft.fabledRoleIds, "toggle-setup-fabled-role", "没有匹配传奇角色。", 40)}
            ${renderFabledRoleNameDatalist(availableRoles)}
          `
          : ""
      }
      ${renderFabledRoleGroups(draft)}
    </section>
  `;
}

// The three base editions, looked up by their stable englishName rather than a guessed id.
const BASE_SCRIPT_ENGLISH_NAMES = ["trouble-brewing", "bad-moon-rising", "sects-and-violets"];
const PLAYED_SCRIPT_LIMIT = 6;

// First use shows the three base editions. Once games exist, the scripts played most come first
// (ties: the more recently played one), then any base edition not played yet.
// The selected script always gets a chip, even when it falls outside the top list.
function getSetupScriptChoices(games, selectedScriptId = "") {
  const playCounts = new Map();
  (Array.isArray(games) ? games : []).forEach((game) => {
    const script = game?.scriptMode === "script" ? getGameScript(game) : null;
    if (script) {
      playCounts.set(script.id, (playCounts.get(script.id) || 0) + 1);
    }
  });
  // Map keeps first-seen order and games[0] is the latest, so a stable sort breaks ties by recency.
  const ranked = [...playCounts.entries()].sort((a, b) => b[1] - a[1]);
  const top = ranked.slice(0, PLAYED_SCRIPT_LIMIT);
  const selectedEntry = ranked.slice(PLAYED_SCRIPT_LIMIT).find(([scriptId]) => scriptId === selectedScriptId);
  const playedScripts = [...top, ...(selectedEntry ? [selectedEntry] : [])]
    .map(([scriptId, count]) => ({ script: state.scripts.find((item) => item.id === scriptId), count }));
  const shownIds = new Set(playedScripts.map(({ script }) => script.id));
  const baseScripts = BASE_SCRIPT_ENGLISH_NAMES
    .map((englishName) => state.scripts.find((script) => script.englishName === englishName))
    .filter((script) => script && !shownIds.has(script.id))
    .map((script) => ({ script, count: 0 }));
  const choices = [...playedScripts, ...baseScripts];
  const selectedScript = state.scripts.find((script) => script.id === selectedScriptId);
  if (selectedScript && !choices.some(({ script }) => script.id === selectedScript.id)) {
    choices.push({ script: selectedScript, count: 0 });
  }
  return choices;
}

function scriptMatchStatus(script, text, tone = "ok") {
  return script.nightOrderEstimated
    ? { text: text + "。夜序为推算结果，请在开局前核对原剧本。", tone: "warn" }
    : { text, tone };
}

function getSetupScriptStatus(draft) {
  if (draft.setupError) {
    return { text: draft.setupError, tone: "error" };
  }

  const query = String(draft.scriptQuery || "").trim();
  if (query) {
    const { script, exact, alternatives } = resolveScriptQuery(query);
    if (!script) {
      return { text: `找不到“${query}”，换个名字试试。`, tone: "warn" };
    }
    if (exact) {
      return scriptMatchStatus(script, `将使用：${script.name}`);
    }
    return scriptMatchStatus(script, `将使用：${script.name}（模糊匹配${alternatives ? `，另有 ${alternatives} 个剧本也匹配` : ""}）`, "warn");
  }

  const selected = state.scripts.find((script) => script.id === draft.scriptId);
  return selected
    ? scriptMatchStatus(selected, `已选：${selected.name}`, "chosen")
    : { text: "请选择剧本。", tone: "muted" };
}

function renderSetupScriptStatus(draft) {
  const status = getSetupScriptStatus(draft);
  return `<p id="setupScriptStatus" class="notes-setup-script-status notes-setup-script-status--${status.tone}" aria-live="polite">${escapeHtml(status.text)}</p>`;
}

function renderSetupScriptPicker(notes, draft) {
  const choices = getSetupScriptChoices(notes.games, draft.scriptId);
  return `
    <div class="notes-setup-scripts">
      <div class="notes-setup-script-chips" role="group" aria-label="常用剧本">
        ${choices
          .map(({ script, count }) => {
            const selected = script.id === draft.scriptId;
            return `
              <button
                type="button"
                class="notes-setup-script-chip${selected ? " is-selected" : ""}"
                data-notes-action="select-setup-script"
                data-script-id="${escapeHtml(script.id)}"
                aria-pressed="${selected ? "true" : "false"}"
                data-focus-key="setup-script:${escapeHtml(script.id)}"
              >
                <strong>${escapeHtml(script.name)}</strong>
                ${count ? `<small>${count} 局</small>` : ""}
              </button>
            `;
          })
          .join("")}
      </div>
      <label class="notes-setup-search">
        ${icon("search")}
        <span class="visually-hidden">更多剧本</span>
        <input
          type="search"
          id="setupScriptQuery"
          name="scriptQuery"
          data-setup-field="scriptQuery"
          value="${escapeHtml(draft.scriptQuery || "")}"
          list="scriptNameList"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="搜索其他剧本名"
        />
      </label>
      ${renderScriptNameDatalist()}
      ${renderSetupScriptStatus(draft)}
    </div>
  `;
}

function renderSetupFabledBlock(draft) {
  const isScriptMode = !isCustomRoleGame(draft) && !isFreeRoleGame(draft);
  if (isScriptMode && !getSetupFabledRoleOptions(draft).length) {
    return `<p class="notes-setup-more-note">${draft.scriptId ? "该剧本没有传奇角色。" : "选好剧本后显示剧本自带的传奇角色。"}</p>`;
  }
  return renderFabledRoleBuilder(draft);
}

function getSetupMoreSummary(draft, displayTitle) {
  const fabledCount = isCustomRoleGame(draft) || isFreeRoleGame(draft)
    ? getCustomRoleOptionsFromIds(draft.fabledRoleIds, isFabledRole).length
    : getSetupFabledRoleOptions(draft).length;
  return `${displayTitle}${fabledCount ? ` · 传奇 ${fabledCount}` : ""}`;
}

// Typing in 更多剧本 must not re-render the page (that would drop focus), so the parts that depend on
// the chosen script are patched in place.
export function refreshSetupScriptSelection({ scriptChanged = true } = {}) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const status = document.querySelector("#setupScriptStatus");
  if (status) {
    // Update the aria-live region in place; replacing the node would stop screen readers announcing it.
    const { text, tone } = getSetupScriptStatus(draft);
    status.textContent = text;
    status.className = `notes-setup-script-status notes-setup-script-status--${tone}`;
  }
  document.querySelectorAll(".notes-setup-script-chip").forEach((chip) => {
    const selected = chip.dataset.scriptId === draft.scriptId;
    chip.classList.toggle("is-selected", selected);
    chip.setAttribute("aria-pressed", selected ? "true" : "false");
  });
  const fabledSlot = scriptChanged ? document.querySelector("#setupFabledSlot") : null;
  if (fabledSlot) {
    fabledSlot.innerHTML = renderSetupFabledBlock(draft);
  }
  const summary = document.querySelector("#setupMoreSummary");
  if (summary) {
    const notes = ensureNotesState();
    const displayTitle = String(draft.title || "").trim() || `第 ${notes.games.length + 1} 局`;
    summary.textContent = getSetupMoreSummary(draft, displayTitle);
  }
}

function renderSetupCount(draft) {
  const config = getStandardSetup(draft.playerCount);
  const step = (name, label, delta) =>
    `<button type="button" class="notes-setup-step" data-notes-action="step-player-count" data-step="${delta}" data-focus-key="player-count:${delta}" aria-label="${label}" ${draft.playerCount + delta < 5 || draft.playerCount + delta > 15 ? "disabled" : ""}>${icon(name)}</button>`;
  return `
    <div class="notes-setup-count">
      <label>
        <span class="visually-hidden">人数</span>
        <select name="playerCount" data-setup-field="playerCount" data-focus-key="player-count">
          ${Array.from({ length: 11 }, (_, index) => {
            const count = index + 5;
            return `<option value="${count}"${count === draft.playerCount ? " selected" : ""}>${count} 人</option>`;
          }).join("")}
        </select>
      </label>
      <p>${["townsfolk", "outsider", "minion", "demon"]
        .map((type) => `<span data-type="${type}">${escapeHtml(typeLabels[type])} ${config[type]}</span>`)
        .join(" ")}</p>
      ${step("minus", "减一人", -1)}
      ${step("create", "加一人", 1)}
    </div>
  `;
}

// The seats of the table. The player taps their own; the storyteller has none.
function renderSetupDial(draft) {
  const isStoryteller = draft.mode === "storyteller";
  const own = isStoryteller ? 0 : draft.selfSeat;
  const count = draft.playerCount;
  return `
    <div class="notes-dial notes-setup-dial" data-seat-count="${count}" role="group" aria-label="自己所在位置">
      ${renderDialFace(own ? getSeatAngle(own - 1, count) : null)}
      <div class="notes-dial-centre">${own ? `<strong>${own} 号</strong><span>你坐这里</span>` : "<strong>说书人</strong><span>不占座位</span>"}</div>
      ${Array.from({ length: count }, (_, index) => {
        const seat = index + 1;
        const angle = getSeatAngle(index, count);
        return isStoryteller
          ? `<span class="notes-dial-seat" data-seat-angle="${angle}"><b>${seat}</b></span>`
          : `<button type="button" class="notes-dial-seat${seat === own ? " is-selected" : ""}" data-seat-angle="${angle}" data-notes-action="set-self-seat" data-seat="${seat}" data-focus-key="self-seat:${seat}" aria-pressed="${seat === own ? "true" : "false"}" aria-label="${seat} 号"><b>${seat}</b></button>`;
      }).join("")}
    </div>
  `;
}

/** 创建对局. What is chosen sits in the draft (ui.setupDraft), nothing is a game before 创建并进入对局. */
export function renderSetupPage(notes) {
  const draft = notes.ui.setupDraft || createDefaultSetupDraft();
  const displayTitle = String(draft.title || "").trim() || `第 ${notes.games.length + 1} 局`;
  // Keep 更多设置 open across re-renders (e.g. after toggling a fabled role inside it).
  const moreOpen = Boolean(document.querySelector("#notesSetupMore")?.open);

  document.title = "创建对局房间";
  app.innerHTML = `
    <section class="notes-setup">
      ${renderPageBar({ title: "创建对局", back: "go-home", backLabel: "返回对局列表" })}
      ${renderNotesSaveAlert("setup")}
      <form id="notesSetupForm" class="notes-setup-form" novalidate>
        <div class="notes-setup-main">
          ${renderChoices({ label: "记录视角", options: noteModeOptions.map(({ value, label }) => ({ value, label: `我是${label}` })), active: draft.mode, action: "set-setup-mode", attribute: "data-mode" })}
          ${renderSetupRoleSource(draft)}
          ${
            isFreeRoleGame(draft)
              ? ""
              : isCustomRoleGame(draft)
              ? `
                <label class="note-field note-field--wide">
                  <span>名称</span>
                  <input
                    name="scriptName"
                    data-setup-field="scriptName"
                    value="${escapeHtml(draft.scriptName)}"
                    autocomplete="off"
                    placeholder="${escapeHtml(CUSTOM_ROLE_SOURCE_NAME)}"
                  />
                </label>
                ${renderCustomRoleBuilder(draft)}
              `
              : renderSetupScriptPicker(notes, draft)
          }
        </div>
        <div class="notes-setup-table">
          ${renderSetupCount(draft)}
          ${renderSetupDial(draft)}
        </div>
        <div class="notes-setup-extras">
          ${renderRoster(draft, notes.games[0], getNotesSpaceId())}
          <details id="notesSetupMore" class="notes-setup-more"${moreOpen ? " open" : ""}>
            <summary>
              <strong>更多设置</strong>
              <span id="setupMoreSummary">${escapeHtml(getSetupMoreSummary(draft, displayTitle))}</span>
              ${icon("next")}
            </summary>
            <div class="notes-setup-more-body">
              <label class="note-field note-field--wide">
                <span>局名</span>
                <input
                  name="title"
                  data-setup-field="title"
                  value="${escapeHtml(displayTitle)}"
                  autocomplete="off"
                />
              </label>
              <div id="setupFabledSlot">${renderSetupFabledBlock(draft)}</div>
            </div>
          </details>
          ${notes.ui.setupDraftDirty ? '<button type="button" class="notes-setup-reset" data-notes-action="reset-setup">清空重填</button>' : ""}
        </div>
        <div class="notes-setup-footer">
          ${
            draft.setupError && draft.scriptMode !== "script"
              ? `<p class="notes-setup-script-status notes-setup-script-status--error" role="alert">${escapeHtml(draft.setupError)}</p>`
              : ""
          }
          <button type="button" class="primary-link" data-notes-action="create-game">创建并进入对局</button>
        </div>
      </form>
    </section>
  `;
}
