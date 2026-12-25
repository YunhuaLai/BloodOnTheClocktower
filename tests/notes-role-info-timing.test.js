const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

test("nightly role records grow once per night and remain stable through the following day", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-role-timing-"));
  const previousDocument = global.document;
  global.document = { querySelector: () => null };
  t.after(async () => {
    global.document = previousDocument;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const { getShiftedPhase } = await load("notes/notes-phase.js");
  const { buildRoleInfoForm } = await load("notes/notes-role-info-form.js");
  const player = { status: "alive" };
  const ability = (phaseTiming, usagePattern = "once_per_night") => ({
    abilityMeta: { phaseTiming, usagePattern, recordable: true },
    interactionSchema: { result: { repeatMode: "sequence", defaultRows: 3, fields: [{ key: "count", type: "number" }] } },
  });
  const rows = (abilityData, game, roleInfo = { records: [] }) =>
    buildRoleInfoForm({ abilityData, roleInfo, player, game }).rows;
  // Phases: night 1, day 1, night 2, day 2, night 3, day 3. A day row only appears once that day starts.
  const cases = [
    { data: ability("each_night"), counts: [1, 1, 2, 2, 3, 3] },
    { data: ability("each_night_star"), counts: [0, 0, 1, 1, 2, 2] },
    { data: ability("night"), counts: [0, 0, 1, 1, 2, 2] },
    { data: ability("special"), counts: [1, 1, 2, 2, 3, 3] },
    { data: ability("first_night", "once"), counts: [1, 1, 1, 1, 1, 1] },
    { data: ability("each_day", "once_per_day"), counts: [0, 1, 1, 2, 2, 3] },
  ];
  for (const { data, counts } of cases) {
    let phase = { phaseType: "night", phaseNumber: 1 };
    for (const count of counts) {
      assert.equal(rows(data, phase).length, count, JSON.stringify({ meta: data.abilityMeta, phase }));
      phase = getShiftedPhase(phase.phaseType, phase.phaseNumber, 1);
    }
  }

  const recorded = {
    records: [0, 1, 2].map((index) => ({
      phaseType: "night", phaseNumber: index + 1, targetEntries: [], resultEntries: [{ count: String(index) }],
    })),
  };
  for (const phaseType of ["night", "day"]) {
    const values = rows(ability("each_night"), { phaseType, phaseNumber: 2 }, recorded).map((row) => row.cells[0].value);
    assert.deepEqual(values, ["0", "1", "2"], "existing information must survive the automatic row count");
  }

  // 笔仙, 残念: what happens on the first night only can still be filled in once the player is dead, as with a
  // 「首个夜晚」 ability. The nights without a record are not listed.
  const split = ability("each_night");
  split.interactionSchema.result.fields.unshift({ key: "seat", type: "seat", nightScope: "first" });
  const dead = (abilityData, roleInfo = { records: [] }) => buildRoleInfoForm({
    abilityData, roleInfo, player: { status: "executed" }, game: { phaseType: "day", phaseNumber: 3 },
  }).rows.map((row) => [row.phaseNumber, ...row.cells.map((cell) => cell.field.key)].join(" "));
  assert.deepEqual(dead(split), ["1 seat count"]);
  assert.deepEqual(dead(split, recorded), ["1 seat count", "2 count", "3 count"]);
  assert.deepEqual(dead(ability("each_night")), []);
  const goesOn = buildRoleInfoForm({
    abilityData: ability("each_night_star"), roleInfo: { records: [] }, player: { status: "night-dead" },
    game: { phaseType: "night", phaseNumber: 3 }, afterDeath: true,
  });
  assert.deepEqual(goesOn.rows.map((row) => row.phaseNumber), [2, 3], "即使你已死亡");
  assert.equal(goesOn.emptyReason, "");
  split.interactionSchema.result.fields[0].legacyOnly = true;
  assert.deepEqual(dead(split), []);
});

test("a role that comes in later has its first-night fields on its own first night", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-role-entry-"));
  const previousDocument = global.document;
  global.document = { querySelector: () => null };
  t.after(async () => {
    global.document = previousDocument;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const { buildRoleInfoForm, buildAcquiredRecordForm } = await import(pathToFileURL(path.join(directory, "notes/notes-role-info-form.js")).href);
  // 勒西弗: learns the gamblers on his first night, kills on the others.
  const abilityData = {
    abilityMeta: { phaseTiming: "each_night", usagePattern: "once_per_night", recordable: true },
    interactionSchema: {
      target: { repeatMode: "sequence", defaultRows: 3, fields: [{ key: "seat", type: "seat", required: true, nightScope: "later" }] },
      result: { repeatMode: "sequence", defaultRows: 3, fields: [
        { key: "gambler", type: "seat", told: true, required: true, nightScope: "first" },
        { key: "count", type: "number", told: true, required: true, nightScope: "later" },
      ] },
    },
  };
  const rows = (player, phase, scope = "all", records = []) => Object.fromEntries(
    buildRoleInfoForm({ abilityData, roleInfo: { records }, player: { status: "alive", ...player }, game: phase, scope })
      .rows.map((row) => [row.phaseNumber, row.cells.map(({ field }) => field.key + (field.required ? "!" : "") + (field.told ? "+" : ""))]));
  const night = (phaseNumber) => ({ phaseType: "night", phaseNumber });
  const entry = ["seat", "gambler!+", "count"];
  const later = ["seat!", "count!+"];

  assert.deepEqual(rows({}, night(3)), { 1: ["gambler!+"], 2: later, 3: later });
  for (const scope of ["current", "all"]) {
    assert.deepEqual(rows({ newRoleFirstNight: true, newRoleNight: 3 }, night(3), scope)[3], entry, scope);
    assert.deepEqual(rows({ newRoleFirstNight: true }, night(3), scope)[3], entry, "a save from before newRoleNight: " + scope);
  }
  // The mark is cleared at dawn; what was left blank can still be filled in, and later nights are ordinary ones.
  assert.deepEqual(rows({ newRoleFirstNight: false, newRoleNight: 3 }, night(4)), { 1: ["gambler!+"], 2: later, 3: entry, 4: later });
  assert.deepEqual(rows({ newRoleFirstNight: true, newRoleNight: 4 }, { phaseType: "day", phaseNumber: 3 })[3], later, "changed by day: the coming night");
  // 画家 is asked by day too: the first day is no first night.
  const cross = structuredClone(abilityData);
  Object.assign(cross.abilityMeta, { phaseTiming: "special", usagePattern: "variable" });
  const asked = (phase) => buildRoleInfoForm({ abilityData: cross, roleInfo: { records: [] }, player: { status: "alive" }, game: phase }).rows
    .flatMap((row) => row.cells.map(({ field }) => field.key));
  assert.ok(asked({ phaseType: "day", phaseNumber: 1 }).includes("seat"));
  assert.ok(!asked(night(1)).includes("seat"));
  // The record of the public claim is not the true role's.
  assert.deepEqual(rows({ claim: "共情者", trueRole: "勒西弗", newRoleNight: 3 }, night(3))[3], later);
  // Recorded, then the role changed again: the answer stays in its night.
  const recorded = [{ ...night(3), targetEntries: [], resultEntries: [{ gambler: "5" }] }];
  assert.deepEqual(rows({ newRoleNight: 5 }, night(5), "all", recorded)[3], ["seat!", "gambler!+", "count!+"]);

  // A role with one first night only, and an ability gained later.
  const once = structuredClone(abilityData);
  Object.assign(once.abilityMeta, { phaseTiming: "first_night", usagePattern: "once" });
  const sheet = buildRoleInfoForm({ abilityData: once, roleInfo: { records: [] }, player: { status: "alive", newRoleNight: 3 }, game: { phaseType: "day", phaseNumber: 3 } });
  assert.ok(sheet.rows.some((row) => row.phaseNumber === 3 && row.cells.some(({ field }) => field.key === "gambler")));
  const acquired = buildAcquiredRecordForm({ abilityData, record: { ...night(3), roleInfo: { targetEntries: [], resultEntries: [] } }, game: night(3) });
  assert.deepEqual(acquired.rows[0].cells.map(({ field }) => field.key), ["seat", "gambler", "count"]);
});

test("role data: what is settled once is asked once, the nightly part keeps its own row every phase", async (t) => {
  const yaml = require("js-yaml");
  const roleDir = path.resolve(__dirname, "../backend/data/library/roles");
  const files = fs.readdirSync(roleDir);
  const roleOf = (id) => yaml.load(fs.readFileSync(path.join(roleDir, files.find((name) => name.startsWith(`${id}-`))), "utf8"));
  const abilityOf = (id) => roleOf(id).abilityData;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-role-once-"));
  const previousDocument = global.document;
  global.document = { querySelector: () => null };
  t.after(async () => {
    global.document = previousDocument;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const { buildRoleInfoForm } = await import(pathToFileURL(path.join(directory, "notes/notes-role-info-form.js")).href);
  const rows = (id, records, phaseType, phaseNumber) =>
    buildRoleInfoForm({ abilityData: abilityOf(id), roleInfo: { records }, player: { status: "alive" }, game: { phaseType, phaseNumber }, scope: "all" })
      .rows.map((row) => [`${row.phaseType} ${row.phaseNumber}`, ...row.cells.filter(({ field }) => !field.legacyOnly).map(({ field, value }) => `${field.key}=${value}`)]);
  const record = (phaseType, phaseNumber, targetEntries, resultEntries = [{}]) => ({ phaseType, phaseNumber, targetEntries, resultEntries });

  // 侏儒: the player announced on joining is not asked for again after every later nomination.
  assert.deepEqual(rows("r741", [record("night", 1, [{}], [{ seat: "4" }])], "day", 2),
    [["night 1", "kill_seat=", "seat=4"], ["day 2", "kill_seat="]]);
  // 弗兰肯斯坦: three players on the first night, a guess every day.
  assert.deepEqual(rows("r619", [record("night", 1, [{ seat1: "1", seat2: "2", seat3: "3" }])], "day", 2),
    [["night 1", "seat1=1", "seat2=2", "seat3=3", "ability=", "guess=", "feedback="], ["day 2", "ability=", "guess=", "feedback="]]);
  // 方士: the number chosen on the first night, what is learnt on the night it names.
  assert.deepEqual(rows("r594", [record("night", 1, [{ number: "3" }])], "night", 3),
    [["night 1", "number=3", "roles="], ["night 3", "roles="]]);
  // 半巫妖: several deaths and the one swap of that night share a row; saves from before had one row per death.
  const lich = (...entries) => rows("r519", [record("night", 2, entries, [])], "night", 2);
  assert.deepEqual(lich({ seat1: "1", seat2: "2", swap1: "5", swap2: "6" }),
    [["night 2", "seat1=1", "seat2=2", "seat3=", "seat4=", "swap1=5", "swap2=6"]]);
  assert.deepEqual(lich({ seat: "1", swap1: "5", swap2: "6" }, { seat: "2" }).map((row) => row.slice(1, 2).concat(row.slice(5))),
    [["seat1=1", "swap1=5", "swap2=6"], ["seat1=2", "swap1=", "swap2="]]);
  // 点指兵兵: any number of players each night; how many must be chosen is known from the second night on.
  assert.deepEqual(rows("r524", [record("night", 1, [{ seat: "2" }, { seat: "3" }], [])], "night", 2).map((row) => [row[0], row[1], row.at(-1)]),
    [["night 1", "seat1=2", "seat5="], ["night 1", "seat1=3", "seat5="], ["night 2", "seat1=", "count="]]);
  // Two parts, one of the first night and one of the nights after it: 盟主 picks two players who then attack, 影子侍从
  // learns an ability and may poison again, 天气之子 chooses the weather every night but attacks from the second on.
  assert.deepEqual(rows("r722", [], "night", 2), [["night 1", "seat1=", "seat2="], ["night 2", "attack1=", "attack2="]]);
  assert.deepEqual(rows("r718", [], "night", 2), [["night 1", "seat=", "role="], ["night 2", "second_seat="]]);
  assert.deepEqual(rows("r599", [], "night", 2).map((row) => row.includes("seat=")), [false, true]);
  // 妖狐 and 梅花 learn something on the first night; what a death sets off later is written on the night it happens.
  assert.deepEqual(rows("r430", [], "night", 2), [["night 1", "seat1=", "seat2="], ["night 2", "turned_seat="]]);
  assert.deepEqual(rows("r646", [], "night", 2), [["night 1", "role="], ["night 2", "grown_seat="]]);
  // What their own death sets off can be written down once they are dead.
  for (const id of ["r364", "r430", "r646"]) {
    const { abilityData, notesRules } = roleOf(id);
    const sheet = buildRoleInfoForm({ abilityData, roleInfo: { records: [] }, player: { status: "night-dead" }, game: { phaseType: "day", phaseNumber: 3 }, afterDeath: notesRules?.afterDeath });
    assert.ok(sheet.rows.some((row) => row.phaseNumber === 3 && row.cells.some(({ field }) => /^(new|turned|grown)_seat$/.test(field.key))), id);
  }
});
