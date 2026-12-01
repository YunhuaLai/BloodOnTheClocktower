// The notes page hands its Web Worker a catalogue subset (frontend/scripts/deduction/catalog-subset.js)
// instead of the whole library. analyzeWorlds must give the same answer on the subset as on the
// full catalogue, whatever script mode the game uses.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { analyzeWorlds } from "../frontend/scripts/deduction/scorer.js";
import { selectDeductionCatalog } from "../frontend/scripts/deduction/catalog-subset.js";
import games from "./fixtures/deduction/baseline-games.js";

const require = createRequire(import.meta.url);
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");

const catalog = getEncyclopediaData();
const TROUBLE_BREWING = catalog.scripts.find((script) => script.id === "s001");

const variants = {
  // No script on record: the role pool is the whole library.
  "unknown script": (game) => game,
  "script by id": (game) => ({ ...game, scriptId: TROUBLE_BREWING.id }),
  "script by name": (game) => ({ ...game, scriptName: TROUBLE_BREWING.name }),
  free: (game) => ({ ...game, scriptMode: "free" }),
  custom: (game) => ({ ...game, scriptMode: "custom", customRoleIds: TROUBLE_BREWING.roleIds }),
};

test("the subset is small: one script and a few dozen roles", () => {
  const game = games.find((item) => item.id === "clean-10").game;
  Object.entries(variants).forEach(([name, variant]) => {
    const subset = selectDeductionCatalog(variant(game), catalog);
    assert.ok(subset.scripts.length <= 1, name);
    assert.ok(subset.roles.length > 0 && subset.roles.length < 60, `${name}: ${subset.roles.length} roles`);
  });
});

test("analyzeWorlds gives the same answer on the subset as on the full catalogue", () => {
  games
    .filter((fixture) => fixture.game.players.length <= 10)
    .forEach((fixture) => {
      Object.entries(variants).forEach(([name, variant]) => {
        const game = variant(fixture.game);
        const subset = selectDeductionCatalog(game, catalog);
        assert.deepEqual(analyzeWorlds(game, subset), analyzeWorlds(game, catalog), `${fixture.id} (${name})`);
      });
    });
});

test("roles named only in recorded info rows are kept", () => {
  const fixture = games.find((item) => item.id === "clean-7");
  const subset = selectDeductionCatalog(variants["script by id"](fixture.game), catalog);
  // 共情者/红唇女郎 are named in the washerwoman/investigator rows; both are TB roles anyway, so
  // also check a role from outside the script named in a claim.
  const offScript = catalog.roles.find((role) => role.type === "townsfolk" && !TROUBLE_BREWING.roleIds.includes(role.id));
  const game = {
    ...variants["script by id"](fixture.game),
    players: [...fixture.game.players.slice(0, -1), { ...fixture.game.players.at(-1), claim: offScript.name }],
  };
  assert.ok(subset.roles.some((role) => role.name === "红唇女郎"));
  assert.ok(selectDeductionCatalog(game, catalog).roles.some((role) => role.id === offScript.id));
  assert.deepEqual(analyzeWorlds(game, selectDeductionCatalog(game, catalog)), analyzeWorlds(game, catalog));
});
