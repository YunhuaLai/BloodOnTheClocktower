import { getClaimRoleOptions, getGameScript, getRoomFabledRoleOptions, isCustomRoleGame, isFreeRoleGame, isFabledRole, isTravellerRole } from "../notes-claims.js";
import { clearPlayerDraft, createDefaultStorytellerState, createEmptyRoleInfo, getActiveGame, saveNotesState } from "../notes-state.js";
import { CUSTOM_ROLE_SOURCE_NAME, FREE_ROLE_SOURCE_NAME, state, typeLabels } from "../state.js";
import { createId } from "../utils.js";
import { formatPhaseLabel, getResidentPlayers, getStandardSetup, isTravellerPlayer } from "./notes-core.js";
import { normalizeRoleName } from "./notes-role-info.js";
import { trimRoleInfoRecords } from "./notes-role-info-records.js";
import {
  castSetup, COVER_NOTE_PATTERN, describeCover, getRoleSetupAdjustments, isCoveringRole, isIdentityOverlayRole, isRandomAssignableRole,
  setupCandidates, shuffleItems,
} from "./notes-setup-planner.js";
import { renderNotesPage } from "./notes-shell.js";
import { isStoryShielded } from "./notes-story-shield.js";
import { endDealtMarks, settleMarks } from "./notes-storyteller-guide-marks.js";
import { clearDealtSteps, clearInfoSteps, hasDealtSteps } from "./notes-storyteller-guide-steps.js";

export { setupCandidates };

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

function isStorytellerBluffRole(role) {
  return getRoleAlignmentValue(role) === "good";
}

export function getRoleSetupNotes(role) {
  return Array.isArray(role?.setupMeta?.setupNotes)
    ? role.setupMeta.setupNotes.filter(Boolean)
    : [];
}

function getRoleGlobalMarkers(role) {
  return Array.isArray(role?.remindersGlobal)
    ? role.remindersGlobal.filter(Boolean)
    : [];
}

/**
 * The markers that say who a covered character (酒鬼, 雕刻家) really is. Only "是<name>" is understood by the ability
 * calculator, so it is offered even when the role's own markers leave it out or spell it otherwise.
 */
export function getOverlayMarkers(role) {
  const own = `是${role.name}`;
  const markers = getRoleGlobalMarkers(role);
  return markers.some((marker) => normalizeRoleName(marker) === normalizeRoleName(own)) ? markers : [own, ...markers];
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

/** The covered characters of a dealt or planned setup: how many to mark, and what each asks of the setup. */
export function getCoverNotes(coverIds, game) {
  const covering = getClaimRoleOptions(game).filter(isCoveringRole);
  const cover = (Array.isArray(coverIds) ? coverIds : []).map((id) => covering.find((role) => role.id === id)).filter(Boolean);
  const asks = [...new Set(cover)].flatMap((role) =>
    getRoleSetupNotes(role).filter((note) => note !== role.setupMeta.identityOverlay.note).map((note) => `${role.name}：${note}`));
  return [describeCover(cover, typeLabels), ...asks].filter(Boolean);
}

function buildRandomSetupNoteLines(game, selectedRoles, cover) {
  const overlayRoles = getScriptIdentityOverlayRoles(game);
  const alertRoles = selectedRoles.filter(
    (role) =>
      getRoleSetupAdjustments(role).length ||
      role.setupMeta?.setupAlertLevel === "danger",
  );
  const lines = getCoverNotes(cover, game);

  if (overlayRoles.length) {
    lines.push(
      `身份覆盖标记：${overlayRoles
        .map((role) => `${role.name}（${getOverlayMarkers(role).join("、")}）`)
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

// 开局备注 without the reminders an earlier deal wrote there: they are about characters that may be gone (「男爵：外来者
// 数量 +2」 in a game without a 男爵). What the storyteller typed, or changed in a reminder, stays.
function withoutDealtNotes(notes, game) {
  const pool = getClaimRoleOptions(game);
  const dealt = new Set([
    ...buildRandomSetupNoteLines(game, pool, []),
    ...pool.filter(isCoveringRole).flatMap((role) => getRoleSetupNotes(role).map((note) => `${role.name}：${note}`)),
  ]);
  return String(notes || "").split("\n")
    .filter((line) => !dealt.has(line) && !COVER_NOTE_PATTERN.test(line))
    .join("\n").trim();
}

export function applySetupPlan(button, action) {
  const game = getActiveGame();
  const root = button.closest("[data-planner]");
  if (!root || !game || isStoryShielded(game)) return;
  const pool = getClaimRoleOptions(game);
  const count = getResidentPlayers(game).length;
  const plan = game.storyteller.plan || {};
  if (action === "plan-generate") {
    const read = name => Array.from(root.querySelector(name).selectedOptions, option => option.value);
    const required = read("[data-required]");
    const excluded = read("[data-excluded]");
    const candidates = setupCandidates(pool, count, required, excluded);
    game.storyteller.plan = { required, excluded, candidates, saved: plan.saved };
  } else {
    const candidate = button.dataset.index === "saved" ? plan.saved : plan.candidates?.[Number(button.dataset.index)];
    if (!Array.isArray(candidate?.ids) || !Array.isArray(candidate.bluffs) ||
        !setupCandidates(pool, count, candidate.ids, [], true, Array.isArray(candidate.cover) ? candidate.cover : []).length) {
      return window.alert("人数或剧本已变化，请重新生成。");
    }
    if (action === "plan-apply") {
      const selected = pool.filter(role => candidate.ids.includes(role.id));
      const bluffs = pool.filter(role => candidate.bluffs.includes(role.id) &&
        !candidate.ids.includes(role.id) && isStorytellerBluffRole(role)).slice(0, 3);
      if (window.confirm("已复核相克和特殊配置？随机分配将重置常驻玩家身份、状态和行动信息。")) {
        dealRoles(game, selected, bluffs, candidate.cover);
      }
      return;
    }
    plan.saved = candidate;
  }
  saveNotesState();
  renderNotesPage();
}

// Whether dealing would throw away more than the characters themselves: the game is past its first night, or
// something has been noted about a player or in the steps of the guide.
function hasStoryProgress(game) {
  const isNoted = (roleInfo) => trimRoleInfoRecords(roleInfo?.records).length > 0;
  return game.phaseType !== "night" || Number(game.phaseNumber) > 1 || hasDealtSteps(game) || getResidentPlayers(game).some((player) =>
    player.status !== "alive" || ["poisoned", "drunk"].includes(player.condition) ||
    Boolean(player.claim || player.claimHistory?.length || player.storytellerNotes) ||
    isNoted(player.roleInfo) || isNoted(player.overlayRoleInfo));
}

// What 随机分配 dealt last, for each open game: rolling again for a better mix asks nothing until somebody has changed it
// by hand or taken a plan of 智能身份配置. Only in memory, so after a reload a setup counts as chosen by hand.
const dealtSetups = new WeakMap();

const describeSetup = (game) => JSON.stringify([
  getResidentPlayers(game).map((player) => [player.id, player.trueRole, player.trueAlignment]), game.storyteller?.bluffs,
]);

function isSetByHand(game) {
  const isSet = getResidentPlayers(game).some((player) => player.trueRole || ["good", "evil"].includes(player.trueAlignment)) ||
    (game.storyteller?.bluffs || []).some((bluff) => String(bluff || "").trim());
  return isSet && dealtSetups.get(game) !== describeSetup(game);
}

function confirmDealing(game) {
  if (hasStoryProgress(game)) {
    return window.confirm("这局已经开始记录。重新随机分配会换掉所有常驻玩家的身份和恶魔伪装，并清掉他们的死亡、醉毒、标记、声明、技能记录和向导里的步骤。确定重新分配？");
  }
  return !isSetByHand(game) ||
    window.confirm("已经选好的身份和恶魔伪装会全部换掉。确定随机分配？");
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

  const { dealt, cover, missing: missingType } =
    castSetup(getStandardSetup(game.playerCount), getClaimRoleOptions(game), getRoomFabledRoleOptions(game));

  if (missingType) {
    const sourceName = isCustom ? game.scriptName || (isFreeRoleGame(game) ? FREE_ROLE_SOURCE_NAME : CUSTOM_ROLE_SOURCE_NAME) : `《${script.name}》`;
    window.alert(`${sourceName}的${typeLabels[missingType]}数量不足，无法按 ${game.playerCount} 人配置随机。`);
    return;
  }

  if (!confirmDealing(game)) {
    return;
  }

  dealRoles(game, dealt, null, cover.map((role) => role.id));
  dealtSetups.set(game, describeSetup(game));
}

function dealRoles(game, selectedRoles, recommended, cover) {
  const shuffledRoles = shuffleItems(selectedRoles);

  getResidentPlayers(game).forEach((player, index) => {
    const role = shuffledRoles[index];
    clearPlayerDraft(player.id);
    player.trueRole = role?.name || "";
    player.trueAlignment = getRoleAlignmentValue(role);
    delete player.trueAlignmentManual;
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
    delete player.overlayRoleInfo;
    player.newRoleFirstNight = false;
    delete player.newRoleNight;
  });

  const selectedRoleIds = new Set(selectedRoles.map((role) => role.id));
  const bluffRoles = recommended || shuffleItems(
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
  clearDealtSteps(game);
  endDealtMarks(game);
  const setupNoteLines = buildRandomSetupNoteLines(game, selectedRoles, cover);
  game.storyteller.setupNotes = [withoutDealtNotes(game.storyteller.setupNotes, game), ...setupNoteLines]
    .filter(Boolean)
    .join("\n");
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
    delete player.trueAlignmentManual;
    player.storytellerNotes = "";
    player.newRoleFirstNight = false;
    delete player.newRoleNight;
  });
  game.storyteller = {
    ...createDefaultStorytellerState(),
    ...(game.storyteller || {}),
    bluffs: [],
  };
  clearInfoSteps(game);
  settleMarks(game);
  saveNotesState();
  renderNotesPage();
}
