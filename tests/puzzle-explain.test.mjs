// 每日推理的提示、讲解和入口卡片。提示和讲解都是现算的，所以拿整个题库来查：说的话必须是真的，读得通。
import assert from "node:assert/strict";
import test from "node:test";

import { PUZZLES } from "../frontend/scripts/puzzle/puzzle-bank.js";
import { currentStreak, dayOfPuzzle, describeDay, puzzleIndex, starsOf } from "../frontend/scripts/puzzle/puzzle-days.js";
import { giveHints, rebut, rebutOthers, surveyClaims, verdicts } from "../frontend/scripts/puzzle/puzzle-explain.js";
import { readPuzzle } from "../frontend/scripts/puzzle/puzzle-format.js";
import { ROLES, roleName } from "../frontend/scripts/puzzle/puzzle-roles.js";
import { bestCase, judge, solve, wrongIfSober } from "../frontend/scripts/puzzle/puzzle-solver.js";
import { tellInfo, tellTimeline } from "../frontend/scripts/puzzle/puzzle-text.js";
import { listDead, renderBrief, renderExplanation, renderHints, renderRebuttal, renderSeats, shareText } from "../frontend/scripts/puzzle/puzzle-view.js";
import { stands } from "./fixtures/puzzle-brute-force.mjs";
import { soundsWrong, wrongFacts } from "./fixtures/puzzle-facts.mjs";

const bank = PUZZLES.map((line, index) => {
  const puzzle = readPuzzle(line);
  return { name: `第 ${index + 1} 题 ${line}`, puzzle, world: solve(puzzle)[0] };
});
const BROKEN = /undefined|NaN|null|\[object|。。|，，|，。|：。| {2}|「」/;
const readable = (text, name) => assert.doesNotMatch(text, BROKEN, `${name}：${text}`);
const used = new Set(); // 核对事实时遇到过的说法，见 fixtures/puzzle-facts.mjs
// 「谁怎么说、怎么做，可是……」说的是几号。
const speakerOf = (text) => Number(/^[^\d]+ (\d) 号(?:第 \d 夜)?(?:说|守护|打中|被处决)/.exec(text)?.[1]);
// 题目 + 「恶魔 爪牙 爪牙角色 酒鬼」 → 那个假设下的真相，不管别的答案说不说得通。
function assume(line, text) {
  const [demon, minion, code, drunk] = text.split(" ");
  const minionRole = Object.keys(ROLES).find((key) => ROLES[key].code === code);
  const puzzle = readPuzzle(line);
  const { world, problems } = judge(puzzle, { demon: +demon, minion: +minion, minionRole, drunk: +drunk });
  assert.deepEqual(problems, [], `${line}：${text} 应该说得通`);
  return { puzzle, world };
}

test("三条提示都是真的，一条比一条直接", () => {
  const starts = new Set();
  for (const { name, puzzle, world } of bank) {
    const [start, witness, minion] = giveHints(puzzle, world);
    [start, witness, minion].forEach((hint) => readable(hint, name));
    const honest = verdicts(puzzle, world).filter(({ kind }) => kind === "good").map(({ seat }) => seat);
    const { sound, together } = surveyClaims(puzzle);
    const seen = Number(/^(\d) 号是善良玩家，说的是真话。$/.exec(witness)[1]);
    assert.ok(honest.includes(seen), name);
    assert.equal(sound[seen], Math.min(...honest.map((seat) => sound[seat])), `${name}：挑最能排除别的可能的那个人`);
    assert.equal(minion, `${world.minion} 号是爪牙${puzzle.minions.length > 1 ? `，角色是${roleName(world.minionRole)}` : ""}。`);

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

test("第一条提示：一个人不可能是真的、两个人不可能都是真的、都没有时挑最能排除的；除了坏人还可能是谁", () => {
  const start = (line, demon, minion) => {
    const puzzle = readPuzzle(line);
    const { world, problems } = bestCase(puzzle, demon, minion);
    assert.deepEqual(problems, [], line);
    return giveHints(puzzle, world)[0];
  };
  assert.equal(start("71w C12 R V K S Y M", 1, 6), "先看 1 号：不管谁是恶魔，1 号说的都不可能是真的。1 号一定是邪恶玩家。");
  assert.equal(start("71p C12 R V K S Y M", 1, 6), "先看 1 号：不管谁是恶魔，1 号说的都不可能是真的。1 号要么是邪恶玩家，要么中了毒。");
  assert.equal(start("81w C12 R V K S Y M L", 6, 7), "先看 1 号：不管谁是恶魔，1 号说的都不可能是真的。1 号要么是邪恶玩家，要么是酒鬼。");
  assert.equal(start("81p C12 R V K S Y M L", 6, 7), "先看 1 号：不管谁是恶魔，1 号说的都不可能是真的。1 号要么是邪恶玩家，要么中了毒或是酒鬼。");
  assert.equal(start("71pn b t t C12 V K S", 4, 2), "先看 4 号：不管谁是恶魔，4 号说的都不可能是真的。4 号要么是邪恶玩家，要么是酒鬼。", "外来者这么多，爪牙只能是男爵，不会有人中毒");
  assert.equal(start("81w W R S V t K Y M / x15", 4, 5), "先看 5 号：不管谁是恶魔，5 号都不可能是能力正常的圣徒。5 号一定是邪恶玩家。", "自称外来者的不会是酒鬼");
  assert.equal(start("72w U25w R S V K Y M / x15", 6, 5), "先看 1 号和 5 号：两个人说的不可能都是真的。其中一定有邪恶玩家。");
  assert.equal(start("82p U25p R S V K Y M L / x15", 6, 5), "先看 1 号和 5 号：两个人说的不可能都是真的。要么有人说谎，要么有人中了毒或是酒鬼。");
  assert.equal(start("71w W W V K S Y M", 1, 6), "先看 1 号和 2 号：同一个角色不会发给两个人，其中一定有邪恶玩家。");
  assert.equal(start("71w V R K C10 S Y M", 3, 6), "先看 4 号：如果 4 号说的是真话，能排除的情况最多。");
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
      const executed = puzzle.events.some(({ type, by, hit }) => type === "virgin" && hit && by === seat);
      if (kind === "minion") assert.equal(text.includes("所以立刻被处决"), executed, `${name}：爪牙提名贞洁者就被处决，要说明原因`);
      if (kind === "poisoned" || kind === "drunk") {
        assert.equal(text.match(/。/g).length - 1, wrongIfSober(puzzle, world, seat).length, `${name}：错了几处就说几处，${text}`);
      }
    }
  }
  assert.deepEqual([...seen].sort(), ["demon", "drunk", "good", "minion", "poisoned"]);
});

test("揭晓的每种说法：酒鬼和中毒的人只说发生了什么，不说本来应该怎样", () => {
  const cases = [
    ["71w W R V K S Y M", "6 7 w 0", 6, "demon", "假扮镇长。"],
    ["71w W R V K S Y M", "6 7 w 0", 7, "minion", "假扮僧侣。"],
    ["71s W R V K S Y M / v173+", "6 7 s 0", 7, "minion", "假扮僧侣。提名贞洁者时被当作了镇民，所以立刻被处决。"],
    ["71s W R V K S Y M / v173-", "6 7 s 0", 7, "minion", "假扮僧侣。"],
    ["71w W R V K S Y M", "6 7 w 0", 2, "good", "身份是真的。"],
    ["81w W S V K Y M L R / v113-", "5 6 w 3", 3, "drunk", "以为自己是贞洁者。洗衣妇 1 号提名 3 号，却无事发生。"],
    ["71p W S V K Y M L / v113-", "5 6 p 0", 3, "poisoned", "第 1 夜中毒。洗衣妇 1 号提名 3 号，却无事发生。"],
    ["71p W R S V K Y M / s136", "6 7 p 0", 3, "poisoned", "第 1 夜中毒。对恶魔 6 号开枪，恶魔却没有死。"],
    ["81p W R S V t K Y M / x15", "6 7 p 0", 5, "poisoned", "第 1 夜中毒。被处决，游戏却没有结束。"],
    ["82w W R S V K Y M L / d25", "6 7 w 5", 5, "drunk", "以为自己是士兵。第 2 夜被恶魔杀死了。"],
    ["72p M22 R S V K Y W / d22", "6 7 p 0", 1, "poisoned", "第 2 夜中毒。第 2 夜守护了 2 号，2 号却在那一夜死了。"],
    ["81w W124S R S K C10 Y M L", "6 4 w 1", 1, "drunk", "以为自己是洗衣妇。得知「2、4 号里有一个是猎手」，其实两个都不是。"],
    ["81w W123S R S K C10 Y M L", "6 4 w 1", 1, "drunk", "以为自己是洗衣妇。"],
    ["82w F123+224- R S K V Y M W", "6 7 w 1", 1, "drunk", "以为自己是占卜师。第 1 夜得知「查 2、3 号：有恶魔」，其实两个都不是恶魔。"],
    ["72p F123+245+ R S K V Y M", "6 7 p 0", 1, "poisoned", "第 2 夜中毒。第 2 夜得知「查 4、5 号：有恶魔」，其实两个都不是恶魔，也都不是红鲱鱼。"],
    ["83p F123+224-323- R S K V Y M b", "6 7 p 0", 1, "poisoned", "第 3 夜中毒。第 3 夜得知「查 2、3 号：没有恶魔」，其实 3 号是红鲱鱼。"],
    ["72p E1222 S V K Y M W", "4 6 p 0", 1, "poisoned", "第 1、2 夜中毒。第 1 夜得知「存活的邻座里有 2 个邪恶玩家」，其实 2、7 号都是善良玩家。第 2 夜得知「存活的邻座里有 2 个邪恶玩家」，其实 2、7 号都是善良玩家。"],
    ["71s W124S R S K C10 Y M", "6 4 s 0", 1, "good", "说的是真话。4 号是间谍，被看成了猎手。"],
    ["81w I123w r S K C11 Y M V", "6 7 w 0", 1, "good", "说的是真话。2 号是陌客，被看成了红唇女郎。"],
    ["81w E11 r S K C11 Y M V", "6 7 w 0", 1, "good", "说的是真话。2 号是陌客，被当作了邪恶玩家。"],
    ["72s E1020 C10 S K V Y M", "6 7 s 0", 1, "good", "说的是真话。7 号是间谍，第 1 夜被当作了善良玩家。7 号是间谍，第 2 夜被当作了善良玩家。"],
    ["71s E10 C10 S K V Y M", "6 7 s 0", 2, "good", "说的是真话。7 号是间谍，被当作了善良玩家。"],
    ["71w F123+ R S K V Y M", "6 7 w 0", 1, "good", "说的是真话。2、3 号都不是恶魔，其中一个是红鲱鱼。"],
    ["72w F123+224- R S K V Y M", "6 7 w 0", 1, "good", "说的是真话。2、3 号都不是恶魔，3 号是红鲱鱼。"],
    ["81w F124+ R S r K V Y M", "7 8 w 0", 1, "good", "说的是真话。4 号是陌客，可能被当作恶魔。"],
  ];
  for (const [line, text, seat, kind, expected] of cases) {
    const { puzzle, world } = assume(line, text);
    const told = verdicts(puzzle, world)[seat - 1];
    assert.deepEqual([told.kind, told.text], [kind, expected], line);
    assert.deepEqual(wrongFacts(told.text, puzzle, world, seat, used), [], line);
  }
});

test("对不上的地方，每种说法都写对人、对夜晚、对理由；假设里写明中毒、酒鬼和红鲱鱼", () => {
  const cases = [
    ["71w W R V K S Y M / x11", 1, 2, "", "1 号已经死了，恶魔还活着"],
    ["71w W W V K S Y M", 6, 7, "", "1 号和 2 号都是善良玩家，却都说自己是洗衣妇"],
    ["71w W b V K S Y M", 6, 7, "", "这一局没有外来者，善良玩家里却有 1 名（2 号）"],
    ["91w W R V K S Y M L C10", 6, 7, "9 号是酒鬼", "应该有 2 名外来者，善良玩家里却有 1 名（9 号）"],
    ["82w M S R U28L K Y W L100- / x18", 6, 7, "", "应该有 1 名外来者，善良玩家里却一名也没有"],
    ["71w W R V K S Y M / v113+", 3, 7, "", "提名 3 号的人立刻被处决，3 号只能是真的贞洁者"],
    ["71w W R V K S Y M / v113+", 6, 1, "", "1 号提名贞洁者就被处决，只能是镇民或间谍"],
    ["71w W R V K S Y M / v113-", 6, 7, "", "洗衣妇 1 号提名贞洁者 3 号，应该立刻被处决，却无事发生"],
    ["71w W R S V K Y M / s136", 6, 7, "", "猎手 3 号打中了恶魔 6 号，恶魔却没有死"],
    ["81w W R S V t K Y M / x15", 6, 7, "", "圣徒 5 号被处决，邪恶阵营应该获胜，游戏却没有结束"],
    ["72w W R S V K Y M / d25", 6, 7, "", "恶魔杀不死士兵，士兵 5 号却在第 2 夜死了"],
    ["72w M22 R S V K Y W / d22", 6, 7, "", "僧侣 1 号第 2 夜守护了 2 号，2 号却在那一夜死了"],
    ["71w W124S R S K C10 Y M", 6, 4, "", "洗衣妇 1 号说「2、4 号里有一个是猎手」，可是两个都不是"],
    ["71wn L100- b t K S Y M", 6, 7, "7 号是男爵", "图书管理员 1 号说「没有外来者在场」，可是 2、3 号是外来者"],
    ["71w C11 R V K S Y M", 3, 6, "", "厨师 1 号说「有 1 对邪恶玩家坐在一起」，可是恶魔和爪牙没有坐在一起"],
    ["71w C10 R V K S Y M", 3, 4, "", "厨师 1 号说「没有邪恶玩家坐在一起」，可是恶魔和爪牙坐在一起"],
    ["81w C12 r V K S Y M L", 5, 6, "", "厨师 1 号说「有 2 对邪恶玩家坐在一起」，可是最多只有 1 对"],
    ["71w E12 S V K Y M W", 4, 6, "", "共情者 1 号说「存活的邻座里有 2 个邪恶玩家」，可是 2、7 号都是善良玩家"],
    ["71w E12 S V K Y M W", 7, 4, "", "共情者 1 号说「存活的邻座里有 2 个邪恶玩家」，可是最多只有 1 个"],
    ["71w E10 S V K Y M W", 7, 4, "", "共情者 1 号说「存活的邻座里有 0 个邪恶玩家」，可是 7 号是邪恶玩家"],
    ["71w E10 S V K Y M W", 7, 2, "", "共情者 1 号说「存活的邻座里有 0 个邪恶玩家」，可是 2、7 号都是邪恶玩家"],
    ["72w F123+223- R S K V Y M", 6, 7, "2 号或 3 号是红鲱鱼", "占卜师 1 号第 2 夜说「查 2、3 号：没有恶魔」，可是 2 号或 3 号是红鲱鱼"],
    ["72w F123+245+ R S K V Y M", 6, 7, "2 号或 3 号是红鲱鱼", "占卜师 1 号第 2 夜说「查 4、5 号：有恶魔」，可是两个都不是恶魔，也都不是红鲱鱼"],
    ["72w F126- R S K V Y M", 6, 7, "", "占卜师 1 号第 1 夜说「查 2、6 号：没有恶魔」，可是 6 号就是恶魔"],
    ["72w U25w R S V K Y M / x15", 6, 7, "", "送葬者 1 号第 2 夜说「被处决的 5 号是红唇女郎」，可是 5 号是士兵"],
    ["72w W R26Y S V K Y M / d22", 6, 7, "", "守鸦人 2 号第 2 夜说「查看 6 号：是镇长」，可是 6 号是小恶魔"],
    ["81w F135+ r R S r K V Y", 7, 8, "", "2 号和 5 号都是善良玩家，却都说自己是陌客", "应该有 1 名外来者，善良玩家里却有 2 名（2、5 号）"],
    ["72s F123+234- R S K V Y M", 6, 2, "间谍被当成了红鲱鱼"],
    ["72sn F123+234- R S K V Y M", 6, 2, "2 号是间谍，间谍被当成了红鲱鱼"],
    ["81pn E12 S V K Y M W r", 4, 6, "6 号是投毒者，第 1 夜 1 号中毒"],
    ["82pn E1222 C10 V K Y M W r / x13", 4, 6, "6 号是投毒者，第 1 夜 1 号中毒，第 2 夜 1 号中毒"],
    ["81w E12 S V K Y M W R", 4, 6, "1 号是酒鬼"],
  ];
  for (const [line, demon, minion, setting, ...problems] of cases) {
    const puzzle = readPuzzle(line);
    const told = rebut(puzzle, demon, minion);
    assert.deepEqual([told.setting, ...told.problems], [setting, ...problems], line);
    const facts = told.problems.flatMap((text) => wrongFacts(text, puzzle, bestCase(puzzle, demon, minion).world, speakerOf(text), used));
    assert.deepEqual(facts, [], line);
  }
});

test("对不上的地方一处不多、一处不少：全去掉就说得通，留下哪一处都不行（用暴力枚举的那份求解器查）", () => {
  let checked = 0;
  for (const { name, puzzle } of bank.filter((_, index) => index % 5 === 0)) {
    for (const demon of puzzle.claims.map((_, index) => index + 1)) {
      const { world, problems } = bestCase(puzzle, demon, (demon % puzzle.size) + 1);
      // 去掉一条信息、一次没有结果的提名或开枪，别的事都不变；身份和人数对不上的没法这样去掉。
      if (!problems.length || problems.some(({ kind }) => !["info", "guard", "virgin", "slayer"].includes(kind))) continue;
      const without = (list) => ({
        ...puzzle,
        claims: puzzle.claims.map((claim) => ({ ...claim, info: claim.info.filter((info) => !list.some((each) => each.info === info)) })),
        events: puzzle.events.filter((event) => !list.some((each) => each.event === event)),
      });
      const text = `${name}：恶魔 ${demon} 爪牙 ${world.minion}`;
      assert.ok(stands(without(problems), world), text);
      problems.forEach((kept) => assert.ok(!stands(without(problems.filter((each) => each !== kept)), world), text));
      checked += 1;
    }
  }
  assert.ok(checked > 100, String(checked));
});

test("别的答案都说得出哪里不对，正确答案没有对不上的地方", () => {
  for (const { name, puzzle, world } of bank) {
    assert.deepEqual(rebut(puzzle, world.demon, world.minion).problems, [], name);
    const seats = puzzle.claims.map((_, index) => index + 1);
    const fewest = {}; // 恶魔是谁 → 最少有几处对不上
    for (const demon of seats) for (const minion of seats) {
      if (demon === minion || (demon === world.demon && minion === world.minion)) continue;
      const { setting, problems } = rebut(puzzle, demon, minion);
      assert.ok(problems.length > 0, `${name}：恶魔 ${demon} 爪牙 ${minion}`);
      fewest[demon] = Math.min(fewest[demon] ?? Infinity, problems.length);
      [setting, ...problems].forEach((text) => readable(text, name));
    }
    const others = rebutOthers(puzzle, world);
    const alive = seats.filter((seat) => !puzzle.events.some((event) =>
      event.seat === seat && (event.type === "death" || event.type === "execution")
      || (event.type === "virgin" && event.hit && event.by === seat)));
    assert.deepEqual(others.map(({ demon }) => demon), alive, name);
    others.forEach(({ demon, problems }) => assert.equal(problems.length, fewest[demon], `${name}：挑最说得通的爪牙来比`));
    assert.ok(others.every(({ demon, minion }) => demon !== world.demon || minion !== world.minion), name);
    readable(renderExplanation(puzzle, world, others).replace(/\s+/g, " "), name);
  }
});

test("讲解说的都是事实：谁是什么身份、谁挨着谁、几个坏人，每句都和假设的身份对得上", () => {
  for (const { name, puzzle, world } of bank) {
    for (const { seat, kind, text } of verdicts(puzzle, world)) {
      assert.deepEqual(wrongFacts(text, puzzle, world, seat, used), [], `${name}：${seat} 号，${text}`);
      if (kind === "good") assert.equal(/被看成了|被当作|红鲱鱼/.test(text), soundsWrong(puzzle, world, seat), `${name}：${seat} 号说的是真话，听起来却不对的要说明原因，${text}`);
      if (kind === "poisoned" || kind === "drunk") assert.doesNotMatch(text, /应该/, `${name}：能力没有起作用，${text}`);
    }
    puzzle.claims.forEach((_, demon) => puzzle.claims.forEach((_, minion) => {
      if (demon === minion) return;
      const assumed = bestCase(puzzle, demon + 1, minion + 1).world;
      const { setting, problems } = rebut(puzzle, demon + 1, minion + 1);
      assert.deepEqual(wrongFacts(setting, puzzle, assumed, 0, used), [], `${name}：${setting}`);
      assert.deepEqual([/号是酒鬼/, /红鲱鱼/].map((pattern) => pattern.test(setting)), [assumed.drunk > 0, assumed.herrings.length > 0], `${name}：${setting}`);
      assert.equal(setting.split("中毒").length - 1, Object.keys(assumed.poisoned).length, `${name}：${setting}`);
      problems.forEach((text) => assert.deepEqual(wrongFacts(text, puzzle, assumed, speakerOf(text), used), [], `${name}：${text}`));
    }));
  }
  assert.equal(used.size, 34, `每种说法都遇到过：${[...used].join("、")}`);
});

test("数大家的话有几种情况下是真的：靠中毒才说得通的不算", () => {
  // 共情者说两边都是坏人：只有 7 号和 2 号是恶魔和爪牙的两种情况。
  assert.equal(surveyClaims(readPuzzle("71p E12 S V K Y M W")).sound[1], 2);
});

test("对不上的地方太多时只列三处，写明还有几处", () => {
  const text = (problems) => renderRebuttal({ demon: 1, minion: 2, setting: "", problems }).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  assert.equal(text(["甲", "乙", "丙"]), "恶魔是 1 号、爪牙是 2 号的话，有 3 处对不上： 甲。 乙。 丙。");
  assert.equal(text(["甲", "乙", "丙", "丁", "戊"]), "恶魔是 1 号、爪牙是 2 号的话，有 5 处对不上： 甲。 乙。 丙。 还有 2 处没有列出来。");
});

test("题面照题目写：谁、几号、哪个角色、有没有、有几个", () => {
  const told = (line) => readPuzzle(line).claims.flatMap(({ role, info }) => info.map((each) => `${each.night}：${tellInfo(each, role)}`));
  assert.deepEqual(told("72w W123S L145b I167w C11 E1021 U25K F123+245-"), [
    "1：2、3 号里有一个是猎手", "1：4、5 号里有一个是管家", "1：6、7 号里有一个是红唇女郎", "1：有 1 对邪恶玩家坐在一起",
    "1：存活的邻座里有 0 个邪恶玩家", "2：存活的邻座里有 1 个邪恶玩家", "2：被处决的 5 号是士兵", "1：查 2、3 号：有恶魔", "2：查 4、5 号：没有恶魔",
  ]);
  assert.deepEqual(told("72w R25Y M24 L100- C10 C12 K Y"), ["2：查看 5 号：是镇长", "2：守护了 4 号", "1：没有外来者在场", "1：没有邪恶玩家坐在一起", "1：有 2 对邪恶玩家坐在一起"]);

  assert.deepEqual(listDead(readPuzzle("83w W R S V K Y M L / v124+ d25 x26 d37")), { 2: "第 1 天被处决", 5: "第 2 夜死亡", 6: "第 2 天被处决", 7: "第 3 夜死亡" });
  const cards = (line, dead = {}) => renderSeats(readPuzzle(line), dead).split("<li class=\"puzzle-seat").slice(1)
    .map((card) => card.split("<div class=\"puzzle-marks\"")[0].replace(/<\/(?:h3|li|p|small|span)>/g, " ").replace(/<[^>]+>|^[^>]*>/g, "").replace(/\s+/g, " ").trim());
  assert.deepEqual(cards("72w F123+245- r K S V Y W", { 2: "第 1 天被处决" }).slice(0, 3), [
    "1 号，自称 占卜师 第 1 夜 查 2、3 号：有恶魔 第 2 夜 查 4、5 号：没有恶魔", "2 号，自称 陌客 外来者 第 1 天被处决 没有得知信息", "3 号，自称 士兵 没有得知信息",
  ]);
  assert.equal(cards("71w F123+ R S K V Y M")[0], "1 号，自称 占卜师 查 2、3 号：有恶魔", "只过了一夜，不写第几夜");
});

test("玩法说明：人数、外来者有哪些、谁先谁后、中毒和酒鬼的例外，一条不少，用不上的不写", () => {
  const read = (line) => {
    const html = renderBrief(readPuzzle(line));
    return [/<p>(.*?)<\/p>/.exec(html)[1].replace(/<[^>]+>/g, ""), ...[...html.matchAll(/<li>(.*?)<\/li>/g)].map(([, rule]) => rule)];
  };
  assert.deepEqual(read("71w W R V K S Y M"), [
    "7 个人里有 1 名小恶魔和 1 名爪牙，爪牙是红唇女郎。善良玩家说真话，邪恶玩家随便编。谁是恶魔，谁是爪牙？",
    "善良玩家说真话：自己是什么角色、得知了什么，都照实说。邪恶玩家可以随便编。",
    "这一局有 5 名镇民、1 名爪牙和 1 名小恶魔，没有外来者。",
    "同一个角色不会发给两个人。",
    "开局的小恶魔还活着：死了的人不是恶魔，但可能是爪牙。",
    "座位围成一圈，7 号和 1 号相邻。",
    "红唇女郎在这里没有特别的作用。",
  ]);
  assert.deepEqual(read("83psn E101112 F123+224-345- r U25K V L124d M2435 S / v134+ d25 x26 d37"), [
    "8 个人里有 1 名小恶魔和 1 名爪牙，爪牙是投毒者、间谍或男爵。善良玩家说真话，邪恶玩家随便编。现在是第 3 天。谁是恶魔，谁是爪牙？",
    "善良玩家说真话：自己是什么角色、得知了什么，都照实说。邪恶玩家可以随便编。",
    "这一局有 5 名镇民、1 名外来者、1 名爪牙和 1 名小恶魔。爪牙是男爵的话，就是 3 名镇民、3 名外来者。",
    "外来者是管家、酒鬼、陌客和圣徒，大家自称的其他角色都是镇民。",
    "同一个角色不会发给两个人，酒鬼以为的那个角色也不会在场。",
    "开局的小恶魔还活着：死了的人不是恶魔，但可能是爪牙。恶魔夜里也可能杀自己的爪牙。",
    "座位围成一圈，8 号和 1 号相邻。共情者看的是两边最近的活人，不算死人。",
    "每一夜，恶魔杀人以后，共情者、占卜师、送葬者才得知信息。",
    "投毒者每晚让一个人中毒，到接下来的那个白天结束为止。中毒的人自己不知道，那时得到的信息可能是错的，能力也可能不起作用。投毒者一死，毒马上解除。",
    "酒鬼以为自己是某个镇民，其实没有能力，得到的信息可能是错的。别人得知他的角色时，得知的是「酒鬼」。",
    "间谍可能被当作善良玩家，被看成某个镇民或外来者。",
    "陌客可能被当作邪恶玩家，被看成某个爪牙或恶魔。",
    "占卜师有一个「红鲱鱼」：有一名善良玩家每次都会被当作恶魔，整局都是同一个人。",
    "贞洁者第一次被提名时，提名的人是镇民就立刻被处决，中了毒的镇民也一样。酒鬼不是镇民，提名了也没事。",
  ]);
  const chooseDead = "夜里没有人死，也可能是恶魔选了已经死了的人。";
  assert.ok(read("73w W R V K S Y M / d23").includes(chooseDead), "第 2 夜死了人，第 3 夜没有");
  assert.ok(read("72w W R V K S Y M / x14").includes(chooseDead), "白天被处决的也是死人");
  assert.ok(!read("72w W R V K S Y M").includes(chooseDead), "还没有人死过，恶魔选不了死人");
  assert.ok(!read("73w W R V K S Y M / d23 d34").includes(chooseDead), "夜夜都有人死");
  const [, , , outsiders] = read("71w W b V K S Y M");
  assert.equal(outsiders, "外来者是管家、酒鬼、陌客和圣徒，大家自称的其他角色都是镇民。", "没有外来者的局，有人自称外来者也要能认出来");
  assert.equal(read("71w W R V K S Y M / v133-").pop(), "贞洁者第一次被提名时，提名的人是镇民就立刻被处决。");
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
    const claimed = (...roles) => puzzle.claims.some(({ role }) => roles.includes(role));
    const outsiders = puzzle.size > 7 || puzzle.minions.includes("baron");
    assert.equal(mentions("投毒者每晚让一个人中毒"), puzzle.minions.includes("poisoner"), name);
    assert.equal(mentions("间谍可能被当作善良玩家"), puzzle.minions.includes("spy"), name);
    assert.equal(mentions("红唇女郎在这里没有特别的作用"), puzzle.minions.includes("scarlet-woman"), name);
    assert.equal(mentions("红鲱鱼"), claimed("fortune-teller"), name);
    assert.equal(mentions("酒鬼以为自己是某个镇民"), outsiders, name);
    assert.equal(mentions("外来者是管家、酒鬼、陌客和圣徒"), outsiders || claimed("butler", "recluse", "saint"), name);
    assert.equal(mentions("恶魔杀人以后"), puzzle.day > 1 && claimed("empath", "fortune-teller", "undertaker"), name);
    assert.equal(mentions("贞洁者第一次被提名时"), puzzle.events.some(({ type }) => type === "virgin"), name);
    assert.equal(mentions("杀自己的爪牙"), puzzle.day > 1, name);
    const quiet = [2, 3].some((night) => night <= puzzle.day && !puzzle.events.some((event) => event.type === "death" && event.night === night)
      && puzzle.events.some((event) => (event.type === "death" && event.night < night) || ((event.type === "execution" || event.hit) && event.day < night)));
    assert.equal(mentions("恶魔选了已经死了的人"), quiet, name);
  }
});

test("发生过的事按时间排，没有死人的夜晚和没有处决的白天也写明", () => {
  const told = (line) => tellTimeline(readPuzzle(line)).map(({ when, events }) => `${when}：${events.join("，")}`);
  assert.deepEqual(told("73w E V S K Y W L / s135 x12 d37"), [
    "第 1 天：自称猎手的 3 号对 5 号开枪，没有人死，2 号被处决", "第 2 夜：没有人死亡", "第 2 天：没有人被处决", "第 3 夜：7 号死亡",
  ]);
  assert.deepEqual(told("72w E V S K Y W L / v112+ d23 v242-"), [
    "第 1 天：1 号提名自称贞洁者的 2 号，1 号立刻被处决", "第 2 夜：3 号死亡", "第 2 天：4 号提名自称贞洁者的 2 号，无事发生",
  ]);
  assert.deepEqual(told("71w E V S K Y W L"), []);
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
