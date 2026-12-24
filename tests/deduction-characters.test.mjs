// Information that names a character: who would have to be it, against what they claim
// (checkers.js supposedHolders), and what that takes (explain-candidates.js holderCandidates).
import test from "node:test";
import assert from "node:assert/strict";
import { checkObservation, supposedHolders } from "../frontend/scripts/deduction/checkers.js";
import { findClaimGroups } from "../frontend/scripts/deduction/constraints.js";
import { COSTS } from "../frontend/scripts/deduction/costs.js";
import { collectEffects } from "../frontend/scripts/deduction/effects.js";
import { buildSeatInfo, explainWorld } from "../frontend/scripts/deduction/explain.js";
import { characterView, drunkView, generateWorlds, makeWorld, registrationView, viewAt } from "../frontend/scripts/deduction/worlds.js";

const role = (id, name, type, ...worldEffects) => ({
  id, name, type,
  ...(worldEffects.length ? { abilityData: { deduction: { status: "world_effect", worldEffects } } } : {}),
});
const washerwoman = role("washerwoman", "洗衣妇", "townsfolk");
const chef = role("chef", "厨师", "townsfolk");
const monk = role("monk", "僧侣", "townsfolk");
const raven = role("raven", "守鸦人", "townsfolk");
const butler = role("butler", "管家", "outsider");
const saint = role("saint", "圣徒", "outsider");
const drunk = role("drunk", "酒鬼", "outsider", { type: "self_malfunction" });
const poisoner = role("poisoner", "投毒者", "minion", { type: "malfunction_source", scope: "one_player_per_night" });
const spy = role("spy", "间谍", "minion", { type: "misregistration", registersAs: ["good", "townsfolk", "outsider"] });
const scarlet = role("scarlet", "红唇女郎", "minion");
const baron = role("baron", "男爵", "minion", { type: "setup_modifier", outsiderDelta: [2] });
const imp = role("imp", "小恶魔", "demon");
const po = role("po", "珀", "demon");

function context(claims, pool = [poisoner, scarlet, imp], count = 8, marks = {}) {
  const players = Array.from({ length: count }, (_, index) => ({ seat: index + 1, status: "alive", ...marks[index + 1] }));
  const seatInfo = buildSeatInfo(players, ({ seat }) => claims[seat] || null);
  return { game: { playerCount: count }, players, seatInfo, claimGroups: findClaimGroups(seatInfo), effects: collectEffects(pool) };
}
const world = (demon, ...minions) => makeWorld(demon, minions, [demon, ...minions]);
const night = (number) => ({ type: "night", number });
const oneOf = (sourceSeat, targets, named, id = `${sourceSeat}:${named.id}`) =>
  ({ id, kind: "role_in_group", sourceSeat, targets, role: named, phase: night(1), rowIndex: 1 });
const isAt = (sourceSeat, targetSeat, named, id = `${sourceSeat}@${targetSeat}:${named.id}`, phase = night(2)) =>
  ({ id, kind: "role_at_seat", sourceSeat, targetSeat, role: named, phase, rowIndex: 1 });
// Never true: no two seats are both the demon.
const wrong = (sourceSeat, number = 1) =>
  ({ id: `${sourceSeat}!${number}`, kind: "evil_count_group", sourceSeat, targets: [], value: 9, phase: night(number), rowIndex: number });

function explain(where, observations, ctx) {
  const held = observations.filter((item) => checkObservation(item, where, ctx));
  const result = explainWorld(where, observations.filter((item) => !held.includes(item)), ctx, { held });
  return {
    ...result,
    types: result.hypotheses.map(({ type }) => type).sort(),
    texts: result.hypotheses.map(({ text }) => text),
    contradicted: [...result.contradicted].sort(),
    hypotheses: result.hypotheses,
    explanations: result.explanations,
    contradictable: result.contradictable,
  };
}

test("supposedHolders：谁得是那个角色，一句话才为真", () => {
  // 7 is the demon, 8 the minion; 1 to 4 claim something, 5 and 6 nothing.
  const ctx = context({ 1: washerwoman, 2: chef, 3: monk, 4: butler, 7: raven, 8: chef });
  const where = world(7, 8);
  const holders = (observation, view = where, other = ctx) =>
    supposedHolders(observation, view, other)?.map((holder) => `${holder.seat}${holder.role.name}`) ?? null;

  assert.equal(holders(oneOf(1, [2, 3], chef)), null, "2 claims it");
  assert.equal(holders(oneOf(1, [3, 5], chef)), null, "5 claims nothing: they may be it");
  assert.deepEqual(holders(oneOf(1, [3, 4], raven)), ["3守鸦人", "4守鸦人"]);
  assert.deepEqual(holders(oneOf(1, [3, 7], raven)), ["3守鸦人"], "the demon's claim is no evidence");
  assert.deepEqual(holders(oneOf(1, [3, 8], poisoner)), ["8投毒者"]);
  assert.equal(holders(oneOf(1, [3, 8], poisoner), where, context({ 3: monk }, [poisoner, imp])), null, "the only minion there is");
  assert.equal(holders(isAt(1, 7, imp), where, context({}, [scarlet, imp, po])), null, "which demon it is is not asked");

  // Every kind that says somebody is a character, and none that does not.
  const about = (kind, fields) => ({ kind, sourceSeat: 1, targetSeat: 3, phase: night(1), ...fields });
  assert.deepEqual(holders(about("role_at_day_execution", { role: raven })), ["3守鸦人"]);
  assert.deepEqual(holders(about("good_player", { role: raven })), ["3守鸦人"]);
  assert.equal(holders(about("good_player", {})), null);
  assert.deepEqual(holders(about("role_guess", { role: raven, value: true })), ["3守鸦人"]);
  assert.equal(holders(about("role_guess", { role: raven, value: false })), null, "a wrong guess places nobody");
  assert.deepEqual(holders(about("either_role", { goodRole: raven, evilRole: scarlet })), ["3守鸦人"]);
  assert.deepEqual(holders(about("either_role", { targetSeat: 8, goodRole: raven, evilRole: scarlet })), ["8红唇女郎"]);
  assert.equal(holders(about("not_role_type_group", { targets: [3], role: raven })), null);

  // A view that says who somebody is, or how they register, settles it.
  assert.equal(holders(isAt(1, 3, raven), characterView(where, 3, raven)), null);
  assert.equal(holders(isAt(1, 8, raven), registrationView(where, 8, "good")), null, "a Spy shows any character");
  assert.equal(checkObservation(isAt(1, 3, monk), characterView(where, 3, raven), ctx), false);
  assert.equal(checkObservation(isAt(1, 3, chef), drunkView(where, 3), ctx), false);
});

test("好人自称的角色和别人的信息对不上：每人收一次费", () => {
  const ctx = context({ 1: washerwoman, 2: raven, 3: chef, 4: monk }, [scarlet, imp]);
  const where = world(7, 8);
  const claimed = explain(where, [isAt(2, 3, chef)], ctx);
  assert.deepEqual([claimed.cost, claimed.types, claimed.contradicted], [0, [], []]);

  const other = isAt(2, 3, butler);
  const once = explain(where, [other], ctx);
  assert.equal(once.cost, COSTS.concealedCharacter);
  assert.deepEqual(once.texts, ["假设3号其实是管家，不是自称的厨师"]);
  assert.deepEqual(once.contradicted, [], "it holds then: 3 is what they lied about");

  const twice = explain(where, [other, oneOf(1, [3, 4], butler)], ctx);
  assert.equal(twice.cost, COSTS.concealedCharacter, "the same lie explains both");
  // Not two characters at once: 3 cannot be the 管家 and the 圣徒.
  const both = explain(where, [other, isAt(1, 3, saint)], ctx);
  assert.deepEqual(both.types, ["concealed_character", "unexplained"]);
  // If somebody else who is good claims it, there are two who are not what they say.
  assert.deepEqual(explain(where, [isAt(2, 3, monk)], ctx).types, ["unexplained"]);
  // A wrong source is cheaper where there may be one.
  assert.deepEqual(explain(where, [other], context({ 2: raven, 3: chef })).types, ["poisoned"]);
});

test("隐瞒身份的人不再是他自称的角色：证实他自称的信息要另找解释", () => {
  const ctx = context({ 1: washerwoman, 2: raven, 3: chef, 4: monk }, [scarlet, imp]);
  const confirmed = oneOf(1, [3, 4], chef);
  // Two say he is the 管家, one that he is what he claims: the two are believed, and 4 is the 厨师 then.
  const said = [isAt(2, 3, butler), isAt(4, 3, butler), confirmed];
  const result = explain(world(7, 8), said, ctx);
  assert.deepEqual(result.texts.sort(), ["假设3号其实是管家，不是自称的厨师", "假设4号其实是厨师，不是自称的僧侣"]);
  assert.equal(result.cost, 2 * COSTS.concealedCharacter);
  assert.ok(result.contradictable.has(confirmed.id));
  // Not if 4 is known to be the 僧侣.
  const known = explain(world(7, 8), [...said, isAt(2, 4, monk), isAt(1, 4, monk)], ctx);
  assert.deepEqual(known.types, ["concealed_character", "unexplained"]);
  assert.deepEqual(known.contradicted, [confirmed.id]);
});

test("隐瞒的角色有别人自称：那人得是酒鬼，或者也没说真身份", () => {
  // 4 is the 厨师 and says 僧侣; 3 says 厨师. Two sources were told of 4.
  const said = [oneOf(1, [4, 5], chef), isAt(2, 4, chef)];
  const claims = { 1: washerwoman, 2: raven, 3: chef, 4: monk, 5: saint };
  // 8 players have one outsider. With 5 claiming it there is no room for the drunk.
  const none = explain(world(7, 8), said, context(claims, [scarlet, imp, drunk]));
  assert.deepEqual(none.types, ["concealed_character", "unexplained"]);
  assert.match(none.texts.find((text) => text.startsWith("3号")), /3号也自称厨师/);
  // With room for a drunk, 3 is that.
  const sure = [...said, isAt(1, 3, drunk), isAt(5, 3, drunk)];
  const told = explain(world(7, 8), sure, context({ ...claims, 5: role("a", "甲", "townsfolk") }, [scarlet, imp, drunk]));
  assert.deepEqual([told.cost, told.types], [COSTS.concealedCharacter + COSTS.drunk, ["concealed_character", "drunk"]]);
  // Or 3 conceals something too.
  const both = explain(world(7, 8), [...said, isAt(1, 3, monk), isAt(5, 3, monk)], context(claims, [scarlet, imp]));
  assert.deepEqual([both.cost, both.types], [2 * COSTS.concealedCharacter, ["concealed_character", "concealed_character"]]);
});

test("爪牙接任恶魔以后，就不再是原来的爪牙", () => {
  const heir = { ...scarlet, abilityData: { deduction: { status: "world_effect", worldEffects: [{ type: "demon_succession", trigger: "demon_death", successor: "self" }] } } };
  const pool = [poisoner, heir, imp];
  const marks = { 5: { status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } } };
  const ctx = context({ 1: washerwoman, 2: monk, 4: raven, 5: chef, 6: monk }, pool, 7, marks);
  const where = generateWorlds(ctx.game, ctx.players, ctx.effects).worlds.find(
    ({ succession }) => succession?.fromSeat === 5 && succession.toSeat === 6,
  );
  assert.ok(where);
  // First named as the 红唇女郎, then seen as the 小恶魔: both are right.
  const result = explain(where, [oneOf(1, [2, 6], heir), isAt(4, 6, imp, "seen", night(3))], ctx);
  assert.deepEqual([result.cost, result.types, result.contradicted], [COSTS.succession, ["succession"], []]);
  assert.equal(characterView(viewAt(where, night(1)), 6, heir).character.role, heir);
  assert.equal(characterView(viewAt(where, night(3)), 6, heir).character, undefined);
});

test("隐瞒外来者身份要占外来者名额，也能解释镇民报多了", () => {
  // 8 players have one outsider. With 4 claiming it, 3 cannot be another one.
  const full = context({ 2: raven, 3: chef, 4: saint }, [scarlet, imp]);
  assert.deepEqual(explain(world(7, 8), [isAt(2, 3, butler)], full).types, ["unexplained"]);
  // Six good players claim townsfolk and there are five: one is the outsider, as 1 and 2 were told. A drunk
  // would do for the count, but explain only one of the two.
  const names = [washerwoman, raven, chef, monk, role("a", "甲", "townsfolk"), role("b", "乙", "townsfolk")];
  const crowded = context(Object.fromEntries(names.map((item, index) => [index + 1, item])), [scarlet, imp, drunk]);
  const result = explain(world(7, 8), [isAt(2, 3, butler), oneOf(1, [3, 4], butler)], crowded);
  assert.deepEqual([result.cost, result.types, result.violations], [COSTS.concealedCharacter, ["concealed_character"], []]);
});

test("邪恶玩家的话对不上自称，也算编的", () => {
  const ctx = context({ 1: washerwoman, 3: chef, 4: monk });
  assert.equal(explain(world(1, 8), [oneOf(1, [3, 4], chef)], ctx).cost, 0);
  const made = explain(world(1, 8), [oneOf(1, [3, 4], raven)], ctx);
  assert.deepEqual([made.cost, made.types], [COSTS.evilFalseInfo, ["evil_lie"]]);
  assert.equal(made.contradicted.length, 1);
  // Not if it turns out right: two good players say that 3 is the drunk, or the 管家.
  const crowd = context({ 1: washerwoman, 2: raven, 3: chef, 4: monk, 5: role("a", "甲", "townsfolk") }, [scarlet, imp, drunk]);
  const three = (named) => explain(world(1, 8), [oneOf(1, [3, 4], named), isAt(2, 3, named), isAt(5, 3, named)], crowd);
  assert.deepEqual([three(drunk).cost, three(drunk).contradicted], [COSTS.drunk, []]);
  // The demon may name his minion rightly.
  assert.equal(explain(world(1, 8), [oneOf(1, [3, 8], poisoner)], ctx).cost, 0);
});

test("信息点名的爪牙角色占住那个座位：不能再是投毒者", () => {
  const ctx = context({ 1: washerwoman, 2: butler, 3: monk });
  const named = oneOf(1, [3, 8], scarlet);
  const alone = explain(world(7, 8), [named], ctx);
  assert.deepEqual([alone.cost, alone.types, alone.contradicted], [0, [], []], "costs nothing, and is no assumption");
  assert.equal(explain(world(7, 8), [wrong(2)], ctx).cost, COSTS.poisonFirstNight);

  // One minion: a 红唇女郎 poisons nobody. Either 1 was told wrong or 2's answer has no explanation.
  const both = explain(world(7, 8), [named, wrong(2)], ctx);
  assert.equal(both.cost, COSTS.unexplained);
  // Named as the 投毒者, they do.
  assert.equal(explain(world(7, 8), [oneOf(1, [3, 8], poisoner), wrong(2)], ctx).cost, COSTS.poisonFirstNight);
  // Two sources that name different characters for one minion cannot both be right.
  const split = explain(world(7, 8), [named, oneOf(3, [2, 8], poisoner)], ctx);
  assert.equal(split.cost, COSTS.poisonFirstNight, "one of them was poisoned, by the other one's 投毒者");
  assert.equal(split.contradicted.length, 1);
});

test("邪恶玩家点名的爪牙角色也要前后一致：对不上就是编的，每人收一次", () => {
  const ctx = context({ 1: washerwoman, 2: butler, 3: monk });
  const where = world(1, 8);
  const named = oneOf(1, [3, 8], scarlet);
  const result = explain(where, [named, wrong(2)], ctx);
  assert.deepEqual([result.cost, result.types], [COSTS.evilFalseInfo + COSTS.poisonFirstNight, ["evil_lie", "poisoned"]]);
  assert.deepEqual(result.contradicted, [named.id]);
  assert.equal(result.explanations.get(named.id).type, "evil_lie");
  // Naming the 投毒者 is the truth then.
  const right = explain(where, [oneOf(1, [3, 8], poisoner), wrong(2)], ctx);
  assert.deepEqual([right.cost, right.contradicted], [COSTS.poisonFirstNight, []]);
  // Two characters for one minion: one is made up. So is it all when 1 lied anyway, at no further charge.
  assert.equal(explain(where, [named, isAt(1, 8, poisoner)], ctx).cost, COSTS.evilFalseInfo);
  const both = explain(where, [named, wrong(1), wrong(2)], ctx);
  assert.equal(both.cost, COSTS.evilFalseInfo + COSTS.poisonFirstNight);
  assert.deepEqual(both.hypotheses.find(({ type }) => type === "evil_lie").covers.sort(), [`1!1`, named.id].sort());
});

test("两个爪牙：点名的只占一个座位，另一个仍可以是投毒者", () => {
  const claims = { 1: washerwoman, 2: butler, 3: monk };
  const pool = [poisoner, scarlet, spy, imp];
  const ctx = context(claims, pool, 10);
  const two = world(10, 8, 9);
  const named = oneOf(1, [3, 8], scarlet);
  assert.equal(explain(two, [named, wrong(2)], ctx).cost, COSTS.poisonFirstNight);
  // Both seats taken: 8 is the 红唇女郎 and 9 the 间谍.
  const filled = explain(two, [named, isAt(3, 9, spy, "spy", night(1)), wrong(2)], ctx);
  assert.equal(filled.cost, COSTS.unexplained);
  // Either of them may be the one: the 投毒者 is the other.
  assert.equal(explain(two, [oneOf(1, [8, 9], scarlet), isAt(3, 9, poisoner), wrong(2)], ctx).cost, COSTS.poisonFirstNight);
  // There is one 红唇女郎, not two.
  const twins = explain(two, [isAt(1, 8, scarlet), isAt(3, 9, scarlet)], ctx);
  assert.equal(twins.cost, COSTS.poisonFirstNight);
});

test("点名男爵：外来者对得上时不收费，对不上时有人没说真身份", () => {
  const pool = [baron, scarlet, imp];
  const named = oneOf(1, [4, 8], baron);
  const names = (list) => context(Object.fromEntries(list.map((item, index) => [index + 1, item])), pool);
  const [a, b] = [role("a", "甲", "townsfolk"), role("b", "乙", "townsfolk")];
  const klutz = role("klutz", "呆瓜", "outsider");
  // 8 players with a 男爵: three townsfolk and three outsiders.
  const fits = explain(world(7, 8), [named], names([washerwoman, chef, monk, butler, saint, klutz]));
  assert.deepEqual([fits.cost, fits.violations, fits.contradicted], [0, [], []]);

  const short = explain(world(7, 8), [named], names([washerwoman, chef, monk, a, b, butler]));
  assert.deepEqual(short.violations, []);
  assert.equal(short.cost, 2 * COSTS.concealedCharacter > COSTS.unexplained ? COSTS.unexplained : 2 * COSTS.concealedCharacter);
  const one = explain(world(7, 8), [named], names([washerwoman, chef, monk, a, saint, butler]));
  assert.deepEqual([one.cost, one.types], [COSTS.concealedCharacter, ["concealed_character", "setup_modifier"]]);
  assert.deepEqual(one.texts.sort(), ["假设另有1名善良玩家没有说真身份，外来者人数才和男爵在场对得上", "假设有男爵：外来者+2"]);
});

test("点名男爵、外来者对不上：酒鬼和被点名的隐瞒外来者都按男爵的名额算", () => {
  const names = [washerwoman, chef, monk, role("a", "甲", "townsfolk"), role("b", "乙", "townsfolk"), saint];
  const ctx = context(Object.fromEntries(names.map((item, index) => [index + 1, item])), [baron, scarlet, imp, drunk]);
  // Two sources each: 8 is the 男爵, 4 the 管家. Three townsfolk slots for five claims: 4, and a drunk.
  const said = [1, 2].flatMap((source) => [oneOf(source, [3, 8], baron), isAt(source, 4, butler)]);
  const result = explain(world(7, 8), said, ctx);
  assert.deepEqual(result.types, ["concealed_character", "drunk", "setup_modifier"]);
  assert.equal(result.cost, COSTS.concealedCharacter + COSTS.drunk);
  assert.deepEqual([result.violations, result.contradicted], [[], []]);
  // Nobody good says so: no reason to look for liars.
  const evil = explain(world(1, 8), [oneOf(1, [3, 8], baron)], context({ 1: washerwoman, 2: chef, 3: monk, 4: saint }, [baron, scarlet, imp]));
  assert.deepEqual([evil.violations, evil.types.includes("concealed_character")], [[], false]);
});

test("酒鬼照旧：说谁是酒鬼就按酒鬼算，酒鬼自称什么都不算说谎", () => {
  const ctx = context({ 1: washerwoman, 2: raven, 3: chef, 4: monk }, [scarlet, imp, drunk]);
  const told = oneOf(1, [3, 4], drunk);
  const result = explain(world(7, 8), [told], ctx);
  assert.deepEqual([result.cost, result.types, result.contradicted], [COSTS.drunk, ["drunk"], []]);
  // The drunk's own information may be wrong, and what they claim is not their character.
  const spoilt = explain(world(7, 8), [told, wrong(3)], ctx);
  assert.deepEqual([spoilt.cost, spoilt.types], [COSTS.drunk, ["drunk"]]);
  // A drunk source: what he was told need not be so, and nobody has to be lying.
  assert.deepEqual(explain(world(7, 8), [isAt(2, 3, butler)], ctx).types, ["drunk"]);
});
