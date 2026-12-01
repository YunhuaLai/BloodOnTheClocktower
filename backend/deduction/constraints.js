// Hard constraints (design doc 3.4). A world that breaks one is kept but marked infeasible, so the
// user can still see which record conflicts when every world does.
const { hasEvil } = require("./worlds");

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

/**
 * Two good players cannot both hold the same role, unless all but one of them are drunk (a drunk
 * believes they are a townsfolk). Each duplicate becomes a requirement explain.js must meet with
 * drunk hypotheses: { id, type, role, seats, need, eligible }.
 * Requirements that cannot be met (not enough seats that could be drunk) become violations.
 */
function checkHardConstraints(world, context) {
  const requirements = [];
  const violations = [];

  context.claimGroups.forEach((group) => {
    const seats = group.seats.filter((seat) => !hasEvil(world, seat));
    if (seats.length < 2) {
      return;
    }

    const eligible = seats.filter((seat) => context.seatInfo.get(seat)?.canBeDrunk);
    const requirement = {
      id: `dup:${group.role.id}`,
      type: "duplicate_claim",
      role: group.role,
      seats,
      need: seats.length - 1,
      eligible,
    };

    if (eligible.length < requirement.need) {
      violations.push({
        type: "duplicate_claim",
        seats,
        text: `${seats.map((seat) => `${seat}号`).join("、")}都报${group.role.name}且都为好人，无法用酒鬼解释重复声明`,
      });
      return;
    }

    requirements.push(requirement);
  });

  return { requirements, violations };
}

module.exports = {
  checkHardConstraints,
  findClaimGroups,
};
