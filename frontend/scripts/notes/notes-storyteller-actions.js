import { getClaimRoleOptions, getGameScript, isCustomRoleGame, isFreeRoleGame, isFabledRole, isTravellerRole } from "../notes-claims.js";
import { clearPlayerDraft, createDefaultStorytellerState, createEmptyRoleInfo, getActiveGame, saveNotesState } from "../notes-state.js";
import { CUSTOM_ROLE_SOURCE_NAME, FREE_ROLE_SOURCE_NAME, roleTypeOrder, state, typeLabels } from "../state.js";
import { createId } from "../utils.js";
import { formatPhaseLabel, getResidentPlayers, getStandardSetup, isTravellerPlayer } from "./notes-core.js";
import { normalizeRoleName } from "./notes-role-info.js";
import { renderNotesPage } from "./notes-shell.js";

export function getRoleAlignmentValue(role) {
  if (["townsfolk", "outsider"].includes(role?.type)) {
    return "good";
  }

  if (["minion", "demon"].includes(role?.type)) {
    return "evil";
  }

  return "unknown";
}

export function getRoleByLooseName(value, game = getActiveGame()) {
  const normalizedValue = normalizeRoleName(value);
  if (!normalizedValue) {
    return null;
  }

  const roleOptions = game ? getClaimRoleOptions(game) : state.roles;
  const matchesRole = (role) =>
    [role.name, role.en, role.id, role.englishName].some(
      (name) => normalizeRoleName(name) === normalizedValue,
    );

  return (
    roleOptions.find(matchesRole) ||
    (game && isCustomRoleGame(game)
      ? null
      : state.roles.find(
          (role) => !isFabledRole(role) && !isTravellerRole(role) && matchesRole(role),
        )) ||
    null
  );
}

function shuffleItems(items) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function takeRandomRoles(roles, count) {
  return shuffleItems(roles).slice(0, count);
}

function isRandomAssignableRole(role) {
  return role?.setupMeta?.randomAssignable !== false;
}

function isIdentityOverlayRole(role) {
  return Boolean(role?.setupMeta?.identityOverlay?.enabled);
}

function isStorytellerBluffRole(role) {
  return getRoleAlignmentValue(role) === "good";
}

function getRoleSetupAdjustments(role) {
  return Array.isArray(role?.setupMeta?.configurationAdjustments)
    ? role.setupMeta.configurationAdjustments
    : [];
}

export function getRoleSetupNotes(role) {
  return Array.isArray(role?.setupMeta?.setupNotes)
    ? role.setupMeta.setupNotes.filter(Boolean)
    : [];
}

export function getRoleGlobalMarkers(role) {
  return Array.isArray(role?.remindersGlobal)
    ? role.remindersGlobal.filter(Boolean)
    : [];
}

function getScriptRolesByType(game) {
  const roles = getClaimRoleOptions(game).filter(
    (role) => role.type !== "fabled" && isRandomAssignableRole(role),
  );
  return roleTypeOrder.reduce((result, type) => {
    result[type] = roles.filter((role) => role.type === type);
    return result;
  }, {});
}

export function getScriptIdentityOverlayRoles(game) {
  return getClaimRoleOptions(game).filter(
    (role) => role.type !== "fabled" && isIdentityOverlayRole(role),
  );
}

export function getAssignedSetupAlertRoles(game) {
  return game.players
    .filter((player) => !isTravellerPlayer(player))
    .map((player) => getRoleByLooseName(player.trueRole, game))
    .filter(
      (role, index, roles) =>
        role &&
        roles.findIndex((item) => item?.id === role.id) === index &&
        (getRoleSetupAdjustments(role).length ||
          role.setupMeta?.setupAlertLevel === "danger"),
    );
}

function buildRandomSetupNoteLines(game, selectedRoles) {
  const overlayRoles = getScriptIdentityOverlayRoles(game);
  const alertRoles = selectedRoles.filter(
    (role) =>
      getRoleSetupAdjustments(role).length ||
      role.setupMeta?.setupAlertLevel === "danger",
  );
  const lines = [];

  if (overlayRoles.length) {
    lines.push(
      `身份覆盖标记：${overlayRoles
        .map((role) => {
          const markers = getRoleGlobalMarkers(role);
          return markers.length
            ? `${role.name}（${markers.join("、")}）`
            : role.name;
        })
        .join("、")} 需手动指定。`,
    );
  }

  alertRoles.forEach((role) => {
    const notes = getRoleSetupNotes(role);
    lines.push(
      notes.length
        ? `${role.name}：${notes.join("；")}`
        : `${role.name}：检查开局配置。`,
    );
  });

  return lines;
}

export function assignRandomStorytellerRoles() {
  const game = getActiveGame();
  if (!game) {
    return;
  }

  const script = getGameScript(game);
  const isCustom = isCustomRoleGame(game) || isFreeRoleGame(game);
  if (!script && !isCustom) {
    window.alert("先选择剧本。");
    return;
  }

  const config = getStandardSetup(game.playerCount);
  const rolesByType = getScriptRolesByType(game);
  const missingType = ["townsfolk", "outsider", "minion", "demon"].find(
    (type) => rolesByType[type].length < config[type],
  );

  if (missingType) {
    const sourceName = isCustom ? game.scriptName || (isFreeRoleGame(game) ? FREE_ROLE_SOURCE_NAME : CUSTOM_ROLE_SOURCE_NAME) : `《${script.name}》`;
    window.alert(`${sourceName}的${typeLabels[missingType]}数量不足，无法按 ${game.playerCount} 人配置随机。`);
    return;
  }

  const selectedRoles = [
    ...takeRandomRoles(rolesByType.townsfolk, config.townsfolk),
    ...takeRandomRoles(rolesByType.outsider, config.outsider),
    ...takeRandomRoles(rolesByType.minion, config.minion),
    ...takeRandomRoles(rolesByType.demon, config.demon),
  ];
  const shuffledRoles = shuffleItems(selectedRoles);

  getResidentPlayers(game).forEach((player, index) => {
    const role = shuffledRoles[index];
    clearPlayerDraft(player.id);
    player.trueRole = role?.name || "";
    player.trueAlignment = getRoleAlignmentValue(role);
    player.status = "alive";
    player.death = null;
    player.ghostVoteUsed = false;
    player.ghostVoteSource = "";
    player.condition = "sober";
    player.claim = "";
    delete player.claimHistory;
    player.alignment = "unknown";
    player.storytellerNotes = "";
    player.roleInfo = createEmptyRoleInfo();
    player.newRoleFirstNight = false;
  });

  const selectedRoleIds = new Set(selectedRoles.map((role) => role.id));
  const bluffRoles = shuffleItems(
    getClaimRoleOptions(game).filter(
      (role) =>
        role.type !== "fabled" &&
        isStorytellerBluffRole(role) &&
        isRandomAssignableRole(role) &&
        !selectedRoleIds.has(role.id),
    ),
  ).slice(0, 3);

  game.storyteller = {
    ...createDefaultStorytellerState(),
    ...(game.storyteller || {}),
    bluffs: bluffRoles.map((role) => role.name),
  };
  const setupNoteLines = buildRandomSetupNoteLines(game, selectedRoles);
  if (setupNoteLines.length) {
    const existingNotes = String(game.storyteller.setupNotes || "").trim();
    game.storyteller.setupNotes = [existingNotes, ...setupNoteLines]
      .filter(Boolean)
      .join("\n");
  }
  game.timeline.unshift({
    id: createId("note"),
    type: "info",
    phaseType: game.phaseType, phaseNumber: game.phaseNumber,
    phase: formatPhaseLabel(game.phaseType, game.phaseNumber),
    text: setupNoteLines.length
      ? `说书人随机分配了 ${game.playerCount} 个身份，并生成 ${setupNoteLines.length} 条开局提醒。`
      : `说书人随机分配了 ${game.playerCount} 个身份。`,
    createdAt: new Date().toISOString(),
  });
  saveNotesState();
  renderNotesPage();
}

export function clearStorytellerAssignments() {
  const game = getActiveGame();
  if (!game || !window.confirm("清空真实身份、真实阵营和恶魔伪装？")) {
    return;
  }

  getResidentPlayers(game).forEach((player) => {
    clearPlayerDraft(player.id);
    player.trueRole = "";
    player.trueAlignment = "unknown";
    player.storytellerNotes = "";
    player.newRoleFirstNight = false;
  });
  game.storyteller = {
    ...createDefaultStorytellerState(),
    ...(game.storyteller || {}),
    bluffs: [],
  };
  saveNotesState();
  renderNotesPage();
}
