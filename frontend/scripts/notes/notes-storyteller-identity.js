import { getRoleById } from "../catalog-helpers.js";
import { getTrueAlignment, findOverlayRole, roleAlignment } from "./notes-overlay-role.js";
import { getRoleByLooseName } from "./notes-storyteller-actions.js";
import { getRealRole, readKey } from "./notes-storyteller-guide-marks.js";
import { isTravellerPlayer } from "./notes-core.js";
import { getUpcomingNight } from "./notes-role-info-records.js";
import { getStepKey } from "./notes-storyteller-guide-steps.js";

// 说书人局里每名玩家以前是什么角色。存档只有现在的真实身份，阶段快照（notes-replay.js）也不带真实身份，能查到的只有：
//
//   storyteller.nights[夜].steps   向导里每一步的键，写着那一夜这名玩家是什么角色（「是X」的玩家两个角色都有）；
//                                  接任恶魔的人首夜没有步骤时，换角色前补一个空的（noteFirstRole）
//   dayRecords[].abilityRecords    说书人记下的技能，换了角色后旧角色的留作历史
//   players[].newRoleNight         第一夜以后换上现在这个角色时，写着换上后的第一个夜晚（notes-player-actions.js 的 markNewRole）
//
// 都查不到、又有换过的痕迹时就是不知道：这里返回空，不猜。
//
// 前两种写的是当时的编号。资料后来换过编号的（瞒天过海的 r050「热气球」换成 r140「气球驾驶员」），要先认成本局现在的那个角色
// 再比，不然没换过角色的人也像是换过；认的办法和真实身份一样（findGameRole）。只在读的时候认，存着的不改。

/** The ids, as they are now, of the characters recorded for each player: { [player id]: { all: Set, first: Set } }, `first` on night 1. */
function readRecordedRoles(game) {
  const recorded = Object.fromEntries(game.players.map(({ id }) => [id, { all: new Set(), first: new Set() }]));
  const known = new Map();
  const getPresentId = (id) => {
    if (!known.has(id)) known.set(id, getRoleByLooseName(getRoleById(id)?.name, game)?.id || id);
    return known.get(id);
  };
  const add = (playerId, savedId, isFirstNight) => {
    if (!savedId || !recorded[playerId]) return;
    const roleId = getPresentId(savedId);
    recorded[playerId].all.add(roleId);
    if (isFirstNight) recorded[playerId].first.add(roleId);
  };
  for (const [night, saved] of Object.entries(game.storyteller?.nights || {})) {
    for (const key of Object.keys(saved?.steps || {})) {
      const { playerId, role } = readKey(key);
      add(playerId, role?.id, Number(night) === 1);
    }
  }
  for (const day of game.dayRecords || []) {
    for (const item of day.abilityRecords || []) {
      if (item.source !== "storyteller" || item.acquiredAbilityId) continue;
      add(item.playerId, item.roleId, item.phaseType === "night" && Number(day.dayNumber) === 1);
    }
  }
  return recorded;
}

/**
 * Before the player becomes somebody else (接任恶魔): writes down who they were on the first night, as an empty step of it,
 * when that is known and nothing recorded then says so (红唇女郎 has no step on the first night). getInitialIdentities finds
 * it there. Returns the key for forgetFirstRole, "" when nothing was written.
 */
export function noteFirstRole(game, player) {
  const role = getRoleByLooseName(getInitialIdentities(game).get(player.id)?.role, game);
  // A change on the first night itself leaves two characters for it, and says nothing.
  if (!role || getUpcomingNight(game) <= 1 || readRecordedRoles(game)[player.id].first.has(role.id)) return "";
  const key = getStepKey({ player, role });
  const nights = (game.storyteller ||= {}).nights ||= {};
  ((nights[1] ||= {}).steps ||= {})[key] = {};
  return key;
}

/** Takes back what noteFirstRole has written, unless something has been recorded there since. */
export function forgetFirstRole(game, key) {
  const nights = game.storyteller?.nights;
  const steps = nights?.[1]?.steps;
  if (!key || !steps?.[key] || Object.keys(steps[key]).length) return;
  delete steps[key];
  if (!Object.keys(steps).length) delete nights[1].steps;
  if (!Object.keys(nights[1]).length) delete nights[1];
  if (!Object.keys(nights).length) delete game.storyteller.nights;
}

/** By player id: who they really are now (`real`), and the characters recorded on night 1 and no longer theirs, as ids. */
function readRoles(game) {
  const recorded = readRecordedRoles(game);
  return new Map(game.players.map((player) => {
    const real = getRealRole(player, game)?.id;
    // With a 是X marker, who they believe they are is recorded too.
    const own = [real, getRoleByLooseName(player.trueRole, game)?.id];
    const { all, first } = recorded[player.id];
    return [player.id, { real, first: [...first], former: [...all].filter((id) => !own.includes(id)) }];
  }));
}

/** The characters somebody has been recorded with and no longer has. */
export function getFormerRoles(game) {
  return [...readRoles(game).values()].flatMap(({ former }) => former).map((id) => getRoleById(id)).filter(Boolean);
}

/** Whether the player got the present character after the first night: for a traveller, after the night they came in. */
function hasNewRole(player) {
  if (!Number(player.newRoleNight)) return Boolean(player.newRoleFirstNight) && !isTravellerPlayer(player);
  const { phaseType, phaseNumber } = (isTravellerPlayer(player) && player.joinedPhase) || {};
  return Number(player.newRoleNight) > (Number(phaseNumber) || 1) + Number(phaseType === "day");
}

/**
 * Who everybody was when the game began: Map of player id to { role, alignment }, as names and good / evil, "" for what
 * cannot be told. The present character unless there is a sign that it is not the first one; then the one the first night
 * was recorded with. A change during the first night itself (舞蛇人 may swap then) leaves nothing to go by.
 *
 * A 是X marker is no exception: 共情者 may have become 疯子 on night 2. X it was from the start when the first night has a
 * step of X, and only who they believe they are has changed since.
 */
export function getInitialIdentities(game) {
  const resolve = (name) => getRoleByLooseName(name, game);
  const roles = readRoles(game);
  const others = (player) => [...roles].filter(([id]) => id !== player.id).map(([, item]) => item);
  return new Map(game.players.map((player) => {
    const { real, first, former } = roles.get(player.id);
    const overlayRole = findOverlayRole(player, resolve);
    const isNew = hasNewRole(player);
    // Taken over from somebody who no longer has it.
    const isTaken = others(player).some((item) => item.former.includes(real));
    const wasCovered = Boolean(overlayRole) && isNew && first.length === 2 && first.includes(real);
    if (wasCovered || !(isNew || former.length || isTaken)) {
      const byRole = roleAlignment(overlayRole || resolve(player.trueRole));
      const alignment = getTrueAlignment(player, resolve);
      // Set apart from the character by hand, and nothing says since when.
      return [player.id, { role: overlayRole?.name || player.trueRole || "", alignment: byRole && alignment !== byRole ? "" : alignment }];
    }
    const isCertain = isNew && first.length === 1 && !others(player).some((item) => item.first.includes(first[0]));
    const role = isCertain ? getRoleById(first[0]) : null;
    return [player.id, { role: role?.name || "", alignment: roleAlignment(role) }];
  }));
}
