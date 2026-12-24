// 每日推理的提示、讲解和入口卡片。提示和讲解都是现算的，所以拿整个题库来查：说的话必须是真的，读得通。
import assert from "node:assert/strict";
import test from "node:test";

import { PUZZLES } from "../frontend/scripts/puzzle/puzzle-bank.js";
import { currentStreak, dayOfPuzzle, describeDay, puzzleIndex, starsOf } from "../frontend/scripts/puzzle/puzzle-days.js";
import { giveHints, rebut, rebutOthers, surveyClaims, verdicts } from "../frontend/scripts/puzzle/puzzle-explain.js";
import { readPuzzle } from "../frontend/scripts/puzzle/puzzle-format.js";
import { ROLES, roleName } from "../frontend/scripts/puzzle/puzzle-roles.js";
import { solve, wrongIfSober } from "../frontend/scripts/puzzle/puzzle-solver.js";
import { tellInfo, tellTimeline } from "../frontend/scripts/puzzle/puzzle-text.js";
import { renderBrief, renderExplanation, renderHints, shareText } from "../frontend/scripts/puzzle/puzzle-view.js";

const bank = PUZZLES.map((line, index) => {
  const puzzle = readPuzzle(line);
  return { name: `第 ${index + 1} 题 ${line}`, puzzle, world: solve(puzzle)[0] };
});
const BROKEN = /undefined|NaN|null|\[object|。。|，，|，。|：。| {2}|「」/;
const readable = (text, name) => assert.doesNotMatch(text, BROKEN, `${name}：${text}`);

test("三条提示都是真的，一条比一条直接", () => {
  const starts = new Set();
  for (const { name, puzzle, world } of bank) {
    const [start, witness, minion] = giveHints(puzzle, world);
    [start, witness, minion].forEach((hint) => readable(hint, name));
    const honest = verdicts(puzzle, world).filter(({ kind }) => kind === "good").map(({ seat }) => seat);
    assert.ok(honest.includes(Number(/^(\d) 号是善良玩家，说的是真话。$/.exec(witness)[1])), name);
    assert.equal(minion, `${world.minion} 号是爪牙${puzzle.minions.length > 1 ? `，角色是${roleName(world.minionRole)}` : ""}。`);

    const { sound, together } = surveyClaims(puzzle);
    const [, liar] = /^先看 (\d) 号：不管谁是恶魔/.exec(start) || [];
    const [, a, b] = /^先看 (\d) 号和 (\d) 号：/.exec(start) || [];
    if (liar) {
      assert.equal(sound[liar], 0, name);
      assert.ok(!honest.includes(Number(liar)), name);
    } else if (a) {
      assert.ok(!together(+a, +b) && !(honest.includes(+a) && honest.includes(+b)), name);
    }
    if (/一定是邪恶玩家|一定有邪恶玩家/.test(start)) {
      const named = [liar, a, b].filter(Boolean).map(Number);
      assert.ok(named.includes(world.demon) || named.includes(world.minion), `${name}：${start}`);
    }
    starts.add(liar ? "一个人不可能是真的" : a ? "两个人不可能都是真的" : "没有明显的入手处");
  }
  assert.ok(starts.size >= 2, [...starts].join());
});

test("揭晓：每个人一句话，身份和真相一致，信息错了的都说明错在哪里", () => {
  const seen = new Set();
  for (const { name, puzzle, world } of bank) {
    const told = verdicts(puzzle, world);
    assert.equal(told.length, puzzle.size);
    for (const { seat, role, kind, text } of told) {
      readable(text, name);
      seen.add(kind);
      assert.equal(role, world.roles[seat - 1], name);
      const expected = seat === world.demon ? "demon" : seat === world.minion ? "minion" : seat === world.drunk ? "drunk"
        : Object.values(world.poisoned).includes(seat) ? "poisoned" : "good";
      assert.equal(kind, expected, name);
      if (kind === "poisoned") {
        const nights = Object.keys(world.poisoned).filter((night) => world.poisoned[night] === seat);
        const wrong = new Set(wrongIfSober(puzzle, world, seat).map(({ night }) => String(night)));
        assert.deepEqual([...wrong].sort(), nights, `${name}：哪几夜中毒，就是哪几夜的话不对`);
        assert.match(text, /^第 [\d、]+ 夜中毒。.+。$/, name);
      }
    }
  }
  assert.deepEqual([...seen].sort(), ["demon", "drunk", "good", "minion", "poisoned"]);
});

test("别的答案都说得出哪里不对，正确答案没有对不上的地方", () => {
  for (const { name, puzzle, world } of bank) {
    assert.deepEqual(rebut(puzzle, world.demon, world.minion).problems, [], name);
    const seats = puzzle.claims.map((_, index) => index + 1);
    for (const demon of seats) for (const minion of seats) {
      if (demon === minion || (demon === world.demon && minion === world.minion)) continue;
      const { setting, problems } = rebut(puzzle, demon, minion);
      assert.ok(problems.length > 0, `${name}：恶魔 ${demon} 爪牙 ${minion}`);
      [setting, ...problems].forEach((text) => readable(text, name));
    }
    const others = rebutOthers(puzzle, world);
    const alive = seats.filter((seat) => !puzzle.events.some((event) =>
      event.seat === seat && (event.type === "death" || event.type === "execution")
      || (event.type === "virgin" && event.hit && event.by === seat)));
    assert.deepEqual(others.map(({ demon }) => demon), alive, name);
    assert.ok(others.every(({ demon, minion }) => demon !== world.demon || minion !== world.minion), name);
    readable(renderExplanation(puzzle, world, others).replace(/\s+/g, " "), name);
  }
});

test("题面每句话都读得通；玩法说明只写这道题用得上的", () => {
  for (const { name, puzzle } of bank) {
    puzzle.claims.forEach(({ role, info }) => info.forEach((each) => {
      const text = tellInfo(each, role);
      assert.ok(text.length > 4, name);
      readable(text, name);
    }));
    tellTimeline(puzzle).forEach(({ when, events }) => [when, ...events].forEach((text) => readable(text, name)));
    const brief = renderBrief(puzzle);
    readable(brief.replace(/\s+/g, " "), name);
    const mentions = (text) => brief.includes(text);
    assert.equal(mentions("投毒者每晚让一个人中毒"), puzzle.minions.includes("poisoner"), name);
    assert.equal(mentions("间谍可能被当作善良玩家"), puzzle.minions.includes("spy"), name);
    assert.equal(mentions("红鲱鱼"), puzzle.claims.some(({ role }) => role === "fortune-teller"), name);
    assert.equal(mentions("酒鬼以为自己是某个镇民"), puzzle.size > 7 || puzzle.minions.includes("baron"), name);
  }
});

test("没有题目用到页面说不清楚的角色", () => {
  const claimed = new Set(bank.flatMap(({ puzzle }) => puzzle.claims.map(({ role }) => role)));
  assert.ok(![...claimed].some((role) => role === "drunk" || ["minion", "demon"].includes(ROLES[role].type)), "没有人会自称酒鬼或坏人");
  assert.equal(claimed.size, 16, "其余的角色都出过场");
});

test("日期：第几题、难度、跨年、闰日，乱写的不认", () => {
  assert.equal(puzzleIndex("2026-12-21"), 0);
  assert.equal(puzzleIndex("2026-12-20"), -1);
  assert.equal(puzzleIndex("2027-12-21"), 365);
  for (const wrong of ["2027-02-31", "2027-02-29", "2026-13-01", "2026-1-1", "", undefined, "2026-12-25T00:00"]) assert.ok(Number.isNaN(puzzleIndex(wrong)), String(wrong));
  for (let index = 0; index < 1000; index += 1) assert.equal(puzzleIndex(dayOfPuzzle(index)), index);
  assert.deepEqual(describeDay("2028-02-29"), { date: "2 月 29 日", weekday: "周二" });
  assert.deepEqual(describeDay("2026-12-01"), { date: "12 月 1 日", weekday: "周二" }, "第一题之前的日子也能算星期几");
  assert.equal(starsOf("2027-01-03"), 3);
  assert.equal(currentStreak([], "2026-12-25"), 0);
  assert.equal(currentStreak(["2026-12-23", "2026-12-24"], "2026-12-25"), 2, "今天还没做，昨天为止连着两天");
  assert.equal(currentStreak(["2026-12-23", "2026-12-24", "2026-12-25"], "2026-12-25"), 3);
  assert.equal(currentStreak(["2026-12-22", "2026-12-23"], "2026-12-25"), 0, "昨天断了");
  assert.equal(currentStreak(["2026-12-31", "2027-01-01"], "2027-01-01"), 2);
});

test("分享的文字不透露答案", () => {
  for (const { name, puzzle, world } of bank.slice(0, 14)) {
    const text = shareText({ day: "2026-12-25", progress: { tries: 3, hints: 1, solved: "2026-12-25" }, streak: 4, onTime: true, url: "https://site.example/puzzle?day=2026-12-25" });
    assert.equal(text, "血染钟楼每日推理 · 第 5 题（12 月 25 日，★★）\n第 3 次答对，看了 1 条提示，连续 4 天\nhttps://site.example/puzzle?day=2026-12-25", name);
    assert.ok(renderHints(giveHints(puzzle, world), 1).includes("看第 2 条提示"));
  }
});
