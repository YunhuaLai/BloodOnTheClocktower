// 隐私遮罩的开关只留在这台设备上：不进对局、云同步、分享和备份；刷新后还在；旧存档里开着的接过来一次。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roles = fs.readdirSync(ROLE_DIR).filter((name) => /^r00[1-9]-|^r021-/.test(name))
  .map((name) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, name), "utf8")));
const KEY = "botc-story-shield-v1";

async function openShield(t) {
  const page = await openGuide(t, { roles, seats: { 1: "共情者", 4: "小恶魔" } });
  const shield = await page.load("notes/notes-story-shield.js");
  const { getGameDigest, planCloudGame } = await page.load("notes/notes-cloud-merge.js");
  const digest = (game) => getGameDigest(page.notes.normalizeGame(game, 0));
  // The page after a refresh: the module starts anew and has only what is stored.
  let visits = 0;
  const refresh = async () => (await page.load(`notes/notes-story-shield.js?visit=${visits += 1}`)).isStoryShielded(page.current());
  return { page, ...shield, digest, getGameDigest, planCloudGame, refresh };
}

test("the shield is no part of the game: nothing to upload, to share or to back up", async (t) => {
  const { page, isStoryShielded, digest, refresh } = await openShield(t);
  page.notes.flushNotesState();
  const before = JSON.stringify(page.current());
  const known = digest(page.current());
  page.tap("toggle-story-privacy");
  assert.equal(isStoryShielded(page.current()), true);
  assert.match(page.app.innerHTML, /story-privacy-shield/);
  assert.equal(JSON.stringify(page.current()), before, "not even the time of the last change");
  assert.equal(digest(page.current()), known);
  assert.equal(digest({ ...page.current(), storyteller: { ...page.current().storyteller, privacyShield: true } }), known, "as another version may send it");
  const { createSharePayload } = await page.load("notes/notes-share.js");
  for (const sent of [page.notes.createActiveGameBackup(), page.notes.createAllGamesBackup(), createSharePayload(page.current())]) {
    assert.doesNotMatch(JSON.stringify(sent), /"privacyShield":true/);
  }

  assert.equal(await refresh(), true, "still on after a refresh");
  page.tap("toggle-story-privacy");
  assert.equal(await refresh(), false);
});

test("the shield belongs to one game, and stays when the sync replaces that game", async (t) => {
  const { page, isStoryShielded, toggleStoryShield } = await openShield(t);
  const game = page.current();
  toggleStoryShield(game);
  assert.equal(isStoryShielded({ ...game, id: "another" }), false);
  for (const isOn of [true, false]) {
    const remote = { ...structuredClone(page.current()), title: `平板改过 ${isOn}`, storyteller: { ...game.storyteller, privacyShield: !isOn } };
    assert.equal(page.notes.commitNotesCloudChanges({ spaceToken: page.notes.getNotesSpaceToken(), games: [remote] }), true);
    assert.equal(page.current().title, remote.title);
    assert.equal(isStoryShielded(page.current()), isOn);
    assert.equal(page.current().storyteller.privacyShield, false);
    toggleStoryShield(page.current());
  }
});

test("a guest who signs in and takes the game along stays shielded", async (t) => {
  const { page, isStoryShielded, toggleStoryShield } = await openShield(t);
  const { notes } = page;
  const old = { ...structuredClone(notes.normalizeGame(page.current(), 0)), id: "from-the-old-version" };
  old.storyteller.privacyShield = true;
  toggleStoryShield(page.current());
  notes.saveNotesState();
  notes.switchNotesSpace("a");
  assert.equal(notes.resolveNotesImport("guest", true), true);
  assert.deepEqual(notes.ensureNotesState().games.map(isStoryShielded), [true]);

  // 另一位账号：访客空间里是旧版本存下的、开着遮罩的对局，还没有读取过。
  global.window.localStorage.setItem("botc-game-notes-v3:guest", JSON.stringify({ schemaVersion: 3, games: [old] }));
  notes.switchNotesSpace("b");
  assert.equal(notes.resolveNotesImport("guest", true), true);
  assert.deepEqual(notes.ensureNotesState().games.map((game) => [game.id, isStoryShielded(game)]), [["from-the-old-version", true]]);
  notes.switchNotesSpace("");
});

test("a full storage: the shield still works in this page", async (t) => {
  const { page, isStoryShielded, toggleStoryShield } = await openShield(t);
  t.mock.method(console, "warn", () => {});
  const { setItem } = global.window.localStorage;
  global.window.localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
  toggleStoryShield(page.current());
  assert.equal(isStoryShielded(page.current()), true);
  toggleStoryShield(page.current());
  assert.equal(isStoryShielded(page.current()), false);
  global.window.localStorage.setItem = setItem;
  toggleStoryShield(page.current());
  setItem(KEY, "{}");
  assert.equal(isStoryShielded(page.current()), false, "once stored, what is stored counts: another tab may have changed it");
});

test("a button left over from before the shield does nothing under it", async (t) => {
  const { page, toggleStoryShield } = await openShield(t);
  const { applySetupPlan } = await page.load("notes/notes-storyteller-actions.js");
  const game = Object.assign(page.current(), { phaseType: "night", phaseNumber: 1 });
  const root = { dataset: {}, querySelector: () => null, querySelectorAll: () => [] };
  const button = { dataset: {}, closest: () => root };
  toggleStoryShield(game);
  const before = JSON.stringify(game);
  assert.equal(page.guide.runNightGuide(game, "guide-show", button), "");
  assert.deepEqual(page.dialogs.alert, [], "not even a hint of what is missing");
  applySetupPlan(button, "plan-generate");
  assert.equal(JSON.stringify(game), before);
});

test("a game stored with its shield on is taken over once, and does not look edited to the sync", async (t) => {
  const { page, isStoryShielded, toggleStoryShield, getGameDigest, digest, planCloudGame } = await openShield(t);
  const { notes } = page;
  const game = (id, isOn) => ({ ...structuredClone(notes.normalizeGame(page.current(), 0)), id, storyteller: { ...page.current().storyteller, privacyShield: isOn } });
  const games = [game("shielded", true), game("open", false), game("edited", true)];
  const bases = Object.fromEntries(games.map((item) => [item.id, { revision: 3, digest: item.id === "edited" ? "other content" : getGameDigest(item) }]));
  const stored = JSON.stringify({ schemaVersion: 3, activeGameId: "shielded", games, sync: { bases } });
  const { localStorage } = global.window;
  localStorage.setItem("botc-game-notes-v3:account:a", stored);

  const read = () => {
    notes.switchNotesSpace("a");
    const found = Object.fromEntries(notes.ensureNotesState().games.map((item) => [item.id, item]));
    const decide = (id) => planCloudGame({ localDigest: digest(found[id]), row: { revision: 3 }, base: notes.getNotesSyncMetadata().bases[id] });
    return { found, shields: ["shielded", "open", "edited"].map((id) => isStoryShielded(found[id])), decisions: ["shielded", "open", "edited"].map(decide) };
  };
  const first = read();
  assert.deepEqual(first.shields, [true, false, true]);
  assert.deepEqual(first.decisions, ["match", "match", "push"], "what was edited still is");
  assert.equal(notes.getNotesSyncMetadata().bases.shielded.revision, 3);
  assert.equal(first.found.shielded.storyteller.privacyShield, false);

  toggleStoryShield(first.found.shielded);
  notes.switchNotesSpace("");
  localStorage.setItem("botc-game-notes-v3:account:a", stored);
  assert.deepEqual(read().shields, [false, false, true], "turned off since, though the old game is still stored");
  notes.switchNotesSpace("");
});

test("a backup from before does not bring its shield along", async (t) => {
  const { page, isStoryShielded } = await openShield(t);
  const saved = page.notes.createActiveGameBackup();
  const backup = JSON.parse(JSON.stringify(saved).replaceAll('"privacyShield":false', '"privacyShield":true')
    .replaceAll(`"${page.current().title}"`, '"另一台手机上的局"'));
  assert.match(JSON.stringify(backup), /"privacyShield":true/);
  page.notes.importNotesBackup(backup);
  assert.equal(page.state.notes.games.length, 2);
  assert.deepEqual(page.state.notes.games.map(isStoryShielded), [false, false]);
  assert.equal(global.window.localStorage.getItem(KEY), null);
});
