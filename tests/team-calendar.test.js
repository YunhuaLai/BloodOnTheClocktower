const test = require("node:test");
const assert = require("node:assert/strict");
const calendar = import("../frontend/scripts/routes/team-calendar.js");
const team = {
  id: "abc", title: "周六新手局".repeat(9) + ",;\nEND:VEVENT", area: "静安区",
  details: "私人信息", mode: "线下", starts: "2030-01-01T23:00:00+08:00", ends: "2030-01-02T02:00:00+08:00",
};

test("calendar converts cross-midnight sessions and keeps private addresses out", async () => {
  const { teamCalendar } = await calendar;
  const data = teamCalendar(team, "https://example.org", 0);
  assert.ok(data.endsWith("END:VCALENDAR\r\n"));
  assert.ok(data.split("\r\n").every(line => Buffer.byteLength(line) <= 75));
  assert.match(data, /DTSTART:20300101T150000Z\r\nDTEND:20300101T180000Z/);
  assert.equal(data.split("\r\nEND:VEVENT").length, 2);
  assert.ok(data.replace(/\r\n /g,"").includes("\\,\\;\\nEND:VEVENT"));
  assert.ok(data.includes("https://example.org/teams?id=abc"));
  assert.ok(!data.includes(team.details));
});

test("conflicts include waiting list and exclude same, adjacent, removed and cancelled events", async () => {
  const { overlappingTeams } = await calendar;
  const others = [team, {id:"before", ends:team.starts}, {id:"after", starts:team.ends},
    {id:"cancel", cancelled:true}, {id:"gone", mine:"removed"}, {id:"wait", mine:"wait"},
    {id:"overlap", starts:"2030-01-01T17:00:00Z"}].map(t => ({...team,...t}));
  assert.deepEqual(overlappingTeams(team, others).map(t => t.id), ["wait","overlap"]);
});
