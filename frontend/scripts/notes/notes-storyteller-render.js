import { getJinxesForRoleIds } from "../catalog-helpers.js";
import { getClaimRoleOptions, getGameScript, getRoomFabledRoleOptions, isCustomRoleGame } from "../notes-claims.js";
import { createDefaultStorytellerState, getDraftOrPlayer } from "../notes-state.js";
import { noteAlignmentOptions, noteConditionOptions, noteStatusOptions, state, typeLabels } from "../state.js";
import { escapeHtml, getOptionLabel, renderSelectOptions } from "../utils.js";
import { formatPhaseLabel, getAliveCount, getPlayerLabel, getResidentPlayers, getStandardSetup, getTotalPlayerCount, getTravellerPlayers, isTravellerPlayer } from "./notes-core.js";
import { renderPlayerCycleField } from "./notes-player-render.js";
import { getRoleInfoPhaseRowLabel } from "./notes-role-info-form.js";
import { renderAcquiredAbilities } from "./notes-acquired-render.js";
import { getAcquiredAbilitySummary } from "./notes-acquired-abilities.js";
import { getDeathBadge, isGhostVoteUsed } from "./notes-death.js";
import { renderDeathEditor } from "./notes-death-render.js";
import { ensureRoleInfoMatchesClaim, formatRoleInfoPairText, formatRoleInfoRowTexts, getRoleInfoNode, getRoleInfoRows } from "./notes-role-info.js";
import { getAssignedSetupAlertRoles, getRoleByLooseName, getCoverNotes, getOverlayMarkers, getRoleSetupNotes, getScriptIdentityOverlayRoles } from "./notes-storyteller-actions.js";
import { asOverlayRole, findOverlayRole, getShownAlignment, splitMarkers } from "./notes-overlay-role.js";
import { getAllowedSetup, isCoveringRole, isRandomAssignableRole } from "./notes-setup-planner.js";
import { renderNotesSheet } from "./notes-sheet.js";
import { isStoryShielded } from "./notes-story-shield.js";
import { getLikelyEnding } from "./notes-storyteller-ending.js";
import { isInfoNight } from "./notes-storyteller-evil-info.js";
import { getStepHint, getStepNote, renderGuide, renderNightRecord } from "./notes-storyteller-guide.js";
import { describePhaseMarks } from "./notes-storyteller-guide-marks.js";
import { getNightOrderRoles } from "./notes-storyteller-night-order.js";
import { renderDaybreakBar, renderEndedBar, renderEndingHint, renderHeirBar, renderNightfallBar } from "./notes-storyteller-phase-bar.js";
import { getDemonHeirs, getHeirInPlace, isSuccessionOpen } from "./notes-storyteller-succession.js";
import { countAssigned, isSeatEditorBeside, isSettingUp } from "./notes-storyteller-view.js";
import { roomLabel } from "../rooms/status.js";

export { nightProgress, runNightGuide, updateNightGuideDraft } from "./notes-storyteller-guide.js";
export { getNightDormantReason } from "./notes-storyteller-night-order.js";

const storytellerAlignmentOptions = [
  { value: "good", label: "好" },
  { value: "evil", label: "坏" },
];

const storytellerStatusOptions = [
  { value: "alive", label: "存活" },
  { value: "night-dead", label: "死亡（非处决）" },
  { value: "executed", label: "处决" },
];

const storytellerConditionOptions = [
  { value: "sober", label: "清醒" },
  { value: "poisoned", label: "中毒" },
  { value: "drunk", label: "醉酒" },
];

function getStorytellerState(game) {
  return {
    ...createDefaultStorytellerState(),
    ...(game?.storyteller || {}),
    bluffs: Array.isArray(game?.storyteller?.bluffs)
      ? game.storyteller.bluffs
      : [],
  };
}

function getStorytellerRole(player, game) {
  return getRoleByLooseName(player?.trueRole, game);
}

const getAlignment = (player, game) => getShownAlignment(player, (name) => getRoleByLooseName(name, game));

function getRoleBadgeClass(role) {
  return `story-role-badge story-role-badge--${escapeHtml(role?.type || "unknown")}`;
}

function getStorytellerSetupSummary(game) {
  const standard = getStandardSetup(game.playerCount);
  // A 是X marker (酒鬼 ...) takes X's place in the setup, not that of the role the player believes in.
  const inPlay = getResidentPlayers(game)
    .map((player) => findOverlayRole(player, (name) => getRoleByLooseName(name, game)) || getStorytellerRole(player, game))
    .filter(Boolean);
  const counts = Object.fromEntries(Object.keys(standard).map((type) => [type, inPlay.filter((role) => role.type === type).length]));
  // 男爵, 教父 or a fabled 哨兵 change how many there may be.
  // Without a script to go by (or one that is not here) every character can be chosen: that says nothing about this game.
  const onScript = isCustomRoleGame(game) || getGameScript(game) ? getClaimRoleOptions(game) : [];
  const allowed = getAllowedSetup([...inPlay, ...getRoomFabledRoleOptions(game)], game.playerCount, counts, onScript);

  const setupRows = Object.keys(standard).map((type) => ({
    type,
    label: typeLabels[type],
    expected: allowed[type],
    actual: counts[type],
    ok: allowed[type].includes(counts[type]),
    isStandard: counts[type] === standard[type],
  }));
  const travellerCount = getTravellerPlayers(game).length;
  return travellerCount
    ? [...setupRows, { type: "traveller", label: typeLabels.traveller, expected: [travellerCount], actual: travellerCount, ok: true, isStandard: true }]
    : setupRows;
}

/** The number there is with what it may be: 「2/2」, 「1（应为 0 或 2）」, 「1（应为 0~6）」. */
function formatCount({ actual, expected }) {
  if (!expected.length) return `${actual}（人数不够）`;
  if (expected.length === 1) return `${actual}/${expected[0]}`;
  const [first] = expected;
  const isRange = expected.length > 2 && expected.every((number, index) => number === first + index);
  return `${actual}（应为 ${isRange ? `${first}~${expected.at(-1)}` : expected.join(" 或 ")}）`;
}

function renderSetupCounts(setup) {
  return `
    <div class="story-setup-counts">
      ${setup.map((item) => `
        <span class="story-count${item.ok ? " is-ok" : " is-warn"}">
          ${escapeHtml(item.label)} ${formatCount(item)}
        </span>`).join("")}
    </div>`;
}

const countBluffs = (storyteller) => storyteller.bluffs.filter((value) => String(value || "").trim()).length;

function renderStorytellerSetupChecklist(game, storyteller, setup) {
  const residents = getResidentPlayers(game);
  const assignedCount = countAssigned(game);
  const countsMatch = setup.every((item) => item.ok);
  const matchText = setup.every((item) => item.isStandard) ? "类型人数符合标准配置" : "类型人数符合配置（含角色增减）";
  const bluffCount = countBluffs(storyteller);
  const specialCount =
    getScriptIdentityOverlayRoles(game).length + getAssignedSetupAlertRoles(game).length;
  const items = [
    {
      ok: assignedCount === residents.length,
      text: `身份分配 ${assignedCount}/${residents.length}`,
    },
    {
      ok: countsMatch,
      text: countsMatch ? matchText : "类型人数需要复核",
    },
    {
      ok: bluffCount === 3,
      text: `恶魔伪装 ${bluffCount}/3`,
    },
    {
      ok: specialCount === 0,
      text: specialCount ? `特殊配置 ${specialCount} 项需人工确认` : "无额外配置提醒",
    },
  ];

  return `
    <section class="story-setup-checklist" aria-label="开局检查清单">
      <strong>开局检查</strong>
      <div>
        ${items
          .map(
            (item) => `
              <span class="${item.ok ? "is-ok" : "is-warn"}">
                ${item.ok ? "✓" : "!"} ${escapeHtml(item.text)}
              </span>
            `,
          )
          .join("")}
      </div>
    </section>
  `;
}

function renderStorytellerPrivacyBar(game) {
  const hidden = isStoryShielded(game);
  return `
    <section class="story-privacy-bar${hidden ? " is-active" : ""}">
      <p>
        <strong>${hidden ? "私密信息已遮挡" : "私密信息可见"}</strong>
        <span>${hidden ? "身份、伪装、标记、夜间流程和时间线里的私密记录均已隐藏。" : "要遮住整页，用右上角的防窥。"}</span>
      </p>
      <div class="story-privacy-actions">
        <button
          type="button"
          class="${hidden ? "primary-link" : "secondary-link"}"
          data-notes-action="toggle-story-privacy"
          aria-pressed="${hidden ? "true" : "false"}"
        >${hidden ? "显示私密信息" : "隐藏私密信息"}</button>
        <button type="button" class="secondary-link" data-notes-action="host-room" data-game-id="${escapeHtml(game.id)}">${escapeHtml(roomLabel(game.id))}</button>
        <button type="button" class="secondary-link" data-notes-action="share-game" data-sheet-trigger="share">分享</button>
        <button type="button" class="secondary-link" data-notes-action="go-home">返回列表</button>
      </div>
    </section>
  `;
}

function getStorytellerMarkerOptions(game) {
  const markers = getScriptIdentityOverlayRoles(game)
    .flatMap(getOverlayMarkers)
    .map((marker) => String(marker || "").trim())
    .filter(Boolean);

  return [...new Set(markers)];
}

function renderStorytellerMarkerButtons(player, game) {
  const markers = getStorytellerMarkerOptions(game);
  if (!markers.length) {
    return "";
  }

  const activeMarkers = new Set(splitMarkers(player.storytellerNotes));
  return `
    <div class="note-tags story-marker-options" aria-label="真实标记">
      ${markers
        .map(
          (marker) => `
            <button
              type="button"
              class="note-tag${activeMarkers.has(marker) ? " active" : ""}"
              data-notes-action="toggle-story-marker"
              data-player-id="${escapeHtml(player.id)}"
              data-marker="${escapeHtml(marker)}"
              aria-pressed="${activeMarkers.has(marker) ? "true" : "false"}"
            >${escapeHtml(marker)}</button>
          `,
        )
        .join("")}
    </div>
  `;
}

function getStorytellerRoleInfoSubject(player) {
  return {
    ...player,
    claim: player.trueRole,
  };
}

function getPlayerChoicePrompt(role, abilityData) {
  const targetNode = getRoleInfoNode(abilityData, "target");
  const meta = abilityData?.abilityMeta || {};
  if (!targetNode.fields.length) {
    return "无需玩家主动选择，按角色能力处理。";
  }

  const firstField = targetNode.fields[0];
  if (["seat", "player", "number"].includes(firstField.type)) {
    return meta.drivenBy === "player" || meta.activationMode === "active"
      ? "问号码。"
      : "记录目标号码。";
  }

  return meta.drivenBy === "player" || meta.activationMode === "active"
    ? `问${firstField.label || "目标"}。`
    : `记录${firstField.label || "目标"}。`;
}

function renderStorytellerNightRecord(item, game, reminder) {
  if (!item.player) {
    return `<p class="story-night-detail-hint">${escapeHtml(reminder || item.role.ability || "按角色能力处理。")}</p>`;
  }

  return `
    <div class="story-night-detail" data-player-id="${escapeHtml(item.player.id)}" data-role-id="${escapeHtml(item.role.id)}">
      ${getStepHint(item) ? `<p class="story-step-hint">${escapeHtml(getStepHint(item))}</p>` : ""}
      <p class="story-night-detail-hint">${escapeHtml(getPlayerChoicePrompt(item.role, item.role.abilityData || null))}</p>
      <p class="story-night-detail-reminder">${escapeHtml(reminder || item.role.ability || "按角色能力处理。")}</p>
      ${renderNightRecord(item, game)}
    </div>
  `;
}

function getStorytellerInfoRecords(game) {
  return game.players.flatMap((player) => {
    const role = getStorytellerRole(player, game);
    const overlayRole = findOverlayRole(player, (name) => getRoleByLooseName(name, game));
    return [
      { player, role, subject: getStorytellerRoleInfoSubject(player) },
      ...(overlayRole ? [{ player, role: overlayRole, subject: asOverlayRole(player, overlayRole) }] : []),
    ];
  }).flatMap(({ player, role, subject }) => {
    if (!role?.abilityData?.abilityMeta?.recordable) {
      return [];
    }

    const roleInfo = ensureRoleInfoMatchesClaim(subject, game);
    const records = [];

    getRoleInfoRows(roleInfo).forEach((row) => {
      const { targetText, resultText } = formatRoleInfoRowTexts(row.target, row.result, role.abilityData);
      const text = formatRoleInfoPairText(targetText, resultText, { target: "选择", result: "告知" });
      if (!text) {
        return;
      }

      records.push({
        id: `${player.id}-${row.phaseType || "x"}${row.phaseNumber}-${row.entryIndex}`,
        player,
        role,
        phaseLabel: getRoleInfoPhaseRowLabel(row.phaseType, row.phaseNumber, row.entryIndex, role.abilityData),
        text,
      });
    });

    return records;
  });
}

function renderStorytellerSetupAlerts(game) {
  const overlayRoles = getScriptIdentityOverlayRoles(game);
  const setupAlertRoles = getAssignedSetupAlertRoles(game);

  if (!overlayRoles.length && !setupAlertRoles.length) {
    return "";
  }

  return `
    <div class="story-setup-alerts">
      ${overlayRoles
        .map((role) => {
          const notes = getRoleSetupNotes(role);
          return `
            <article class="story-setup-alert">
              <strong>${escapeHtml(role.name)} 标记需手动放置</strong>
              <p>${escapeHtml(`标记：${getOverlayMarkers(role).join("、")}。需手动处理。`)}</p>
              ${notes.length ? `<small>${escapeHtml(notes.join("；"))}</small>` : ""}
            </article>
          `;
        })
        .join("")}
      ${setupAlertRoles
        .map((role) => {
          const notes = getRoleSetupNotes(role);
          return `
            <article class="story-setup-alert is-danger">
              <strong>${escapeHtml(role.name)} 会影响开局配置</strong>
              <p>${escapeHtml(
                notes.length
                  ? notes.join("；")
                  : "检查配置人数。",
              )}</p>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}

// Beside the seats somebody's fields are always shown; the sheet belongs to the seat that was tapped.
function getStorytellerSelectedPlayer(game) {
  const { selectedPlayerId, playerSheetOpen } = state.notes.ui;
  const selected = game.players.find((player) => player.id === selectedPlayerId) || null;
  if (isSeatEditorBeside()) return selected || game.players[0] || null;
  return playerSheetOpen ? selected : null;
}

function getStorytellerMarkerTokens(player, game) {
  const tokens = [];
  if (player.status !== "alive") {
    tokens.push(getDeathBadge(player) || getOptionLabel(noteStatusOptions, player.status));
    if (isGhostVoteUsed(game, player)) {
      tokens.push("无票");
    }
  }

  const condition = player.condition === "drunk" ? "drunk" : player.condition;
  if (["poisoned", "drunk"].includes(condition)) {
    tokens.push(getOptionLabel(noteConditionOptions, condition));
  }

  if (player.newRoleFirstNight) {
    tokens.push("新入场首夜");
  }

  splitMarkers(player.storytellerNotes)
    .slice(0, 3)
    .forEach((item) => tokens.push(item));

  return tokens.slice(0, 5);
}

function renderStoryRoleToken(player, game) {
  const role = getStorytellerRole(player, game);
  return `
    <span class="${getRoleBadgeClass(role)}">
      ${escapeHtml(role ? typeLabels[role.type] : "未设")}
    </span>
  `;
}

function renderGrimoireSeat(player, game, index, selectedPlayer) {
  const draft = getDraftOrPlayer(player);
  const role = getStorytellerRole(draft, game);
  const angle = (360 / Math.max(game.players.length, 1)) * index - 90;
  const isSelected = player.id === selectedPlayer?.id;
  const markerTokens = getStorytellerMarkerTokens(draft, game);
  const isTraveller = isTravellerPlayer(player);

  return `
    <button
      type="button"
      class="story-grimoire-seat story-grimoire-seat--${escapeHtml(role?.type || (isTraveller ? "traveller" : "unknown"))}${draft.status === "alive" ? "" : " is-dead"}${isSelected ? " is-selected" : ""}${isTraveller ? " is-traveller" : ""}"
      data-seat-angle="${angle}"
      data-notes-action="select-story-player"
      data-player-id="${escapeHtml(player.id)}"
      ${isSeatEditorBeside() ? `aria-pressed="${isSelected ? "true" : "false"}"` : 'data-sheet-trigger="story-player" aria-haspopup="dialog"'}
    >
      <span class="story-seat-number">${player.seat}</span>
      <span class="story-seat-name">${escapeHtml(player.name || (isTraveller ? "旅行者" : "未命名"))}</span>
      <strong>${escapeHtml(draft.trueRole || "未设置身份")}</strong>
      <span class="story-seat-alignment">${escapeHtml(getOptionLabel(noteAlignmentOptions, getAlignment(draft, game)))}</span>
      <span class="story-seat-markers">
        ${
          markerTokens.length
            ? markerTokens
                .map((token) => `<small>${escapeHtml(token)}</small>`)
                .join("")
            : `<small>无标记</small>`
        }
      </span>
    </button>
  `;
}

function renderGrimoireInspector(player, game) {
  if (!player) {
    return "";
  }

  return `
    <aside class="story-grimoire-inspector" data-player-id="${escapeHtml(player.id)}">
      <div class="story-inspector-title">
        <div>
          <p class="eyebrow">座位 ${player.seat}</p>
          <h3>${escapeHtml(player.name || `${player.seat}号位`)}</h3>
        </div>
        ${renderStoryRoleToken(getDraftOrPlayer(player), game)}
      </div>
      ${renderInspectorFields(player, game)}
    </aside>
  `;
}

// The same fields where the page has no room beside the seats: a sheet over it, opened by the seat. It covers the
// page's 防窥, so it has its own.
function renderStoryPlayerSheet(player, game) {
  return renderNotesSheet({
    id: "story-player",
    label: `${player.seat}号位`,
    title: `${player.seat}号位${player.name ? ` · ${escapeHtml(player.name)}` : ""}`,
    closeAction: "close-story-player",
    className: "story-player-sheet",
    scrollKey: `story-player:${player.id}`,
    body: `
      <div class="story-grimoire-inspector" data-player-id="${escapeHtml(player.id)}">
        <div class="story-inspector-title">
          ${renderStoryRoleToken(getDraftOrPlayer(player), game)}
          <button type="button" class="secondary-link" data-notes-action="privacy">防窥</button>
        </div>
        ${renderInspectorFields(player, game)}
      </div>
    `,
  });
}

function renderInspectorFields(player, game) {
  const draft = getDraftOrPlayer(player);
  const role = getStorytellerRole(draft, game);
  const alignment = getAlignment(draft, game);
  // Most changes draw the page again: the control that was used keeps the focus (renderGamePage in notes-shell.js).
  const focusKey = (field) => `data-focus-key="${escapeHtml(`story-player:${player.id}:${field}`)}"`;

  return `
      <div class="story-inspector-grid">
        <label class="note-field">
          <span>真实身份</span>
          <input
            data-player-id="${escapeHtml(player.id)}"
            data-field="trueRole"
            ${focusKey("trueRole")}
            list="roleNameList"
            value="${escapeHtml(draft.trueRole)}"
            placeholder="输入或搜索身份"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
          />
        </label>
        <label class="note-field">
          <span>真实阵营</span>
          <select data-player-id="${escapeHtml(player.id)}" data-field="trueAlignment" ${focusKey("trueAlignment")}>
            ${renderSelectOptions(storytellerAlignmentOptions, ["good", "evil"].includes(alignment) ? alignment : "good")}
          </select>
        </label>
      </div>
      <div class="story-inspector-grid">
        <label class="note-field">
          <span>真实状态</span>
          <select data-player-id="${escapeHtml(player.id)}" data-field="status" ${focusKey("status")}>
            ${renderSelectOptions(storytellerStatusOptions, ["alive", "night-dead", "executed"].includes(draft.status) ? draft.status : "alive")}
          </select>
        </label>
        <label class="note-field">
          <span>真实醉毒</span>
          <select data-player-id="${escapeHtml(player.id)}" data-field="condition" ${focusKey("condition")}>
            ${renderSelectOptions(storytellerConditionOptions, ["sober", "poisoned", "drunk"].includes(draft.condition) ? draft.condition : "sober")}
          </select>
        </label>
      </div>
      ${renderDeathEditor(draft, game)}
      ${renderStorytellerMarkerButtons(draft, game)}
      ${renderAcquiredAbilities(draft, game, "storyteller")}
      <label class="note-checkbox">
        <input
          type="checkbox"
          data-player-id="${escapeHtml(player.id)}"
          data-field="newRoleFirstNight"
          ${focusKey("newRoleFirstNight")}
          ${draft.newRoleFirstNight ? "checked" : ""}
        />
        <span>新入场首夜</span>
      </label>
      <label class="note-field note-field--wide">
        <span>提醒标记</span>
        <input
          data-player-id="${escapeHtml(player.id)}"
          data-field="storytellerNotes"
          value="${escapeHtml(draft.storytellerNotes)}"
          placeholder="中毒、保护、红鲱鱼"
        />
      </label>
      <div class="story-inspector-ability">
        <strong>${escapeHtml(draft.trueRole || "未设置身份")}</strong>
        <small class="notes-acquired-summary">${escapeHtml(getAcquiredAbilitySummary(draft, game, "storyteller"))}</small>
        <p>${escapeHtml(role?.ability || "选择身份后显示能力。")}</p>
      </div>
  `;
}

// 随机分配, what to check and to place by hand, 伪装 and 智能身份配置: everything about the setup but the seats themselves.
function renderSetupControls(game, setup, { canStart = false } = {}) {
  const storyteller = getStorytellerState(game);
  const assigned = countAssigned(game);
  const isComplete = assigned === getResidentPlayers(game).length;
  // 随机分配 stays the first button whatever has been dealt: tapped again and again, it must not turn into 开始首夜.
  return `
    <div class="story-toolbar-actions">
      <button type="button" class="${isComplete ? "secondary-link" : "primary-link"}" data-notes-action="random-assign-roles">随机分配</button>
      <button type="button" class="secondary-link" data-notes-action="clear-assignments">清空</button>
      ${canStart && assigned ? `<button type="button" class="${isComplete ? "primary-link" : "secondary-link"} story-setup-start" data-notes-action="start-first-night">开始首夜</button>` : ""}
    </div>
    <div class="story-grimoire-meta">
      ${renderSetupCounts(setup)}
      ${renderStorytellerSetupChecklist(game, storyteller, setup)}
      <div class="story-grimoire-bluffs">
        <span>恶魔伪装</span>
        ${Array.from({ length: 3 }, (_, index) => `
          <input
            list="roleNameList"
            data-storyteller-bluff="${index}"
            value="${escapeHtml(storyteller.bluffs[index] || "")}"
            placeholder="伪装 ${index + 1}"
            aria-label="恶魔伪装 ${index + 1}"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
          />
        `).join("")}
      </div>
      ${renderStorytellerSetupAlerts(game)}
    </div>
    ${renderPlanner(game)}
  `;
}

function renderSetupPanel(game) {
  return `
    <section class="story-console-panel story-setup-panel">
      <div class="story-panel-header">
        <div>
          <p class="eyebrow">开局</p>
          <h2>分配身份</h2>
        </div>
      </div>
      <p class="story-setup-hint">随机分配，或点下面的座位逐个选身份。</p>
      ${renderSetupControls(game, getStorytellerSetupSummary(game), { canStart: true })}
    </section>
  `;
}

// What still has to be put right, for the line that stays on the page when the setup is folded away. 特殊配置 is not in
// it: a script with 酒鬼 always has such a reminder, and one that asks for something shows in the counts as well.
function getSetupProblems(game, setup) {
  const missing = getResidentPlayers(game).length - countAssigned(game);
  if (missing) return [`${missing} 人还没有身份`];
  const bluffs = countBluffs(getStorytellerState(game));
  return [
    ...setup.filter((item) => !item.ok).map((item) => `${item.label} ${formatCount(item)}`),
    ...(isInfoNight(game) && bluffs < 3 ? [`恶魔伪装 ${bluffs}/3`] : []),
  ];
}

// The setup once the game is under way.
function renderSetupFold(game) {
  const setup = getStorytellerSetupSummary(game);
  const problems = getSetupProblems(game, setup);
  return `
    <details class="story-setup-fold" data-details-key="story-setup">
      <summary>
        <strong>开局配置</strong>
        ${problems.length
          ? problems.map((text) => `<span class="story-count is-warn">! ${escapeHtml(text)}</span>`).join("")
          : `<span>${escapeHtml(setup.map((item) => `${item.label} ${item.actual}`).join(" · "))}</span>`}
      </summary>
      <div class="story-setup-fold-body">${renderSetupControls(game, setup)}</div>
    </details>
  `;
}

function renderStorytellerGrimoire(game, settingUp) {
  const selectedPlayer = getStorytellerSelectedPlayer(game);
  const isBeside = isSeatEditorBeside();
  const storyteller = getStorytellerState(game);

  return `
    <section class="story-grimoire-panel">
      <div class="story-grimoire-header">
        <div>
          <p class="eyebrow">说书人魔典</p>
          <h2>桌面局势</h2>
        </div>
        <div class="story-toolbar-actions">
          <button type="button" class="secondary-link" data-notes-action="open-board">打开同设备公共屏幕</button>
        </div>
      </div>

      ${settingUp ? "" : renderSetupFold(game)}

      <div class="story-grimoire-layout">
        <div class="story-grimoire-board" aria-label="说书人魔典座位盘">
          <div class="story-grimoire-center">
            <span>${escapeHtml(formatPhaseLabel(game.phaseType, game.phaseNumber))}</span>
            <strong>${getAliveCount(game)} / ${getTotalPlayerCount(game)}</strong>
            <small>${escapeHtml(game.scriptName || "未选剧本")}</small>
          </div>
          ${game.players
            .map((player, index) =>
              renderGrimoireSeat(player, game, index, selectedPlayer),
            )
            .join("")}
        </div>
        ${isBeside ? renderGrimoireInspector(selectedPlayer, game) : ""}
      </div>
      ${!isBeside && selectedPlayer ? renderStoryPlayerSheet(selectedPlayer, game) : ""}

      <label class="note-field note-field--wide">
        <span>开局备注</span>
        <textarea
          data-storyteller-field="setupNotes"
          rows="3"
          placeholder="酒鬼以为什么身份、红鲱鱼、特殊配置、第一天要记的裁量"
        >${escapeHtml(storyteller.setupNotes)}</textarea>
      </label>
    </section>
  `;
}

function renderStorytellerSetupTools(game) {
  const setup = getStorytellerSetupSummary(game);
  const storyteller = getStorytellerState(game);

  return `
    <section class="story-console-panel">
      <div class="story-panel-header">
        <div>
          <p class="eyebrow">身份分配</p>
          <h2>开局控制</h2>
        </div>
        <div class="story-toolbar-actions">
          <button type="button" class="primary-link" data-notes-action="random-assign-roles">随机分配</button>
          <button type="button" class="secondary-link" data-notes-action="clear-assignments">清空</button>
        </div>
      </div>
      ${renderSetupCounts(setup)}
      ${renderStorytellerSetupAlerts(game)}
      <div class="story-bluffs-grid">
        ${Array.from({ length: 3 }, (_, index) => `
          <label class="note-field">
            <span>恶魔伪装 ${index + 1}</span>
            <input
              list="roleNameList"
              data-storyteller-bluff="${index}"
              value="${escapeHtml(storyteller.bluffs[index] || "")}"
              placeholder="留空或手动指定"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
            />
          </label>
        `).join("")}
      </div>
      <label class="note-field note-field--wide">
        <span>开局备注</span>
        <textarea
          data-storyteller-field="setupNotes"
          rows="3"
          placeholder="酒鬼以为什么身份、红鲱鱼、特殊配置、第一天要记的裁量"
        >${escapeHtml(storyteller.setupNotes)}</textarea>
      </label>
    </section>
  `;
}

function renderStorytellerManualRows(game) {
  return game.players
    .map((player) => {
      const draft = getDraftOrPlayer(player);
      const role = getStorytellerRole(draft, game);
      return `
        <article class="story-player-row">
          <div class="story-player-seat">
            <strong>${player.seat}</strong>
            <span>${escapeHtml(player.name || "未命名")}</span>
          </div>
          <label class="note-field">
            <span>真实身份</span>
            <input
              data-player-id="${escapeHtml(player.id)}"
              data-field="trueRole"
              list="roleNameList"
              value="${escapeHtml(draft.trueRole)}"
              placeholder="手动设置"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
            />
          </label>
          <label class="note-field">
            <span>真实阵营</span>
            <select data-player-id="${escapeHtml(player.id)}" data-field="trueAlignment">
              ${renderSelectOptions(noteAlignmentOptions, getAlignment(draft, game))}
            </select>
          </label>
          <div class="story-row-cycles">
            ${renderPlayerCycleField(draft, "status", "状态")}
            ${renderPlayerCycleField(draft, "condition", "醉/毒")}
          </div>
          <label class="note-checkbox">
            <input
              type="checkbox"
              data-player-id="${escapeHtml(player.id)}"
              data-field="newRoleFirstNight"
              ${draft.newRoleFirstNight ? "checked" : ""}
            />
            <span>新入场首夜</span>
          </label>
          <label class="note-field note-field--wide">
            <span>标记与备注</span>
            <input
              data-player-id="${escapeHtml(player.id)}"
              data-field="storytellerNotes"
              value="${escapeHtml(draft.storytellerNotes)}"
              placeholder="中毒、保护、被选中、一次性能力已用"
            />
          </label>
          <span class="${getRoleBadgeClass(role)}">${escapeHtml(role ? typeLabels[role.type] : "未设")}</span>
        </article>
      `;
    })
    .join("");
}

function renderStorytellerManualPanel(game) {
  return `
    <section class="story-console-panel">
      <div class="story-panel-header">
        <div>
          <p class="eyebrow">手动设置</p>
          <h2>座位与状态</h2>
        </div>
      </div>
      <div class="story-player-list">
        ${renderStorytellerManualRows(game)}
      </div>
    </section>
  `;
}

function renderNightOrderPanel(game, settingUp = false) {
  const nightRoles = getNightOrderRoles(game);
  const estimated = getGameScript(game)?.nightOrderEstimated
    ? '<p class="notes-setup-script-status notes-setup-script-status--warn">夜序为推算结果，请按原剧本核对后唤醒玩家。</p>'
    : "";
  // At night the guide is the one place to record: it walks the same roles as the list below, which stays for
  // the day (abilities used by day, tonight's order), for a game without assigned roles and for one that is over.
  const guide = game.endedAt ? "" : renderGuide(game, nightRoles);
  if (guide) {
    return `<section class="story-console-panel story-guide-panel">${estimated}${guide}</section>`;
  }

  const daybreakBar = game.phaseType === "night" && !game.endedAt ? renderDaybreakBar(game, { isQuiet: settingUp }) : "";
  return `
    ${settingUp ? "" : daybreakBar}
    <section class="story-console-panel">
      <div class="story-panel-header">
        <div>
          <p class="eyebrow">夜晚流程</p>
          <h2>${game.phaseNumber <= 1 ? "首夜" : "每晚"}助手</h2>
        </div>
      </div>
      ${estimated}
      ${
        nightRoles.length
          ? `
            <div class="story-night-list">
              ${nightRoles
                .map((item) => {
                  const reminder = item.useFirstNightAction
                    ? item.firstReminder || item.otherReminder
                    : item.otherReminder;
                  const playerLabel = item.player
                    ? getPlayerLabel(item.player, game)
                    : typeLabels[item.role.type];
                  const roleTitle = item.player
                    ? `${item.player.seat}号 ${item.role.name}`
                    : item.role.name;
                  return `
                    <details class="story-night-item${item.dormantReason ? " is-dormant" : ""}" data-details-key="${escapeHtml(`story-night:${item.player?.id || ""}:${item.role.id}`)}">
                      <summary>
                        <div>
                          <strong>${escapeHtml(roleTitle)}</strong>
                          <span>${escapeHtml(playerLabel)}${getStepNote(item) ? ` · ${escapeHtml(getStepNote(item))}` : ""}${item.newRoleFirstNight ? " · 新入场" : ""}${
                            item.dormantReason ? ` <em class="story-night-dormant">${escapeHtml(item.dormantReason)}</em>` : ""
                          }</span>
                        </div>
                      </summary>
                      ${renderStorytellerNightRecord(item, game, reminder)}
                    </details>
                  `;
                })
                .join("")}
            </div>
          `
          : `<div class="empty-state">暂无夜晚提醒。</div>`
      }
    </section>
    ${settingUp ? daybreakBar : ""}
  `;
}

function renderPublicBoardPanel(game) {
  const storyteller = getStorytellerState(game);
  const infoRecords = getStorytellerInfoRecords(game);

  return `
    <section class="story-console-panel">
      <div class="story-panel-header">
        <div>
          <p class="eyebrow">玩家信息</p>
          <h2>已告知记录</h2>
        </div>
      </div>
      ${
        infoRecords.length
          ? `
            <div class="story-info-records">
              ${infoRecords
                .map(
                  (record) => `
                    <article class="story-info-record">
                      <strong>${record.player.seat}号 ${escapeHtml(record.role.name)}</strong>
                      <span>${escapeHtml(`${record.phaseLabel}：${record.text}`)}</span>
                    </article>
                  `,
                )
                .join("")}
            </div>
          `
          : `<div class="empty-state">暂无告知记录。</div>`
      }
      <label class="note-field note-field--wide">
        <span>补充记录</span>
        <textarea
          data-storyteller-field="publicNotes"
          rows="3"
          placeholder="已告知信息、提醒、待核对答案"
        >${escapeHtml(storyteller.publicNotes)}</textarea>
      </label>
    </section>
  `;
}

function renderPlanner(game) {
  const plan = game.storyteller?.plan || {};
  const roles = getClaimRoleOptions(game).filter(r => ["townsfolk", "outsider", "minion", "demon"].includes(r.type));
  const pool = roles.filter(isRandomAssignableRole);
  const names = ids => pool.filter(r => ids.includes(r.id)).map(r => r.name).join("、");
  const options = (ids, choices = pool) => choices.map(r =>
    `<option value="${escapeHtml(r.id)}" ${ids?.includes(r.id) ? "selected" : ""}>${escapeHtml(typeLabels[r.type] + " · " + r.name)}</option>`).join("");
  function card({ ids, bluffs, cover }, index) {
    const warnings = getJinxesForRoleIds(ids).map(j => j.name + "：" + j.rule);
    const notes = [...getCoverNotes(cover, game), ...pool.filter(r => ids.includes(r.id)).flatMap(getRoleSetupNotes)];
    return `<article class="story-night-detail">
      <strong>${index === "saved" ? "已保存" : "方案 " + (index + 1)} · ${escapeHtml(names(ids))}</strong>
      <p>推荐伪装：${escapeHtml(names(bluffs) || "暂无")}</p>
      <p>相克：${escapeHtml(warnings.join("；") || "未匹配到已收录规则")}</p>
      ${notes.map(note => `<p>${escapeHtml(note)}</p>`).join("")}
      ${index === "saved" ? "" : `<button type="button" class="secondary-link" data-notes-action="plan-save" data-index="${index}">保存为本局配置</button>`}
      <button type="button" class="secondary-link" data-notes-action="plan-apply" data-index="${index}">复核后随机分配</button>
    </article>`;
  }
  return `<details class="story-planner" data-details-key="story-planner" data-planner>
    <summary>智能身份配置 · ${game.players.filter(p => !isTravellerPlayer(p)).length} 名常驻玩家</summary>
    <p>支持 5–15 人。按标准人数和已收录的人数增减（外来者、爪牙、恶魔）筛选。身份覆盖、相克及其他特殊组合请人工复核。</p>
    <div class="story-night-record-grid">
      <label>指定（多选）<select multiple data-required>${options(plan.required)}</select></label>
      <label>排除（多选）<select multiple data-excluded>${options(plan.excluded, roles.filter(r => isRandomAssignableRole(r) || isCoveringRole(r)))}</select></label>
    </div>
    <button type="button" class="primary-link" data-notes-action="plan-generate">生成候选</button>
    ${plan.saved ? card(plan.saved, "saved") : ""}
    ${plan.candidates?.length === 0 ? "<p>未找到候选，请检查人数、指定与排除冲突或调整角色池后重试。</p>" : ""}
    ${(plan.candidates || []).map(card).join("")}
  </details>`;
}

export function renderStorytellerTab(game) {
  if (game.mode !== "storyteller") {
    return `
      <section class="notes-panel">
        <div class="empty-state">说书人模式下显示控制台。</div>
      </section>
    `;
  }

  const storyteller = getStorytellerState(game);
  if (isStoryShielded(game)) {
    return `
      <div class="story-console">
        ${renderStorytellerPrivacyBar(game)}
        <section class="story-privacy-shield">
          <strong>说书人私密内容已隐藏</strong>
          <p>点「显示私密信息」后恢复魔典、伪装、开局备注和夜间行动。</p>
        </section>
      </div>
    `;
  }

  // First what comes next: giving out the characters, then the night's steps while it is night; by day the grimoire,
  // under the way into the night. Once the game is over, the way to the settlement instead.
  const settingUp = !game.endedAt && isSettingUp(game);
  const isNightFirst = game.phaseType === "night" && !settingUp && !game.endedAt;
  const first = settingUp
    ? renderSetupPanel(game)
    : isNightFirst
      ? renderNightOrderPanel(game)
      : renderNightfallBar(game, { isOwnPage: true, ...describePhaseMarks(game) });
  const isUnderWay = !settingUp && !game.endedAt;
  const ending = isUnderWay ? getLikelyEnding(game) : null;
  // While the guide asks who takes over from the demon who killed himself tonight, 红唇女郎 is among its buttons.
  const heirs = ending?.winner === "good" && !isSuccessionOpen(game) ? getDemonHeirs(game) : {};
  const heir = isUnderWay ? getHeirInPlace(game) : null;
  return `
    <div class="story-console">
      ${renderStorytellerPrivacyBar(game)}
      ${game.endedAt ? renderEndedBar(game) : ""}
      ${ending && ending.key !== state.notes.ui.ignoredEnding ? renderEndingHint(ending, heirs) : ""}
      ${heir ? renderHeirBar(heir) : ""}
      ${first}
      ${renderStorytellerGrimoire(game, settingUp)}
      ${isNightFirst ? "" : renderNightOrderPanel(game, settingUp)}
      ${renderPublicBoardPanel(game)}
    </div>
  `;
}
