import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import {
  aliveAt,
  aliveAtOrNow,
  aliveEntering,
  deadSeatsAt,
  isAliveDuringDay,
  phaseIndex,
  phaseOfRow,
} from "../frontend/scripts/deduction/timeline.js";
import { extractObservations } from "../frontend/scripts/deduction/observations.js";
import { checkObservation } from "../frontend/scripts/deduction/checkers.js";
import { countAliveForDay } from "../frontend/scripts/deduction/day-records.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roles = fs
  .readdirSync(ROLE_DIR)
  .filter((name) => /^r0(0[1-9]|1\d|2[0-2])-/.test(name))
  .map((name) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, name), "utf8")));
const catalog = { roles, scripts: [] };

const night = (number) => ({ type: "night", number });
const day = (number) => ({ type: "day", number });
const alive = { status: "alive" };
const diedAt = (phaseType, phaseNumber, cause) => ({
  status: cause === "execution" ? "executed" : "night-dead",
  death: { phaseType, phaseNumber, ...(cause ? { cause } : {}) },
});

test("phaseIndex orders night N before day N before night N + 1", () => {
  const order = [night(1), day(1), night(2), day(2), night(3)].map((phase) => phaseIndex(phase.type, phase.number));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.equal(new Set(order).size, order.length);
  assert.equal(phaseIndex("", 1), -1);
  assert.equal(phaseIndex("dusk", 2), -1);
  assert.deepEqual(phaseOfRow({ phaseType: "night", phaseNumber: 2 }), night(2));
  assert.equal(phaseOfRow({ phaseType: "", phaseNumber: 0 }), null);
});

test("aliveAt: living players are alive in every phase", () => {
  assert.equal(aliveAt(alive, night(1)), true);
  assert.equal(aliveAt(alive, day(5)), true);
});

test("aliveAt: a night-N death counts from night N's information onward", () => {
  const killed = diedAt("night", 2, "night");
  assert.equal(aliveAt(killed, night(1)), true);
  assert.equal(aliveAt(killed, day(1)), true);
  assert.equal(aliveAt(killed, night(2)), false, "night info resolves after the demon's kill");
  assert.equal(aliveAt(killed, day(2)), false);
  assert.equal(aliveAt(killed, night(3)), false);
});

test("aliveAt: a night-1 death is already dead for night-1 information", () => {
  const firstNight = diedAt("night", 1, "night");
  assert.equal(aliveAt(firstNight, night(1)), false);
  assert.equal(aliveAt(firstNight, day(1)), false);
});

test("aliveAt: an executed player is alive for the rest of that day and dead from the next night", () => {
  const executed = diedAt("day", 1, "execution");
  assert.equal(aliveAt(executed, night(1)), true);
  assert.equal(aliveAt(executed, day(1)), true);
  assert.equal(aliveAt(executed, night(2)), false);
  // The cause defaults from the status.
  assert.equal(aliveAt({ status: "executed", death: { phaseType: "day", phaseNumber: 1 } }, day(1)), true);
});

test("aliveAt: a non-execution death during day N already counts on day N", () => {
  const shot = diedAt("day", 2, "ability");
  assert.equal(aliveAt(shot, night(2)), true);
  assert.equal(aliveAt(shot, day(2)), false);
  assert.equal(aliveAt(shot, night(3)), false);
});

test("aliveAt: an unrecorded death phase or a missing phase gives null", () => {
  assert.equal(aliveAt({ status: "night-dead" }, night(1)), null);
  assert.equal(aliveAt({ status: "executed", death: { phaseType: "", phaseNumber: "" } }, day(1)), null);
  assert.equal(aliveAt(diedAt("night", 2, "night"), null), null);

  assert.deepEqual(aliveAtOrNow({ status: "night-dead" }, night(1)), { alive: false, usesCurrentState: true });
  assert.deepEqual(aliveAtOrNow(alive, null), { alive: true, usesCurrentState: true });
  assert.deepEqual(aliveAtOrNow(diedAt("night", 3, "night"), night(1)), { alive: true, usesCurrentState: false });
});

test("a status of 「?」 is neither alive nor dead, except to the vote threshold", () => {
  const unclear = { seat: 2, status: "unclear" };
  assert.equal(aliveAt(unclear, night(1)), null);
  assert.equal(aliveEntering(unclear, night(1)), null);
  // With a phase nothing was read from the current state; without one everybody's is.
  assert.deepEqual(aliveAtOrNow(unclear, night(1)), { alive: null, usesCurrentState: false });
  assert.deepEqual(aliveAtOrNow(unclear, null), { alive: null, usesCurrentState: true });
  assert.deepEqual(deadSeatsAt([{ seat: 1, ...alive }, unclear], day(1)), { seats: [], maybeSeats: [2], usesCurrentState: false });

  assert.equal(isAliveDuringDay(unclear, 1), false);
  assert.equal(isAliveDuringDay(null, 1), false);
  assert.equal(countAliveForDay({ playerCount: 5, players: [{ seat: 1, ...alive }, unclear] }, 1), 1);
});

test("day-records keeps its vote-threshold rule on top of aliveAt", () => {
  const game = {
    playerCount: 5,
    players: [
      { seat: 1, ...alive },
      { seat: 2, ...diedAt("night", 2, "night") },
      { seat: 3, ...diedAt("day", 1, "execution") },
      { seat: 4, ...diedAt("day", 2, "ability") },
      { seat: 5, ...alive },
    ],
  };
  assert.equal(countAliveForDay(game, 1), 5);
  assert.equal(countAliveForDay(game, 2), 2);
});

function empathGame(roleInfo, deadPlayer) {
  // Seat 1 is the empath: neighbours 7 and 2, or 7 and 3 once 2 is dead.
  return {
    playerCount: 7,
    players: Array.from({ length: 7 }, (_, index) => ({
      id: `p${index + 1}`,
      seat: index + 1,
      status: "alive",
      claim: "",
      ...(index === 0 ? { claim: "共情者", roleInfo } : {}),
      ...(index === 1 ? deadPlayer : {}),
    })),
    timeline: [],
    dayRecords: [],
  };
}

test("empath neighbours are taken at the night the information was learnt", () => {
  const phased = { version: 3, records: [
    { phaseType: "night", phaseNumber: 1, targetEntries: [], resultEntries: [{ count: "1" }] },
    { phaseType: "night", phaseNumber: 2, targetEntries: [], resultEntries: [{ count: "0" }] },
  ] };
  const [first, second] = extractObservations(empathGame(phased, diedAt("night", 2, "night")), catalog).observations;
  assert.deepEqual(first.targets, [7, 2], "2 was alive on night 1");
  assert.deepEqual(first.phase, night(1));
  assert.equal(first.usesCurrentState, false);
  assert.deepEqual(second.targets, [7, 3], "2 died on night 2, before the empath woke");
  assert.equal(second.usesCurrentState, false);

  // Death phase not recorded: fall back to the current state and say so.
  const [unknown] = extractObservations(empathGame(phased, { status: "night-dead" }), catalog).observations;
  assert.deepEqual(unknown.targets, [7, 3]);
  assert.equal(unknown.usesCurrentState, true);

  // An unknown death far from the source does not touch the neighbours, so nothing is flagged.
  const far = empathGame(phased, diedAt("night", 2, "night"));
  far.players[4] = { ...far.players[4], status: "night-dead" };
  const [farFirst] = extractObservations(far, catalog).observations;
  assert.deepEqual(farFirst.targets, [7, 2]);
  assert.equal(farFirst.usesCurrentState, false);
});

test("v2 records without phases keep the current-state behaviour", () => {
  const v2 = { version: 2, roleId: "r005", targetEntries: [], resultEntries: [{ count: "1" }] };
  const [observation] = extractObservations(empathGame(v2, diedAt("night", 2, "night")), catalog).observations;
  assert.equal(observation.phase, null);
  assert.deepEqual(observation.targets, [7, 3], "dead now, so skipped, exactly as before phases existed");
  assert.equal(observation.usesCurrentState, true);
});

test("evil_dead_count counts the dead as of the information's phase", () => {
  const players = [
    { seat: 1, ...alive },
    { seat: 2, ...diedAt("night", 2, "night") },
    { seat: 3, ...diedAt("day", 2, "execution") },
    { seat: 4, ...alive },
    { seat: 5, status: "night-dead" },
  ];
  const world = { demonSeat: 4, minionSeats: [2, 3], evilSeats: [2, 3, 4], evilSeatSet: new Set([2, 3, 4]), minionSeatSet: new Set([2, 3]) };
  const context = { game: { playerCount: 5 }, players };
  const check = (phase, value) => checkObservation({ kind: "evil_dead_count", phase, value }, world, context);

  assert.deepEqual(deadSeatsAt(players, night(2)), { seats: [2, 5], maybeSeats: [], usesCurrentState: true });
  assert.equal(check(night(1), 0), true);
  assert.equal(check(night(2), 1), true, "2 died that night; 3 is still alive");
  assert.equal(check(night(3), 2), true);
  assert.equal(check(null, 2), true, "no phase: everyone dead now counts");
});
