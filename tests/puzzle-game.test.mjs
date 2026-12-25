// 每日推理的题写成对局记录（scripts/lib/puzzle-game.mjs）：世界线推理读回来的要和题目一条不差，
// 不然拿它考推理，考的是转换。
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { normalizeGameRecords } from "../frontend/scripts/deduction/day-records.js";
import { extractObservations } from "../frontend/scripts/deduction/observations.js";
import { validateDeductionGame } from "../frontend/scripts/deduction/validation.js";
import { PUZZLES } from "../frontend/scripts/puzzle/puzzle-bank.js";
import { readPuzzle } from "../frontend/scripts/puzzle/puzzle-format.js";
import { ROLES } from "../frontend/scripts/puzzle/puzzle-roles.js";
import { readTimeline } from "../frontend/scripts/puzzle/puzzle-solver.js";
import { puzzleToGame } from "../scripts/lib/puzzle-game.mjs";

const { ROLES_DIR, readYamlCollection } = createRequire(import.meta.url)("../scripts/lib/library-io.js");
const roleIds = new Set(Object.values(ROLES).map(({ id }) => id));
const catalog = { roles: readYamlCollection(ROLES_DIR).map(({ data }) => data).filter(({ id }) => roleIds.has(id)), scripts: [] };

// 题目里的一条信息和推理读到的一条，写成同一种样子。推理不当证据的（守护、没有外来者）是 null。
const told = {
  pair: ({ seats, role }) => `${seats} 有 ${ROLES[role].id}`,
  count: ({ value }) => `数目 ${value}`,
  demon: ({ seats, yes }) => `${seats} 恶魔 ${yes}`,
  role: ({ seat, role }) => `${seat} 有 ${ROLES[role].id}`,
  none: () => null,
  guard: () => null,
};
const read = ({ kind, targets, targetSeat, role, value }) => {
  if (kind === "demon_in_group") return `${targets} 恶魔 ${value}`;
  return role ? `${targets?.length ? targets : targetSeat} 有 ${role.id}` : `数目 ${value}`;
};

test("every puzzle becomes a valid game whose information reads back unchanged", () => {
  PUZZLES.forEach((line, index) => {
    const puzzle = readPuzzle(line);
    const game = puzzleToGame(puzzle);
    const label = `第 ${index + 1} 题`;
    assert.deepEqual(validateDeductionGame(game), [], label);

    const expected = puzzle.claims.flatMap(({ info }, seat) =>
      info.map((each) => [each, told[each.type](each)]).filter(([, text]) => text).map(([{ night }, text]) => `${seat + 1} 号 night${night} ${text}`),
    );
    puzzle.events
      .filter(({ type }) => type === "slayer")
      .forEach(({ day, by, seat }) => expected.push(`${by} 号 day${day} ${seat} 恶魔 false`));
    const observed = extractObservations(normalizeGameRecords(game), catalog).observations.map(
      (observation) => `${observation.sourceSeat} 号 ${observation.phase.type}${observation.phase.number} ${read(observation)}`,
    );
    assert.deepEqual(observed.sort(), expected.sort(), label);
  });
});

test("deaths, executions, nominations and the minions in question are carried over", () => {
  PUZZLES.forEach((line, index) => {
    const puzzle = readPuzzle(line);
    const { executed, killed, alive } = readTimeline(puzzle);
    const game = puzzleToGame(puzzle);
    const label = `第 ${index + 1} 题`;
    game.players.forEach(({ seat, status, death }) => {
      assert.equal(status === "alive", alive.includes(seat), label);
      if (status === "executed") assert.equal(executed[death.phaseNumber], seat, label);
      if (status === "night-dead") assert.equal(killed[death.phaseNumber], seat, label);
    });
    game.dayRecords.forEach(({ dayNumber, executionOverride }) => {
      const nobody = dayNumber === puzzle.day ? "" : "none";
      assert.equal(executionOverride, executed[dayNumber] ? String(executed[dayNumber]) : nobody, label);
    });
    // 推理不把贞洁者当证据，上面那个测试看不到这些。
    puzzle.events
      .filter(({ type }) => type === "virgin")
      .forEach(({ day, by, seat, hit }) => {
        assert.deepEqual(game.dayRecords[day - 1].nominations, [{ nominatorSeat: String(by), nomineeSeat: String(seat), voterSeats: [] }], label);
        const row = game.players[seat - 1].roleInfo.records.at(-1);
        assert.deepEqual([row.phaseType, row.phaseNumber], ["day", day], label);
        assert.deepEqual([row.targetEntries, row.resultEntries], [[{ nominator: String(by) }], [{ triggered: hit ? "yes" : "no" }]], label);
      });
    const minions = Object.entries(ROLES).filter(([, { id, type }]) => type === "minion" && game.customRoleIds.includes(id));
    assert.deepEqual(minions.map(([role]) => role).sort(), [...puzzle.minions].sort(), label);
  });
});
