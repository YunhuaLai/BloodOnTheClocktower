import { getRoleById } from "../catalog-helpers.js";
import { getClaimRoleOptions, getGameScript, getRoomFabledRoleOptions } from "../notes-claims.js";
import { findOverlayRole } from "./notes-overlay-role.js";
import { getRoleByLooseName } from "./notes-storyteller-actions.js";
import { getSuccessorReason } from "./notes-storyteller-succession.js";

// Who acts tonight, in what order: the steps of the night guide and of the 每晚助手 list.
//
// A player with a 「是X」 marker has two steps, each at its own place in the night order: the role they believe they
// are (item.realRole says who they really are), acted out for them, and X, the real action (item.isReal).
//
// A fabled role in play (罂粟园, 情动) belongs to nobody: its step has no player, only a reminder, and a `fabledGroup`.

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

/**
 * The steps of the fabled roles in play, once roles are assigned. Those next to each other in the night order have the
 * same `fabledGroup`: mostly only one of them applies on a night (忧、思、恐、惊), so the guide has one screen for them.
 *
 * Without a night order, whoever has a reminder for tonight comes first: a rule of the night (「不要让爪牙和恶魔互相认识」)
 * read too late has been missed.
 */
function getFabledSteps(game, orders) {
  const isFirstNight = game.phaseNumber <= 1;
  const inPlay = getRoomFabledRoleOptions(game);
  const toStep = (role, order, fabledGroup) =>
    ({ player: null, role, order, fallbackOrder: 0, fabledGroup, useFirstNightAction: isFirstNight });

  if (!orders.first.length && !orders.other.length) {
    return inPlay
      .filter((role) => hasReminderText(isFirstNight ? role.firstNightReminder : role.otherNightReminder))
      .map((role) => toStep(role, 0, 0));
  }

  const order = isFirstNight ? orders.first : orders.other;
  let fabledGroup = 0;
  return order.flatMap((roleId, index) => {
    const role = inPlay.find((item) => item.id === roleId);
    if (!role) {
      fabledGroup = index + 1;
      return [];
    }
    return order.indexOf(roleId) === index
      ? [toStep(role, (isFirstNight ? 0 : orders.first.length) + index, fabledGroup)]
      : [];
  });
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
        // Nobody has a character yet, so no traveller is in play either.
        return role && role.type !== "traveller"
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

  const steps = assignedRoles
    .map((item, fallbackIndex) => {
      if (!item.role?.id) {
        return null;
      }

      // A role that comes in on a later night (新入场) does what it does on its first night. It stands where the other
      // nights have it, as whoever turns into it does so in the middle of the night; only a role with no place there
      // (「在你的首个夜晚」) goes first. One with no place in the first night (「每个夜晚*」) does what it always does.
      const firstIndex = orders.first.indexOf(item.role.id);
      const otherIndex = isFirstNight ? -1 : orders.other.indexOf(item.role.id);
      const useFirstNightAction = isFirstNight || (Boolean(item.newRoleFirstNight) && firstIndex !== -1);
      if (otherIndex === -1 && (!useFirstNightAction || firstIndex === -1)) {
        return null;
      }

      return {
        ...item,
        order: otherIndex === -1 ? firstIndex : orders.first.length + otherIndex,
        fallbackOrder: fallbackIndex,
        fromNightOrder: true,
        useFirstNightAction,
      };
    })
    .filter(Boolean);
  return [...getFabledSteps(game, orders), ...steps]
    .sort((left, right) => left.order - right.order || left.fallbackOrder - right.fallbackOrder);
}

export function getNightOrderRoles(game) {
  const assignedRoles = game.players
    .flatMap((player) => {
      const role = getRoleByLooseName(player?.trueRole, game);
      const realRole = findOverlayRole(player, (name) => getRoleByLooseName(name, game));
      const newRoleFirstNight = Boolean(player.newRoleFirstNight);
      return [
        { player, role, newRoleFirstNight, ...(realRole && { realRole }) },
        ...(realRole ? [{ player, role: realRole, newRoleFirstNight, isReal: true, believedRole: role }] : []),
      ];
    })
    .filter((item) => item.role);
  const hasAssignments = assignedRoles.length > 0;
  const orderedRoles = getNightOrderForGame(game, assignedRoles);
  const source = orderedRoles.length
    ? orderedRoles
    : hasAssignments
      ? hasScriptNightOrder(game)
        ? []
        : [...getFabledSteps(game, getScriptNightOrders(game)), ...assignedRoles]
      : getClaimRoleOptions(game)
          .filter((role) => role.type !== "fabled")
          .map((role) => ({ player: null, role }));

  return source
    .map((item, index) => {
      const timing = item.role.abilityData?.abilityMeta?.phaseTiming || "";
      const firstReminder = readReminder(item.role.firstNightReminder, item.role);
      const otherReminder = readReminder(item.role.otherNightReminder, item.role);
      const hasOwnFirstNight = hasFirstNightAction(item.role, timing);
      // As with a night order: a role that comes in later and has no first night of its own does what it always does.
      const useFirstNightAction =
        item.useFirstNightAction ?? Boolean(game.phaseNumber <= 1 || (item.newRoleFirstNight && hasOwnFirstNight));
      const hasNightAction =
        item.fromNightOrder ||
        item.fabledGroup !== undefined ||
        (useFirstNightAction && hasOwnFirstNight) ||
        (game.phaseNumber <= 1
          ? Boolean(otherReminder) && isUsedBeforeSecondNight(item, game, timing)
          : Boolean(otherReminder) || ["each_night", ...laterNightTimings].includes(timing));

      return {
        ...item,
        order: item.order ?? index,
        timing,
        firstReminder,
        otherReminder,
        useFirstNightAction,
        hasNightAction,
        dormantReason: getNightDormantReason(item) || getSuccessorReason(item, game),
      };
    })
    .filter((item) => item.hasNightAction);
}

// 「每个夜晚*」 and 「在夜晚时*」: never the first night.
const laterNightTimings = ["each_night_star", "night"];

/**
 * Whether the role does something on its first night, for a game without a night order to say so. A placeholder is no
 * reminder here: 「0」 stands for no place in the first night, and the text of a 「每个夜晚*」 role says the same.
 */
function hasFirstNightAction(role, timing) {
  return ["setup", "first_night", "each_night"].includes(timing) || hasReminderText(role.firstNightReminder);
}

/**
 * A role with a reminder for the other nights only waits for them, but for two cases: by day its ability may be in use
 * (造谣者 speaks on the first day), and whoever dies on the first night already sets off what their death does.
 */
function isUsedBeforeSecondNight(item, game, timing) {
  if (game.phaseType === "day") {
    return !laterNightTimings.includes(timing);
  }
  return item.role.abilityData?.abilityMeta?.eventTiming === "on_death" && nightDeadStatuses.includes(item.player?.status);
}

/**
 * Imported scripts fill a reminder with 「1」「。」「Text」「无」 only to give the role a place in the night order. The
 * place counts, but the ability text says more than the placeholder.
 */
function readReminder(value, role) {
  const text = String(value || "").trim();
  return text && isPlaceholder(text) ? role.ability || text : text;
}

function hasReminderText(value) {
  const text = String(value || "").trim();
  return Boolean(text && !isPlaceholder(text));
}

function isPlaceholder(text) {
  return !/\p{L}/u.test(text) || /^(?:text|none|无)$/i.test(text);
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
  const ability = String(item.role.ability || "");
  // 凶星: 「所有死亡的凶星共同被唤醒」, so only the dead ones act.
  if (ability.split(/[，。；]/).some((clause) => clause.includes(`死亡的${item.role.name}`) && clause.includes("唤醒"))) {
    return dead ? "" : "死亡后才唤醒";
  }
  const meta = item.role.abilityData?.abilityMeta || {};
  if (meta.eventTiming === "on_death") {
    return dead ? "" : "死亡当晚才唤醒";
  }
  // 梅花, 无常: the night to act is the one after (or of) their own death.
  if (dead && !item.role.notesRules?.afterDeath && !/即使你已死亡|即使已死亡|死亡后/.test(ability)) {
    return "已死亡";
  }
  return "";
}
