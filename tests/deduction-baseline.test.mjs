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

const LIBRARY_DIR = path.resolve(__dirname, "../backend/data/library");

function loadYaml(directory, accepts) {
  return fs
    .readdirSync(path.join(LIBRARY_DIR, directory))
    .filter(accepts)
    .map((name) => yaml.load(fs.readFileSync(path.join(LIBRARY_DIR, directory, name), "utf8")));
}

// Real role data for 暗流涌动 (r001-r022): deduction templates and form fields.
const catalog = { roles: loadYaml("roles", (name) => /^r0(0[1-9]|1\d|2[0-2])-/.test(name)), scripts: [] };

const rolesOf = (ids) => loadYaml("roles", (name) => ids.includes(name.split("-")[0]));

// The catalogue of a game that names its script or lists its roles: that script and those roles.
const scriptCatalogs = new Map();
function catalogOf({ game }) {
  const { scriptId } = game;
  if (game.scriptMode === "custom") {
    return { roles: rolesOf(game.customRoleIds), scripts: [] };
  }

  if (!scriptId) {
    return catalog;
  }

  if (!scriptCatalogs.has(scriptId)) {
    const scripts = loadYaml("scripts", (name) => name.startsWith(`${scriptId}-`));
    scriptCatalogs.set(scriptId, { roles: rolesOf(scripts[0].roleIds), scripts });
  }
  return scriptCatalogs.get(scriptId);
}

function worldKey(world) {
  return `${world.demonSeat}|${[...world.minionSeats].map(Number).sort((a, b) => a - b).join(",")}`;
}

// Rank of the truth world among `results`: the returned ones (the top 20 by cost), or every world
// for a fixture with expect.overall.
// rank = 1 + number of worlds strictly cheaper; ties = other worlds with the same cost.
function truthRank({ results }, truth) {
  const key = worldKey(truth);
  const result = results.find((item) => worldKey(item.world) === key);
  if (!result) {
    return { rank: null, ties: 0, cost: null, best: results[0]?.cost ?? null, result: null };
  }

  return {
    rank: 1 + results.filter((item) => item.cost < result.cost).length,
    ties: results.filter((item) => item.cost === result.cost).length - 1,
    cost: result.cost,
    best: results[0].cost,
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
  return analyzeWorlds(fixture.game, catalogOf(fixture));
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
    const { expect } = fixture;
    const analysis = analyze(fixture);
    const results = expect.overall ? analyzeAllWorlds(fixture.game, catalogOf(fixture)) : analysis.results;
    const info = truthRank({ results }, fixture.truth);
    t.diagnostic(`真相世界 ${worldKey(fixture.truth)} 排名：${describeRank(info)}`);
    if (fixture.current) {
      t.diagnostic(`编写夹具时的排名：${fixture.current}`);
    }

    expectRank(info, expect);
    assert.equal(info.result.feasible, true);

    const types = info.result.hypotheses.map((item) => item.type);
    (expect.hypotheses || []).forEach((type) => assert.ok(types.includes(type), `真相世界应使用 ${type}：${types}`));
    (expect.noHypotheses || []).forEach((type) => assert.ok(!types.includes(type), `真相世界不应使用 ${type}`));

    const shares = (key, [seat, other]) => [analysis.seatSummary[seat][key], analysis.seatSummary[other][key]];
    (expect.lessEvil || []).forEach((seats) => {
      const [share, reference] = shares("evilShare", seats);
      assert.ok(share <= reference + 1e-9, `${seats[0]}号邪恶占比 ${share} 不应高于${seats[1]}号 ${reference}`);
    });
    (expect.moreDemon || []).forEach((seats) => {
      const [share, reference] = shares("demonShare", seats);
      assert.ok(share > reference, `${seats[0]}号恶魔占比 ${share} 应高于${seats[1]}号 ${reference}`);
    });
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
  // The last game: a "no" about a possible red herring holds, but a red herring would contradict it.
  const denied = structuredClone(games.find(item => item.id === "poisoned-repeat").game);
  denied.players[3].roleInfo.records.push({phaseType:"night",phaseNumber:4,
    targetEntries:[{seat1:"2",seat2:"8"}],resultEntries:[{has_demon:"no"}]});
  const byId = id => games.find(item => item.id === id).game;
  for (const source of [byId("clean-7"),byId("poisoned-repeat"),byId("imp-starpass"),byId("spy-recluse-registration"),denied]) {
    const game = {...source,scriptMode:"script",scriptId:"s001"};
    const keys = results => results.map(r => worldKey(r.world)).sort();
    const sets = new Map();
    const result = analyzeWorlds(game,catalog,{sensitivity:true,
      inspectRemoval:(removed,feasible) => sets.set(removed.id,keys(feasible))});
    assert.equal(result.sensitivity.checked,result.observations.length);
    for (const row of result.sensitivity.rows) {
      const rules = [{kind:"ignore",seats:[],value:row.id}];
      const all = analyzeAllWorlds(game,catalog,{rules});
      const full = all.filter(r => r.feasible);
      assert.deepEqual(sets.get(row.id),keys(full));
      assert.equal(row.minimum,full[0]?.cost ?? null);
      const reference = analyzeWorlds(game,catalog,{rules});
      if (!all.some(r => r.approximate) && !row.approximate) {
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

// Roles act through their data, never their id or name (CLAUDE.md): the same script with other ids and
// names gives the same worlds, plans included.
test("换掉角色编号和名字，方案与推理结果不变", () => {
  const renamed = (value) => typeof value === "string" ? value.replaceAll(/r0(\d\d)/g,"x9$1").replaceAll("投毒者","甲").replaceAll("男爵","乙")
    : Array.isArray(value) ? value.map(renamed)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key,item]) => [key,renamed(item)])) : value;
  const worlds = (analysis) => analysis.results.map(r => [worldKey(r.world),r.cost,r.feasible,r.hypotheses.map(h => h.type)]);
  const plans = [
    [],
    [{kind:"role",seats:[6],value:"r017"},{kind:"poison",seats:[3],value:1}],
    [{kind:"role",seats:[3],value:"r019"}],
    [{kind:"role",seats:[3],value:"r019",forbid:true},{kind:"poison",seats:[1],value:1,forbid:true}],
  ];
  for (const id of ["clean-7","baron-outsiders","poisoned-repeat"]) {
    const game = {...games.find(item => item.id === id).game,scriptMode:"script",scriptId:"s001"};
    const script = {id:"s001",name:"暗流涌动",roleIds:catalog.roles.map(role => role.id)};
    const original = {roles:catalog.roles,scripts:[script]};
    for (const rules of plans) {
      const before = analyzeWorlds(game,original,{rules});
      const after = analyzeWorlds(renamed(game),renamed(original),{rules:renamed(rules)});
      assert.equal(after.feasibleCount,before.feasibleCount);
      assert.deepEqual(worlds(after),worlds(before));
    }
  }
});

test("并列数按全部可行局势计算，不只看展示的 20 个", () => {
  const fixture = games.find(item => item.id === "snv-juggler");
  const all = analyzeAllWorlds(fixture.game,catalogOf(fixture)).filter(item => item.feasible);
  const [top] = analyzeWorlds(fixture.game,catalogOf(fixture)).results;
  const tied = all.filter(item => item.cost === top.cost).length;
  assert.ok(tied > 20);
  assert.equal(top.tiedCount,tied-1);
  assert.equal(analyzeWorlds(games[0].game,catalog).results[0].tiedCount,0);
});

test("唯一的恶魔是涡流时，猎手射中与射空仍按字面约束恶魔座位", () => {
  const claims = ["猎手","钟表匠","共情者","筑梦师","侍臣","镇长",""];
  const demonShare = (hit_demon) => {
    const players = claims.map((claim,index) => ({id:`p${index+1}`,seat:index+1,status:"alive",claim,condition:"unknown",alignment:"unknown"}));
    players[0].roleInfo = {version:3,records:[{phaseType:"day",phaseNumber:1,targetEntries:[{seat:"5"}],resultEntries:[{hit_demon}]}]};
    const fixture = {game:{...games[0].game,playerCount:7,players,scriptId:"s026",scriptMode:"script"}};
    const {seatSummary} = analyzeWorlds(fixture.game,catalogOf(fixture));
    return [seatSummary[5].demonShare,seatSummary[4].demonShare];
  };
  const [hit,otherWhenHit] = demonShare("yes");
  const [missed,otherWhenMissed] = demonShare("no");
  assert.ok(hit > otherWhenHit,`射中的 5 号恶魔占比 ${hit} 应高于 4 号 ${otherWhenHit}`);
  assert.ok(missed < otherWhenMissed,`没射死的 5 号恶魔占比 ${missed} 应低于 4 号 ${otherWhenMissed}`);
});

test("争议信息不把被红鲱鱼推翻的回答算作成立", () => {
  // 假设不是酒鬼的占卜师对 2 号连报四次“是”，再对 2、3 号报“否”：2 号是红鲱鱼时，最后这条不能成立。
  const night = (phaseNumber, seat2, has_demon) =>
    ({phaseType:"night",phaseNumber,targetEntries:[{seat1:"2",seat2}],resultEntries:[{has_demon}]});
  const records = [night(1,"3","yes"),night(2,"4","yes"),night(3,"5","yes"),night(4,"6","yes"),night(5,"3","no")];
  const players = Array.from({length:8},(_,index) => ({id:`p${index+1}`,seat:index+1,status:"alive",claim:"",condition:"unknown",alignment:"unknown"}));
  Object.assign(players[0],{claim:"占卜师",roleInfo:{version:3,records}});
  const game = {...games[0].game,scriptMode:"script",scriptId:"s001",playerCount:8,players,timeline:[],dayRecords:[]};
  const rules = [{kind:"drunk",seats:[1],forbid:true}];

  const all = analyzeAllWorlds(game,catalog,{rules}).filter(item => item.feasible);
  const analysis = analyzeWorlds(game,catalog,{rules,sensitivity:true});
  const denial = analysis.observations.at(-1);
  assert.equal(denial.value,false);
  const holds = all.filter(item => item.trueObservations.some(({id}) => id === denial.id)).length;
  const contradicted = all.filter(item => !item.world.evilSeats.includes(1) &&
    item.hypotheses.some(entry => entry.type === "red_herring" && entry.seat === 2));
  assert.ok(contradicted.length > 0);
  for (const item of contradicted) {
    assert.ok(item.falseObservations.some(({observation}) => observation.id === denial.id));
  }
  const signal = analysis.signals.find(({observation}) => observation.id === denial.id);
  assert.equal(signal.trueCount,holds);
  assert.equal(signal.falseCount,all.length-holds);
});

test("search bound: one hypothesis may explain an answer that failed and that a Vortox contradicts too", () => {
  // The deviant chose 8, who is evil here, and heard the true number 2: wrong by the ability's own rule,
  // and too true for a Vortox. One Spy registering as good answers both; the search used to count it twice.
  const night = (phaseNumber, target, result) => ({ phaseType: "night", phaseNumber, targetEntries: [target], resultEntries: [result] });
  const records = {
    1: ["提夫林", [night(2, { seat: "7" }, { count: "0" }), night(4, { seat: "8" }, { count: "2" })]],
    10: ["筑梦师", [night(1, { seat: "6" }, { good_role: "筑梦师", evil_role: "洗脑师" })]],
  };
  const game = {
    mode: "player",
    scriptMode: "custom",
    scriptId: "",
    customRoleIds: ["r017", "r018", "r083", "r021"], // 投毒者 间谍 涡流 小恶魔
    playerCount: 10,
    timeline: [],
    dayRecords: [],
    players: Array.from({ length: 10 }, (_, index) => {
      const [claim, rows] = records[index + 1] || ["", null];
      return {
        id: `p${index + 1}`,
        seat: index + 1,
        claim,
        status: "alive",
        alignment: "unknown",
        condition: "unknown",
        ...(rows ? { roleInfo: { version: 3, records: rows } } : {}),
      };
    }),
  };
  const roles = rolesOf([...game.customRoleIds, "r051", "r197"]); // 筑梦师 提夫林
  const results = analyzeAllWorlds(game, { roles, scripts: [] });
  [2, 3, 4, 5].forEach((spy) => {
    const found = results.find(({ world }) => worldKey(world) === worldKey({ demonSeat: 6, minionSeats: [spy, 8] }));
    assert.deepEqual([found.cost, found.approximate], [16, false], `spy ${spy}`);
  });
});
