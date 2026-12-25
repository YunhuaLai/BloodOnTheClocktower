// Hard constraints (design doc 3.4). A world that breaks one is kept but marked infeasible, so the
// user can still see which record conflicts when every world does.
//
// Some constraints can be met with drunk hypotheses; those come back as requirements for
// explain.js: { id, type, seats, need, eligible, reason }.
import { isDeadStatus } from "./deaths.js";
import { getStandardSetup } from "./setup.js";
import { hasEvil } from "./worlds.js";

// Roles claimed by two or more seats: [{ role, seats }]. World-independent, computed once.
function findClaimGroups(seatInfo) {
  const groups = new Map();
  seatInfo.forEach((info) => {
    if (!info.role?.id) {
      return;
    }

    const group = groups.get(info.role.id) || { role: info.role, seats: [] };
    group.seats.push(info.seat);
    groups.set(info.role.id, group);
  });
  return [...groups.values()].filter((group) => group.seats.length > 1);
}

// Whether `need` of `seats` can be somebody else: the drunks among them, and those that information names.
function canExplain(need, { eligible, named, maxDrunks }) {
  const drunks = maxDrunks > 0 ? eligible : [];
  return new Set([...drunks, ...named]).size >= need && need <= maxDrunks + named.length;
}

function seatText(seats) {
  return seats.map((seat) => `${seat}号`).join("、");
}

/**
 * Hard constraints of a world under a setup option (null, or { role, delta } from a setup_modifier
 * such as the Baron's +2 outsiders):
 * - the current demon must not be dead (a dead demon needs a succession variant, worlds.js); one whose
 *   status is 「?」 may be alive;
 * - good players claiming outsiders cannot outnumber the outsider slots;
 * - good players claiming townsfolk beyond the townsfolk slots must include drunks (a drunk
 *   believes they are a townsfolk), and so must two good players claiming the same role;
 * - drunks take outsider slots, and there are only as many as the pool has drunk-type roles.
 * Only an excess is checked: unclaimed seats never make a world infeasible. The counts are skipped
 * when the pool has roles that change them without a world effect (effects.countsReliable).
 * concealed: [{ role, seat }], the good characters that good players' information names at somebody who claims
 * another one. As many may be off a count without being the drunk (explain-candidates.js meetsRequirement).
 * allowLies: the setup is known by its modifier, which information names. Then wrong counts are no violation but
 * requirements with `lies`: as many good players do not say who they are.
 * Returns { requirements, violations, maxDrunks, outsiderRoom, outsiderSlots, townsfolkSlots, missingOutsiders }.
 * outsiderRoom: how many outsiders may still hide among the good players who claim something else;
 * Infinity where the counts are not reliable.
 * missingOutsiders: how many outsider slots are left when everybody who claims an outsider or nothing at
 * all, good or evil, takes one. Evidence that as many outsiders claim something else, though no proof
 * where the counts are not reliable. The same in every world: calling a claimant evil makes no evidence.
 */
function checkHardConstraints(world, context, setupOption = null, { allowLies = false, concealed = [] } = {}) {
  const requirements = [];
  const violations = [];

  const demon = context.seatInfo.get(Number(world.demonSeat));
  if (isDeadStatus(demon?.player?.status)) {
    violations.push({
      type: "dead_demon",
      seats: [Number(world.demonSeat)],
      text: world.succession
        ? `继任的${world.demonSeat}号恶魔也已死亡，此局势中没有下一位继任者`
        : `${world.demonSeat}号已死亡，此局势中没有可用的恶魔继任者`,
    });
  }

  const standard = getStandardSetup(context.game?.playerCount);
  const delta = setupOption?.delta || 0;
  const outsiderSlots = Math.max(0, standard.outsider + delta);
  const townsfolkSlots = Math.max(0, standard.townsfolk - delta);
  const setupText = setupOption ? `（${setupOption.role.name}${delta > 0 ? "+" : ""}${delta}外来者）` : "";

  const outsiderClaims = [];
  const townsfolkClaims = [];
  context.seatInfo.forEach((info) => {
    if (hasEvil(world, info.seat)) {
      return;
    }

    if (info.role?.type === "outsider") {
      outsiderClaims.push(info.seat);
    } else if (info.role?.type === "townsfolk") {
      townsfolkClaims.push(info.seat);
    }
  });

  // Without a full model of the setup (an unmodelled setup or role-changing role in the pool, or
  // an unknown script) claim counts prove nothing: only the drunk-role count limits drunks.
  const countsReliable = context.effects?.countsReliable !== false;
  // Those of `seats` who are named as somebody else, of `type` if given.
  const namedIn = (seats, type) =>
    seats.filter((seat) => concealed.some((holder) => holder.seat === seat && (!type || holder.role.type === type)));
  const surplus = countsReliable ? outsiderClaims.length - outsiderSlots : 0;
  if (surplus > 0 && (allowLies || namedIn(outsiderClaims, "townsfolk").length >= surplus)) {
    requirements.push({
      id: "outsider_count",
      type: "outsider_count",
      seats: outsiderClaims,
      need: surplus,
      eligible: [],
      lies: allowLies,
      reason: `好人报外来者的人数超过${outsiderSlots}个名额`,
    });
  } else if (surplus > 0) {
    violations.push({
      type: "outsider_count",
      seats: outsiderClaims,
      text: `好人中有${outsiderClaims.length}人报外来者（${seatText(outsiderClaims)}），超过此配置${setupText}的${outsiderSlots}个外来者`,
    });
  }

  const drunkRoles = context.effects?.selfMalfunction?.length || 0;
  const outsiderRoom = countsReliable ? Math.max(0, outsiderSlots - outsiderClaims.length) : Infinity;
  const maxDrunks = Math.min(drunkRoles, outsiderRoom);
  const canBeDrunk = (seat) => drunkRoles > 0 && Boolean(context.seatInfo.get(seat)?.canBeDrunk);

  const excess = countsReliable ? townsfolkClaims.length - townsfolkSlots : 0;
  if (excess > 0) {
    const eligible = townsfolkClaims.filter(canBeDrunk);
    const named = namedIn(townsfolkClaims, "outsider");
    if (!allowLies && (excess > outsiderRoom || !canExplain(excess, { eligible, named, maxDrunks }))) {
      violations.push({
        type: "townsfolk_count",
        seats: townsfolkClaims,
        text: `好人中有${townsfolkClaims.length}人报镇民，超过此配置${setupText}的${townsfolkSlots}个镇民，且无法都用酒鬼解释`,
      });
    } else {
      requirements.push({
        id: "townsfolk_count",
        type: "townsfolk_count",
        seats: townsfolkClaims,
        need: excess,
        eligible: maxDrunks > 0 ? eligible : [],
        lies: allowLies,
        reason: `好人报镇民的人数超过${townsfolkSlots}个名额`,
      });
    }
  }

  (context.claimGroups || []).forEach((group) => {
    const seats = group.seats.filter((seat) => !hasEvil(world, seat));
    if (seats.length < 2) {
      return;
    }

    const need = seats.length - 1;
    const eligible = seats.filter(canBeDrunk);
    if (!canExplain(need, { eligible, named: namedIn(seats), maxDrunks })) {
      violations.push({
        type: "duplicate_claim",
        seats,
        text: `${seatText(seats)}都报${group.role.name}且都为好人，无法用酒鬼解释重复声明`,
      });
      return;
    }

    requirements.push({
      id: `dup:${group.role.id}`,
      type: "duplicate_claim",
      role: group.role,
      seats,
      need,
      eligible: maxDrunks > 0 ? eligible : [],
      reason: `与{others}重复声明${group.role.name}`,
    });
  });

  const possibleOutsiders = [...context.seatInfo.values()].filter(({ role }) => !role || role.type === "outsider");
  const missingOutsiders = Math.max(0, outsiderSlots - possibleOutsiders.length);
  return { requirements, violations, maxDrunks, outsiderRoom, outsiderSlots, townsfolkSlots, missingOutsiders };
}

export {
  checkHardConstraints,
  findClaimGroups,
};
