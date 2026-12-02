// Exiles (a nomination of a traveller) in the shared day rules and the deduction: never an execution,
// a threshold of half of all players, and the death they cause is not an execution death.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { extractObservations } from "../frontend/scripts/deduction/observations.js";
import { aliveAt } from "../frontend/scripts/deduction/timeline.js";
import { normalizeDeath } from "../frontend/scripts/deduction/deaths.js";
import { analyzeWorlds } from "../frontend/scripts/deduction/scorer.js";
import {
  getDayExecutionDeathSeat,
  getDayExecutionSeat,
  getDayExiles,
  getDayNominatorSeats,
  getDayVotingSeats,
  getExileThreshold,
  hasDayActionHistory,
  isExileNomination,
  resolveDayExecution,
  findDayRecord,
  countAliveForDay,
  countPlayersOnDay,
  getDayExecutionThreshold,
  normalizeGameRecords,
} from "../frontend/scripts/deduction/day-records.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roles = fs
  .readdirSync(ROLE_DIR)
  .filter((name) => /^r0(0[1-9]|1\d|2[0-2])-/.test(name))
  .map((name) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, name), "utf8")));
const catalog = { roles, scripts: [] };

const nomination = (id, nominatorSeat, nomineeSeat, voterSeats) => ({
  id,
  nominatorSeat: String(nominatorSeat),
  nomineeSeat: String(nomineeSeat),
  voterSeats: voterSeats.map(String),
});

// 7 residents and travellers at 8 and 9: 9 players, an exile needs 5.
function makeGame({ dayRecords = [], overrides = {} } = {}) {
  return {
    playerCount: 7,
    players: Array.from({ length: 9 }, (_, index) => ({
      id: `p${index + 1}`,
      seat: index + 1,
      status: "alive",
      death: null,
      ...(index >= 7 ? { isTraveller: true, seatType: "traveller" } : {}),
      ...(overrides[index + 1] || {}),
    })),
    timeline: [],
    dayRecords,
  };
}

test("a nomination of a traveller is an exile; of anyone else it is not", () => {
  const game = makeGame();
  assert.equal(isExileNomination(game, nomination("a", 1, 8, [])), true);
  assert.equal(isExileNomination(game, nomination("b", 8, 1, [])), false, "a traveller nominating is no exile");
  assert.equal(isExileNomination(game, nomination("c", 1, "", [])), false);
  // Only the seatType marks a traveller (older saves).
  const legacy = makeGame({ overrides: { 8: { isTraveller: false, seatType: "traveller" } } });
  assert.equal(isExileNomination(legacy, nomination("a", 1, 8, [])), true);
});

test("the exile threshold is half of every player, dead and travellers included, whatever the alive count", () => {
  const dead = { status: "night-dead", death: { phaseType: "night", phaseNumber: 1, cause: "night" } };
  const game = makeGame({
    overrides: { 2: dead, 3: dead, 4: dead },
    dayRecords: [{ dayNumber: 2, aliveCount: 3, nominations: [nomination("a", 1, 8, [2, 3, 4, 5])] }],
  });
  assert.equal(getExileThreshold(game), 5, "9 players, 3 of them dead");
  assert.deepEqual(getDayExiles(game, 2), [{ nominationId: "a", seat: "8", votes: 4, threshold: 5, exiled: false }]);
  game.dayRecords[0].nominations[0].voterSeats.push("6");
  assert.deepEqual(getDayExiles(game, 2).map((exile) => exile.exiled), [true]);
  // Ten players: still 5.
  game.players.push({ id: "p10", seat: 10, status: "alive", isTraveller: true });
  assert.equal(getExileThreshold(game), 5);
  game.players.push({ id: "p11", seat: 11, status: "alive", isTraveller: true });
  assert.equal(getExileThreshold(game), 6);
});

test("an exile never takes part in the day's execution, however many support it", () => {
  // 9 alive: execution threshold 5. The exile of 8 has every vote; 3 has 5.
  const everyone = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const game = makeGame({
    dayRecords: [{ dayNumber: 1, nominations: [nomination("a", 1, 8, everyone), nomination("b", 2, 3, [1, 2, 4, 5, 6]), nomination("c", 4, 9, [1, 2, 4, 5, 6])] }],
  });
  const result = resolveDayExecution(game, findDayRecord(game, 1));
  assert.equal(result.seat, "3");
  assert.equal(result.votes, 5);
  assert.equal(result.tied, false, "the exile of 9 at the same count is no tie");
  assert.equal(getDayExecutionSeat(game, 1), 3);
  assert.deepEqual(getDayExiles(game, 1).map((exile) => [exile.seat, exile.exiled]), [["8", true], ["9", true]]);

  // With only exiles nobody is on the block.
  const onlyExile = makeGame({ dayRecords: [{ dayNumber: 1, nominations: [nomination("a", 1, 8, everyone)] }] });
  assert.equal(getDayExecutionSeat(onlyExile, 1), 0);
});

test("supporting or calling an exile is no vote and no nomination for the day's abilities", () => {
  const game = makeGame({
    dayRecords: [{ dayNumber: 1, nominations: [nomination("a", 1, 8, [1, 2, 3]), nomination("b", 4, 5, [4, 6])] }],
  });
  assert.deepEqual(getDayVotingSeats(game, 1), [4, 6]);
  assert.deepEqual(getDayNominatorSeats(game, 1), [4]);

  // A day with only an exile was still noted: nobody voted, nobody nominated.
  const onlyExile = makeGame({ dayRecords: [{ dayNumber: 1, nominations: [nomination("a", 1, 8, [1, 2, 3])] }] });
  assert.deepEqual(getDayVotingSeats(onlyExile, 1), []);
  assert.deepEqual(getDayNominatorSeats(onlyExile, 1), []);
  assert.equal(hasDayActionHistory(onlyExile, 1, "vote"), true);
  assert.equal(hasDayActionHistory(onlyExile, 1, "nomination"), true);
});

test("an exile death is its own cause, not an execution", () => {
  assert.deepEqual(normalizeDeath({ phaseType: "day", phaseNumber: 2, cause: "exile" }, "night-dead"), {
    phaseType: "day",
    phaseNumber: 2,
    cause: "exile",
  });
  const exiled = { status: "night-dead", death: { phaseType: "day", phaseNumber: 2, cause: "exile" } };
  // Like an execution, alive for that day's votes; dead from the next night.
  assert.equal(aliveAt(exiled, { type: "day", number: 2 }), true);
  assert.equal(aliveAt(exiled, { type: "night", number: 3 }), false);
});

test("the undertaker learns nothing from an exile, and still learns the day's execution", () => {
  const undertaker = (results) => ({
    claim: "送葬者",
    roleInfo: { version: 3, roleId: "r007", records: results.map(([phaseNumber, role]) => ({ phaseType: "night", phaseNumber, targetEntries: [], resultEntries: [{ role }] })) },
  });
  const exiled = { status: "night-dead", death: { phaseType: "day", phaseNumber: 1, cause: "exile" } };
  const executed = { status: "executed", death: { phaseType: "day", phaseNumber: 2, cause: "execution" } };
  const game = makeGame({
    overrides: { 1: undertaker([[2, "小恶魔"], [3, "小恶魔"]]), 8: exiled, 3: executed },
    dayRecords: [
      // Day 1: only the exile of 8, with every vote.
      { dayNumber: 1, nominations: [nomination("a", 2, 8, [1, 2, 3, 4, 5, 6, 7, 8, 9])] },
      // Day 2: the exile of 9 fails, 3 is executed.
      { dayNumber: 2, nominations: [nomination("b", 2, 9, [1]), nomination("c", 4, 3, [1, 2, 4, 5, 6])] },
    ],
  });
  assert.equal(getDayExecutionDeathSeat(game, 1), 0);
  assert.equal(getDayExecutionDeathSeat(game, 2), 3);
  const observations = extractObservations(game, catalog).observations.filter((item) => item.kind === "role_at_day_execution");
  assert.deepEqual(observations.map((item) => [item.dayNumber, item.targetSeat]), [[2, 3]]);
  // The whole analysis runs on a game with an exile death.
  const analysis = analyzeWorlds(game, catalog);
  assert.ok(analysis.worldsChecked > 0);
  assert.ok(analysis.observations.some((item) => item.kind === "role_at_day_execution" && item.dayNumber === 2));
  assert.ok(!analysis.observations.some((item) => item.kind === "role_at_day_execution" && item.dayNumber === 1));
});

test("a traveller counts from the day they joined: earlier days keep their alive count and thresholds", () => {
  // 7 residents; travellers 8 and 9 joined on day 3. Day 1: 4 of 7 votes execute 2.
  const joined = { joinedDay: 3 };
  const game = makeGame({
    overrides: { 8: joined, 9: joined },
    dayRecords: [
      { dayNumber: 1, nominations: [nomination("a", 1, 2, [1, 3, 4, 5])] },
      { dayNumber: 3, nominations: [nomination("b", 1, 8, [1, 3, 4, 5])] },
    ],
  });
  assert.equal(countAliveForDay(game, 1), 7);
  assert.equal(getDayExecutionThreshold(game, 1), 4);
  assert.equal(getDayExecutionSeat(game, 1), 2);
  assert.equal(countPlayersOnDay(game, 1), 7);
  assert.equal(getExileThreshold(game, 1), 4);
  // Day 3: all 9 are there; the exile of 8 needs 5.
  assert.equal(countAliveForDay(game, 3), 9);
  assert.equal(countPlayersOnDay(game, 3), 9);
  assert.deepEqual(getDayExiles(game, 3), [{ nominationId: "b", seat: "8", votes: 4, threshold: 5, exiled: false }]);
  // Without a day: everyone, as now.
  assert.equal(getExileThreshold(game), 5);

  // Saved without joinedDay (older data), or a bad value: there from the start. Residents ignore it.
  const old = makeGame({ overrides: { 8: { joinedDay: undefined }, 9: { joinedDay: "x" }, 1: { joinedDay: 5 } } });
  assert.equal(countAliveForDay(old, 1), 9);
  assert.equal(getExileThreshold(old, 1), 5);
});

test("analyzeWorlds hands back the players as they were sent, not the normalized copies", () => {
  const game = makeGame({ dayRecords: [{ dayNumber: 1, nominations: [nomination("a", 1, 2, [1, 3, 4, 5])] }] });
  game.players.forEach((player) => delete player.death);
  game.players[1] = { ...game.players[1], status: "executed" };
  const before = JSON.parse(JSON.stringify(game.players));
  const analysis = analyzeWorlds(game, catalog);
  assert.ok(analysis.players.length > 0);
  analysis.players.forEach((player) => {
    assert.ok(game.players.includes(player), `seat ${player.seat} is the caller's object`);
    assert.ok(!("death" in player), `seat ${player.seat} gained no death field`);
  });
  assert.deepEqual(game.players, before, "the caller's players are untouched");
});

test("findDayRecord reads a normalized game's records as they are, and normalizes any other game's", () => {
  const raw = makeGame({ dayRecords: [{ dayNumber: 2, nominations: [nomination("a", 1, 2, [1, 3])] }] });
  const normalized = normalizeGameRecords(raw);
  const first = findDayRecord(normalized, 2);
  assert.equal(first, normalized.dayRecords[0], "no fresh copy for the normalized game");
  assert.equal(findDayRecord(normalized, 2), first);
  assert.deepEqual(findDayRecord(raw, 2), first, "the raw game reads the same");
  assert.notEqual(findDayRecord(raw, 2), findDayRecord(raw, 2), "a raw game is normalized on each call");
  // A seat count that changed since (a player added to the copy) is normalized again.
  normalized.players = [...normalized.players, { id: "p10", seat: 10, status: "alive", isTraveller: true }];
  assert.notEqual(findDayRecord(normalized, 2), first);
  assert.equal(findDayRecord({ players: [] }, 1), null);
});
