// 云同步的内容摘要：取值不能变（云端和各台设备都存着用它算出来的基线），缓存不能把改过的对局当成没改。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { playLargeGame } = require("./fixtures/large-game.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

let directory;
const saved = { window: global.window, document: global.document };
global.document = { querySelector: () => null, querySelectorAll: () => [] };
global.window = { localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };

const frontend = (async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-cloud-digest-"));
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (file) => import(pathToFileURL(path.join(directory, file)).href);
  return {
    cache: await load("notes/notes-cloud-digest.js"),
    getGameDigest: (await load("notes/notes-cloud-merge.js")).getGameDigest,
    history: (await load("notes/notes-history.js")).createHistory(),
    notes: await load("notes-state.js"),
    replay: await load("notes/notes-replay.js"),
    state: (await load("state.js")).state,
  };
})();

after(async () => {
  Object.assign(global, saved);
  await removeTempDirectory(directory);
});

// 换成分块计算之前的写法，照原样留在这里当标准。
function referenceDigest(game) {
  const metadata = new Set(["id", "schemaVersion", "schema_version", "revision", "deleted", "game_id", "user_id", "client_updated_at", "updated_at"]);
  const timestamps = new Set(["createdAt", "updatedAt", "publicRecordSavedAt"]);
  const text = JSON.stringify(game, (key, value) => {
    if (timestamps.has(key)) return undefined;
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const keys = Object.keys(value).filter((field) => value !== game || !metadata.has(field)).sort();
    return Object.fromEntries(keys.map((field) => [field, value[field]]));
  });
  let hash = 0x6c62272e07bb014262b821756295c58dn;
  for (const byte of Buffer.from(text, "utf8")) {
    hash = BigInt.asUintN(128, (hash ^ BigInt(byte)) * 0x1000000000000000000013bn);
  }
  return hash.toString(16).padStart(32, "0");
}

function randomSource(seed) {
  let value = seed;
  return (limit) => {
    value = (Math.imul(value, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((value / 0x80000000) * limit);
  };
}

async function sampleGame(options = { players: 7, rounds: 3 }) {
  const page = await frontend;
  page.state.roles = [{ id: "r1", name: "洗衣妇", type: "townsfolk" }, { id: "r2", name: "共情者", type: "townsfolk" }];
  const game = page.notes.normalizeGame(playLargeGame(page, options), 0);
  game.customRoleIds = ["r1", "r2"];
  page.replay.rememberSeats(game, null);
  return { ...page, game, expected: () => referenceDigest(page.notes.normalizeGame(game, 0)) };
}

test("the digest keeps its value: the baselines in the cloud and on every device were made with it", async () => {
  const { getGameDigest } = await frontend;
  assert.equal(getGameDigest({ title: "魔典 🌓", phaseSnapshots: { 10: { b: 1, a: [null, "x"] }, 3: {} }, seatHistory: [], createdAt: "x" }),
    "01f76185a65e3e91d12b2c5a6237a4b9");
  assert.equal(getGameDigest(null), null);

  const pick = randomSource(5);
  const names = ["id", "title", "phaseSnapshots", "seatHistory", "createdAt", "updatedAt", "revision", "10", "2", "01", "-1", "4294967295",
    "__proto__", "toString", "中文", "é😀", "$", ""];
  const texts = ["", "夜晚 1", "🌓", "\ud800", "\u2028", "\"\\\n\u0001"];
  const value = (depth) => {
    const kind = pick(depth > 4 ? 5 : 8);
    if (kind === 0) return null;
    if (kind === 1) return pick(2) === 1;
    if (kind === 2) return pick(1000) / 7 - 50;
    if (kind < 5) return texts[pick(texts.length)];
    if (kind === 5) return Array.from({ length: pick(4) }, () => (pick(9) ? value(depth + 1) : undefined));
    const object = {};
    for (let count = pick(7); count > 0; count -= 1) {
      const item = pick(12) ? value(depth + 1) : undefined;
      Object.defineProperty(object, names[pick(names.length)], { value: item, enumerable: true, configurable: true, writable: true });
    }
    return object;
  };
  for (let round = 0; round < 4000; round += 1) {
    const game = { title: "局", phaseSnapshots: value(2), seatHistory: value(2), other: value(1) };
    assert.equal(getGameDigest(game), referenceDigest(game), JSON.stringify(game));
  }
});

test("the fingerprint of a snapshot tells texts apart that differ in one place, in length or in order", async () => {
  const { textFingerprint } = (await frontend).cache;
  const seen = new Map();
  const add = (text) => {
    const print = textFingerprint(text);
    if (seen.has(print)) assert.equal(seen.get(print), text, "two texts share a fingerprint");
    seen.set(print, text);
    assert.equal(textFingerprint(text), print);
  };
  // 每个长度、每个位置、每一种改法：换一个字、少一个字、和下一个字对调。补在末尾的 0 也不能和真的 \0 混淆。
  for (let length = 0; length <= 40; length += 1) {
    const text = "{\"备注\":\"查验了 3 号和 5 号，说自己是共情者，数字是 1\"}🌓🌓".slice(0, length);
    add(text);
    for (const tail of ["\0", "\0\0", " "]) add(text + tail);
    for (let at = 0; at < length; at += 1) {
      for (const swap of ["0", "1", "一", "\0", "\uffff"]) add(text.slice(0, at) + swap + text.slice(at + 1));
      add(text.slice(0, at) + text.slice(at + 1));
      add(text.slice(0, at) + (text[at + 1] ?? "") + text[at] + text.slice(at + 2));
    }
  }
  // 一份快照有几万字，正在打的字多半在最末尾：离开头再远，换一个字也要看得出来。
  const long = JSON.stringify({ players: Array.from({ length: 900 }, (_, seat) => ({ seat, notes: "第一天说自己是外来者，后来改口，投票很谨慎" })) });
  assert.ok(long.length > 40000);
  for (let tail = 0; tail < 9; tail += 1) {
    const text = long + "x".repeat(tail);
    add(text);
    for (const at of [0, 1, 20001, text.length - 9, text.length - 2, text.length - 1]) add(`${text.slice(0, at)}改${text.slice(at + 1)}`);
    add(text.slice(0, -1) + "}}");
  }
  const pick = randomSource(7);
  const words = ["一", "二", "{}", "[1,2]", "null", "\"a\"", "0", "00", ","];
  for (let round = 0; round < 20000; round += 1) add(Array.from({ length: pick(12) }, () => words[pick(words.length)]).join(""));
  assert.ok(seen.size > 15000, `enough different texts (${seen.size})`);
  // 四段各自都有区分度：只看其中一段，也几乎没有重复。
  for (let part = 0; part < 4; part += 1) {
    const values = new Set([...seen.keys()].map((print) => print.split(",")[part]));
    assert.ok(values.size > seen.size - 5, `part ${part}: ${seen.size - values.size} repeats`);
  }
});

test("a game that did not change is not worked out again", async () => {
  const { cache, game, expected } = await sampleGame();
  assert.equal(cache.localGameDigest(null), null);
  assert.equal(cache.hasGameDigest(game), false);
  assert.equal(cache.localGameDigest(game), expected());
  assert.equal(cache.hasGameDigest(game), true);
  // 规整会读 players；只比较内容不会走到这里的 map。
  let normalized = 0;
  const { players } = game;
  game.players = Object.assign([...players], { map(...args) { normalized += 1; return Array.prototype.map.apply(this, args); } });
  assert.equal(cache.localGameDigest(game, { full: true }), expected());
  const before = normalized;
  await cache.refreshGameDigest(game, async () => {});
  assert.equal(cache.localGameDigest(game, { full: true }), cache.localGameDigest(game));
  assert.equal(normalized, before);
});

const snapshot = (game) => Object.values(game.phaseSnapshots)[1];
const CHANGES = {
  "a field of the game": ({ game }) => { game.title = "改了标题"; },
  "a player, in place": ({ game }) => { game.players[2].notes += "补一句"; },
  "a nested record, in place": ({ game }) => { game.players[0].roleInfo.records[0].resultEntries[0].note = "另一个手势"; },
  "a nomination, in place": ({ game }) => { game.dayRecords[0].nominations[0].voterSeats.push("2"); },
  "a phase snapshot, in place": ({ game }) => { snapshot(game).players[0].notes = "就地改快照"; },
  "a seat record, in place": ({ game }) => { game.seatHistory[0].players[1].name = "换了名字"; },
  "a phase snapshot added": ({ game, replay }) => { replay.advance(game, { phaseType: "night", phaseNumber: 9 }, null); },
  "a phase snapshot removed": ({ game }) => { delete game.phaseSnapshots[Object.keys(game.phaseSnapshots)[0]]; },
  "two phase snapshots swapped": ({ game }) => {
    const [first, second] = Object.keys(game.phaseSnapshots);
    [game.phaseSnapshots[first], game.phaseSnapshots[second]] = [game.phaseSnapshots[second], game.phaseSnapshots[first]];
  },
  "all phase snapshots removed": ({ game }) => { delete game.phaseSnapshots; },
  "phase snapshots replaced by equal ones and one edit": ({ game }) => {
    game.phaseSnapshots = structuredClone(game.phaseSnapshots);
    snapshot(game).players[0].notes = "换成副本后改";
  },
  "the history corrected": ({ game, replay }) => {
    game.phaseSnapshots[replay.phaseIndex(game)] ||= structuredClone(snapshot(game));
    game.players[1].notes = "当时判断错了";
    assert.equal(replay.savePhase(game, null, true), true);
  },
  "the roles of a reloaded catalog": ({ state }) => { state.roles = state.roles.slice(0, 1); },
};

for (const [name, change] of Object.entries(CHANGES)) {
  test(`the cached digest notices a change that nothing announced: ${name}`, async () => {
    const sample = await sampleGame();
    const { cache, game, expected } = sample;
    const before = cache.localGameDigest(game);
    change(sample);
    const now = expected();
    assert.notEqual(now, before, "the change matters to the digest");
    assert.equal(cache.localGameDigest(game, { full: true }), now);
    assert.equal(cache.localGameDigest(game), now);
  });

  test(`refreshing the digest in steps notices it too: ${name}`, async () => {
    const sample = await sampleGame();
    const { cache, game, expected } = sample;
    cache.localGameDigest(game);
    change(sample);
    await cache.refreshGameDigest(game, async () => {});
    assert.equal(cache.localGameDigest(game), expected());
  });
}

test("undo and redo change the game in place, and the digest follows", async () => {
  const { cache, game, expected, history } = await sampleGame();
  history.open(game);
  const original = cache.localGameDigest(game);
  snapshot(game).players[0].notes = "改快照";
  game.title = "改标题";
  history.record(game, null);
  const edited = cache.localGameDigest(game, { full: true });
  assert.notEqual(edited, original);
  assert.equal(history.move(game, "undo"), true);
  assert.equal(cache.localGameDigest(game), original);
  assert.equal(history.move(game, "redo"), true);
  assert.equal(cache.localGameDigest(game), edited);
  assert.equal(edited, expected());
});

test("edits between the steps of a refresh, even ones that are taken back, never leave a wrong digest", async () => {
  // 每一步之间改一处，下一步再改回来，或者就这样留着。改回来时最后的内容和开始时一样，但中途读到的不一样。
  const edits = {
    title: ({ game }, on) => { game.title = on ? "临时" : "大对局"; },
    storyteller: ({ game }, on) => { game.storyteller.nights = on ? { 1: { done: true } } : {}; },
    snapshot: ({ game }, on) => { Object.values(game.phaseSnapshots).at(-1).players[0].notes = on ? "临时" : "原来"; },
    missing: ({ game, kept }, on) => {
      const key = Object.keys(kept).at(-1);
      if (on) delete game.phaseSnapshots[key];
      else game.phaseSnapshots[key] = kept[key];
    },
    // 整份换成另一个对象，再换回原来那个。
    swapped: ({ game, kept }, on) => {
      const key = Object.keys(kept).at(-1);
      game.phaseSnapshots[key] = on ? { ...structuredClone(kept[key]), extra: "临时" } : kept[key];
    },
    seats: ({ game }, on) => { game.seatHistory[0].players[0].name = on ? "临时" : "原来"; },
  };
  const inPlace = new Set(["snapshot", "seats"]); // 只有完整核对看得出来
  let steps = 0;
  for (const [name, edit] of Object.entries(edits)) {
    for (const known of [false, true]) {
      for (const back of [true, false]) {
        for (let from = 1, taken = from; taken >= from; from += 1) {
          const sample = await sampleGame({ players: 5, rounds: 2 });
          sample.kept = { ...sample.game.phaseSnapshots };
          edit(sample, false);
          if (known) sample.cache.localGameDigest(sample.game);
          taken = 0;
          await sample.cache.refreshGameDigest(sample.game, async () => {
            taken += 1;
            if (taken === from) edit(sample, true);
            if (back && taken === from + 1) edit(sample, false);
          });
          const what = `${name}, step ${from}, known ${known}, taken back ${back}`;
          if (!inPlace.has(name)) assert.equal(sample.cache.localGameDigest(sample.game), sample.expected(), what);
          assert.equal(sample.cache.localGameDigest(sample.game, { full: true }), sample.expected(), `${what}, full`);
          steps += 1;
        }
      }
    }
  }
  assert.ok(steps > 100, `every step was tried (${steps})`);
});

test("a long run of random edits in place always gives the digest of the current content", async () => {
  const { cache, game, notes, replay, state, history, expected } = await sampleGame({ players: 5, rounds: 2 });
  const pick = randomSource(11);
  const [full, short] = [state.roles, state.roles.slice(0, 1)];
  let hits = 0;
  history.open(game);
  for (let step = 0; step < 600; step += 1) {
    const snapshots = Object.values(game.phaseSnapshots);
    const kind = pick(11);
    if (kind === 0) game.title = `标题${pick(3)}`;
    else if (kind === 1) game.players[pick(5)].notes = `笔记${pick(3)}`;
    else if (kind === 2) snapshots[pick(snapshots.length)].players[0].notes = `就地${pick(3)}`;
    else if (kind === 3) game.seatHistory[0].players[0].name = `座位${pick(3)}`;
    else if (kind === 4) replay.advance(game, { phaseType: pick(2) ? "day" : "night", phaseNumber: 1 + pick(5) }, null);
    else if (kind === 5) history.record(game, null);
    else if (kind === 6) history.move(game, pick(3) ? "undo" : "redo");
    else if (kind === 7) state.roles = pick(4) ? full : short;
    else if (kind === 8) game.dayRecords[0].nominations[0].note = `提名${pick(3)}`; // 在摘要里排在快照前面
    else if (kind === 9) game.phaseSnapshots = structuredClone(game.phaseSnapshots);
    if (pick(4) === 0) await cache.refreshGameDigest(game, async () => {});
    hits += cache.hasGameDigest(game) ? 1 : 0;
    assert.equal(cache.localGameDigest(game, { full: true }), expected(), `step ${step}, kind ${kind}`);
  }
  assert.ok(hits > 100, `the cache was used (${hits})`);
  assert.equal(notes.normalizeGame(game, 0).title, game.title);
});
