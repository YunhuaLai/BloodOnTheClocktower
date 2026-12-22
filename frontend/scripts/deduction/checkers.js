import { deadSeatsAt } from "./timeline.js";
import { hasEvil, hasMinion, isDemon, viewAt } from "./worlds.js";

function countMatching(items, predicate) {
  return items.reduce((count, item) => count + (predicate(item) ? 1 : 0), 0);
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

function adjacentEvilPairCount(world, playerCount) {
  let count = 0;
  for (let seat = 1; seat <= playerCount; seat += 1) {
    const nextSeat = seat === playerCount ? 1 : seat + 1;
    if (hasEvil(world, seat) && hasEvil(world, nextSeat)) {
      count += 1;
    }
  }
  return count;
}

function nearestDemonMinionDistance(world, playerCount) {
  if (!world.minionSeats.length) {
    return null;
  }

  return Math.min(
    ...world.minionSeats.map((seat) => circularDistance(world.demonSeat, seat, playerCount)),
  );
}

function nearestEvilDirection(world, sourceSeat, playerCount) {
  const evilSeats = world.evilSeats.filter((seat) => Number(seat) !== Number(sourceSeat));
  if (!evilSeats.length) {
    return "";
  }

  const clockwise = Math.min(
    ...evilSeats.map((seat) => clockwiseDistance(sourceSeat, seat, playerCount) ?? playerCount),
  );
  const counterclockwise = Math.min(
    ...evilSeats.map((seat) => clockwiseDistance(seat, sourceSeat, playerCount) ?? playerCount),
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
function seatHasRole(role, seat, world, context) {
  const onlyRole = (roles) => roles?.length === 1 && roles[0].id === role.id;
  if (role?.type === "demon" || role?.type === "minion") {
    const holdsType = role.type === "demon" ? isDemon(world, seat) : hasMinion(world, seat);
    if (!holdsType) {
      return "no";
    }
    return onlyRole(context.effects?.evilRoles?.[role.type]) ? "yes" : "maybe";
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
  if (type === "demon" || type === "minion") {
    return (type === "demon" ? isDemon(world, seat) : hasMinion(world, seat)) ? "yes" : "no";
  }

  if (hasEvil(world, seat)) {
    return "no";
  }

  if (world.drunkSeat === Number(seat)) {
    return type === "outsider" ? "yes" : "no";
  }

  return context.seatInfo?.get(Number(seat))?.role?.type === type ? "yes" : "maybe";
}

const settled = (holds) => ({ canBeTrue: holds, canBeFalse: !holds });
const negated = ({ canBeTrue, canBeFalse }) => ({ canBeTrue: canBeFalse, canBeFalse: canBeTrue });
// "At least one of these holds", from yes/no/maybe answers.
const anyOf = (answers) => ({
  canBeTrue: answers.some((answer) => answer !== "no"),
  canBeFalse: answers.every((answer) => answer !== "yes"),
});

/**
 * Judges an observation in a world, as the world stood when the information was learnt
 * (worlds.js viewAt: who was the demon before/after a succession). A view is used as is.
 * A world leaves most characters open, so an observation about characters can be both possible and
 * deniable: { canBeTrue, canBeFalse }. Statements about teams and the demon are always one of them.
 */
function assessObservation(observation, worldOrView, context) {
  const world = viewAt(worldOrView, observation.phase);
  const hasRole = (role, seat) => (role ? seatHasRole(role, seat, world, context) : "no");
  switch (observation.kind) {
    case "adjacent_evil_pair_count":
      return settled(adjacentEvilPairCount(world, context.game.playerCount) === observation.value);

    case "evil_count_group":
    case "clockwise_evil_count": {
      const count = countMatching(observation.targets, (seat) => hasEvil(world, seat));
      if (observation.wrongIfTargetEvil && hasEvil(world, observation.targetSeat)) {
        // The answer is wrong by the ability's own rule: the same number is what a Vortox allows.
        const wrong = count !== observation.value;
        return { canBeTrue: wrong, canBeFalse: wrong };
      }
      const targetIsAllowed =
        !observation.targetMustBeGood || !hasEvil(world, observation.targetSeat);
      return settled(count === observation.value && targetIsAllowed);
    }

    case "good_player": {
      if (hasEvil(world, observation.targetSeat)) {
        return settled(false);
      }
      const answer = observation.role ? hasRole(observation.role, observation.targetSeat) : "yes";
      return {
        // The recorded character is not questioned, unless the view takes the seat for the drunk.
        canBeTrue: answer !== "no" || world.drunkSeat !== Number(observation.targetSeat),
        canBeFalse: answer !== "yes",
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
      const [firstSeat, secondSeat] = observation.targets;
      return settled((hasEvil(world, firstSeat) === hasEvil(world, secondSeat)) === observation.value);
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

    case "evil_dead_count":
      // Dead as of the phase the information was learnt in (current status when unknown).
      return settled(
        deadSeatsAt(context.players, observation.phase).seats.filter((seat) => hasEvil(world, seat))
          .length === observation.value,
      );

    case "demon_minion_distance":
      return settled(nearestDemonMinionDistance(world, context.game.playerCount) === observation.value);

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
      const direction = nearestEvilDirection(world, observation.sourceSeat, context.game.playerCount);
      // Equidistant: the storyteller may answer either direction, so neither answer is true or false.
      if (observation.value === "storyteller_choice" || direction === "storyteller_choice") {
        return { canBeTrue: true, canBeFalse: true };
      }
      return settled(direction === observation.value);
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

export {
  canBeFalse,
  checkObservation,
};
