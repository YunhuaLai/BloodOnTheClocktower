// Builds a world's Problem (explain-problem.js): which hypotheses could explain each failed
// observation, the observations a chosen hypothesis would contradict, the drunks the
// hard constraints require, the succession mechanism a variant needs, and the setups worth trying.
import { constrain } from "./scenario.js";
import { canBeFalse, checkObservation } from "./checkers.js";
import { checkHardConstraints } from "./constraints.js";
import { Problem } from "./explain-problem.js";
import { seatMask } from "./holders.js";
import { Malfunctions } from "./malfunction-sources.js";
import { seatingOf } from "./seating.js";
import { drunkView, hasEvil, initialMinionSeats, registrationView, sidesOf, viewAt } from "./worlds.js";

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
        .filter((seat) => sidesOf(view).some((side) => side.minionSeatSet.has(seat)))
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

// Hypotheses that make the source's own ability unreliable when `observation` was learnt.
function malfunctionCandidates(problem, observation, world, context) {
  const seat = Number(observation.sourceSeat);
  const info = context.seatInfo.get(seat);
  const effects = context.effects || {};
  const candidates = [];

  if (info?.marked) {
    candidates.push(problem.hypothesis({ id: `marked:${seat}`, kind: "marked", seat }));
  }

  candidates.push(...drunkCandidates(problem, observation, context));
  if (info?.hinted || effects.genericMalfunction) {
    candidates.push(problem.hypothesis({ id: `malfunction:${seat}`, kind: "malfunction", seat }));
  }

  problem.malfunctions.of(observation).forEach((descriptor) => {
    const { minionRole, liars } = descriptor;
    if (liars.length <= problem.outsiderRoom && (!minionRole || problem.minionCapacity > (minionRole.restricted ? 1 : 0))) {
      candidates.push(problem.hypothesis(descriptor));
    }
  });
  return candidates;
}

// Seats that read differently than the world says, so that `accepts(view)` holds: misregistering
// seats, and a good target who is the drunk rather than the character they claim.
function targetCandidates(problem, observation, world, context, accepts) {
  const seat = Number(observation.sourceSeat);
  const view = viewAt(world, observation.phase);
  const involved = involvedSeats(observation);
  const candidates = [];

  misregistrationSeats(world, view, context).forEach((candidate) => {
    if (involved && !involved.has(candidate.seat)) {
      return;
    }

    const mode = candidate.modes.find((item) => accepts(registrationView(view, candidate.seat, item)));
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

  if (problem.maxDrunks > 0) {
    involved?.forEach((target) => {
      if (
        target !== seat &&
        context.seatInfo.get(target)?.canBeDrunk &&
        !hasEvil(world, target) &&
        accepts(drunkView(view, target))
      ) {
        candidates.push(problem.hypothesis({ id: `drunk:${target}`, kind: "drunk", seat: target }));
      }
    });
  }

  return candidates;
}

// The world as the source's ability sees it when `target` is its red herring.
function herringView(world, observation, info, target) {
  return registrationView(viewAt(world, observation.phase), target, info.redHerring);
}

// Good targets who may be the source's red herring, so that `accepts(target)` holds. A traveller may be
// one, unless the user marked them evil.
function herringCandidates(problem, observation, world, context, accepts) {
  const seat = Number(observation.sourceSeat);
  const info = context.seatInfo.get(seat);
  if (!info?.redHerring) {
    return [];
  }

  return [...(involvedSeats(observation) || [])]
    .filter((target) => !hasEvil(world, target) && seatingOf(context).traveller(target)?.evil !== "yes" && accepts(target))
    .map((target) =>
      problem.hypothesis({
        id: `herring:${seat}:${target}`,
        kind: "herring",
        seat,
        target,
        roleName: info.role.name,
        modeLabel: registrationLabels[info.redHerring],
      }),
    );
}

// Information a global rule is about: what a townsfolk was told, not what their ability did.
function isTownsfolkInformation(observation, context) {
  return (
    observation.information !== false &&
    context.seatInfo.get(Number(observation.sourceSeat))?.role?.type === "townsfolk"
  );
}

// canBeFalse in the problem's own world, asked several times about the same observations.
function mayBeFalse(problem, observation, context) {
  let answer = problem.deniable.get(observation);
  if (answer === undefined) {
    answer = canBeFalse(observation, problem.world, context);
    problem.deniable.set(observation, answer);
  }
  return answer;
}

// view: the world as the source's ability sees it. The rule explains only what is false in it.
function ruleCandidates(problem, observation, context, view = problem.world) {
  const rules = (context.effects?.globalInfoRules || []).filter(
    ({ role, rule }) => rule === "townsfolk_info_false" && role.type === "demon",
  );
  if (!rules.length || !isTownsfolkInformation(observation, context)) {
    return [];
  }

  const deniable = view === problem.world ? mayBeFalse(problem, observation, context) : canBeFalse(observation, view, context);
  return deniable ? rules.map(({ role }) => problem.hypothesis(ruleDescriptor(role))) : [];
}

function drunkCandidates(problem, observation, context) {
  const seat = Number(observation.sourceSeat);
  return context.seatInfo.get(seat)?.canBeDrunk && problem.maxDrunks > 0
    ? [problem.hypothesis({ id: `drunk:${seat}`, kind: "drunk", seat })]
    : [];
}

// What others learnt about the character of `seat`.
function aboutCharacterOf(observations, seat) {
  return observations.filter(
    (observation) =>
      Number(observation.sourceSeat) !== seat &&
      (observation.role || observation.roleType || observation.goodRole || observation.guesses) &&
      involvedSeats(observation)?.has(seat),
  );
}

function ruleDescriptor(role) {
  return { id: `rule:${role.id}`, kind: "rule", seat: null, roleName: role.name, demonRole: role.id };
}

function unexplained(problem, observation) {
  const seat = Number(observation.sourceSeat);
  return problem.hypothesis({ id: `unexplained:${observation.id}`, kind: "unexplained", seat });
}

// What could explain an observation that is false in this world.
function failureCandidates(problem, observation, world, context) {
  const info = context.seatInfo.get(Number(observation.sourceSeat));
  return [
    ...malfunctionCandidates(problem, observation, world, context),
    ...herringCandidates(problem, observation, world, context, (target) =>
      checkObservation(observation, herringView(world, observation, info, target), context),
    ),
    ...targetCandidates(problem, observation, world, context, (view) => checkObservation(observation, view, context)),
    ...ruleCandidates(problem, observation, context),
    unexplained(problem, observation),
  ];
}

/**
 * Some hypotheses contradict information. Each such observation becomes an item that only binds with
 * the hypothesis (`when`):
 * - under a Vortox every townsfolk's information is false, drunk or poisoned or not. What cannot be
 *   false needs a source who is no townsfolk (the drunk) or a target that reads differently. What an
 *   ability did (`information: false`: whether the Slayer's target died) is not information;
 * - a red herring registers every night, so an answer that denies it needs a malfunction that night;
 * - the drunk is not the character they claim, whoever else learnt about it. Under a Vortox that may
 *   in turn make another townsfolk's information true, which takes both hypotheses to go wrong.
 * New hypotheses may contradict more, so the catalogue is walked while it grows.
 */
function addContradictions(problem, goodFailures, held, world, context) {
  const all = [...goodFailures, ...held];
  const underRule = all.filter((observation) => isTownsfolkInformation(observation, context));

  // The rule and the drunk together: information that could be false, were `drunk` who they claim.
  const addDrunkUnderRule = (rule, drunk) => {
    const seat = problem.hypotheses[drunk].seat;
    aboutCharacterOf(underRule, seat)
      .filter((observation) => mayBeFalse(problem, observation, context))
      .filter((observation) => !canBeFalse(observation, drunkView(viewAt(world, observation.phase), seat), context))
      .forEach((observation) => {
        problem.addItem({
          observation,
          seat: Number(observation.sourceSeat),
          need: 1,
          when: [rule, drunk],
          candidates: [
            ...drunkCandidates(problem, observation, context),
            ...targetCandidates(problem, observation, world, context, (view) =>
              canBeFalse(observation, drunkView(view, seat), context),
            ),
            unexplained(problem, observation),
          ],
        });
      });
  };

  const rules = [];
  const drunks = [];
  for (let index = 0; index < problem.hypotheses.length; index += 1) {
    const { kind, seat, target } = problem.hypotheses[index];
    if (kind === "rule") {
      rules.push(index);
      drunks.forEach((drunk) => addDrunkUnderRule(index, drunk));
      underRule
        .filter((observation) => !mayBeFalse(problem, observation, context))
        .forEach((observation) => {
          const source = Number(observation.sourceSeat);
          const info = context.seatInfo.get(source);
          const own = all.filter((item) => Number(item.sourceSeat) === source);
          problem.addItem({
            observation,
            seat: source,
            need: 1,
            when: [index],
            candidates: [
              ...drunkCandidates(problem, observation, context),
              // The rule holds for all of the source's answers: a red herring must not make one true.
              ...herringCandidates(problem, observation, world, context, (candidate) =>
                own.every((item) => canBeFalse(item, herringView(world, item, info, candidate), context)),
              ),
              ...targetCandidates(problem, observation, world, context, (view) => canBeFalse(observation, view, context)),
              unexplained(problem, observation),
            ],
          });
        });
    } else if (kind === "herring") {
      const info = context.seatInfo.get(seat);
      held
        .filter((observation) => Number(observation.sourceSeat) === seat)
        .map((observation) => ({ observation, view: herringView(world, observation, info, target) }))
        .filter(({ observation, view }) => !checkObservation(observation, view, context))
        .forEach(({ observation, view }) => {
          problem.addItem({
            observation,
            seat,
            need: 1,
            when: [index],
            candidates: [
              ...malfunctionCandidates(problem, observation, world, context),
              ...ruleCandidates(problem, observation, context, view),
              unexplained(problem, observation),
            ],
          });
        });
    } else if (kind === "drunk") {
      drunks.push(index);
      rules.forEach((rule) => addDrunkUnderRule(rule, index));
      const accepts = (observation, view) => checkObservation(observation, drunkView(view, seat), context);
      aboutCharacterOf(held, seat)
        .filter((observation) => !accepts(observation, viewAt(world, observation.phase)))
        .forEach((observation) => {
          problem.addItem({
            observation,
            seat: Number(observation.sourceSeat),
            need: 1,
            when: [index],
            candidates: [
              ...malfunctionCandidates(problem, observation, world, context),
              ...targetCandidates(problem, observation, world, context, (view) => accepts(observation, view)),
              ...ruleCandidates(problem, observation, context, drunkView(viewAt(world, observation.phase), seat)),
              unexplained(problem, observation),
            ],
          });
        });
    }
  }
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
      demonRole: mechanism.role.type === "demon" ? mechanism.role.id : null,
      minionRole:
        mechanism.successor === "self" && mechanism.role.type === "minion"
          ? { roleId: mechanism.role.id, pin: toSeat }
          : null,
    }),
  );
}

// goodFailures / held: the observations from good sources that are false / true in this world.
// malfunctions: shared by the problems of one world, as it does not depend on the setup being tried.
function buildProblem(world, goodFailures, held, constraints, context, malfunctions = new Malfunctions(world, context)) {
  const goodPlayers = [...context.seatInfo.values()].filter((info) => !hasEvil(world, info.seat));
  // Whom the user supposes drunk or poisoned for this analysis (scenario.js): that goes before their mark.
  const assumed = new Set(
    (context.rules || [])
      .filter((rule) => ["drunk", "poison"].includes(rule.kind) && !rule.forbid)
      .map((rule) => Number(rule.seats[0])),
  );
  const problem = new Problem({
    world,
    malfunctions,
    maxDrunks: constraints.maxDrunks,
    outsiderRoom: constraints.outsiderRoom,
    soberSeats: seatMask(goodPlayers.filter((info) => info.sober && !assumed.has(info.seat)).map((info) => info.seat)),
    minionCapacity: initialMinionSeats(world).length,
    goodSeats: seatMask(goodPlayers.map((info) => info.seat)),
    claimedSeats: seatMask(goodPlayers.filter((info) => info.role).map((info) => info.seat)),
    // Where there may be drunks, they are the outsiders nobody claims.
    hiddenOutsiders: context.effects?.selfMalfunction?.length ? 0 : constraints.missingOutsiders,
    successorSeat: world.succession ? world.succession.toSeat : null,
  });

  goodFailures.forEach((observation) => {
    problem.addItem({
      observation,
      seat: Number(observation.sourceSeat),
      need: 1,
      candidates: failureCandidates(problem, observation, world, context),
    });
  });

  // The only demon the script has makes townsfolk information false: the rule holds in every world.
  const [onlyDemon, otherDemon] = context.effects?.evilRoles.demon || [];
  if (!otherDemon && context.effects?.globalInfoRules.some(({ role }) => role === onlyDemon)) {
    problem.fixed.push(problem.hypothesis(ruleDescriptor(onlyDemon)));
  }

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
        demonRole: setupOption.role.type === "demon" ? setupOption.role.id : null,
      }),
    );
  }

  if (context.rules?.length) constrain(problem, world, context, constraints);
  // Last: every hypothesis above may contradict something.
  addContradictions(problem, goodFailures, held, world, context);
  return problem.seal();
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
