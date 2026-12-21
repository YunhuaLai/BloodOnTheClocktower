const test = require("node:test");
const assert = require("node:assert/strict");
const share = import("../frontend/scripts/routes/team-share.js");
const team = {
  id: "abc", title: "周六\n新手局", mode: "线下", area: "静安区", fee: "AA",
  details: "某某路 88 号 3 楼", intro: "欢迎新人。".repeat(30),
  starts: "2030-01-05T11:00:00Z", ends: "2030-01-05T15:00:00Z",
  players: 5, capacity: 12, minimum: 7, goal: 10, host: "", review: true, script: "s001",
};
const url = "https://example.org/teams?id=abc";

test("recruitment text keeps to public fields on one line each", async () => {
  const { recruitText } = await share;
  const text = recruitText(team, url, "暗流涌动", "Asia/Shanghai");
  const lines = text.split("\n");
  assert.equal(lines[0], "【血染钟楼组队】周六 新手局");
  assert.match(lines[1], /^时间：1月5日（周六） 19:00–23:00$/);
  assert.ok(lines.includes("地点：线下 · 静安区"));
  assert.ok(lines.includes("剧本：暗流涌动"));
  assert.ok(lines.includes("人数：玩家 5/12，还差 2 人成团"));
  assert.ok(lines.includes("说书人：招募中，欢迎报名"));
  assert.ok(lines.includes("费用：AA"));
  assert.ok(lines.includes("报名需房主审核"));
  assert.ok(lines.find(l => l.startsWith("介绍：")).endsWith("…"));
  assert.equal(lines.at(-1), "报名：" + url);
  assert.ok(!text.includes(team.details));
});

test("recruitment text covers full, formed, voting and overnight teams", async () => {
  const { recruitText } = await share;
  const full = recruitText({ ...team, players: 12, host: "老王", fee: "", review: false, intro: "" }, url, "", "Asia/Shanghai");
  assert.match(full, /已满员，可报名候补/);
  assert.match(full, /说书人：老王/);
  assert.doesNotMatch(full, /费用|审核|介绍/);
  const formed = recruitText({ ...team, players: 8, script: "", candidates: ["s001", "s002"] }, url, "剧本待定", "Asia/Shanghai");
  assert.match(formed, /已成团，还剩 4 个空位/);
  assert.match(formed, /剧本：投票中（2 个候选）/);
  const night = recruitText({ ...team, ends: "2030-01-05T18:00:00Z" }, url, "暗流涌动", "Asia/Shanghai");
  assert.match(night, /时间：1月5日（周六） 19:00 – 1月6日（周日） 02:00/);
});
