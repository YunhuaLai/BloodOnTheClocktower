const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

let directory;
const originalDocument = global.document;
global.document = { querySelector: () => null };

const frontend = (async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-cloud-merge-"));
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (file) => import(pathToFileURL(path.join(directory, file)).href);
  const merge = await load("notes/notes-cloud-merge.js");
  const { normalizeGame } = await load("notes-state.js");
  return { ...merge, normalizeGame };
})();

after(async () => {
  global.document = originalDocument;
  if (directory && path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep)) {
    await removeTempDirectory(directory);
  }
});

test("canonical content ignores timestamps, row metadata and object key order", async () => {
  const { getGameDigest } = await frontend;
  const game = {
    id: "game-1", createdAt: "2026-12-01", updatedAt: "2026-12-09", title: "第一局", favorite: true,
    timeline: [{ id: "note-1", text: "登记", phase: "夜晚 1", createdAt: "2026-12-01" }],
    dayRecords: [{
      dayNumber: 1, publicRecordSavedAt: "2026-12-09",
      nominations: [{ id: "nomination-1", voterSeats: ["2", "3"], createdAt: "2026-12-03" }],
      abilityRecords: [{ id: "ability-1", text: "两名", updatedAt: "2026-12-09" }],
    }],
  };
  const remote = {
    revision: 10, schemaVersion: 3, user_id: "server-user", deleted: false,
    favorite: true, updatedAt: "2026-11-01", title: "第一局", id: "game-1",
    dayRecords: [{
      abilityRecords: [{ text: "两名", id: "ability-1" }],
      nominations: [{ voterSeats: ["2", "3"], id: "nomination-1", createdAt: "2026-12-08" }],
      dayNumber: 1,
    }],
    timeline: [{ text: "登记", phase: "夜晚 1", id: "note-1", createdAt: "2027-01-01" }],
  };
  const digest = getGameDigest(game);
  assert.equal(digest, getGameDigest(remote));
  assert.notEqual(digest, getGameDigest({ ...remote, title: "不同的记录" }));
  assert.notEqual(digest, getGameDigest({ ...remote, favorite: false }));
  remote.dayRecords[0].nominations[0].voterSeats.push("5");
  assert.notEqual(digest, getGameDigest(remote));
  remote.dayRecords[0].nominations[0].voterSeats.pop();
  remote.timeline[0].phase = "夜晚 2";
  assert.notEqual(digest, getGameDigest(remote));
});

test("the 32-bit word implementation matches the standard FNV-1a 128-bit digest", async () => {
  const { getGameDigest } = await frontend;
  const inputs = [
    {},
    { title: "" },
    { timeline: [{ id: "note", text: "第一夜 🌓" }], title: "魔典 ⚔️" },
    { title: "长对局".repeat(1000) },
  ];
  for (const input of inputs) {
    // The keys in the fixtures are already sorted, so this independently verifies the hash.
    let expected = 0x6c62272e07bb014262b821756295c58dn;
    for (const byte of Buffer.from(JSON.stringify(input), "utf8")) {
      expected = BigInt.asUintN(128, (expected ^ BigInt(byte)) * 0x1000000000000000000013bn);
    }
    assert.equal(getGameDigest(input), expected.toString(16).padStart(32, "0"));
  }
});

test("equivalent old game data normalizes to the same digest on each device", async () => {
  const { getGameDigest, normalizeGame } = await frontend;
  const raw = {
    id: "legacy-game", playerCount: 5,
    players: [
      { name: "艾丽", acquiredAbilities: [{ role: "洗衣妇" }] },
      { id: "legacy-legacy-game-player-1", name: "巴博" },
    ],
    timeline: [{ text: "测试事件" }],
    dayRecords: [{ nominations: [{ nomineeSeat: "2", voterSeats: ["3"] }] }],
  };
  const local = normalizeGame(structuredClone(raw), 0);
  const remote = normalizeGame(structuredClone(raw), 0);
  assert.equal(getGameDigest(local), getGameDigest(remote));
  assert.equal(getGameDigest(local), getGameDigest(normalizeGame(local, 0)));
  assert.equal(new Set(local.players.map(({ id }) => id)).size, local.players.length);
  assert.equal(local.players[1].id, raw.players[1].id);
});

test("active revisions drive sync decisions including first encounters and concurrent edits", async () => {
  const { planCloudGame } = await frontend;
  const base = { revision: 3, digest: "shared" };
  const unchanged = { revision: 3, deleted: false, client_updated_at: "2000-01-01" };
  const changed = { revision: 4, deleted: false, client_updated_at: "1999-01-01" };
  assert.equal(planCloudGame({ localDigest: "new" }), "push");
  assert.equal(planCloudGame({ row: changed }), "pull");
  assert.equal(planCloudGame({ row: changed, localDigest: "new" }), "read");
  assert.equal(planCloudGame({ row: changed, localDigest: "new", remoteDigest: "new" }), "match");
  assert.equal(planCloudGame({ row: changed, localDigest: "new", remoteDigest: "another" }), "conflict");
  assert.equal(planCloudGame({ row: unchanged, localDigest: "shared", base }), "match");
  assert.equal(planCloudGame({ row: unchanged, localDigest: "new", base }), "push");
  assert.equal(planCloudGame({ row: changed, localDigest: "shared", base }), "pull");
  assert.equal(planCloudGame({ row: changed, localDigest: "new", base }), "read");
  assert.equal(planCloudGame({ row: changed, localDigest: "new", remoteDigest: "new", base }), "match");
  assert.equal(planCloudGame({ row: changed, localDigest: "new", remoteDigest: "shared", base }), "conflict");
});

test("concurrent deletes require a choice and the planner never resurrects tombstones", async () => {
  const { planCloudGame } = await frontend;
  const base = { revision: 3, digest: "shared" };
  const unchanged = { revision: 3, deleted: false };
  const changed = { revision: 4, deleted: false };
  const tombstone = { revision: 4, deleted: true };
  assert.equal(planCloudGame({ row: unchanged, base }), "pull");
  assert.equal(planCloudGame({ row: unchanged, base, locallyDeleted: true }), "delete");
  assert.equal(planCloudGame({ row: changed, base, locallyDeleted: true }), "conflict");
  assert.equal(planCloudGame({ row: changed, locallyDeleted: true }), "conflict");
  assert.equal(planCloudGame({ row: tombstone, base, localDigest: "shared" }), "remove");
  assert.equal(planCloudGame({ row: tombstone, base, localDigest: "changed" }), "conflict");
  assert.equal(planCloudGame({ row: tombstone, localDigest: "shared" }), "conflict");
  assert.equal(planCloudGame({ row: tombstone, base, locallyDeleted: true }), "match");
  assert.equal(planCloudGame({
    row: tombstone, base: { revision: 4, digest: null }, localDigest: "restored",
  }), "conflict");
  assert.equal(planCloudGame({
    row: { revision: 5, deleted: false }, base: { revision: 4, digest: null },
  }), "pull");
});

test("missing or stale remote revisions and contradictory local state cannot trigger writes", async () => {
  const { planCloudGame } = await frontend;
  const base = { revision: 3, digest: "shared" };
  assert.equal(planCloudGame({ localDigest: "changed", base }), "skip");
  assert.equal(planCloudGame({ row: { revision: 2 }, base, locallyDeleted: true }), "skip");
  assert.equal(planCloudGame({ row: {}, localDigest: "new" }), "skip");
  assert.equal(planCloudGame({ localDigest: "changed", locallyDeleted: true }), "skip");
  assert.equal(planCloudGame({ locallyDeleted: true }), "none");
});
