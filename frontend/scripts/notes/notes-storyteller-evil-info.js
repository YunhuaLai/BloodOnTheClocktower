import { getClaimRoleOptions, getRoomFabledRoleOptions } from "../notes-claims.js";
import { getResidentPlayers } from "./notes-core.js";
import { findOverlayRole, isPretendAbility, roleAlignment } from "./notes-overlay-role.js";
import { getRoleByLooseName } from "./notes-storyteller-actions.js";

// 首夜的「爪牙信息」「恶魔信息」两步：叫醒谁、给他们看什么，都从魔典里的真实身份和恶魔伪装算出来，不另存。
// 7 人及以上才有（旅行者不算）。给爪牙看的只有恶魔和彼此的座位；给恶魔看的只有爪牙的座位和三个伪装。都不写角色。
//
// 会改变互认的角色在资料里写明 notesRules.evilInfo（说明见 TEMPLATES.md）；没写、但能力提到互认的，显示原文让说书人裁定。
//
// A step is an item without a player: { player: null, role: { id, name }, info: { wake, reminder, notes, message, ... } }.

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

/** The abilities at the table, with why one has no effect (`lost`); one that several players have goes without a seat. */
function readAbilities(game, seats) {
  const abilities = [
    ...seats.flatMap(({ player, role, believed }) => {
      const impaired = { poisoned: "中毒", drunk: "醉酒" }[player.condition] || "";
      const label = (item) => `${player.seat}号 ${item.name}`;
      return [
        { role, player, label: label(role), lost: impaired },
        ...(believed && believed !== role
          ? [{ role: believed, player, label: label(believed), lost: isPretendAbility(role) ? `其实是${role.name}` : impaired }]
          : []),
      ];
    }),
    ...getRoomFabledRoleOptions(game).map((role) => ({ role, label: role.name, lost: "" })),
  ];
  return abilities.map((ability) => (abilities.filter(({ role }) => role === ability.role).length > 1
    ? { ...ability, label: ability.lost ? ability.label : ability.role.name }
    : ability));
}

function describeAbility({ role, label, lost }, game) {
  const info = infoOf(role);
  if (!info) {
    const clause = readRole(role).split(/[。；]/).map(text).find((part) => CHANGES_INFO.test(part));
    return clause && !lost ? `${label}会改变互认，请按能力裁定：${clause}。` : "";
  }
  if (lost) {
    return info.rule ? `${label}${lost}：照常互认。` : "";
  }
  if (info.gainsAbility) {
    const others = getClaimRoleOptions(game)
      .filter((item) => infoOf(item)?.rule && roleAlignment(item) === "good").map((item) => item.name);
    return others.length ? `${label}：如果他今晚获得了${others.join("或")}的能力，互认按那个能力改。` : "";
  }
  return [info.rule === "strangers" ? "爪牙和恶魔互不相识。" : "", info.note].filter(Boolean).map((note) => `${label}：${note}`).join("");
}

const readBluffs = (game) => (game.storyteller?.bluffs || []).slice(0, BLUFF_COUNT).map(text).filter(Boolean);

/** What is wrong with the bluffs as they stand, "" when they are three good characters not in play. */
export function describeBluffs(game) {
  const bluffs = readBluffs(game);
  const seats = readSeats(game);
  const problems = bluffs.flatMap((name) => {
    const role = getRoleByLooseName(name, game);
    if (role && roleAlignment(role) !== "good") return [`${role.name}不是善良角色`];
    const holder = role && seats.find((seat) => seat.role === role);
    return holder ? [`${role.name}在场（${holder.player.seat}号）`] : [];
  });
  if (new Set(bluffs).size < bluffs.length) problems.push("有重复的伪装");
  if (bluffs.length < BLUFF_COUNT) problems.push(`还差 ${BLUFF_COUNT - bluffs.length} 个伪装`);
  return problems.join("；");
}

function getEvilInfoSteps(game, items) {
  const residents = getResidentPlayers(game);
  if (game.phaseType !== "night" || Number(game.phaseNumber) > 1 || residents.length < RESIDENTS_NEEDED) return [];

  const seats = readSeats(game);
  const abilities = readAbilities(game, seats);
  const active = (rule) => abilities.filter(({ role, lost }) => !lost && infoOf(role)?.rule === rule);
  if (active("none").length) return [];
  const areStrangers = active("strangers").length > 0;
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

  const blank = residents.filter((player) => !seats.some((seat) => seat.player === player));
  const shared = [
    blank.length ? `${blank.map((player) => `${player.seat}号`).join("、")}还没填真实身份，名单可能不全。` : "",
    ...abilities.map((ability) => describeAbility(ability, game)),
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
    steps.push(step("minion-info", "爪牙信息", {
      reminder: `叫醒${nameList(awake)}。${[
        awake.length > 1 ? "让他们互相认识" : "",
        shownDemons.length ? "指出恶魔是谁" : "",
        bluffsGoToMinions ? "给他们看三个不在场的善良角色" : "",
      ].filter(Boolean).join("，")}。不要说出角色。`,
      hasBluffs: bluffsGoToMinions,
      message: join(lines, bluffsGoToMinions),
      notes: [
        demons.length ? "" : "场上没有恶魔，只让爪牙互相认识。",
        hidden.length
          ? `${nameList(hidden)}以为自己是善良角色，不要叫醒。${bluffsGoToMinions ? "" : "爪牙是否得知他，由你裁定。"}`
          : "",
        decoys.length ? `${nameList(decoys)}会被爪牙当成恶魔，已写进恶魔里。` : "",
        unaware(minions).length ? `${nameList(unaware(minions))}以为自己是善良角色：不要叫醒，也没写进这段话。` : "",
      ],
    }));
  }

  const awakeDemons = aware(demons);
  if (awakeDemons.length) {
    const shownMinions = withDecoys(aware(minions));
    const lines = [
      awakeDemons.length > 1 ? `恶魔：${seatList(awakeDemons)}` : "",
      !areStrangers && shownMinions.length ? `你的爪牙：${seatList(shownMinions)}` : "",
    ];
    // 疯子, 提线木偶: 「恶魔(会)知道你是…」. They have a step of their own for it, if the script gives them one.
    const isKnown = ({ role }) => /恶魔会?知道你是/.test(text(role.ability));
    const hasStep = (seat) => items.some((item) => item.player?.id === seat.player.id && item.role === seat.role);
    const ruled = unaware(minions).filter((seat) => areStrangers || !isKnown(seat));
    const known = seats.filter((seat) => isKnown(seat) && !ruled.includes(seat));
    steps.push(step("demon-info", "恶魔信息", {
      reminder: `叫醒${nameList(awakeDemons)}。${!areStrangers && shownMinions.length ? "指出爪牙是谁，不说角色；再" : ""}给他看三个不在场的善良角色。`,
      hasBluffs: !bluffsGoToMinions,
      message: join(lines, !bluffsGoToMinions),
      notes: [
        awakeDemons.length > 1 ? `场上有 ${awakeDemons.length} 名恶魔，这段话会让他们互相认识。` : "",
        areStrangers || minions.length ? "" : "场上没有爪牙。",
        !areStrangers && decoys.length ? `${nameList(decoys)}会被恶魔当成爪牙，已写进爪牙里。` : "",
        ...known.map((seat) => (hasStep(seat)
          ? `${nameOf(seat)}没写进这段话，轮到他那一步再告诉恶魔。`
          : `另外告诉恶魔：${seat.player.seat}号是${seat.role.name}。`)),
        ruled.length ? `${nameList(ruled)}以为自己是善良角色，没写进这段话：恶魔是否得知，由你裁定。` : "",
      ],
    }));
  }
  return steps;
}

/**
 * Tonight's steps with 爪牙信息 and 恶魔信息 on the first night. They come first, but after the roles that change them:
 * 卡扎力 chooses his minions, 罂粟园 is a reminder of what not to do.
 */
export function withEvilInfo(game, items) {
  const steps = getEvilInfoSteps(game, items);
  if (!steps.length) return items;
  const changesInfo = (role) => Boolean(infoOf(role)) || CHANGES_INFO.test(readRole(role));
  const at = items.map(({ role, fabled }) => [role, ...(fabled || []).map((item) => item.role)].some(changesInfo)).lastIndexOf(true);
  return [...items.slice(0, at + 1), ...steps, ...items.slice(at + 1)];
}
