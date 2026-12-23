// 已上架的板子：每晚都要选人的恶魔必须排进夜序，不然夜间向导没有他的步骤（scripts/lib/night-order.js）。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { findDemonsWithoutStep } = require("../scripts/lib/night-order");
const { openMarks, readRole, toDay } = require("./fixtures/guide-marks-page");

const SCRIPT_DIR = path.resolve(__dirname, "../backend/data/library/scripts");
const readScript = (id) => yaml.load(fs.readFileSync(path.join(SCRIPT_DIR, fs.readdirSync(SCRIPT_DIR).find((name) => name.startsWith(`${id}-`))), "utf8"));
const roleById = (ids) => new Map(ids.map((id) => [id, readRole(id)]));

test("a demon who chooses every night and is missing from the order is found", () => {
  const find = (roleIds, first, other) =>
    findDemonsWithoutStep({ roleIds, nightOrder: { first, other } }, roleById(roleIds)).map(({ role, night }) => `${role.name} ${night}`);
  assert.deepEqual(find(["r021", "r082", "r017"], ["r017"], ["r017", "r021"]), ["诺-达鲺 other"]);
  assert.deepEqual(find(["r082"], ["r017"], undefined), ["诺-达鲺 other"], "only a first night");
  assert.deepEqual(find(["r081"], [], ["r017"]), ["哈迪寂亚 other"], "「你可以选择」");
  assert.deepEqual(find(["r045"], [], ["r045"]), ["普卡 first"], "「每个夜晚，」 is every one");
  assert.deepEqual(find(["r021"], [], ["r021"]), []);
  // Not demons, demons who choose nobody at night (假面特工), and a board without an order.
  assert.deepEqual(find(["r017", "r038", "r464"], ["r021"], ["r021"]), []);
  assert.deepEqual(find(["r021"], [], []), []);
});

test("厄里斯的种子: each of its demons has a step, with the buttons for whom he poisons", async (t) => {
  const script = readScript("s043");
  const roles = [...new Set([...script.roleIds, ...script.nightOrder.first, ...script.nightOrder.other])].map(readRole);
  const open = (demon) => openMarks(t, {
    roles, scripts: [script], setup: { scriptMode: "script", scriptId: "s043", playerCount: 7 },
    seats: { 1: "哲学家", 2: "教授", 3: "女裁缝", 4: demon, 5: "投毒者", 6: "政客", 7: "邮差" },
  });
  const fang = await open("诺-达鲺");
  fang.choose("诺-达鲺", 1);
  assert.deepEqual(fang.rows(), ["1号 哲学家: 夜里死亡 没有死亡", "7号 邮差: 中毒 没有中毒", "3号 女裁缝: 中毒 没有中毒"]);

  const orela = await open("奥喇剌");
  orela.choose("奥喇剌", 6, 7);
  assert.deepEqual(orela.rows(), ["6号 政客: 夜里死亡 没有死亡", "7号 邮差: 中毒 没有中毒"]);

  const hadesia = await open("哈迪寂亚");
  hadesia.choose("哈迪寂亚", 1, 2, 3);
  assert.equal(hadesia.rows().length, 3);
  hadesia.mark(1, "夜里死亡");
  await toDay(hadesia);
  assert.equal(hadesia.status(1), "night-dead");
});
