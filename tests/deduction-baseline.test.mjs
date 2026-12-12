// Benchmark games for the world-line deduction (frontend/scripts/deduction).
// Each fixture in tests/fixtures/deduction/baseline-games.js is a hand-built, rule-consistent
// game whose grimoire is known. These tests record where the true world ranks.
// Games the current engine gets wrong are `todo` tests: they show the expected rank and the
// current one, and should become normal tests once the deduction rewrite handles them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { analyzeAllWorlds, analyzeWorlds } from "../frontend/scripts/deduction/scorer.js";
import { getStandardSetup } from "../frontend/scripts/deduction/setup.js";
import { validateDeductionGame } from "../frontend/scripts/deduction/validation.js";
import games from "./fixtures/deduction/baseline-games.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Real role data for 暗流涌动 (r001-r022): deduction templates and form fields.
const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roles = fs
  .readdirSync(ROLE_DIR)
  .filter((name) => /^r0(0[1-9]|1\d|2[0-2])-/.test(name))
  .map((name) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, name), "utf8")));
const catalog = { roles, scripts: [] };

function worldKey(world) {
  return `${world.demonSeat}|${[...world.minionSeats].map(Number).sort((a, b) => a - b).join(",")}`;
}

// Rank of the truth world among the returned results (the top 20 by cost).
// rank = 1 + number of worlds strictly cheaper; ties = other worlds with the same cost.
function truthRank(analysis, truth) {
  const key = worldKey(truth);
  const result = analysis.results.find((item) => worldKey(item.world) === key);
  if (!result) {
    return { rank: null, ties: 0, cost: null, best: analysis.results[0]?.cost ?? null, result: null };
  }

  return {
    rank: 1 + analysis.results.filter((item) => item.cost < result.cost).length,
    ties: analysis.results.filter((item) => item.cost === result.cost).length - 1,
    cost: result.cost,
    best: analysis.results[0].cost,
    result,
  };
}

function describeRank(info) {
  if (info.rank === null) {
    return `未进前 20（最优代价 ${info.best}）`;
  }

  const tie = info.ties ? `，与 ${info.ties} 个世界并列` : "";
  return `第 ${info.rank}${tie}（代价 ${info.cost}，最优 ${info.best}）`;
}

function meetsRank(info, { maxRank, unique }) {
  return info.rank !== null && info.rank <= maxRank && (!unique || info.ties === 0);
}

function expectRank(info, expectation) {
  assert.ok(
    meetsRank(info, expectation),
    `真相世界应排在前 ${expectation.maxRank}${expectation.unique ? " 且唯一" : ""}，实际：${describeRank(info)}`,
  );
}

// A world treats a duplicate claim explicitly: a drunk hypothesis on one of the claimants, or
// infeasible with a duplicate_claim violation.
function duplicateTreated(item, seats) {
  const drunk = item.hypotheses.some((entry) => entry.type === "drunk" && seats.includes(entry.seat));
  const violation = !item.feasible && item.violations.some((entry) => entry.type === "duplicate_claim");
  return drunk || violation;
}

function analyze(fixture) {
  assert.deepEqual(validateDeductionGame(fixture.game), [], `${fixture.id} must be a valid deduction payload`);
  return analyzeWorlds(fixture.game, catalog);
}

test("every benchmark game is well-formed and fully parsed into observations", () => {
  games.forEach((fixture) => {
    const analysis = analyze(fixture);
    assert.equal(analysis.unsupported.length, 0, `${fixture.id}: every recorded row should be understood`);
    assert.ok(analysis.observations.length > 0, `${fixture.id}: has observations`);
    const evil = new Set([fixture.truth.demonSeat, ...fixture.truth.minionSeats]);
    assert.equal(evil.size, 1 + fixture.truth.minionSeats.length, `${fixture.id}: truth seats are distinct`);
  });
});

games.forEach((fixture) => {
  const options = fixture.todo ? { todo: fixture.todo } : {};

  test(`baseline ${fixture.id}: ${fixture.title}`, options, (t) => {
    const info = truthRank(analyze(fixture), fixture.truth);
    t.diagnostic(`真相世界 ${worldKey(fixture.truth)} 排名：${describeRank(info)}`);
    if (fixture.current) {
      t.diagnostic(`编写夹具时的排名：${fixture.current}`);
    }

    expectRank(info, fixture.expect);
  });

  if (fixture.floor) {
    test(`baseline ${fixture.id}: current engine keeps its floor`, () => {
      expectRank(truthRank(analyze(fixture), fixture.truth), fixture.floor);
    });
  }

  if (fixture.expect.chargeOncePerSource) {
    const seat = fixture.expect.chargeOncePerSource;
    test(
      `baseline ${fixture.id}: ${seat}号的多条错误信息只算一次假设`,
      (t) => {
        const analysis = analyze(fixture);
        const info = truthRank(analysis, fixture.truth);
        assert.ok(info.result, `真相世界应在结果中，实际：${describeRank(info)}`);
        const charges = info.result.falseObservations
          .filter((item) => item.observation.sourceSeat === seat)
          .map((item) => item.explanation.cost);
        t.diagnostic(`${seat}号失败信息 ${charges.length} 条，收费 ${charges.join(" + ")}`);
        assert.equal(charges.reduce((sum, cost) => sum + cost, 0), Math.max(0, ...charges));
      },
    );
  }

  if (fixture.expect.duplicateClaimPenalty) {
    const { role, seats } = fixture.duplicateClaim;
    // Every world where all claimants are good must treat the duplicate explicitly: one claimant is
    // the drunk (a drunk hypothesis on a claimant seat), or the world is infeasible with a
    // duplicate_claim violation (design doc 3.4). Checked over all worlds, not only the top 20:
    // infeasible worlds sort after every feasible one.
    test(`baseline ${fixture.id}: 两名${role}声明者都为好人的世界应计重复声明假设`, (t) => {
      assert.deepEqual(validateDeductionGame(fixture.game), []);
      const all = analyzeAllWorlds(fixture.game, catalog);
      const bothGood = all.filter((item) => seats.every((seat) => !item.world.evilSeats.includes(seat)));
      assert.ok(bothGood.length > 0, "应有声明者都是好人的世界");
      const untreated = bothGood.filter((item) => !duplicateTreated(item, seats));
      // Without an outsider slot nobody can be the drunk: then every such world must be infeasible.
      if (!getStandardSetup(fixture.game.playerCount).outsider) {
        assert.ok(bothGood.every((item) => !item.feasible), "没有外来者名额时，这类世界都应不可行");
      }
      const infeasible = bothGood.filter((item) => !item.feasible).length;
      t.diagnostic(`${bothGood.length} 个此类世界：${infeasible} 个不可行，${untreated.length} 个没有处理重复声明`);
      assert.equal(untreated.length, 0);
    });
  }

});

// The other branch of the duplicate-claim rule: with an outsider slot (8 players) one claimant can
// be the drunk, so a world where both 占卜师 claimants are good stays feasible with a drunk hypothesis.
test("baseline duplicate-claim with an outsider slot: one claimant may be the drunk", () => {
  const fixture = games.find((item) => item.id === "duplicate-claim");
  const { seats } = fixture.duplicateClaim;
  const game = {
    ...fixture.game,
    playerCount: 8,
    players: [
      ...fixture.game.players,
      { id: "p8", seat: 8, claim: "士兵", status: "alive", alignment: "unknown", condition: "unknown" },
    ],
  };
  assert.deepEqual(validateDeductionGame(game), []);
  const bothGood = analyzeAllWorlds(game, catalog).filter((item) =>
    seats.every((seat) => !item.world.evilSeats.includes(seat)),
  );
  assert.ok(bothGood.length > 0);
  assert.ok(bothGood.every((item) => duplicateTreated(item, seats)));
  const feasibleWithDrunk = bothGood.filter(
    (item) => item.feasible && item.hypotheses.some((entry) => entry.type === "drunk" && seats.includes(entry.seat)),
  );
  assert.ok(feasibleWithDrunk.length > 0, "有外来者名额时，应有可行世界把其中一名声明者当作酒鬼");
});

// When the analysis-wide solver budget runs out, the remaining worlds keep their greedy cost: never
// below the exact cost, flagged approximate, and still ranked (feasibility unchanged).
test("an exhausted analysis-wide node budget leaves greedy, approximate costs", () => {
  const fixture = games.find((item) => item.id === "poisoned-repeat");
  const key = (item) => `${worldKey(item.world)}|${item.world.succession?.toSeat ?? ""}`;
  const exact = new Map(analyzeAllWorlds(fixture.game, catalog).map((item) => [key(item), item]));
  const capped = analyzeAllWorlds(fixture.game, catalog, { totalNodeLimit: 0 });

  assert.equal(capped.length, exact.size);
  let raised = 0;
  capped.forEach((item) => {
    const reference = exact.get(key(item));
    assert.ok(reference, key(item));
    assert.equal(item.feasible, reference.feasible);
    assert.ok(item.cost >= reference.cost, `${key(item)}: ${item.cost} < ${reference.cost}`);
    if (item.cost > reference.cost) {
      // A cost above the minimum is always flagged.
      assert.equal(item.approximate, true, key(item));
      raised += 1;
    }
  });
  assert.ok(raised > 0, "the greedy cost is above the exact one for some world");
  // The normal budget is enough for this game: the top world is searched exactly.
  assert.equal(analyzeWorlds(fixture.game, catalog).results[0].approximate, false);
});

test("暗流涌动：部分缺失的占卜记录和等权座位计数", () => {
  const game = structuredClone(games[0].game);
  game.players[4].roleInfo.records[1].resultEntries = [{}];
  const analysis = analyzeWorlds(game, catalog, { totalNodeLimit: 0 });
  assert.equal(analysis.unsupported.filter(item => item.status === "incomplete").length, 1);
  assert.equal(analysis.observations.filter(item => item.sourceSeat === 5).length, 2);
  assert.ok(analysis.approximateCount > 0);
  assert.equal(Object.values(analysis.coverage.counts).reduce((sum, seat) => sum + seat.demon, 0), analysis.feasibleCount);
});

test("方案隔离、冲突、软约束及临时屏蔽", () => {
  const game = {...games[0].game, scriptMode:"script", scriptId:"s001"};
  const before = structuredClone(game);
  const run = (...rules) => analyzeWorlds(game,catalog,{rules});
  const base = run();
  const evil = {kind:"evil", seats:[3]};
  const good = {...evil, forbid:true};
  assert.equal(run(evil,good).feasibleCount,0);
  assert.deepEqual(run({...evil,enabled:false}),base);
  assert.equal(run({...evil,soft:true}).feasibleCount,base.feasibleCount);
  assert.equal(run({kind:"ignore", seats:[], value:base.observations[0].id}).observations.length,base.observations.length-1);
  assert.equal(run({kind:"same",seats:[3,4]},evil,{kind:"count",seats:[3,4],value:1}).feasibleCount,0);
  assert.deepEqual(game,before);
});

test("强制醉毒、爪牙绑定及禁止条件共同求解", () => {
  const game = {...games[0].game,scriptMode:"script",scriptId:"s001"};
  const run = (...rules) => analyzeWorlds(game,catalog,{rules});
  const role = {kind:"role",seats:[6],value:"r017"};
  const poison = {kind:"poison",seats:[3],value:1};
  const result = run(role,poison);
  assert.ok(result.feasibleCount);
  assert.ok(result.results.filter(r => r.feasible).every(r => r.world.minionSeats.includes(6)));
  assert.equal(run(role,poison,{...poison,forbid:true}).feasibleCount,0);
  assert.equal(run(role,poison,{...poison,seats:[1]}).feasibleCount,0);
  assert.equal(run(role,{kind:"drunk",seats:[3]}).feasibleCount,0);
  assert.equal(run({...role,value:"r018"},poison).feasibleCount,0);
});

import { distributionChange } from "../frontend/scripts/deduction/sensitivity.js";

test("增量移除与完整重算一致，含共享中毒、登记和恶魔继任", () => {
  for (const id of ["clean-7","poisoned-repeat","imp-starpass","spy-recluse-registration"]) {
    const game = {...games.find(item => item.id === id).game,scriptMode:"script",scriptId:"s001"};
    const keys = results => results.map(r => worldKey(r.world)).sort();
    const sets = new Map();
    const result = analyzeWorlds(game,catalog,{sensitivity:true,
      inspectRemoval:(removed,feasible) => sets.set(removed.id,keys(feasible))});
    assert.equal(result.sensitivity.checked,result.observations.length);
    for (const row of result.sensitivity.rows) {
      const rules = [{kind:"ignore",seats:[],value:row.id}];
      const full = analyzeAllWorlds(game,catalog,{rules}).filter(r => r.feasible);
      assert.deepEqual(sets.get(row.id),keys(full));
      assert.equal(row.minimum,full[0]?.cost ?? null);
      const reference = analyzeWorlds(game,catalog,{rules});
      if (!reference.approximateCount && !row.approximate) {
        for (const seat in reference.seatSummary) {
          for (const key of ["evilShare","demonShare"]) {
            assert.ok(Math.abs(reference.seatSummary[seat][key]-row.seatSummary[seat][key]) < 1e-10);
          }
        }
      }
    }
    assert.equal(analyzeWorlds(game,catalog,{sensitivity:true,sensitivityBudget:0}).sensitivity.checked,0);
  }
});

test("分布不变不算关键证据，冲突解除没有距离", () => {
  const split = {feasibleCount:2,seatSummary:{1:{demonShare:.5},2:{demonShare:.5}}};
  assert.equal(distributionChange(split,split).distance,0);
  assert.deepEqual(distributionChange({feasibleCount:0},split),{distance:null,conflict:"解除冲突"});
});

test("复盘索引包含全部局势，不读取揭晓信息且不进入基础分析", () => {
  const game = {...games[0].game,scriptMode:"script",scriptId:"s001"};
  assert.equal(analyzeWorlds(game,catalog).audit,undefined);
  const base = analyzeWorlds(game,catalog,{report:true});
  const revealed = {...game,settlement:{winner:"evil"},players:game.players.map(p =>
    ({...p,trueRole:"小恶魔",trueAlignment:"evil"}))};
  const next = analyzeWorlds(revealed,catalog,{report:true});
  assert.equal(base.audit.length,base.worldsChecked);
  assert.deepEqual(base.audit,next.audit);
  assert.deepEqual(base.seatSummary,next.seatSummary);
});
