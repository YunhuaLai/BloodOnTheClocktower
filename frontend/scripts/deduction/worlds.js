// Worlds: which seats are evil and which is the demon (design doc 3.1, 3.3).
//
// A base world is a set of evil seats plus the initial demon seat. When the initial demon is dead
// and the role pool has a demon_succession role (Imp star-pass, Scarlet Woman), the base world also
// expands into one variant per minion who may have been alive at that death: the minion becomes the
// demon. A variant is described as its current state (demonSeat = the successor, minionSeats = the other
// evil seats, including the dead former demon) and carries `succession`. Checks read a world through
// viewAt(world, phase), which gives who was demon/minion when the information was learnt.
import { getStandardSetup } from "./setup.js";
import { isDeadStatus, normalizeDeath } from "./deaths.js";
import { aliveAtOrNow, demonAt } from "./timeline.js";

function combinations(items, size) {
  const results = [];
  const current = [];

  function visit(startIndex) {
    if (current.length === size) {
      results.push([...current]);
      return;
    }

    const remaining = size - current.length;
    for (let index = startIndex; index <= items.length - remaining; index += 1) {
      current.push(items[index]);
      visit(index + 1);
      current.pop();
    }
  }

  visit(0);
  return results;
}

function makeWorld(demonSeat, minionSeats, evilSeats, extra = {}) {
  return {
    demonSeat,
    minionSeats,
    evilSeats,
    evilSeatSet: new Set(evilSeats),
    minionSeatSet: new Set(minionSeats),
    demonSeatSet: new Set([demonSeat]),
    ...extra,
  };
}

function seatPlayer(players, seat) {
  return players.find((player) => Number(player.seat) === Number(seat)) || null;
}

function deathPhaseOf(player) {
  const death = normalizeDeath(player?.death, player?.status);
  return death?.phaseType ? { type: death.phaseType, number: death.phaseNumber } : null;
}

// A player whose status does not say (「?」) may have been alive.
function mayBeAlive(player, phase) {
  return aliveAtOrNow(player, phase).alive !== false;
}

/**
 * Succession variants of a base world whose initial demon is dead, or may be (「?」): one per minion who
 * may have been alive when the demon died, kept only when some demon_succession effect can produce it.
 * - self_kill_at_night (Imp): the demon died at night; any minion may succeed.
 * - demon_death (Scarlet Woman): any death with at least minAlive players alive; the successor must
 *   hold that role (explain.js pins it to the successor seat).
 */
function successionVariants(base, players, effects) {
  if (!effects?.succession?.length) {
    return [];
  }

  const demonPlayer = seatPlayer(players, base.demonSeat);
  if (!demonPlayer || demonPlayer.status === "alive") {
    return [];
  }

  const phase = deathPhaseOf(demonPlayer);
  const cause = normalizeDeath(demonPlayer.death, demonPlayer.status)?.cause || "";
  const diedAtNight = phase ? phase.type === "night" : !["execution", "exile"].includes(cause);
  const aliveCount = players.filter((player) => player === demonPlayer || mayBeAlive(player, phase)).length;
  // Without a recorded death phase the alive count would be today's: do not hold it against minAlive.
  const mechanisms = effects.succession.filter(
    (effect) =>
      (effect.trigger !== "self_kill_at_night" || diedAtNight) &&
      (!effect.minAlive || !phase || aliveCount >= effect.minAlive),
  );
  if (!mechanisms.length) {
    return [];
  }

  return base.minionSeats
    .filter((seat) => mayBeAlive(seatPlayer(players, seat), phase))
    .map((toSeat) =>
      makeWorld(
        toSeat,
        base.evilSeats.filter((seat) => seat !== toSeat),
        base.evilSeats,
        {
          initialDemonSeat: base.demonSeat,
          initialMinionSeats: base.minionSeats,
          succession: {
            fromSeat: base.demonSeat,
            toSeat,
            fromPlayer: demonPlayer,
            phase,
            mechanisms,
            // When the death phase is unknown, every phase sees the successor (current state).
            usesCurrentState: !phase,
            // 「?」: not even that they are dead is recorded, so any phase may have come first (viewAt).
            anyTime: !isDeadStatus(demonPlayer.status),
          },
        },
      ),
    );
}

/**
 * Every base world (evil seats x initial demon) plus succession variants when `effects`
 * (effects.js collectEffects) has demon_succession roles.
 */
function generateWorlds(game, players, effects = null) {
  const setup = getStandardSetup(game.playerCount);
  const evilCount = setup.minion + setup.demon;
  const seats = players.map((player) => Number(player.seat));
  const evilGroups = combinations(seats, evilCount);
  const worlds = [];

  evilGroups.forEach((evilSeats) => {
    evilSeats.forEach((demonSeat) => {
      const base = makeWorld(
        demonSeat,
        evilSeats.filter((seat) => seat !== demonSeat),
        evilSeats,
      );
      worlds.push(base, ...successionVariants(base, players, effects));
    });
  });

  return { worlds, setup };
}

/** Minion seats at the start of the game (the successor was one of them). */
function initialMinionSeats(world) {
  return world.initialMinionSeats || world.minionSeats;
}

/**
 * The world as it stood during `phase`. Before a succession: the initial demon and minions. After:
 * the successor is the demon and no longer a minion; the dead former demon still holds a demon
 * character, so demon checks see both.
 * When nobody can tell which it was (the former demon's status is 「?」), the view has both `sides`: what
 * was learnt, and what explains it, may fit either (checkers.js). Read its seats through sidesOf.
 */
function viewAt(world, phase) {
  if (world.isView || !world.succession) {
    return world;
  }

  if (phase && world.succession.anyTime) {
    world.openView ||= { isView: true, sides: [beforeSuccession(world), afterSuccession(world)] };
    return world.openView;
  }
  return demonAt(world, phase).seat === world.succession.fromSeat ? beforeSuccession(world) : afterSuccession(world);
}

/** The ways the world of a view may have stood: one, or before and after a succession (viewAt). */
function sidesOf(view) {
  return view.sides || [view];
}

// A change to how the world reads, made to every side of the view.
function eachSide(view, change) {
  return { isView: true, sides: view.sides.map(change) };
}

function beforeSuccession(world) {
  world.beforeView ||= makeWorld(world.succession.fromSeat, world.initialMinionSeats, world.evilSeats, { isView: true });
  return world.beforeView;
}

function afterSuccession(world) {
  const { fromSeat, toSeat } = world.succession;
  if (!world.afterView) {
    world.afterView = makeWorld(
      toSeat,
      world.initialMinionSeats.filter((seat) => seat !== toSeat),
      world.evilSeats,
      { isView: true },
    );
    world.afterView.demonSeatSet.add(fromSeat);
  }
  return world.afterView;
}

/**
 * A view where `seat` registers differently (misregistration):
 * mode "good" (registers as good: not evil, minion or demon), "evil", "minion" or "demon".
 */
function registrationView(view, seat, mode) {
  if (view.sides) {
    return eachSide(view, (side) => registrationView(side, seat, mode));
  }

  const evil = new Set(view.evilSeatSet);
  const minion = new Set(view.minionSeatSet);
  const demon = new Set(view.demonSeatSet);
  const target = Number(seat);

  if (mode === "good") {
    evil.delete(target);
    minion.delete(target);
    demon.delete(target);
  } else {
    evil.add(target);
    if (mode === "minion") {
      minion.add(target);
    } else if (mode === "demon") {
      demon.add(target);
    }
  }

  return {
    demonSeat: view.demonSeat,
    minionSeats: [...minion],
    evilSeats: [...evil],
    evilSeatSet: evil,
    minionSeatSet: minion,
    demonSeatSet: demon,
    registeredSeat: target,
    isView: true,
  };
}

/**
 * A view where the good `seat` is taken for the drunk: its townsfolk claim is wrong
 * (checkers.js seatHasRole). Teams do not change.
 */
function drunkView(view, seat) {
  return view.sides
    ? eachSide(view, (side) => drunkView(side, seat))
    : { ...view, isView: true, drunkSeat: Number(seat) };
}

/**
 * A view where `seat` holds the character `role` of their own team, whatever they claim. A minion who has
 * become the demon no longer holds the minion's.
 */
function characterView(view, seat, role) {
  if (view.sides) {
    return eachSide(view, (side) => characterView(side, seat, role));
  }
  return role.type === "minion" && !view.minionSeatSet.has(Number(seat))
    ? view
    : { ...view, isView: true, character: { seat: Number(seat), role } };
}

function hasEvil(world, seat) {
  return world.evilSeatSet.has(Number(seat));
}

function hasMinion(world, seat) {
  return world.minionSeatSet.has(Number(seat));
}

function isDemon(world, seat) {
  return world.demonSeatSet ? world.demonSeatSet.has(Number(seat)) : world.demonSeat === Number(seat);
}

function formatSeatList(seats) {
  return [...seats].sort((a, b) => a - b).map((seat) => `${seat}号`).join("、");
}

export {
  characterView,
  drunkView,
  formatSeatList,
  generateWorlds,
  hasEvil,
  hasMinion,
  initialMinionSeats,
  isDemon,
  makeWorld,
  registrationView,
  sidesOf,
  viewAt,
};
