// Builds a world's Problem (explain-problem.js): which hypotheses could explain each failed
// observation, the drunks the hard constraints require, the succession mechanism a variant needs,
// and the setups worth trying.
import { constrain } from "./scenario.js";
import { checkObservation } from "./checkers.js";
import { checkHardConstraints } from "./constraints.js";
import { Problem } from "./explain-problem.js";
import { hasEvil, initialMinionSeats, registrationView, viewAt } from "./worlds.js";

// Poisoning lasts from night N to day N; information from day N or night N shares night N.
// Unphased (v2) rows have no night: each row of each source is its own slot.
function nightSlot(observation) {
  const number = Number(observation.phase?.number);
  if (observation.phase && Number.isFinite(number)) {
    return { key: `n${number}`, label: `第${number}夜` };
  }

  return {
    key: `r${observation.sourceSeat}:${observation.rowIndex}`,
    label: `第${observation.rowIndex}条记录时`,
  };
}

function phaseLabel(phase) {
  return phase ? `第${phase.number}${phase.type === "night" ? "夜" : "天"}` : "";
}

const registrationLabels = { good: "善良", evil: "邪恶", minion: "爪牙", demon: "恶魔" };

/**
 * Seats that may register as something else when `view` holds:
 * [{ seat, modes, minionRole, roleName }]. A good seat claiming a misregistering role (Recluse)
 * may; so may a minion seat when the pool has a misregistering minion role (Spy), which pins that
 * role to the seat.
 */
function misregistrationSeats(world, view, context) {
  const seats = [];
  context.seatInfo.forEach((info) => {
    if (info.misregistration && !hasEvil(world, info.seat)) {
      seats.push({ seat: info.seat, modes: info.misregistration.modes, minionRole: null, roleName: info.role.name });
    }
  });

  (context.effects?.misregistration || [])
    .filter((effect) => effect.role.type === "minion")
    .forEach((effect) => {
      initialMinionSeats(world)
        .filter((seat) => view.minionSeatSet.has(seat))
        .forEach((seat) => {
          seats.push({
            seat,
            modes: effect.modes,
            minionRole: { roleId: effect.role.id, pin: seat },
            roleName: effect.role.name,
          });
        });
    });

  return seats;
}

// Seats whose registration an observation reads, or null when it may read any seat (counts over
// the whole circle, distances, directions, the dead).
function involvedSeats(observation) {
  if (observation.kind === "evil_count_group" || observation.kind === "clockwise_evil_count") {
    return new Set([...(observation.targets || []), observation.targetSeat].filter(Boolean));
  }

  if (observation.kind === "role_guess_count") {
    return new Set((observation.guesses || []).map((guess) => guess.seat));
  }

  if (observation.kind === "demon_voted_today") {
    return new Set(observation.voterSeats || []);
  }

  if (observation.kind === "minion_nominated_today") {
    return new Set(observation.nominatorSeats || []);
  }

  const seats = [...(observation.targets || []), observation.targetSeat].filter(Boolean);
  return seats.length ? new Set(seats) : null;
}

function observationCandidates(problem, observation, world, context) {
  const seat = Number(observation.sourceSeat);
  const info = context.seatInfo.get(seat);
  const effects = context.effects || {};
  const candidates = [];

  if (info?.marked) {
    candidates.push(problem.hypothesis({ id: `marked:${seat}`, kind: "marked", seat }));
  }

  if (!info?.sober) {
    if (info?.canBeDrunk && problem.maxDrunks > 0) {
      candidates.push(problem.hypothesis({ id: `drunk:${seat}`, kind: "drunk", seat }));
    }

    if (info?.hinted || effects.genericMalfunction) {
      candidates.push(problem.hypothesis({ id: `malfunction:${seat}`, kind: "malfunction", seat }));
    }

    // After a succession the successor is the demon: a minion source acting then is another minion.
    const afterSuccession =
      Boolean(world.succession) && viewAt(world, observation.phase).demonSeat === world.succession.toSeat;
    (effects.malfunctionSources || []).forEach(({ role }) => {
      const isMinion = role.type === "minion";
      if (isMinion && problem.minionCapacity - (afterSuccession ? 1 : 0) <= 0) {
        return;
      }

      const slot = nightSlot(observation);
      candidates.push(
        problem.hypothesis({
          id: `poison:${role.id}:${seat}:${slot.key}`,
          kind: "poison",
          seat,
          slot,
          source: role.id,
          sourceName: role.name,
          minionRole: isMinion ? { roleId: role.id, pin: null, restricted: afterSuccession } : null,
        }),
      );
    });
  }

  const view = viewAt(world, observation.phase);
  const involved = involvedSeats(observation);
  misregistrationSeats(world, view, context).forEach((candidate) => {
    if (involved && !involved.has(candidate.seat)) {
      return;
    }

    const mode = candidate.modes.find((item) =>
      checkObservation(observation, registrationView(view, candidate.seat, item), context),
    );
    if (mode) {
      candidates.push(
        problem.hypothesis({
          id: `misregister:${candidate.seat}:${observation.id}`,
          kind: "misregister",
          seat,
          target: candidate.seat,
          roleName: candidate.roleName,
          modeLabel: registrationLabels[mode],
          minionRole: candidate.minionRole,
        }),
      );
    }
  });

  if (info?.role?.type === "townsfolk") {
    (effects.globalInfoRules || [])
      .filter(({ role, rule }) => rule === "townsfolk_info_false" && role.type === "demon")
      .forEach(({ role }) => {
        candidates.push(problem.hypothesis({ id: `rule:${role.id}`, kind: "rule", seat: null, roleName: role.name }));
      });
  }

  candidates.push(problem.hypothesis({ id: `unexplained:${observation.id}`, kind: "unexplained", seat }));
  return candidates;
}

function successionCandidates(problem, world) {
  const { fromSeat, toSeat, phase, mechanisms } = world.succession;
  const phaseText = phaseLabel(phase);
  return mechanisms.map((mechanism) =>
    problem.hypothesis({
      id: `succession:${mechanism.role.id}`,
      kind: "succession",
      seat: null,
      fromSeat,
      toSeat,
      phaseText,
      roleName: mechanism.role.name,
      minionRole:
        mechanism.successor === "self" && mechanism.role.type === "minion"
          ? { roleId: mechanism.role.id, pin: toSeat }
          : null,
    }),
  );
}

function buildProblem(world, goodFailures, constraints, context) {
  const problem = new Problem({
    maxDrunks: constraints.maxDrunks,
    minionCapacity: initialMinionSeats(world).length,
    successorSeat: world.succession ? world.succession.toSeat : null,
  });

  goodFailures.forEach((observation) => {
    problem.addItem({
      observation,
      seat: Number(observation.sourceSeat),
      need: 1,
      candidates: observationCandidates(problem, observation, world, context),
    });
  });

  constraints.requirements.forEach((requirement) => {
    problem.addItem({
      requirement,
      seat: null,
      need: requirement.need,
      candidates: requirement.eligible.map((seat) => problem.hypothesis({ id: `drunk:${seat}`, kind: "drunk", seat })),
    });
  });

  if (world.succession) {
    problem.addItem({ succession: true, seat: null, need: 1, candidates: successionCandidates(problem, world) });
  }

  const setupOption = constraints.setupOption;
  if (setupOption) {
    problem.fixed.push(
      problem.hypothesis({
        id: `setup:${setupOption.role.id}:${setupOption.delta}`,
        kind: "setup",
        seat: null,
        roleName: setupOption.role.name,
        delta: setupOption.delta,
        minionRole: setupOption.role.type === "minion" ? { roleId: setupOption.role.id, pin: null } : null,
      }),
    );
  }

  if (context.rules?.length) constrain(problem, world, context, constraints);
  return problem;
}

/**
 * The setups to try: the standard one, plus each setup modifier the pool has, when one could
 * matter (the standard setup breaks a count, needs drunks for its townsfolk claims, or has fewer
 * drunk slots than drunk roles). A minion modifier needs a minion seat.
 */
function setupCandidates(world, context) {
  const plain = { ...checkHardConstraints(world, context, null), setupOption: null };
  const candidates = [plain];
  const mayHelp =
    plain.violations.some((violation) => violation.type !== "dead_demon") ||
    plain.requirements.some((requirement) => requirement.type === "townsfolk_count") ||
    plain.maxDrunks < (context.effects?.selfMalfunction?.length || 0);
  if (!mayHelp && !context.rules?.some(rule => rule.kind === "role")) {
    return candidates;
  }

  (context.effects?.setupModifiers || []).forEach(({ role, outsiderDelta }) => {
    if (role.type === "minion" && !initialMinionSeats(world).length) {
      return;
    }

    outsiderDelta.forEach((delta) => {
      const setupOption = { role, delta };
      const constraints = { ...checkHardConstraints(world, context, setupOption), setupOption };
      if (!constraints.violations.length) {
        candidates.push(constraints);
      }
    });
  });
  return candidates;
}

export { buildProblem, setupCandidates };
