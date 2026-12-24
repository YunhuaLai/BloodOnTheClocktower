import { seatingOf } from "./seating.js";
import { deadSeatsAt } from "./timeline.js";
import { hasEvil, hasMinion, isDemon, sidesOf, viewAt } from "./worlds.js";

function countMatching(items, predicate) {
  return items.reduce((count, item) => count + (predicate(item) ? 1 : 0), 0);
}

// What a statement can be in a world: what is known settles it, or leaves it open.
const settled = (holds) => ({ canBeTrue: holds, canBeFalse: !holds });
const open = { canBeTrue: true, canBeFalse: true };
const negated = ({ canBeTrue, canBeFalse }) => ({ canBeTrue: canBeFalse, canBeFalse: canBeTrue });
// "At least one of these holds", from yes/no/maybe answers.
const anyOf = (answers) => ({
  canBeTrue: answers.some((answer) => answer !== "no"),
  canBeFalse: answers.every((answer) => answer !== "yes"),
});
// The statement as judged in each of the ways the unknowns may be.
const either = (judgements) => ({
  canBeTrue: judgements.some(({ canBeTrue }) => canBeTrue),
  canBeFalse: judgements.some(({ canBeFalse }) => canBeFalse),
});

// Sets of possible counts are bits: bit n stands for n (a circle has at most 30 seats).
const bitOf = (count) => (Number.isInteger(count) && count >= 0 && count <= 30 ? 1 << count : 0);
const isCount = (counts, value) => ({
  canBeTrue: (counts & bitOf(value)) !== 0,
  canBeFalse: counts !== bitOf(value),
});
const evilCounts = { no: bitOf(0), yes: bitOf(1), maybe: bitOf(0) | bitOf(1) };
const sumOf = (items) =>
  items.reduce((sum, counts) => (counts & 1 ? sum : 0) | (counts & 2 ? sum << 1 : 0), bitOf(0));

// Whether `seat` is evil. A traveller's team is open unless the user marked it (seating.js); in a view
// (worlds.js registrationView) anybody may register as evil.
function isEvil(seat, world, seating) {
  return hasEvil(world, seat) ? "yes" : seating.traveller(seat)?.evil || "no";
}

function circularDistance(seatA, seatB, playerCount) {
  const a = Number(seatA);
  const b = Number(seatB);
  if (!a || !b || a === b) {
    return 0;
  }

  const distance = Math.abs(a - b);
  return Math.min(distance, playerCount - distance);
}

function clockwiseDistance(fromSeat, toSeat, playerCount) {
  const from = Number(fromSeat);
  const to = Number(toSeat);
  if (!from || !to || from === to) {
    return null;
  }

  return ((to - from + playerCount) % playerCount) || playerCount;
}

// How many neighbours are both evil, for every way the travellers between the last seat and the first
// (seating.js arcsAt) may be.
function adjacentEvilPairCounts(world, playerCount, arcs) {
  let count = 0;
  for (let seat = 1; seat < playerCount; seat += 1) {
    if (hasEvil(world, seat) && hasEvil(world, seat + 1)) {
      count += 1;
    }
  }

  const first = hasEvil(world, 1);
  const last = hasEvil(world, playerCount);
  return arcs.reduce(
    (counts, arc) =>
      counts | bitOf(count + (arc.size ? arc.pairs + (last && arc.first ? 1 : 0) + (arc.last && first ? 1 : 0) : last && first ? 1 : 0)),
    0,
  );
}

// seatCount: everybody in the circle, travellers included.
function nearestDemonMinionDistance(world, seatCount) {
  if (!world.minionSeats.length) {
    return null;
  }

  return Math.min(
    ...world.minionSeats.map((seat) => circularDistance(world.demonSeat, seat, seatCount)),
  );
}

// arc: the travellers, who sit after the last resident; only their first and last evil one can be nearest.
function nearestEvilDirection(world, sourceSeat, playerCount, arc) {
  const seatCount = playerCount + arc.size;
  const evilSeats = world.evilSeats.filter((seat) => Number(seat) !== Number(sourceSeat));
  if (arc.first) {
    evilSeats.push(playerCount + arc.first, playerCount + arc.last);
  }
  if (!evilSeats.length) {
    return "";
  }

  const clockwise = Math.min(
    ...evilSeats.map((seat) => clockwiseDistance(sourceSeat, seat, seatCount) ?? seatCount),
  );
  const counterclockwise = Math.min(
    ...evilSeats.map((seat) => clockwiseDistance(seat, sourceSeat, seatCount) ?? seatCount),
  );

  if (clockwise === counterclockwise) {
    return "storyteller_choice";
  }

  return clockwise < counterclockwise ? "clockwise" : "counterclockwise";
}

// Whether `seat` holds the character `role` in this world: "yes", "no" or "maybe".
// A world only says who is evil and who is the demon, so most answers are "maybe": a good seat may
// hold any good character, a minion seat any minion. "yes" needs more:
// - a good seat that claims the character (good players' claims are believed, as their information
//   is), unless the view takes it for the drunk (worlds.js drunkView);
// - a minion/demon seat when the role pool has no other role of that type.
// A traveller holds the traveller character they claim, and no other.
function seatHasRole(role, seat, world, context) {
  if (world.character?.seat === Number(seat) && world.registeredSeat !== Number(seat)) {
    return world.character.role.id === role?.id ? "yes" : "no";
  }

  const onlyRole = (roles) => roles?.length === 1 && roles[0].id === role.id;
  if (role?.type === "demon" || role?.type === "minion") {
    const holdsType = role.type === "demon" ? isDemon(world, seat) : hasMinion(world, seat);
    if (!holdsType) {
      return "no";
    }
    return onlyRole(context.effects?.evilRoles?.[role.type]) ? "yes" : "maybe";
  }

  const traveller = seatingOf(context).traveller(seat);
  if (traveller) {
    if (!role || role.type === "townsfolk" || role.type === "outsider") {
      return "no";
    }
    return traveller.role ? (traveller.role.id === role.id ? "yes" : "no") : "maybe";
  }

  if ((role?.type !== "townsfolk" && role?.type !== "outsider") || hasEvil(world, seat)) {
    return "no";
  }

  if (world.drunkSeat === Number(seat)) {
    return role.type === "townsfolk" ? "no" : "maybe";
  }

  const claimed = context.seatInfo?.get(Number(seat))?.role;
  return claimed?.id && claimed.id === role.id ? "yes" : "maybe";
}

// The same for a character type ("都不是镇民").
function seatHasRoleType(type, seat, world, context) {
  if (world.character?.seat === Number(seat) && world.registeredSeat !== Number(seat)) {
    return world.character.role.type === type ? "yes" : "no";
  }

  if (type === "demon" || type === "minion") {
    return (type === "demon" ? isDemon(world, seat) : hasMinion(world, seat)) ? "yes" : "no";
  }

  if (hasEvil(world, seat) || seatingOf(context).traveller(seat)) {
    return "no";
  }

  if (world.drunkSeat === Number(seat)) {
    return type === "outsider" ? "yes" : "no";
  }

  return context.seatInfo?.get(Number(seat))?.role?.type === type ? "yes" : "maybe";
}

/**
 * Judges an observation in a world, as the world stood when the information was learnt
 * (worlds.js viewAt: who was the demon before/after a succession, or both sides of it when that is not
 * known). A view is used as is.
 * A world leaves most characters open, so an observation about characters can be both possible and
 * deniable: { canBeTrue, canBeFalse }. Statements about teams and the demon are always one of them,
 * unless they turn on a traveller whose team, or whose presence at the time, is not known, or on whether
 * a player with a status of 「?」 was alive. Each observation is judged by itself: two that need different
 * teams for one traveller, or the same 「?」 both alive and dead, may both be possible.
 */
function assessObservation(observation, worldOrView, context) {
  const world = viewAt(worldOrView, observation.phase);
  if (world.sides) {
    return either(world.sides.map((side) => assessObservation(observation, side, context)));
  }

  const seating = seatingOf(context);
  const { phase } = observation;
  const { playerCount } = context.game || {};
  const evilAt = (seat) => isEvil(seat, world, seating);
  const hasRole = (role, seat) => (role ? seatHasRole(role, seat, world, context) : "no");
  switch (observation.kind) {
    case "adjacent_evil_pair_count":
      return isCount(adjacentEvilPairCounts(world, playerCount, seating.arcsAt(phase).pairs), observation.value);

    case "evil_count_group":
    case "clockwise_evil_count": {
      // A traveller on the way who may not have been there yet counts for nothing then. (A neighbour is one
      // who was there: targetOptions already has a group for each case.)
      const passed = (seat) =>
        observation.kind === "clockwise_evil_count" && seating.presence(seat, phase) === "maybe" ? bitOf(0) : 0;
      const countsOf = (group) => sumOf(group.map((seat) => evilCounts[evilAt(seat)] | passed(seat)));
      const counts = (observation.targetOptions || [observation.targets]).reduce((all, group) => all | countsOf(group), 0);
      const answer = isCount(counts, observation.value);
      if (!observation.wrongIfTargetEvil && !observation.targetMustBeGood) {
        return answer;
      }

      // The answer is wrong by the ability's own rule: the same number is what a Vortox allows.
      const wrong = { canBeTrue: answer.canBeFalse, canBeFalse: answer.canBeFalse };
      const target = evilAt(observation.targetSeat);
      return either([
        ...(target === "yes" ? [] : [answer]),
        ...(target === "no" ? [] : [observation.wrongIfTargetEvil ? wrong : settled(false)]),
      ]);
    }

    case "good_player": {
      const target = observation.targetSeat;
      if (evilAt(target) === "yes") {
        return settled(false);
      }
      const answer = observation.role ? hasRole(observation.role, target) : "yes";
      return {
        // The recorded character is not questioned, unless the view takes the seat for the drunk or somebody
        // else, or it is a traveller's: theirs is public.
        canBeTrue:
          answer !== "no" ||
          (![world.drunkSeat, world.character?.seat].includes(Number(target)) && !seating.traveller(target)),
        canBeFalse: answer !== "yes" || evilAt(target) === "maybe",
      };
    }

    case "role_at_seat":
    case "role_at_day_execution":
      return anyOf([hasRole(observation.role, observation.targetSeat)]);

    case "demon_in_group":
      return settled(observation.targets.some((seat) => isDemon(world, seat)) === observation.value);

    case "not_demon_group":
      return settled(observation.targets.every((seat) => !isDemon(world, seat)));

    case "team_relation": {
      const teams = observation.targets.map(evilAt);
      return teams.includes("maybe") ? open : settled((teams[0] === teams[1]) === observation.value);
    }

    case "role_in_group":
      return anyOf(observation.targets.map((seat) => hasRole(observation.role, seat)));

    case "not_role_type_group":
      return negated(
        anyOf(
          observation.targets.map((seat) =>
            observation.roleType
              ? seatHasRoleType(observation.roleType, seat, world, context)
              : hasRole(observation.role, seat),
          ),
        ),
      );

    case "either_role":
      return anyOf([
        hasRole(observation.goodRole, observation.targetSeat),
        hasRole(observation.evilRole, observation.targetSeat),
      ]);

    case "demon_voted_today":
      return settled(observation.voterSeats.some((seat) => isDemon(world, seat)) === observation.value);

    case "minion_nominated_today":
      return settled(
        observation.nominatorSeats.some((seat) => hasMinion(world, seat)) === observation.value,
      );

    case "evil_dead_count": {
      // Dead as of the phase the information was learnt in (current status when unknown). Somebody who
      // may not have been dead may count for nothing.
      const counts = [deadSeatsAt(seating.residents, phase), seating.deadTravellers(phase)].flatMap(
        ({ seats, maybeSeats }) => [
          ...seats.map((seat) => evilCounts[evilAt(seat)]),
          ...maybeSeats.map((seat) => evilCounts[evilAt(seat)] | bitOf(0)),
        ],
      );
      return isCount(sumOf(counts), observation.value);
    }

    case "demon_minion_distance":
      return either(
        seating
          .arcsAt(phase)
          .sizes.map((size) => settled(nearestDemonMinionDistance(world, playerCount + size) === observation.value)),
      );

    case "role_guess": {
      // A wrong guess only says the seat is not that character, whatever its team.
      const guess = anyOf([hasRole(observation.role, observation.targetSeat)]);
      return observation.value ? guess : negated(guess);
    }

    case "role_guess_count": {
      const answers = observation.guesses.map((guess) => hasRole(guess.role, guess.seat));
      const least = countMatching(answers, (answer) => answer === "yes");
      const most = countMatching(answers, (answer) => answer !== "no");
      return {
        canBeTrue: least <= observation.value && observation.value <= most,
        canBeFalse: least !== observation.value || most !== observation.value,
      };
    }

    case "nearest_evil_direction": {
      return either(
        seating.arcsAt(phase).ends.map((arc) => {
          const direction = nearestEvilDirection(world, observation.sourceSeat, playerCount, arc);
          // Equidistant: the storyteller may answer either direction, so neither answer is true or false.
          return observation.value === "storyteller_choice" || direction === "storyteller_choice"
            ? open
            : settled(direction === observation.value);
        }),
      );
    }

    default:
      return settled(false);
  }
}

/** Whether the observation can be true in this world. */
function checkObservation(observation, worldOrView, context) {
  return assessObservation(observation, worldOrView, context).canBeTrue;
}

/** Whether the observation can be false in this world (a Vortox makes every townsfolk's so). */
function canBeFalse(observation, worldOrView, context) {
  return assessObservation(observation, worldOrView, context).canBeFalse;
}

// The characters a statement places: true when one of `seats` holds `role`, for any of the entries.
function placedCharacters(observation) {
  const { kind, role, goodRole, evilRole, targets, targetSeat } = observation;
  const isGoodRole = ["townsfolk", "outsider"].includes(role?.type);
  const placed = {
    role_in_group: () => [{ role, seats: targets }],
    role_at_seat: () => [{ role, seats: [targetSeat] }],
    role_at_day_execution: () => [{ role, seats: [targetSeat] }],
    // A good player with an evil character is a slip of the pen (assessObservation does not question it either).
    good_player: () => (isGoodRole ? [{ role, seats: [targetSeat] }] : []),
    // A wrong guess places nobody.
    role_guess: () => (observation.value ? [{ role, seats: [targetSeat] }] : []),
    either_role: () => [
      { role: goodRole, seats: [targetSeat] },
      { role: evilRole, seats: [targetSeat] },
    ],
  }[kind];
  return (placed?.() || []).filter((entry) => entry.role);
}

// See supposedHolders; `world` is one side of a view.
function holdersIn(placed, world, context) {
  const holders = [];
  for (const { role, seats } of placed) {
    for (const seat of seats.map(Number)) {
      const answer = seatHasRole(role, seat, world, context);
      if (answer === "no") {
        continue;
      }
      if (answer === "yes" || role.type === "demon" || world.registeredSeat === seat || seatingOf(context).traveller(seat)) {
        return null;
      }
      if (role.type === "minion") {
        holders.push({ role, seat });
        continue;
      }

      const isDrunkRole = context.effects?.selfMalfunction?.some((effect) => effect.role.id === role.id);
      const claimed = context.seatInfo?.get(seat)?.role;
      if (world.drunkSeat === seat && !isDrunkRole) {
        continue;
      }
      if (world.drunkSeat === seat || !["townsfolk", "outsider"].includes(claimed?.type)) {
        return null;
      }
      holders.push({ role, seat });
    }
  }
  return holders;
}

/**
 * Who would have to hold which character for a statement that can be true (checkObservation) to be true:
 * [{ role, seat }], any one of them. null when that takes nothing worth mentioning: it is no statement
 * about a character, somebody claims the character, or somebody who claims nothing may hold it.
 * - a good player who claims another good character. The drunk always does, without lying;
 * - a minion, who then is that minion character and no other.
 * Which demon it is, and how somebody registers, is not asked here.
 */
function supposedHolders(observation, worldOrView, context) {
  const placed = placedCharacters(observation);
  if (!placed.length) {
    return null;
  }

  const sides = sidesOf(viewAt(worldOrView, observation.phase)).map((side) => holdersIn(placed, side, context));
  if (sides.includes(null)) {
    return null;
  }
  const [holders, others = []] = sides;
  const isNew = ({ role, seat }) => !holders.some((holder) => holder.seat === seat && holder.role.id === role.id);
  return [...holders, ...others.filter(isNew)];
}

export {
  canBeFalse,
  checkObservation,
  supposedHolders,
};
