import { getClaimRoleOptions, getRoomFabledRoleOptions } from "../notes-claims.js";
import { typeLabels } from "../state.js";
import { getCurrentAcquiredAbilities } from "./notes-acquired-abilities.js";
import { getResidentPlayers, getTravellerPlayers } from "./notes-core.js";
import { findOverlayRole, getTrueAlignment, isPretendAbility, roleAlignment } from "./notes-overlay-role.js";
import { getRoleByLooseName } from "./notes-storyteller-actions.js";
import { DEMON_INFO, getStepKey, MINION_INFO } from "./notes-storyteller-guide-steps.js";

// 首夜的「爪牙信息」「恶魔信息」两步：叫醒谁、给他们看什么，都从魔典里的真实身份和恶魔伪装算出来。
// 7 人及以上才有（旅行者不算）。给爪牙看的只有恶魔和彼此的座位；给恶魔看的只有爪牙的座位和三个伪装。都不写角色。
//
// 确认以后，给人看过的内容不能再跟着魔典变，存在 storyteller.nights[1] 里：
//   steps[…].told    确认时算出来的内容。之后算出来不一样，就提示「和确认时不同」，不自动替换
//   steps[…].alone   恶魔信息确认时爪牙和恶魔互不相识，所以没有爪牙信息。之后魔典改了也不自己冒出来，只在恶魔信息里提示
//                    「还多出一步」；再确认一次（或重新告知）才补出来
//   evilInfo         { impaired: { 玩家 id: "poisoned" | "drunk" } } 轮到这两步时谁醉毒，场上有会改变互认的能力才存。
//                    罂粟种植者之后才中毒，不会让爪牙和恶魔补互认
//
// 会改变互认的角色在资料里写明 notesRules.evilInfo（说明见 TEMPLATES.md）；没写、但能力提到互认的，显示原文让说书人裁定。
// 爪牙和恶魔互不相识时，「你也会被当作是爪牙」的恶魔（军团）彼此也不认识：逐个叫醒，只看伪装。别的恶魔不止一名时由说书人裁定。
//
// A step is an item without a player: { player: null, role: { id, name }, info: { reminder, notes, message, ... } }.

const RESIDENTS_NEEDED = 7;
const BLUFF_COUNT = 3;
const CHANGES_INFO = /爪牙信息|恶魔信息|互(?:相)?不(?:相)?认识|不要让[^。；]*互相认识|无法相认|不(?:会|与|参与)?[^，。；]{0,12}互认/;

const text = (value) => String(value ?? "").trim();
const seatList = (seats) => seats.map(({ player }) => `${player.seat}号`).join("、");
const nameOf = ({ player, role }) => `${player.seat}号 ${role.name}`;
/** 「4号、5号 军团、9号 红唇女郎」 */
const nameList = (seats) => [...new Set(seats.map(({ role }) => role))]
  .map((role) => `${seatList(seats.filter((seat) => seat.role === role))} ${role.name}`).join("、");
const bySeat = (left, right) => Number(left.player.seat) - Number(right.player.seat);
const infoOf = (role) => role?.notesRules?.evilInfo;
const isMinionToo = ({ role }) => /你也会被当作是?爪牙/.test(text(role.ability));
const readRole = (role) => [role?.ability, role?.firstNightReminder].map(text).join("。");

/** Everybody with a role: who they really are, and whether they know that they are evil. */
function readSeats(game) {
  const resolve = (name) => getRoleByLooseName(name, game);
  return game.players.map((player) => {
    const believed = resolve(player.trueRole);
    const cover = findOverlayRole(player, resolve);
    const role = cover || believed;
    // 真实身份 may say 提线木偶 itself, without what he takes himself for.
    const isCovered = Boolean(cover || role?.setupMeta?.identityOverlay?.enabled);
    return { player, role, believed, isUnaware: isCovered && (role === believed || roleAlignment(believed) !== "evil") };
  }).filter(({ role }) => role).sort(bySeat);
}

const IMPAIRED = { poisoned: "中毒", drunk: "醉酒" };
const getNight = (game) => game.storyteller?.nights?.[game.phaseNumber] || {};

/** Of the roles a player has gained tonight (哲学家), those that change the two steps. */
function readGained(game, player, role) {
  if (!infoOf(role)?.gainsAbility) return [];
  const chosen = [player.roleInfo, player.overlayRoleInfo].flatMap((info) => info?.records || [])
    .filter((record) => record.phaseType === "night" && Number(record.phaseNumber) === Number(game.phaseNumber))
    .flatMap((record) => record.targetEntries || []).flatMap((entry) => Object.values(entry || {}));
  const acquired = getCurrentAcquiredAbilities(player, game, "storyteller").filter(({ status }) => status !== "pending").map((item) => item.role);
  return [...new Set([...chosen, ...acquired].map((name) => getRoleByLooseName(name, game)))].filter((item) => infoOf(item)?.rule);
}

/**
 * The abilities at the table, with why one has no effect (`lost`), and what has happened to it only after the two steps
 * (`since`); one that several players have goes without a seat.
 */
function readAbilities(game, seats) {
  const { impaired } = getNight(game).evilInfo || {};
  const readImpairment = (player, role) => {
    // 小怪宝 is nobody's ability to lose: there is no demon to wake.
    if (infoOf(role)?.rule === "none") return { lost: "" };
    const now = IMPAIRED[player.condition] || "";
    const lost = impaired ? IMPAIRED[impaired[player.id]] || "" : now;
    return { lost, since: lost ? "" : now };
  };
  const abilities = [
    ...seats.flatMap(({ player, role, believed }) => [role, ...(believed && believed !== role ? [believed] : [])].map((item) => {
      const pretends = item !== role && isPretendAbility(role);
      const state = pretends ? { lost: `其实是${role.name}` } : readImpairment(player, item);
      return { role: item, player, label: `${player.seat}号 ${item.name}`, gained: state.lost ? [] : readGained(game, player, item), ...state };
    })),
    ...getRoomFabledRoleOptions(game).map((role) => ({ role, label: role.name, lost: "", gained: [] })),
  ];
  return abilities.map((ability) => (abilities.filter(({ role }) => role === ability.role).length > 1
    ? { ...ability, label: ability.lost ? ability.label : ability.role.name }
    : ability));
}

const findClause = (role) => readRole(role).split(/[。；]/).map(text).find((part) => CHANGES_INFO.test(part));

function describeAbility({ role, label, lost, since, gained }, game) {
  const info = infoOf(role);
  if (!info) {
    const clause = findClause(role);
    return clause && !lost ? `${label}会改变互认，请按能力裁定：${clause}。` : "";
  }
  if (lost) {
    return info.rule ? `${label}${lost}：照常互认。` : "";
  }
  if (gained.length) return "";
  if (info.gainsAbility) {
    const others = getClaimRoleOptions(game)
      .filter((item) => infoOf(item)?.rule && roleAlignment(item) === "good").map((item) => item.name);
    return others.length ? `${label}：如果他今晚获得了${others.join("或")}的能力，互认按那个能力改。` : "";
  }
  const notes = [
    info.rule === "strangers" ? "爪牙和恶魔互不相识。" : "",
    info.note,
    info.rule && since ? `互认之后才${since}，这两步仍按他没${since}算。` : "",
  ].filter(Boolean).join("");
  return notes && `${label}：${notes}`;
}

const readBluffs = (game) => (game.storyteller?.bluffs || []).slice(0, BLUFF_COUNT).map(text).filter(Boolean);

/** What is wrong with the bluffs that are there: each should be a good character of the board that is not in play. */
export function getBluffProblems(game) {
  const seats = readSeats(game);
  const inGame = getClaimRoleOptions(game);
  // Beyond the board and the travellers in play, to say what the name is instead.
  const bluffs = readBluffs(game).map((name) => ({ name, role: getRoleByLooseName(name, game) || getRoleByLooseName(name, null) }));
  const problems = bluffs.flatMap(({ name, role }) => {
    if (!role) return [`没有叫「${name}」的角色`];
    if (!roleAlignment(role)) return [`${role.name}是${typeLabels[role.type] || "特殊角色"}`];
    if (roleAlignment(role) !== "good") return [`${role.name}不是善良角色`];
    const holder = seats.find((seat) => seat.role === role);
    if (holder) return [`${role.name}在场（${holder.player.seat}号）`];
    return inGame.includes(role) ? [] : [`${role.name}不在这个板子里`];
  });
  const isRepeated = new Set(bluffs.map(({ name, role }) => role || name)).size < bluffs.length;
  return [...new Set(problems), ...(isRepeated ? ["有重复的伪装"] : [])];
}

/** The same in words, with how many are still missing; "" when all three are fine. */
export function describeBluffs(game) {
  const missing = BLUFF_COUNT - readBluffs(game).length;
  return [...getBluffProblems(game), ...(missing ? [`还差 ${missing} 个伪装`] : [])].join("；");
}

/** The night on which 爪牙信息 and 恶魔信息 are given, with enough players for them. */
export const isInfoNight = (game) =>
  game.phaseType === "night" && Number(game.phaseNumber) <= 1 && getResidentPlayers(game).length >= RESIDENTS_NEEDED;

function getEvilInfoSteps(game, items) {
  if (!isInfoNight(game)) return [];
  const residents = getResidentPlayers(game);

  const seats = readSeats(game);
  const abilities = readAbilities(game, seats);
  const active = (rule) => abilities.filter(({ role, lost }) => !lost && infoOf(role)?.rule === rule);
  if (active("none").length) return [];
  const strangers = active("strangers");
  const areStrangers = strangers.length > 0;
  const decoys = active("decoy").filter(({ player }) => player);
  const bluffsGoToMinions = active("minions_get_bluffs").length > 0;

  const ofType = (type) => seats.filter(({ role }) => role.type === type);
  const [minions, demons] = [ofType("minion"), ofType("demon")];
  const aware = (list) => list.filter(({ isUnaware }) => !isUnaware);
  const unaware = (list) => list.filter(({ isUnaware }) => isUnaware);
  const withDecoys = (list) => [...list, ...decoys].sort(bySeat);

  const bluffs = readBluffs(game);
  const bluffLine = `不在场：${bluffs.join("、")}`;
  const join = (lines, showsBluffs) =>
    (showsBluffs && bluffs.length < BLUFF_COUNT ? "" : [...lines, showsBluffs ? bluffLine : ""].filter(Boolean).join("\n"));

  // Whatever would be written for them could give somebody away: left blank, for the storyteller to write.
  const gainers = abilities.filter(({ gained }) => gained.length);
  const gainedNote = gainers.map(({ label, gained }) => `${label}今晚获得了${gained.map((role) => role.name).join("、")}的能力。`).join("");

  const blank = residents.filter((player) => !seats.some((seat) => seat.player === player));
  const shared = [
    blank.length ? `${blank.map((player) => `${player.seat}号`).join("、")}还没填真实身份，名单可能不全。` : "",
    gainedNote,
    // Next to an ability gained, that its first owner has lost it says nothing about tonight.
    ...abilities.filter(({ lost }) => !gainedNote || !lost).map((ability) => describeAbility(ability, game)),
  ];
  const step = (id, name, info) => ({
    player: null, role: { id, name }, info: { ...info, notes: [...new Set([...shared, ...info.notes])].filter(Boolean) },
  });
  const steps = [];

  const awake = aware(minions);
  const shownDemons = withDecoys(demons);
  if (!areStrangers && awake.length && (shownDemons.length || awake.length > 1 || bluffsGoToMinions)) {
    const hidden = unaware(demons);
    const lines = [
      shownDemons.length ? `恶魔：${seatList(shownDemons)}` : "",
      awake.length > 1 ? `爪牙：${seatList(awake)}` : "",
    ];
    steps.push(step(MINION_INFO, "爪牙信息", {
      wake: awake.map(({ player }) => player.id),
      isUndecided: Boolean(gainedNote),
      reminder: gainedNote ? `爪牙是${nameList(awake)}。叫不叫醒、给他们看什么，由你裁定，写在下面。` : `叫醒${nameList(awake)}。${[
        awake.length > 1 ? "让他们互相认识" : "",
        shownDemons.length ? "指出恶魔是谁" : "",
        bluffsGoToMinions ? "给他们看三个不在场的善良角色" : "",
      ].filter(Boolean).join("，")}。不要说出角色。`,
      hasBluffs: bluffsGoToMinions,
      message: gainedNote ? "" : join(lines, bluffsGoToMinions),
      notes: [
        demons.length ? "" : "场上没有恶魔，只让爪牙互相认识。",
        hidden.length
          ? `${nameList(hidden)}以为自己是善良角色，不要叫醒。${bluffsGoToMinions ? "" : "爪牙是否得知他，由你裁定。"}`
          : "",
        decoys.length ? `${nameList(decoys)}会被爪牙当成恶魔${gainedNote ? "" : "，已写进恶魔里"}。` : "",
        unaware(minions).length ? `${nameList(unaware(minions))}以为自己是善良角色：不要叫醒，也没写进这段话。` : "",
      ],
    }));
  }

  const awakeDemons = aware(demons);
  if (awakeDemons.length) {
    const shownMinions = withDecoys(aware(minions));
    // 军团: each of them is a minion to the others, and does not know them either. So it is when 哲学家 has gained that
    // ability: what they are shown is left blank, but woken together they would see each other.
    const partedBy = [...strangers, ...gainers.filter(({ gained }) => gained.some((role) => infoOf(role)?.rule === "strangers"))];
    const areApart = partedBy.length > 0 && awakeDemons.length > 1 && awakeDemons.every(isMinionToo);
    const lines = [
      awakeDemons.length > 1 && !areApart ? `恶魔：${seatList(awakeDemons)}` : "",
      !areStrangers && shownMinions.length ? `你的爪牙：${seatList(shownMinions)}` : "",
    ];
    // 疯子, 提线木偶: 「恶魔(会)知道你是…」. They have a step of their own for it, if the script gives them one.
    const isKnown = ({ role }) => /恶魔会?知道你是/.test(text(role.ability));
    const hasStep = (seat) => items.some((item) => item.player?.id === seat.player.id && item.role === seat.role);
    const ruled = unaware(minions).filter((seat) => areStrangers || !isKnown(seat));
    const known = seats.filter((seat) => isKnown(seat) && !ruled.includes(seat));
    // Several demons who are not minions as well: whether they know each other when minions and demon do not, no text says.
    // And with nobody but 魔术师 to be shown as a minion, the line would point him out.
    const openNote = awakeDemons.length < 2 || (areStrangers && areApart) ? ""
      : areStrangers ? `爪牙和恶魔互不相识，场上却有 ${awakeDemons.length} 名恶魔：他们能不能互相认识，由你裁定。`
        : decoys.length && !aware(minions).length ? `${nameList(decoys)}会被恶魔当成爪牙，但场上没有别的爪牙，写出座位就等于点出他。` : "";
    const isUndecided = Boolean(gainedNote || openNote);
    const wake = areApart ? `逐个单独叫醒${nameList(awakeDemons)}，不要让他们知道彼此。` : `叫醒${nameList(awakeDemons)}。`;
    steps.push(step(DEMON_INFO, "恶魔信息", {
      wake: awakeDemons.map(({ player }) => player.id),
      areStrangers,
      isUndecided,
      reminder: isUndecided
        ? `${wake}给他们看什么由你裁定，写在下面。`
        : `${wake}${!areStrangers && shownMinions.length ? "指出爪牙是谁，不说角色；再" : ""}给${areApart ? "每个人" : "他"}看三个不在场的善良角色。`,
      hasBluffs: !bluffsGoToMinions,
      message: isUndecided ? "" : join(lines, !bluffsGoToMinions),
      notes: [
        openNote,
        areApart ? `${[...new Set(awakeDemons.map(({ role }) => role.name))].join("、")}也会被当作是爪牙：因为${partedBy.map(({ label }) => label).join("、")}，他们彼此也不认识。` : "",
        awakeDemons.length > 1 && !isUndecided && !areApart ? `场上有 ${awakeDemons.length} 名恶魔，这段话会让他们互相认识。` : "",
        areStrangers || minions.length ? "" : "场上没有爪牙。",
        !areStrangers && decoys.length && !openNote ? `${nameList(decoys)}会被恶魔当成爪牙${isUndecided ? "" : "，已写进爪牙里"}。` : "",
        ...known.map((seat) => (hasStep(seat)
          ? `${nameOf(seat)}没写进这段话，轮到他那一步再告诉恶魔。`
          : `另外告诉恶魔：${seat.player.seat}号是${seat.role.name}。`)),
        ruled.length ? `${nameList(ruled)}以为自己是善良角色，没写进这段话：恶魔是否得知，由你裁定。` : "",
      ],
    }));
  }
  const travellers = getTravellerPlayers(game)
    .filter((player) => getTrueAlignment(player, (name) => getRoleByLooseName(name, game)) === "evil");
  if (steps.length && demons.length && travellers.length) {
    const them = travellers.length > 1 ? "他们" : "他";
    steps[0].info.notes.push(`${seatList(travellers.map((player) => ({ player })))}是邪恶的旅行者：另外单独告诉${them}谁是恶魔，不告诉${them}爪牙是谁。`);
  }

  // 恶魔信息 was done, 爪牙信息 was not. When there was none then, or the night has ended, it does not turn up by itself:
  // 恶魔信息 says that it is missing.
  const { steps: done = {}, finished } = getNight(game);
  const [minionStep, demonStep] = [MINION_INFO, DEMON_INFO].map((id) => done[getStepKey({ role: { id } })] || {});
  if (minionStep.status || demonStep.status !== "done") return steps;
  const isHidden = Boolean(demonStep.alone || finished);
  const isMissing = steps.some(({ role }) => role.id === MINION_INFO);
  return steps.filter(({ role }) => role.id !== MINION_INFO || !isHidden).map((item) => (isMissing && item.role.id === DEMON_INFO
    ? { ...item, info: { ...item.info, missing: isHidden ? "hidden" : "open" } } : item));
}

/** A step that has been done stays, whatever the grimoire says since: somebody has been shown it. */
function getShownSteps(game, steps) {
  const { steps: done = {} } = getNight(game);
  return [[MINION_INFO, "爪牙信息"], [DEMON_INFO, "恶魔信息"]].map(([id, name]) => {
    const step = steps.find(({ role }) => role.id === id);
    if (step || done[getStepKey({ role: { id } })]?.status !== "done") return step;
    return { player: null, role: { id, name }, info: { isGone: true, reminder: "这一步已经做过，按现在的魔典不会再有。", message: "", notes: [] } };
  }).filter(Boolean);
}

/** What the step has shown: as it was when it was confirmed, else as the grimoire has it now. Not what is written by hand. */
export const getInfoMessage = ({ info }, step = {}) => (step.status === "done" && text(step.told) ? String(step.told) : info.message);

/** The step in one line, for the lists: a confirmed one never with what nobody has been shown. */
export const formatInfoRecord = ({ info }, step = {}) =>
  String(text(step.message) ? step.message : step.status === "done" ? step.told ?? info.message : info.message).replace(/\n/g, "；");

// Not when they have been shown, by hand, just what would be shown now. An emptied box is nothing that has been shown.
const isChanged = ({ info }, step) => step.status === "done" && step.told !== undefined && step.told !== info.message
  && !(text(step.message) && step.message === info.message);
// There was nothing to show at the time but what the storyteller wrote.
const isOnlyByHand = (step) => !text(step.told) && Boolean(text(step.message));
// 爪牙信息 that is only still to come (恶魔信息 was done first) is nothing new: the list has it.
const lacksMinionInfo = (item, step) => item.info.missing === "hidden" || (item.info.missing === "open" && isChanged(item, step));

/** Why a confirmed step is to be looked at again: the grimoire says something else now. "" when it does not. */
export function describeInfoChange(item, step = {}) {
  const { info } = item;
  const lines = [];
  if (isChanged(item, step)) {
    lines.push(isOnlyByHand(step) ? `确认时没有自动带出的内容，是你手写的。现在算出来是「${info.message.replace(/\n/g, "；")}」。下面仍是你写的、给他们看过的内容。`
      : !text(step.told) ? "确认时还没有内容，现在有了：给他们看过以后再确认一次。"
      : `和确认时不同：魔典改过，${info.message
        ? `现在算出来是「${info.message.replace(/\n/g, "；")}」`
        : "现在算不出要给他们看什么"}。下面仍是给他们看过的内容。`);
  }
  if (lacksMinionInfo(item, step)) {
    lines.push(`现在还多出一步爪牙信息，没做过${info.missing === "hidden" ? "：再确认一次这一步，它就会出现" : ""}。`);
  }
  return lines.join("");
}

/** The same for 天亮前核对. */
export const getInfoProblems = (item, step = {}) => [
  ...(isChanged(item, step) ? [isOnlyByHand(step) ? "和你手写的不同" : "和确认时不同"] : []),
  ...(lacksMinionInfo(item, step) ? ["还多出一步爪牙信息，没做过"] : []),
];

/** Keeps what the step has shown with it, before it gets its status. Confirmed again after a change, that is kept as well. */
export function confirmInfo(item, step) {
  const shown = text(step.message) ? step.message : getInfoMessage(item, step);
  step.told = item.info.message;
  if (shown === step.told || !text(shown)) delete step.message;
  else step.message = shown;
  delete step.alone;
  if (item.info.areStrangers) step.alone = true;
}

/** The step is no longer one that has been shown: skipped, or (`again`) to be done anew from what the grimoire says now. */
export function reopenInfo(step, again) {
  for (const key of ["told", "alone", ...(again ? ["status", "message"] : [])]) delete step[key];
}

const getInfoPosition = (items) => {
  const position = items.map(({ info }) => Boolean(info)).lastIndexOf(true);
  return position >= 0 ? position : items.map(changesInfo).lastIndexOf(true);
};
// Only those with data: for the others the text is quoted, and a step of theirs would hold the two back for nothing.
const changesInfo = ({ role, fabled }) => [role, ...(fabled || []).map((item) => item.role)].some((item) => Boolean(infoOf(item)));

/**
 * Once the night has come past the two steps (one is confirmed, or a later one is dealt with at `index`), who is poisoned
 * or drunk by then is remembered: whoever is only poisoned later in the night did have the ability.
 */
export function settleEvilInfo(game, items, night, index) {
  if (night.evilInfo || !isInfoNight(game)) return;
  const statuses = items.filter(({ info }) => info).map((item) => night.steps?.[getStepKey(item)]?.status);
  if (!statuses.includes("done") && !(statuses.length && statuses.every(Boolean)) && !(index > getInfoPosition(items))) return;
  if (!readAbilities(game, readSeats(game)).some(({ role }) => infoOf(role) || findClause(role))) return;
  night.evilInfo = {
    impaired: Object.fromEntries(game.players.filter(({ condition }) => IMPAIRED[condition]).map(({ id, condition }) => [id, condition])),
  };
}

/**
 * Tonight's steps with 爪牙信息 and 恶魔信息 on the first night. They come first, but after the roles that change them:
 * 卡扎力 chooses his minions, 罂粟园 is a reminder of what not to do.
 */
export function withEvilInfo(game, items) {
  const steps = getShownSteps(game, getEvilInfoSteps(game, items));
  if (!steps.length) return items;
  const at = getInfoPosition(items);
  return [...items.slice(0, at + 1), ...steps, ...items.slice(at + 1)];
}
