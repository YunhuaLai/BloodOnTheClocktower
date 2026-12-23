import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { checkObservation } from "../frontend/scripts/deduction/checkers.js";
import { extractObservations } from "../frontend/scripts/deduction/observations.js";
import { collectEffects, redHerringOf, validateWorldEffect, validateWorldEffects, worldEffectsOf } from "../frontend/scripts/deduction/effects.js";
import { demonAt } from "../frontend/scripts/deduction/timeline.js";
import { generateWorlds, makeWorld, registrationView, viewAt } from "../frontend/scripts/deduction/worlds.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
test("Tiefling must report a wrong count for an evil target, with both neighbours excluded", () => {
  const role = loadRole("r197");
  const world = makeWorld(4, [5], [4, 5]);
  function observe(seat, count, deathNight) {
    const players = Array.from({ length: 7 }, (_, i) => ({ seat: i + 1, status: "alive" }));
    if (deathNight) Object.assign(players[seat - 1], {
      status: "night-dead", death: { phaseType: "night", phaseNumber: deathNight, cause: "night" },
    });
    players[0].claim = role.name;
    players[0].roleInfo = { version: 3, roleId: role.id, records: [{
      phaseType: "night", phaseNumber: 2,
      targetEntries: [{ seat: String(seat) }], resultEntries: [{ count: String(count) }],
    }] };
    return extractObservations({ players, playerCount: 7 }, { roles: [role] }).observations[0];
  }
  assert.equal(observe(2, 0), undefined);
  assert.equal(observe(7, 2), undefined);
  assert.equal(observe(6, 2, 1), undefined);
  assert.ok(observe(6, 2, 3));
  assert.equal(checkObservation(observe(5, 1), world, {}), false);
  assert.equal(checkObservation(observe(5, 0), world, {}), true);
  assert.equal(checkObservation(observe(6, 2), world, {}), true);
  assert.equal(checkObservation(observe(6, 1), world, {}), false);
});
function loadRole(id) {
  const file = fs.readdirSync(ROLE_DIR).find((name) => name.startsWith(`${id}-`));
  return yaml.load(fs.readFileSync(path.join(ROLE_DIR, file), "utf8"));
}

test("world effect entries are validated field by field", () => {
  assert.deepEqual(validateWorldEffect({ type: "setup_modifier", outsiderDelta: [2] }), []);
  assert.deepEqual(validateWorldEffect({ type: "setup_modifier", outsiderDelta: [-1, 1] }), []);
  assert.match(validateWorldEffect({ type: "setup_modifier" }).join(), /requires outsiderDelta/);
  assert.match(validateWorldEffect({ type: "setup_modifier", outsiderDelta: [0] }).join(), /non-zero/);
  assert.match(validateWorldEffect({ type: "teleport" }).join(), /unknown type/);
  assert.match(validateWorldEffect({ type: "misregistration", registersAs: ["purple"] }).join(), /registersAs/);
  assert.match(validateWorldEffect({ type: "malfunction_source", reach: 2 }).join(), /unknown field "reach"/);
  assert.deepEqual(
    validateWorldEffect({
      type: "malfunction_source",
      scope: "one_player_per_trigger",
      victims: "townsfolk_neighbours",
      trigger: "minion_killed_at_night",
      lasts: "while_source_alive",
      fromNight: 2,
      victimDies: "next_night",
      state: "drunk",
    }),
    [],
  );
  ["scope", "victims", "trigger", "lasts", "victimDies", "state"].forEach((field) => {
    assert.match(
      validateWorldEffect({ type: "malfunction_source", [field]: "sometimes" }).join(),
      new RegExp(`${field} must be one of`),
    );
  });
  assert.deepEqual(validateWorldEffect({ type: "malfunction_source", victims: "recorded", lasts: "until_changed" }), []);
  assert.match(
    validateWorldEffect({ type: "malfunction_source", scope: "one_player_per_game", lasts: "until_changed" }).join(),
    /until_changed/,
  );
  assert.match(
    validateWorldEffect({ type: "malfunction_source", victims: "recorded", trigger: "source_death" }).join(),
    /recorded/,
  );
  // Whom he has to choose for it, and for good: only what the night guide alone works with.
  const forGuide = { type: "malfunction_source", when: "chosen_demon", lasts: "permanent" };
  assert.deepEqual(["recorded", "source"].flatMap((victims) => validateWorldEffect({ ...forGuide, victims })), []);
  // Whoever poisons himself does so by whom he chose, or he would do it every time he acts (忍者).
  assert.match(validateWorldEffect({ type: "malfunction_source", victims: "source" }).join(), /source requires when/);
  assert.match(validateWorldEffect({ type: "malfunction_source", victims: "source", when: "all_in_play" }).join(), /source requires when/);
  // One poisoning of others and one of himself (堇菜): the guide could not tell two of a kind apart.
  const [others, himself] = [{ type: "malfunction_source" }, { type: "malfunction_source", victims: "source", when: "chosen_evil" }];
  assert.deepEqual([[others], [himself], [others, himself, { type: "red_herring" }]].flatMap(validateWorldEffects), []);
  assert.deepEqual([[others, others], [himself, himself, others]].map((list) => validateWorldEffects(list).length), [1, 1]);
  assert.match(validateWorldEffect(forGuide).join(), /when requires victims recorded or source/);
  assert.match(validateWorldEffect({ ...forGuide, when: undefined }).join(), /lasts permanent requires victims recorded or source/);
  assert.match(validateWorldEffect({ ...forGuide, victims: "source", when: "chosen_minion" }).join(), /when/);
  assert.match(
    validateWorldEffect({ type: "malfunction_source", victims: "source", trigger: "source_death" }).join(),
    /source cannot have a trigger/,
  );
  assert.match(validateWorldEffect({ type: "malfunction_source", fromNight: 1.5 }).join(), /fromNight must be an integer/);
  assert.match(
    validateWorldEffect({ type: "malfunction_source", scope: "one_player_per_trigger" }).join(),
    /requires trigger/,
  );
  assert.match(
    validateWorldEffect({ type: "demon_succession", trigger: "demon_death", successor: "self", minAlive: 4.5 }).join(),
    /minAlive must be an integer/,
  );
  assert.deepEqual(validateWorldEffect({ type: "red_herring", registersAs: "demon" }), []);
  assert.match(validateWorldEffect({ type: "red_herring" }).join(), /requires registersAs/);
  assert.match(validateWorldEffect({ type: "red_herring", registersAs: "good" }).join(), /registersAs must be one of/);
  // Invalid entries are ignored by the engine.
  assert.deepEqual(worldEffectsOf({ abilityData: { deduction: { worldEffects: [{ type: "setup_modifier" }] } } }), []);
});

test("the Trouble Brewing roles carry their world effects in YAML", () => {
  const ids = ["r015", "r016", "r017", "r018", "r019", "r020", "r021", "r083"];
  const effects = collectEffects(ids.map(loadRole));
  assert.deepEqual(effects.malfunctionSources.map(({ role }) => role.name), ["投毒者"]);
  assert.deepEqual(effects.selfMalfunction.map(({ role }) => role.name), ["酒鬼"]);
  assert.deepEqual(effects.setupModifiers.map(({ role, outsiderDelta }) => [role.name, outsiderDelta]), [["男爵", [2]]]);
  assert.deepEqual(
    effects.misregistration.map(({ role, modes }) => [role.name, modes]),
    [
      ["陌客", ["minion", "demon"]],
      ["间谍", ["good"]],
    ],
  );
  assert.deepEqual(
    effects.succession.map(({ role, trigger, successor }) => [role.name, trigger, successor]),
    [
      ["红唇女郎", "demon_death", "self"],
      ["小恶魔", "self_kill_at_night", "any_minion"],
    ],
  );
  assert.deepEqual(effects.globalInfoRules.map(({ role, rule }) => [role.name, rule]), [["涡流", "townsfolk_info_false"]]);
  assert.equal(effects.genericMalfunction, false);
  assert.deepEqual(effects.evilRoles.minion.map(({ name }) => name), ["投毒者", "间谍", "男爵", "红唇女郎"]);
  assert.deepEqual(effects.evilRoles.demon.map(({ name }) => name), ["小恶魔", "涡流"]);
  assert.equal(redHerringOf(loadRole("r006")), "demon");
  assert.equal(redHerringOf(loadRole("r005")), null);
});

// 石像鬼 is the 酒鬼 under another name ("你不知道你是酒鬼。你以为你是一个镇民角色，但其实你不是。").
test("a homebrew role that is the 酒鬼 in all but name counts as one", () => {
  const effects = collectEffects(["r004", "r763"].map(loadRole));
  assert.deepEqual(effects.selfMalfunction.map(({ role }) => role.name), ["石像鬼"]);
  assert.equal(effects.genericMalfunction, false);
});

function players(count, extra = {}) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    seat: index + 1,
    status: "alive",
    ...(extra[index + 1] || {}),
  }));
}

const imp = { role: { id: "imp", name: "小恶魔", type: "demon" }, trigger: "self_kill_at_night", successor: "any_minion", minAlive: 0 };
const scarletWoman = { role: { id: "sw", name: "红唇女郎", type: "minion" }, trigger: "demon_death", successor: "self", minAlive: 5 };

test("a dead initial demon expands into one succession variant per living minion", () => {
  const seats = players(8, {
    3: { status: "night-dead", death: { phaseType: "night", phaseNumber: 2, cause: "night" } },
    5: { status: "night-dead", death: { phaseType: "night", phaseNumber: 1, cause: "night" } },
  });
  const game = { playerCount: 8 };
  assert.equal(generateWorlds(game, seats).worlds.length, 56, "no succession roles: base worlds only");

  const { worlds } = generateWorlds(game, seats, { succession: [imp] });
  const variants = worlds.filter((world) => world.succession);
  // Demon 3 (died night 2) with minion m: one variant unless m was already dead (5 died night 1).
  assert.equal(variants.filter((world) => world.succession.fromSeat === 3).length, 6);
  const starpass = variants.find((world) => world.succession.fromSeat === 3 && world.succession.toSeat === 6);
  assert.equal(starpass.demonSeat, 6);
  assert.deepEqual(starpass.minionSeats, [3]);
  assert.deepEqual(starpass.succession.phase, { type: "night", number: 2 });
});

test("an Imp star-pass needs a night death; the Scarlet Woman needs five alive", () => {
  const executed = players(8, { 3: { status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } } });
  const game = { playerCount: 8 };
  assert.equal(generateWorlds(game, executed, { succession: [imp] }).worlds.filter((world) => world.succession).length, 0);
  assert.ok(generateWorlds(game, executed, { succession: [scarletWoman] }).worlds.some((world) => world.succession));

  const fewAlive = players(5, {
    1: { status: "executed", death: { phaseType: "day", phaseNumber: 2, cause: "execution" } },
    2: { status: "night-dead", death: { phaseType: "night", phaseNumber: 1, cause: "night" } },
  });
  const variants = generateWorlds({ playerCount: 5 }, fewAlive, { succession: [scarletWoman] }).worlds.filter(
    (world) => world.succession,
  );
  // Demon 1 executed on day 2 with 1, 3, 4, 5 alive (4 < 5): no Scarlet Woman.
  assert.equal(variants.filter((world) => world.succession.fromSeat === 1).length, 0);
  // Demon 2 killed on night 1 with all 5 alive before it: the Scarlet Woman may take over.
  assert.ok(variants.some((world) => world.succession.fromSeat === 2));
});

test("demonAt and viewAt follow the succession through the game", () => {
  const seats = players(8, { 3: { status: "night-dead", death: { phaseType: "night", phaseNumber: 2, cause: "night" } } });
  const starpass = generateWorlds({ playerCount: 8 }, seats, { succession: [imp] }).worlds.find(
    (world) => world.succession?.fromSeat === 3 && world.succession.toSeat === 6,
  );
  assert.deepEqual(demonAt(starpass, { type: "night", number: 1 }), { seat: 3, usesCurrentState: false });
  assert.deepEqual(demonAt(starpass, { type: "day", number: 1 }), { seat: 3, usesCurrentState: false });
  assert.deepEqual(demonAt(starpass, { type: "night", number: 2 }), { seat: 6, usesCurrentState: false });
  assert.deepEqual(demonAt(starpass, null), { seat: 6, usesCurrentState: true });
  assert.deepEqual(demonAt(makeWorld(4, [5], [4, 5]), { type: "night", number: 3 }), { seat: 4, usesCurrentState: false });

  const before = viewAt(starpass, { type: "night", number: 1 });
  assert.equal(before.demonSeat, 3);
  assert.deepEqual([...before.minionSeatSet], [6]);
  const after = viewAt(starpass, { type: "night", number: 2 });
  assert.equal(after.demonSeat, 6);
  assert.deepEqual([...after.minionSeatSet], []);
  // The dead former Imp still holds a demon character.
  assert.deepEqual([...after.demonSeatSet].sort(), [3, 6]);

  const fortuneTeller = (night, targets) => ({
    kind: "demon_in_group",
    phase: { type: "night", number: night },
    targets,
    value: true,
  });
  assert.equal(checkObservation(fortuneTeller(1, [3, 5]), starpass, {}), true);
  assert.equal(checkObservation(fortuneTeller(1, [6, 8]), starpass, {}), false);
  assert.equal(checkObservation(fortuneTeller(2, [6, 8]), starpass, {}), true);
  const investigator = { kind: "role_at_seat", phase: { type: "night", number: 1 }, targetSeat: 6, role: { type: "minion" } };
  assert.equal(checkObservation(investigator, starpass, {}), true);
});

test("a registration view changes how one seat registers, nothing else", () => {
  const world = makeWorld(7, [8], [7, 8]);
  const asMinion = registrationView(world, 2, "minion");
  assert.deepEqual([...asMinion.evilSeatSet].sort(), [2, 7, 8]);
  assert.deepEqual([...asMinion.minionSeatSet].sort(), [2, 8]);
  const asDemon = registrationView(world, 2, "demon");
  assert.deepEqual([...asDemon.demonSeatSet].sort(), [2, 7]);
  const asGood = registrationView(world, 8, "good");
  assert.deepEqual([...asGood.evilSeatSet], [7]);
  assert.deepEqual([...asGood.minionSeatSet], []);
  assert.deepEqual([...world.evilSeatSet].sort(), [7, 8], "the world itself is untouched");
});

test("a succession without a recorded death phase is kept and flagged as current state", () => {
  const unknown = players(8, { 3: { status: "executed" } });
  const variants = generateWorlds({ playerCount: 8 }, unknown, { succession: [scarletWoman] }).worlds.filter(
    (world) => world.succession,
  );
  assert.ok(variants.length > 0, "minAlive is not judged on today's alive count");
  assert.ok(variants.every((world) => world.succession.usesCurrentState));
  assert.deepEqual(demonAt(variants[0], { type: "night", number: 1 }).usesCurrentState, true);
});
