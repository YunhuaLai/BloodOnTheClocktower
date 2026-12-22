// What a world does and does not say about characters (frontend/scripts/deduction/checkers.js).
// A world only fixes who is evil and who is the demon: "3 is not the 祖母" or "one of my two guesses
// was right" must not be read as a statement about teams.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { canBeFalse, checkObservation } from "../frontend/scripts/deduction/checkers.js";
import { collectEffects } from "../frontend/scripts/deduction/effects.js";
import { buildSeatInfo } from "../frontend/scripts/deduction/explain.js";
import { extractObservations } from "../frontend/scripts/deduction/observations.js";
import { drunkView, makeWorld } from "../frontend/scripts/deduction/worlds.js";

const ROLE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../backend/data/library/roles");
function loadRole(id) {
  const file = fs.readdirSync(ROLE_DIR).find((name) => name.startsWith(`${id}-`));
  return yaml.load(fs.readFileSync(path.join(ROLE_DIR, file), "utf8"));
}

const role = (id, type) => ({ id, name: id, type });
const grandmother = role("grandmother", "townsfolk");
const sailor = role("sailor", "townsfolk");
const goon = role("goon", "outsider");
const assassin = role("assassin", "minion");
const mastermind = role("mastermind", "minion");
const zombuul = role("zombuul", "demon");
const po = role("po", "demon");

// 7 players: 6 is the demon, 7 the minion; 2 claims 祖母 and 3 水手.
const world = makeWorld(6, [7], [6, 7]);
const claims = { 2: grandmother, 3: sailor, 6: grandmother };
const players = Array.from({ length: 7 }, (_, index) => ({ seat: index + 1, status: "alive" }));
function context(pool = [assassin, mastermind, zombuul, po]) {
  return {
    game: { playerCount: 7 },
    players,
    seatInfo: buildSeatInfo(players, (player) => claims[player.seat] || null),
    effects: collectEffects(pool),
  };
}
const verdict = (observation, view = world, ctx = context()) => [
  checkObservation(observation, view, ctx),
  canBeFalse(observation, view, ctx),
];

const guess = (targetSeat, target, value) => ({ kind: "role_guess", targetSeat, role: target, value });

test("a wrong guess says nothing about the team, unless the seat is known to hold the character", () => {
  // 3 is good and claims 水手, 5 claims nothing, 6 and 7 are evil: none of them has to be the 祖母.
  [3, 5, 6, 7].forEach((seat) => assert.equal(verdict(guess(seat, grandmother, false))[0], true, `${seat}`));
  // 2 is good and claims 祖母: then the guess was right.
  assert.deepEqual(verdict(guess(2, grandmother, false)), [false, true]);
  // The demon may be another demon, the minion another minion.
  assert.equal(verdict(guess(6, zombuul, false))[0], true);
  assert.equal(verdict(guess(7, assassin, false))[0], true);
});

test("a right guess still needs the right team", () => {
  assert.deepEqual(verdict(guess(2, grandmother, true)), [true, false]);
  assert.deepEqual(verdict(guess(3, grandmother, true)), [true, true]);
  assert.deepEqual(verdict(guess(6, grandmother, true)), [false, true], "the demon is no 祖母, whatever it claims");
  assert.deepEqual(verdict(guess(6, zombuul, true)), [true, true]);
  assert.deepEqual(verdict(guess(7, zombuul, true)), [false, true]);
});

test("with a single demon (minion) in the script the demon's (minion's) character is known", () => {
  const single = context([assassin, zombuul]);
  assert.deepEqual(verdict(guess(6, zombuul, false), world, single), [false, true]);
  assert.deepEqual(verdict(guess(7, assassin, false), world, single), [false, true]);
  assert.deepEqual(verdict(guess(3, zombuul, false), world, single), [true, false]);
});

test("a guess count is a range: known hits up to every guess that could be a hit", () => {
  const count = (value, guesses) => verdict({ kind: "role_guess_count", guesses, value });
  const guesses = [
    { seat: 2, role: grandmother }, // known: good and claims it
    { seat: 3, role: grandmother }, // open: good, claims something else
    { seat: 6, role: sailor }, // impossible: the demon
  ];
  assert.deepEqual([0, 1, 2, 3].map((value) => count(value, guesses)[0]), [false, true, true, false]);
  // Only a fully settled count cannot be false.
  assert.deepEqual(count(1, [guesses[0], guesses[2]]), [true, false]);
  assert.deepEqual(count(1, guesses), [true, true]);
});

test("an exclusion fails only for a seat known to be what it excludes", () => {
  const byRole = (targets, excluded) => verdict({ kind: "not_role_type_group", targets, role: excluded });
  assert.equal(byRole([3, 5], grandmother)[0], true);
  assert.equal(byRole([2, 5], grandmother)[0], false);
  assert.equal(byRole([3, 6], zombuul)[0], true);

  const byType = (targets, roleType) => verdict({ kind: "not_role_type_group", targets, roleType });
  assert.deepEqual(byType([3, 5], "demon"), [true, false]);
  assert.deepEqual(byType([5, 6], "demon"), [false, true]);
  assert.deepEqual(byType([5, 7], "minion"), [false, true]);
  assert.deepEqual(byType([3, 6], "townsfolk"), [false, true], "3 is good and claims a townsfolk");
  assert.deepEqual(byType([5, 6], "townsfolk"), [true, true], "5 is good but may be an outsider");
  assert.deepEqual(byType([6, 7], "townsfolk"), [true, false]);
});

test("the drunk does not hold the townsfolk character they claim", () => {
  const drunk = drunkView(world, 2);
  assert.deepEqual(verdict(guess(2, grandmother, false), drunk), [true, false]);
  assert.deepEqual(verdict(guess(2, goon, true), drunk), [true, true]);
  assert.equal(world.drunkSeat, undefined, "the world itself is untouched");
});

test("a shown pair or character can be denied unless a seat is known to hold it", () => {
  assert.deepEqual(verdict({ kind: "role_in_group", targets: [2, 3], role: grandmother }), [true, false]);
  assert.deepEqual(verdict({ kind: "role_in_group", targets: [3, 5], role: grandmother }), [true, true]);
  assert.deepEqual(verdict({ kind: "either_role", targetSeat: 2, goodRole: grandmother, evilRole: po }), [true, false]);
  assert.deepEqual(verdict({ kind: "either_role", targetSeat: 6, goodRole: grandmother, evilRole: po }), [true, true]);
  assert.deepEqual(verdict({ kind: "good_player", targetSeat: 3, role: sailor }), [true, false]);
  assert.deepEqual(verdict({ kind: "good_player", targetSeat: 3, role: grandmother }), [true, true]);
  assert.deepEqual(verdict({ kind: "good_player", targetSeat: 6, role: grandmother }), [false, true]);
});

test("修行者: with evil players at the same distance the storyteller picks, so either answer may be false", () => {
  const direction = (sourceSeat, value) => verdict({ kind: "nearest_evil_direction", sourceSeat, value });
  // 3 is three steps from both 6 and 7.
  assert.deepEqual(direction(3, "clockwise"), [true, true]);
  assert.deepEqual(direction(3, "counterclockwise"), [true, true]);
  // 2 is nearest to 7, counterclockwise.
  assert.deepEqual(direction(2, "counterclockwise"), [true, false]);
  assert.deepEqual(direction(2, "clockwise"), [false, true]);
});

test("提夫林: a number about an evil target is wrong by the ability itself", () => {
  const count = (targetSeat, value) =>
    verdict({ kind: "clockwise_evil_count", targets: [2, 3, 4, 5, 6], targetSeat, value, wrongIfTargetEvil: true });
  // 6 is evil and in between. Evil target: only a wrong number fits, with or without a Vortox.
  assert.deepEqual(count(7, 2), [true, true]);
  assert.deepEqual(count(7, 1), [false, false]);
  // Good target: the number is ordinary information.
  assert.deepEqual(count(5, 1), [true, false]);
  assert.deepEqual(count(5, 2), [false, true]);
});

test("records of what an ability did are marked in the role data", () => {
  const marks = (id) => loadRole(id).abilityData.deduction.templates.map((template) => template.information);
  // 猎手, 赌徒, 魔像, 道士: whether someone died. 占卜师 and 杂耍艺人 are told an answer.
  ["r022", "r028", "r069", "r109"].forEach((id) => assert.deepEqual(marks(id), [false], id));
  ["r006", "r062"].forEach((id) => assert.deepEqual(marks(id), [undefined], id));
});

test("牧师 records exclude a character type and take part in the analysis", () => {
  const priest = loadRole("r198");
  const observe = (type) => {
    const seats = players.map((player) => ({ ...player, id: `p${player.seat}` }));
    Object.assign(seats[0], {
      claim: priest.name,
      roleInfo: {
        version: 3,
        roleId: priest.id,
        records: [{
          phaseType: "night",
          phaseNumber: 1,
          targetEntries: [{ seat1: "5", seat2: "6" }],
          resultEntries: [{ character_type: type }],
        }],
      },
    });
    return extractObservations({ players: seats, playerCount: 7 }, { roles: [priest] });
  };
  const { observations, unsupported } = observe("demon");
  assert.deepEqual(unsupported, []);
  assert.equal(observations[0].roleType, "demon");
  assert.match(observations[0].label, /5号、6号都不是恶魔/);
  assert.equal(checkObservation(observations[0], world, context()), false);
  assert.equal(checkObservation(observe("townsfolk").observations[0], world, context()), true);
  // An unknown type is not information.
  assert.equal(observe("spaceship").observations.length, 0);
});
