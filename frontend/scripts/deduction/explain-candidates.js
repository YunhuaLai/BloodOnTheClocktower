// Builds a world's Problem (explain-problem.js): which hypotheses could explain each failed
// observation, the observations a chosen hypothesis would contradict, the drunks the
// hard constraints require, the succession mechanism a variant needs, and the setups worth trying.
import { constrain } from "./scenario.js";
import { canBeFalse, checkObservation, supposedHolders } from "./checkers.js";
import { checkHardConstraints } from "./constraints.js";
import { COSTS } from "./costs.js";
import { Problem, drunkDescriptor, holderId } from "./explain-problem.js";
import { seatMask } from "./holders.js";
import { seatingOf } from "./seating.js";
import { characterView, drunkView, hasEvil, initialMinionSeats, registrationView, sidesOf, viewAt } from "./worlds.js";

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
        candidates.push(problem.hypothesis(drunkDescriptor(target)));
      }
    });
  }

  return candidates;
}

function isDrunkRole(role, context) {
  return Boolean(context.effects?.selfMalfunction?.some((effect) => effect.role.id === role.id));
}

// Whether `role` at `seat` is the drunk, who claims another character without lying.
function isDrunkBehindClaim(role, seat, context) {
  return isDrunkRole(role, context) && Boolean(context.seatInfo.get(seat)?.canBeDrunk);
}

// Whether the information holds in `view` with everybody who they say they are.
function holdsAsClaimed(observation, view, context) {
  return checkObservation(observation, view, context) && !supposedHolders(observation, view, context);
}

/**
 * Who may hold the character some information names, of the `holders` that would make it hold (checkers.js
 * supposedHolders): a minion, who is that one then, the drunk, or a good player who claims another character.
 * If somebody else who is good claims it, they are the drunk or somebody else in turn (addClaimants).
 */
function holderCandidates(problem, holders, context) {
  const { world, absentRoles } = problem;
  const drunkOf = (info) =>
    info.canBeDrunk && problem.maxDrunks > 0 ? [problem.hypothesis(drunkDescriptor(info.seat))] : [];
  return holders.flatMap(({ role, seat }) => {
    if (isDrunkBehindClaim(role, seat, context)) {
      return drunkOf(context.seatInfo.get(seat));
    }

    // Several sources may name the same.
    const id = holderId(role, seat);
    const known = problem.indexById.get(id);
    if (known !== undefined) {
      return [known];
    }

    const holder = { id, kind: "holder", seat, role };
    if (role.type === "minion") {
      return absentRoles?.has(role.id)
        ? []
        : [problem.hypothesis({ ...holder, price: 0, minionRole: { roleId: role.id, pin: seat } })];
    }

    const claimants = [];
    context.seatInfo.forEach((info) => {
      if (info.role?.id === role.id && info.seat !== seat && !hasEvil(world, info.seat)) {
        claimants.push(info.seat);
        drunkOf(info);
      }
    });
    const hidesOutsider = role.type === "outsider" && context.seatInfo.get(seat).role.type === "townsfolk";
    return [
      problem.hypothesis({
        ...holder,
        price: COSTS.concealedCharacter,
        limit: `character:${seat}`,
        liars: hidesOutsider ? [seat] : [],
        claimants,
        isDrunk: isDrunkRole(role, context),
      }),
    ];
  });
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
    ? [problem.hypothesis(drunkDescriptor(seat))]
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

// What could explain an observation that is false in this world, or takes a holder nobody can be.
function failureCandidates(problem, observation, world, context) {
  const info = context.seatInfo.get(Number(observation.sourceSeat));
  return [
    ...malfunctionCandidates(problem, observation, world, context),
    ...herringCandidates(problem, observation, world, context, (target) =>
      checkObservation(observation, herringView(world, observation, info, target), context),
    ),
    ...targetCandidates(problem, observation, world, context, (view) => holdsAsClaimed(observation, view, context)),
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
 * - the drunk is not the character they claim, whoever else learnt about it, and neither is the holder of
 *   another one. Under a Vortox that may in turn make another townsfolk's information true, which takes both
 *   hypotheses to go wrong.
 * New hypotheses may contradict more, so the catalogue is walked while it grows.
 * supposed: the part of `held` that takes a holder, and who that may be. It has an item already, which no such
 * hypothesis covers for a player who is somebody else.
 * claimed: what evil players said that holds as long as everybody is who they claim.
 */
function addContradictions(problem, { goodFailures, held, supposed, claimed, liars }, world, context) {
  const all = [...goodFailures, ...held];
  const underRule = all.filter((observation) => isTownsfolkInformation(observation, context));

  // How the world reads when the player of hypothesis `index` is not who they claim.
  const unmasked = (index, view) => {
    const { kind, seat, role } = problem.hypotheses[index];
    return kind === "drunk" ? drunkView(view, seat) : characterView(view, seat, role);
  };

  // The rule and such a player together: information that could be false, were they who they claim.
  const addMaskUnderRule = (rule, mask) => {
    aboutCharacterOf(underRule, problem.hypotheses[mask].seat)
      .filter((observation) => mayBeFalse(problem, observation, context))
      .filter((observation) => !canBeFalse(observation, unmasked(mask, viewAt(world, observation.phase)), context))
      .forEach((observation) => {
        problem.addItem({
          observation,
          seat: Number(observation.sourceSeat),
          need: 1,
          when: [rule, mask],
          candidates: [
            ...drunkCandidates(problem, observation, context),
            ...targetCandidates(problem, observation, world, context, (view) =>
              canBeFalse(observation, unmasked(mask, view), context),
            ),
            unexplained(problem, observation),
          ],
        });
      });
  };

  // A player who is somebody else can also be why information looked false: "3 is not the Chef" is true then.
  const failureItems = new Map(
    problem.items.filter((item) => item.observation && !item.truths).map((item) => [item.observation, item]),
  );
  const addHolderToFailures = (index) => {
    aboutCharacterOf(goodFailures, problem.hypotheses[index].seat)
      .filter((observation) => holdsAsClaimed(observation, unmasked(index, viewAt(world, observation.phase)), context))
      .forEach((observation) => failureItems.get(observation).candidates.unshift(index));
  };

  const rules = [];
  const masks = [];
  for (let index = 0; index < problem.hypotheses.length; index += 1) {
    const { kind, seat, target, price } = problem.hypotheses[index];
    if (kind === "holder" && price > 0) {
      addHolderToFailures(index);
    }

    if (kind === "rule") {
      rules.push(index);
      masks.forEach((mask) => addMaskUnderRule(index, mask));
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
    } else if (kind === "drunk" || kind === "holder") {
      masks.push(index);
      rules.forEach((rule) => addMaskUnderRule(rule, index));
      const accepts = (observation, view) => holdsAsClaimed(observation, unmasked(index, view), context);
      const isDenied = (observation) => !accepts(observation, viewAt(world, observation.phase));
      const truthsOf = (observation) => {
        const view = unmasked(index, viewAt(world, observation.phase));
        const holders = checkObservation(observation, view, context) ? supposedHolders(observation, view, context) : [];
        return holderCandidates(problem, holders, context);
      };
      aboutCharacterOf(claimed, seat).filter(isDenied).forEach((observation) => {
        addEvilStatement(problem, observation, truthsOf(observation), liars, [index]);
      });
      aboutCharacterOf(held, seat)
        .filter((observation) => !supposed.has(observation) && isDenied(observation))
        .forEach((observation) => {
          const view = unmasked(index, viewAt(world, observation.phase));
          const truths = truthsOf(observation);
          problem.addItem({
            observation,
            truths,
            seat: Number(observation.sourceSeat),
            need: 1,
            when: [index],
            candidates: [
              ...truths,
              ...malfunctionCandidates(problem, observation, world, context),
              ...targetCandidates(problem, observation, world, context, (other) => accepts(observation, other)),
              ...ruleCandidates(problem, observation, context, view),
              unexplained(problem, observation),
            ],
          });
        });
    }
  }
}

// What an evil player said: true if one of `truths` is chosen, or else made up, for a price per source that is not
// paid already (liars). when: see addContradictions.
function addEvilStatement(problem, observation, truths, liars, when) {
  const seat = Number(observation.sourceSeat);
  const price = liars.has(seat) ? 0 : COSTS.evilFalseInfo;
  const lie = problem.hypothesis({ id: `lie:${seat}`, kind: "lie", seat, price });
  problem.addItem({ observation, truths, lie, seat, need: 1, when, candidates: [...truths, lie] });
}

// Two good players are not one character: who claims the one that a holder hypothesis gives to somebody else is the
// drunk, or conceals another one.
function addClaimants(problem) {
  const isOther = ({ kind, role }) => kind === "drunk" || (kind === "holder" && role.type !== "minion");
  problem.hypotheses.slice().forEach(({ role, claimants }, index) => {
    claimants?.forEach((claimant) => {
      const others = problem.hypotheses.flatMap((other, position) =>
        other.seat === claimant && isOther(other) ? [position] : [],
      );
      const text = `${claimant}号也自称${role.name}，暂时没有找到解释`;
      const open = problem.hypothesis({ id: `unexplained:claim:${claimant}`, kind: "unexplained", seat: claimant, text });
      problem.addItem({ claimant, seat: claimant, need: 1, when: [index], candidates: [...others, open] });
    });
  });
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

// Whether the player of a holder hypothesis is one of those a requirement (constraints.js) looks for: with
// another character than the claimed one, they make no duplicate, and count as what they are.
function meetsRequirement({ kind, seat, role, liars }, { type, seats }) {
  if (kind !== "holder" || role.type === "minion" || !seats.includes(seat)) {
    return false;
  }
  return { duplicate_claim: true, townsfolk_count: liars?.length > 0, outsider_count: role.type === "townsfolk" }[type];
}

// Good players, not known which, who are not what they say: one for each that a count is off.
function liarCandidates(problem, { type, need, lies }, { setupOption }) {
  return Array.from({ length: lies ? need : 0 }, (_, number) =>
    problem.hypothesis({
      id: `liar:${type}:${number + 1}`,
      kind: "liar",
      seat: null,
      price: COSTS.concealedCharacter,
      roleName: setupOption.role.name,
    }),
  );
}

// goodFailures / held: the observations from good sources that are false / true in this world.
// supposed: of the held ones that take a holder (checkers.js supposedHolders), who that may be.
// told: what evil sources said that takes a holder, and who that may be. claimed: what else they said that holds.
// liars: those who lied anyway.
// malfunctions: shared by the problems of one world, as it does not depend on the setup being tried.
function buildProblem(world, information, constraints, context, malfunctions) {
  const { goodFailures, supposed, told, liars } = information;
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
    absentRoles: constraints.absentRoles,
    drunkRoles: context.effects?.selfMalfunction?.length || 0,
  });

  goodFailures.forEach((observation) => {
    problem.addItem({
      observation,
      seat: Number(observation.sourceSeat),
      need: 1,
      candidates: failureCandidates(problem, observation, world, context),
    });
  });
  supposed.forEach((seats, observation) => {
    const holders = holderCandidates(problem, seats, context);
    problem.addItem({
      observation,
      truths: holders,
      seat: Number(observation.sourceSeat),
      need: 1,
      candidates: [...holders, ...failureCandidates(problem, observation, world, context)],
    });
  });

  // Counts that do not fit are only put down to lies because information names the modifier: it has to hold.
  if (constraints.allowLies) {
    const { role } = constraints.setupOption;
    const naming = initialMinionSeats(world).map((seat) => problem.indexById.get(holderId(role, seat)));
    problem.addItem({ setup: role, seat: null, need: 1, candidates: naming.filter((index) => index !== undefined) });
  }

  told.forEach((holders, observation) => {
    addEvilStatement(problem, observation, holderCandidates(problem, holders, context), liars);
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
      candidates: [
        ...requirement.eligible.map((seat) => problem.hypothesis(drunkDescriptor(seat))),
        ...liarCandidates(problem, requirement, constraints),
      ],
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
  addContradictions(problem, information, world, context);
  addClaimants(problem);
  problem.items
    .filter((item) => item.requirement)
    .forEach(({ requirement, candidates }) => {
      problem.hypotheses.forEach((hypothesis, index) => {
        if (meetsRequirement(hypothesis, requirement)) {
          candidates.push(index);
        }
      });
    });
  return problem.seal();
}

/**
 * The setups to try: the standard one, plus each setup modifier the pool has, when one could
 * matter (the standard setup breaks a count, needs somebody to be no townsfolk, or has fewer outsider slots
 * left than there are drunk roles and outsiders named behind another claim, or information names the modifier).
 * A minion modifier needs a minion seat.
 * named: the ids of the minions that information names. trusted: those that a good player's does. Where no setup
 * of such a modifier fits the claims, it is tried with good players who do not say who they are (allowLies).
 * concealed: see constraints.js.
 * absentRoles: the minion modifiers, who are not in play in the standard setup.
 */
function setupCandidates(world, context, { named = new Set(), trusted = named, concealed = [] } = {}) {
  const plain = { ...checkHardConstraints(world, context, null, { concealed }), setupOption: null };
  const candidates = [plain];
  const outsiders = new Set(concealed.filter(({ role }) => role.type === "outsider").map(({ seat }) => seat));
  const mayHelp =
    plain.violations.some((violation) => violation.type !== "dead_demon") ||
    plain.requirements.some((requirement) => requirement.type !== "duplicate_claim") ||
    plain.outsiderRoom < (context.effects?.selfMalfunction?.length || 0) + outsiders.size;
  const isAsked = context.rules?.some((rule) => rule.kind === "role");
  const modifiers = (context.effects?.setupModifiers || []).filter(({ role }) => mayHelp || isAsked || named.has(role.id));
  if (context.effects?.countsReliable !== false) {
    const minions = (context.effects?.setupModifiers || []).filter(({ role }) => role.type === "minion");
    plain.absentRoles = new Set(minions.map(({ role }) => role.id));
  }
  modifiers.forEach(({ role, outsiderDelta }) => {
    if (role.type === "minion" && !initialMinionSeats(world).length) {
      return;
    }

    const own = (options = {}) =>
      outsiderDelta
        .map((delta) => ({ role, delta }))
        .map((setupOption) => ({
          ...checkHardConstraints(world, context, setupOption, options),
          setupOption,
          allowLies: options.allowLies,
        }))
        .filter(({ violations }) => !violations.length);
    const fitting = own();
    if (fitting.length) {
      candidates.push(...fitting);
    } else {
      candidates.push(...own(trusted.has(role.id) ? { allowLies: true } : { concealed }));
    }
  });
  return candidates;
}

export { buildProblem, isDrunkBehindClaim, setupCandidates };
