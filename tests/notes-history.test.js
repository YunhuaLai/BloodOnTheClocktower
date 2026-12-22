const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync(require.resolve("../frontend/scripts/notes/notes-history.js"));
const modulePromise = import("data:text/javascript;base64," + source.toString("base64"));

test("history caps steps, groups input, invalidates redo and isolates replacements", async () => {
  const h = (await modulePromise).createHistory();
  const g = { n: 0 };
  h.open(g);
  for (let n = 1; n <= 60; n++) {
    g.n = n;
    h.record(g);
  }
  assert.equal(h.move({ ...g }, "undo"), false);
  for (let i = 0; i < 50; i++) assert.ok(h.move(g, "undo"));
  assert.equal(g.n, 10);
  assert.equal(h.move(g, "undo"), false);
  g.n = 88;
  h.record(g, "name", 10);
  g.n = 89;
  h.record(g, "name", 20);
  h.record(g);
  assert.equal(h.move(g, "redo"), false);
  assert.ok(h.move(g, "undo"));
  assert.equal(g.n, 10);
  h.prune([]);
  assert.equal(h.move(g, "redo"), false);
});

test("budget includes redo and evicts the least recently used room first", async () => {
  const h = (await modulePromise).createHistory(28);
  const games = [{ n: 0 }, { n: 0 }, { n: 0 }];
  for (const g of games) {
    h.open(g);
    g.n++;
    h.record(g);
    h.move(g, "undo");
  }
  assert.deepEqual(games.map(g => g.n), [0, 0, 0]);
  assert.deepEqual(games.map(g => h.move(g, "redo")), [false, true, true]);
});

test("the storyteller's shield is neither a step nor part of one", async () => {
  const h = (await modulePromise).createHistory();
  const g = { n: 0, storyteller: { privacyShield: false, setupNotes: "" } };
  h.open(g);
  g.storyteller.privacyShield = true;
  h.record(g);
  assert.equal(h.changes(), 0);
  assert.equal(h.move(g, "undo"), false);
  g.storyteller.setupNotes = "x";
  h.record(g);
  assert.ok(h.move(g, "undo"));
  assert.deepEqual(g, { n: 0, storyteller: { privacyShield: true, setupNotes: "" } });
  h.record(g);
  assert.ok(h.move(g, "redo"), "saving after an undo is no edit that drops the redo");
  assert.deepEqual(g, { n: 0, storyteller: { privacyShield: true, setupNotes: "x" } });

  // A game from before it had a storyteller part: going back there keeps the shield up.
  const old = { n: 0 };
  h.open(old);
  old.storyteller = { privacyShield: true };
  h.record(old);
  assert.ok(h.move(old, "undo"));
  assert.equal(old.storyteller.privacyShield, true);
});
