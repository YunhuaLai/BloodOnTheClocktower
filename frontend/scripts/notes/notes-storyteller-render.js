import { getRoleById, getJinxesForRoleIds } from "../catalog-helpers.js";
import { getClaimRoleOptions, getGameScript } from "../notes-claims.js";
import { clampNumber, createDefaultStorytellerState, getDraftOrPlayer } from "../notes-state.js";
import { noteAlignmentOptions, noteConditionOptions, noteStatusOptions, state, typeLabels } from "../state.js";
import { escapeHtml, getOptionLabel, renderSelectOptions } from "../utils.js";
import { formatPhaseLabel, getAliveCount, getMaxSeatNumber, getPlayerLabel, getStandardSetup, getTotalPlayerCount, getTravellerPlayers, isTravellerPlayer } from "./notes-core.js";
import { renderPlayerCycleField } from "./notes-player-render.js";
import { renderRoleInfoForm } from "./notes-role-info-fields.js";
import { buildRoleInfoForm, getRoleInfoPhaseRowLabel } from "./notes-role-info-form.js";
import { renderAcquiredAbilities } from "./notes-acquired-render.js";
import { findRoleInfoRecord } from "./notes-role-info-records.js";
import { createTruthRowRenderer } from "./notes-storyteller-truth-render.js";
import { getAcquiredAbilitySummary } from "./notes-acquired-abilities.js";
import { getDeathBadge, isGhostVoteUsed } from "./notes-death.js";
import { renderDeathEditor } from "./notes-death-render.js";
import { ensureRoleInfoMatchesClaim, formatRoleInfoPairText, formatRoleInfoRowTexts, getRoleInfoNode, getRoleInfoRows } from "./notes-role-info.js";
import { getAssignedSetupAlertRoles, getRoleByLooseName, getRoleGlobalMarkers, getRoleSetupNotes, getScriptIdentityOverlayRoles } from "./notes-storyteller-actions.js";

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

function getRoleBadgeClass(role) {
  return `story-role-badge story-role-badge--${escapeHtml(role?.type || "unknown")}`;
}

function getStorytellerSetupSummary(game) {
  const config = getStandardSetup(game.playerCount);
  const counts = game.players.filter((player) => !isTravellerPlayer(player)).reduce(
    (result, player) => {
      const role = getStorytellerRole(player, game);
      if (role?.type && result[role.type] !== undefined) {
        result[role.type] += 1;
      }
      return result;
    },
    { townsfolk: 0, outsider: 0, minion: 0, demon: 0 },
  );

  const setupRows = ["townsfolk", "outsider", "minion", "demon"].map((type) => ({
    type,
    label: typeLabels[type],
    expected: config[type],
    actual: counts[type],
  }));
  const travellerCount = getTravellerPlayers(game).length;
  return travellerCount
    ? [...setupRows, { type: "traveller", label: typeLabels.traveller, expected: travellerCount, actual: travellerCount }]
    : setupRows;
}

function renderStorytellerSetupChecklist(game, storyteller, setup) {
  const residents = game.players.filter((player) => !isTravellerPlayer(player));
  const assignedCount = residents.filter((player) =>
    Boolean(String(player.trueRole || "").trim()),
  ).length;
  const countsMatch = setup
    .filter((item) => item.type !== "traveller")
    .every((item) => item.actual === item.expected);
  const bluffCount = (storyteller.bluffs || []).filter((value) =>
    Boolean(String(value || "").trim()),
  ).length;
  const specialCount =
    getScriptIdentityOverlayRoles(game).length + getAssignedSetupAlertRoles(game).length;
  const items = [
    {
      ok: assignedCount === residents.length,
      text: `身份分配 ${assignedCount}/${residents.length}`,
    },
    {
      ok: countsMatch,
      text: countsMatch ? "类型人数符合标准配置" : "类型人数需要复核",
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

function renderStorytellerPrivacyBar(storyteller) {
  const hidden = Boolean(storyteller.privacyShield);
  return `
    <section class="story-privacy-bar${hidden ? " is-active" : ""}">
      <div>
        <strong>${hidden ? "私密信息已遮挡" : "私密信息可见"}</strong>
        <span>${hidden ? "身份、伪装、标记和夜间流程均已隐藏。" : "递手机或共享屏幕前建议开启遮罩。"}</span>
      </div>
      <div class="story-privacy-actions">
        <button
          type="button"
          class="${hidden ? "primary-link" : "secondary-link"}"
          data-notes-action="toggle-story-privacy"
          aria-pressed="${hidden ? "true" : "false"}"
        >${hidden ? "显示私密信息" : "开启隐私遮罩"}</button>
        <button type="button" class="secondary-link" data-notes-action="share-game" data-sheet-trigger="share">分享</button>
        <button type="button" class="secondary-link" data-notes-action="go-home">返回房间</button>
      </div>
    </section>
  `;
}

function getStorytellerMarkerOptions(game) {
  const markers = getScriptIdentityOverlayRoles(game)
    .flatMap((role) => {
      const globalMarkers = getRoleGlobalMarkers(role);
      return globalMarkers.length ? globalMarkers : [`是${role.name}`];
    })
    .map((marker) => String(marker || "").trim())
    .filter(Boolean);

  return [...new Set(markers)];
}

function getStorytellerNoteTokens(value) {
  return String(value || "")
    .split(/[，,、；;\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function renderStorytellerMarkerButtons(player, game) {
  const markers = getStorytellerMarkerOptions(game);
  if (!markers.length) {
    return "";
  }

  const activeMarkers = new Set(getStorytellerNoteTokens(player.storytellerNotes));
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

  const draft = getDraftOrPlayer(item.player);
  const subject = getStorytellerRoleInfoSubject(draft);
  const abilityData = item.role.abilityData || null;
  const roleInfo = ensureRoleInfoMatchesClaim(subject, game);
  const form = buildRoleInfoForm({ abilityData, roleInfo, player: draft, game, scope: "current" });
  const renderRowExtra = createTruthRowRenderer({
    abilityData,
    sourceRole: item.role,
    source: draft,
    game,
    resolveRole: (name) => getRoleByLooseName(name, game),
    rows: getRoleInfoRows(roleInfo),
    getEntries: (row) => {
      const record = findRoleInfoRecord(roleInfo, row.phaseType, row.phaseNumber);
      return {
        target: record?.targetEntries?.[row.entryIndex] || {},
        result: record?.resultEntries?.[row.entryIndex] || {},
      };
    },
  });
  const hasRecordFields = form.rows.length > 0;

  return `
    <div class="story-night-detail" data-player-id="${escapeHtml(item.player.id)}">
      <p class="story-night-detail-hint">${escapeHtml(getPlayerChoicePrompt(item.role, abilityData))}</p>
      <p class="story-night-detail-reminder">${escapeHtml(reminder || item.role.ability || "按角色能力处理。")}</p>
      ${
        hasRecordFields
          ? `
            <div class="story-night-record-grid">
              ${renderRoleInfoForm(form, {
                game,
                maxSeat: clampNumber(getMaxSeatNumber(game) || 15, 1, 25),
                hint: "玩家选择 / 给出的信息",
                playerId: item.player.id,
                className: "story-night-record-section",
                renderRowExtra,
              })}
            </div>
          `
          : ""
      }
    </div>
  `;
}

function getStorytellerInfoRecords(game) {
  return game.players.flatMap((player) => {
    const role = getStorytellerRole(player, game);
    if (!role?.abilityData?.abilityMeta?.recordable) {
      return [];
    }

    const subject = getStorytellerRoleInfoSubject(player);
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
          const markers = getRoleGlobalMarkers(role);
          const notes = getRoleSetupNotes(role);
          return `
            <article class="story-setup-alert">
              <strong>${escapeHtml(role.name)} 标记需手动放置</strong>
              <p>${escapeHtml(
                markers.length
                  ? `标记：${markers.join("、")}。需手动处理。`
                  : "需手动记录覆盖关系。",
              )}</p>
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

function getStorytellerSelectedPlayer(game) {
  return (
    game.players.find((player) => player.id === state.notes.ui.selectedPlayerId) ||
    game.players[0] ||
    null
  );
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

  String(player.storytellerNotes || "")
    .split(/[，,、；;\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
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
      aria-pressed="${isSelected ? "true" : "false"}"
    >
      <span class="story-seat-number">${player.seat}</span>
      <span class="story-seat-name">${escapeHtml(player.name || (isTraveller ? "旅行者" : "未命名"))}</span>
      <strong>${escapeHtml(draft.trueRole || "未设置身份")}</strong>
      <span class="story-seat-alignment">${escapeHtml(getOptionLabel(noteAlignmentOptions, draft.trueAlignment))}</span>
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

  const draft = getDraftOrPlayer(player);
  const role = getStorytellerRole(draft, game);

  return `
    <aside class="story-grimoire-inspector" data-player-id="${escapeHtml(player.id)}">
      <div class="story-inspector-title">
        <div>
          <p class="eyebrow">座位 ${player.seat}</p>
          <h3>${escapeHtml(player.name || `${player.seat}号位`)}</h3>
        </div>
        ${renderStoryRoleToken(draft, game)}
      </div>
      <div class="story-inspector-grid">
        <label class="note-field">
          <span>真实身份</span>
          <input
            data-player-id="${escapeHtml(player.id)}"
            data-field="trueRole"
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
          <select data-player-id="${escapeHtml(player.id)}" data-field="trueAlignment">
            ${renderSelectOptions(storytellerAlignmentOptions, ["good", "evil"].includes(draft.trueAlignment) ? draft.trueAlignment : "good")}
          </select>
        </label>
      </div>
      <div class="story-inspector-grid">
        <label class="note-field">
          <span>真实状态</span>
          <select data-player-id="${escapeHtml(player.id)}" data-field="status">
            ${renderSelectOptions(storytellerStatusOptions, ["alive", "night-dead", "executed"].includes(draft.status) ? draft.status : "alive")}
          </select>
        </label>
        <label class="note-field">
          <span>真实醉毒</span>
          <select data-player-id="${escapeHtml(player.id)}" data-field="condition">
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
    </aside>
  `;
}

function renderStorytellerGrimoire(game) {
  const selectedPlayer = getStorytellerSelectedPlayer(game);
  const setup = getStorytellerSetupSummary(game);
  const storyteller = getStorytellerState(game);

  return `
    <section class="story-grimoire-panel">
      <div class="story-grimoire-header">
        <div>
          <p class="eyebrow">说书人魔典</p>
          <h2>桌面局势</h2>
        </div>
        <div class="story-toolbar-actions">
          <button type="button" class="secondary-link" data-notes-action="host-room">多人房间</button>
      <button type="button" class="secondary-link" data-notes-action="open-board">打开同设备公共屏幕</button>
          <button type="button" class="primary-link" data-notes-action="random-assign-roles">随机分配</button>
          <button type="button" class="secondary-link" data-notes-action="clear-assignments">清空</button>
        </div>
      </div>

      <div class="story-grimoire-meta">
        <div class="story-setup-counts">
          ${setup
            .map(
              (item) => `
                <span class="story-count${item.actual === item.expected ? " is-ok" : " is-warn"}">
                  ${escapeHtml(item.label)} ${item.actual}/${item.expected}
                </span>
              `,
            )
            .join("")}
        </div>
        ${renderStorytellerSetupChecklist(game, storyteller, setup)}
        ${renderStorytellerSetupAlerts(game)}
        <div class="story-grimoire-bluffs">
          <span>伪装</span>
          ${Array.from({ length: 3 }, (_, index) => `
            <input
              list="roleNameList"
              data-storyteller-bluff="${index}"
              value="${escapeHtml(storyteller.bluffs[index] || "")}"
              placeholder="伪装 ${index + 1}"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
            />
          `).join("")}
        </div>
      </div>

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
        ${renderGrimoireInspector(selectedPlayer, game)}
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
      <div class="story-setup-counts">
        ${setup
          .map(
            (item) => `
              <span class="story-count${item.actual === item.expected ? " is-ok" : " is-warn"}">
                ${escapeHtml(item.label)} ${item.actual}/${item.expected}
              </span>
            `,
          )
          .join("")}
      </div>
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
              ${renderSelectOptions(noteAlignmentOptions, draft.trueAlignment)}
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

function getScriptNightOrders(game) {
  const script = getGameScript(game);
  return {
    first: Array.isArray(script?.nightOrder?.first) ? script.nightOrder.first : [],
    other: Array.isArray(script?.nightOrder?.other) ? script.nightOrder.other : [],
  };
}

function hasScriptNightOrder(game) {
  const orders = getScriptNightOrders(game);
  return Boolean(orders.first.length || orders.other.length);
}

function getNightOrderForGame(game, assignedRoles) {
  const hasAssignments = assignedRoles.length > 0;
  const isFirstNight = game.phaseNumber <= 1;
  const orders = getScriptNightOrders(game);
  const previewOrder = isFirstNight ? orders.first : orders.other;

  if (!hasAssignments) {
    return previewOrder
      .map((roleId, index) => {
        const role = getRoleById(roleId);
        return role
          ? {
              player: null,
              role,
              order: index,
              fromNightOrder: true,
              useFirstNightAction: isFirstNight,
            }
          : null;
      })
      .filter(Boolean);
  }

  if (!orders.first.length && !orders.other.length) {
    return [];
  }

  return assignedRoles
    .map((item, fallbackIndex) => {
      if (!item.role?.id) {
        return null;
      }

      const useFirstNightAction = isFirstNight || Boolean(item.newRoleFirstNight);
      const nightOrder = useFirstNightAction ? orders.first : orders.other;
      const orderIndex = nightOrder.indexOf(item.role.id);
      if (orderIndex === -1) {
        return null;
      }

      return {
        ...item,
        order: orderIndex + (useFirstNightAction ? 0 : orders.first.length),
        fallbackOrder: fallbackIndex,
        fromNightOrder: true,
        useFirstNightAction,
      };
    })
    .filter(Boolean)
    .sort((left, right) => left.order - right.order || left.fallbackOrder - right.fallbackOrder);
}

function getNightOrderRoles(game) {
  const assignedRoles = game.players
    .map((player) => ({
      player,
      role: getStorytellerRole(player, game),
      newRoleFirstNight: Boolean(player.newRoleFirstNight),
    }))
    .filter((item) => item.role);
  const hasAssignments = assignedRoles.length > 0;
  const orderedRoles = getNightOrderForGame(game, assignedRoles);
  const source = orderedRoles.length
    ? orderedRoles
    : hasAssignments
      ? hasScriptNightOrder(game)
        ? []
        : assignedRoles
      : getClaimRoleOptions(game)
          .filter((role) => role.type !== "fabled")
          .map((role) => ({ player: null, role }));

  return source
    .map((item, index) => {
      const timing = item.role.abilityData?.abilityMeta?.phaseTiming || "";
      const firstReminder = item.role.firstNightReminder || "";
      const otherReminder = item.role.otherNightReminder || "";
      const useFirstNightAction =
        item.useFirstNightAction ?? Boolean(game.phaseNumber <= 1 || item.newRoleFirstNight);
      const reminder = useFirstNightAction
        ? firstReminder || otherReminder
        : otherReminder;
      const hasNightAction =
        item.fromNightOrder ||
        Boolean(reminder) ||
        (useFirstNightAction
          ? ["setup", "first_night", "each_night", "each_night_star", "night"].includes(timing)
          : ["each_night", "each_night_star", "night"].includes(timing));

      return {
        ...item,
        order: item.order ?? index,
        timing,
        firstReminder,
        otherReminder,
        useFirstNightAction,
        hasNightAction,
        dormantReason: getNightDormantReason(item),
      };
    })
    .filter((item) => item.hasNightAction);
}

const nightDeadStatuses = ["night-dead", "executed"];

/**
 * Why an assigned role probably does not wake tonight, or "". The step stays listed (greyed) because the
 * grimoire may not be updated yet: a 守鸦人 killed tonight still wakes.
 */
export function getNightDormantReason(item) {
  if (!item?.player || !item.role) {
    return "";
  }
  const dead = nightDeadStatuses.includes(item.player.status);
  const meta = item.role.abilityData?.abilityMeta || {};
  if (meta.eventTiming === "on_death") {
    return dead ? "" : "死亡当晚才唤醒";
  }
  if (dead && !/即使你已死亡|即使已死亡|死亡后/.test(String(item.role.ability || ""))) {
    return "已死亡";
  }
  return "";
}

export function nightProgress(items, saved = {}) {
  const keys = items.map(({ player, role }) => JSON.stringify([player?.id, role.id]));
  const pending = keys.filter(key => saved.steps?.[key]?.status !== "done");
  const current = keys.includes(saved.cursor) ? saved.cursor : pending[0];
  return { keys, pending, current, index: keys.indexOf(current) };
}

import { nightReview } from "./night-review.js";

function renderGuide(game, items) {
  if (game.phaseType !== "night" || !items.some(item => item.player)) return "";
  const saved = game.storyteller?.nights?.[game.phaseNumber] || {};
  const { keys, pending, current, index } = nightProgress(items, saved);
  const step = saved.steps?.[current] || {};
  const item = items[index];
  const button = (action, label, key = "") =>
    `<button type="button" class="secondary-link" data-notes-action="guide-${action}" data-step="${escapeHtml(key)}">${escapeHtml(label)}</button>`;
  const affected = game.players.filter(p => ["drunk", "poisoned"].includes(p.condition))
    .map(p => p.seat + (p.condition === "drunk" ? "号醉酒" : "号中毒"));
  const finished = saved.finished && keys.every(k => saved.steps?.[k]?.status);
  return `<div class="story-night-detail" data-guide data-step="${escapeHtml(current || "")}">
    <strong>夜间向导 · 已确认 ${keys.length - pending.length}/${keys.length} ${finished ? "· 已结束" : ""}</strong>
    <p>天亮前核对状态到期和特殊规则，手动更新标记。当前醉毒：${escapeHtml(affected.join("、") || "无")}</p>
    ${!finished && item ? `<h3>第 ${index + 1} 步 · ${escapeHtml(item.player.seat + "号 " + item.role.name)} ${escapeHtml(item.dormantReason)}</h3>
      <p>${escapeHtml((item.useFirstNightAction && item.firstReminder) || item.otherReminder || item.role.ability || "")}</p>
      <label>行动目标<input data-target-seat value="${escapeHtml(step.target || "")}" placeholder="座位号或名称"></label>
      <label>实际告知（仅此文字用于大字展示）<textarea data-message-text>${escapeHtml(step.message || "")}</textarea></label>
      <div>${index ? button("jump", "上一步", keys[index - 1]) : ""}
      ${button("show", "大字展示")} ${button("save", "保存进度")} ${button("skip", "跳过")} ${button("done", "确认继续")}</div>` : ""}
    <div>遗漏检查 · ${pending.length} 项待复核</div>
    <details><summary>天亮前核对 · 跳过、醉毒与异常行动</summary>
      <p>点击返回对应步骤。检查提示仅供裁定，特殊能力和状态到期请手动核实。</p>
      ${nightReview(items,keys,saved.steps).map(r=>button("jump",r.label,r.key)).join(" ") || "未发现待核对项"}
    </details>
    <div>${keys.map((key, i) => button("jump", (i + 1) + " " + items[i].role.name +
      ({ done: " ✓", skip: " 已跳过" }[saved.steps?.[key]?.status] || " 待办"), key)).join(" ")}</div>
    ${finished ? "" : button("finish", "结束向导")}
  </div>`;
}

// Typing in the guide's two fields is kept at once, without a re-render: tapping anything else on the
// page draws the guide again from what is stored. The step is the one the fields were drawn for.
export function updateNightGuideDraft(game, target) {
  const field = target.matches?.("[data-target-seat]") ? "target" : target.matches?.("[data-message-text]") ? "message" : "";
  const key = field && target.closest("[data-guide]")?.dataset.step;
  if (!key || game?.phaseType !== "night" || !game.storyteller) return "";
  const nights = game.storyteller.nights ||= {};
  const saved = nights[game.phaseNumber] ||= { steps: {} };
  (saved.steps[key] ||= {})[field] = target.value;
  saved.cursor = key;
  return key;
}

export function runNightGuide(game, action, button) {
  const root = button.closest("[data-guide]");
  if (!root || game.phaseType !== "night" || game.storyteller.privacyShield) return;
  const message = root.querySelector("[data-message-text]")?.value || "";
  if (action === "guide-show") {
    if (!message.trim()) return window.alert("请先填写实际告知内容。");
    const screen = document.createElement("dialog");
    screen.className = "story-message";
    screen.textContent = message;
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "返回说书人";
    close.onclick = () => screen.close();
    screen.append(close);
    screen.onclose = () => screen.remove();
    document.body.append(screen);
    screen.showModal();
    return;
  }
  const nights = game.storyteller.nights ||= {};
  const saved = nights[game.phaseNumber] ||= { steps: {} };
  const items = getNightOrderRoles(game);
  const { keys, current, index, pending } = nightProgress(items, saved);
  if (action === "guide-finish") {
    const review = nightReview(items, keys, saved.steps).map(r => r.label);
    if (!window.confirm([...review, "已核对状态到期并结束本夜向导？"].join("\n"))) return;
  }
  if (current && root.querySelector("[data-target-seat]")) {
    saved.steps[current] = {
      message, target: root.querySelector("[data-target-seat]").value,
      status: action === "guide-done" ? "done" : action === "guide-skip" ? "skip" : saved.steps[current]?.status,
    };
  }
  saved.finished = action === "guide-finish";
  if (saved.finished) {
    for (const key of pending) (saved.steps[key] ||= {}).status = "skip";
  }
  saved.cursor = action === "guide-jump" ? button.dataset.step :
    action === "guide-save" ? current : keys[index + 1] || "";
  return true;
}

function renderNightOrderPanel(game) {
  const nightRoles = getNightOrderRoles(game);

  return `
    <section class="story-console-panel">
      <div class="story-panel-header">
        <div>
          <p class="eyebrow">夜晚流程</p>
          <h2>${game.phaseNumber <= 1 ? "首夜" : "每晚"}助手</h2>
        </div>
      </div>
      ${getGameScript(game)?.nightOrderEstimated ? '<p class="notes-setup-script-status notes-setup-script-status--warn">夜序为推算结果，请按原剧本核对后唤醒玩家。</p>' : ""}
      ${renderGuide(game, nightRoles)}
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
                          <span>${escapeHtml(playerLabel)}${item.newRoleFirstNight ? " · 新入场" : ""}${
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
  const pool = getClaimRoleOptions(game).filter(r =>
    ["townsfolk", "outsider", "minion", "demon"].includes(r.type) && r.setupMeta?.randomAssignable !== false);
  const names = ids => pool.filter(r => ids.includes(r.id)).map(r => r.name).join("、");
  const options = ids => pool.map(r =>
    `<option value="${escapeHtml(r.id)}" ${ids?.includes(r.id) ? "selected" : ""}>${escapeHtml(typeLabels[r.type] + " · " + r.name)}</option>`).join("");
  function card({ ids, bluffs }, index) {
    const warnings = getJinxesForRoleIds(ids).map(j => j.name + "：" + j.rule);
    const notes = pool.filter(r => ids.includes(r.id)).flatMap(getRoleSetupNotes);
    return `<article class="story-night-detail">
      <strong>${index === "saved" ? "已保存" : "方案 " + (index + 1)} · ${escapeHtml(names(ids))}</strong>
      <p>推荐伪装：${escapeHtml(names(bluffs) || "暂无")}</p>
      <p>相克：${escapeHtml(warnings.join("；") || "未匹配到已收录规则")}</p>
      ${notes.map(note => `<p>${escapeHtml(note)}</p>`).join("")}
      ${index === "saved" ? "" : `<button type="button" class="secondary-link" data-notes-action="plan-save" data-index="${index}">保存为本局配置</button>`}
      <button type="button" class="secondary-link" data-notes-action="plan-apply" data-index="${index}">复核后随机分配</button>
    </article>`;
  }
  return `<details class="story-console-panel" data-details-key="story-planner" data-planner>
    <summary>智能身份配置 · ${game.players.filter(p => !isTravellerPlayer(p)).length} 名常驻玩家</summary>
    <p>支持 5–15 人。按标准人数和已收录的外来者增减筛选。身份覆盖、相克及其他特殊组合请人工复核。</p>
    <div class="story-night-record-grid">
      <label>指定（多选）<select multiple data-required>${options(plan.required)}</select></label>
      <label>排除（多选）<select multiple data-excluded>${options(plan.excluded)}</select></label>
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
  if (storyteller.privacyShield) {
    return `
      <div class="story-console">
        ${renderStorytellerPrivacyBar(storyteller)}
        <section class="story-privacy-shield">
          <strong>说书人私密内容已隐藏</strong>
          <p>关闭遮罩后恢复魔典、伪装、开局备注和夜间行动。</p>
        </section>
      </div>
    `;
  }

  return `
    <div class="story-console">
      ${renderStorytellerPrivacyBar(storyteller)}
      ${renderStorytellerGrimoire(game)}
      ${renderPlanner(game)}
      ${renderNightOrderPanel(game)}
      ${renderPublicBoardPanel(game)}
    </div>
  `;
}
