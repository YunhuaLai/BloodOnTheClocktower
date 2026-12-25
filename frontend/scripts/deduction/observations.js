import { getClaimedRole, getClaimRoleOptions, normalizeMatchText } from "./claims.js";
import { getDayExecutionDeathSeat, getDayNominatorSeats, getDayVotingSeats, hasDayActionHistory } from "./day-records.js";
import { getRoleDeductionProfile, getRoleDeductionReview, templateLabels } from "./profiles.js";
import { describeRowPhase, getRoleInfoRows } from "./role-info-rows.js";
import { findRoleByName } from "./role-names.js";
import { createSeating } from "./seating.js";
import { aliveAt, deadSeatsAt, phaseOfRow } from "./timeline.js";

const yesValues = new Set(["yes", "true", "1", "是", "有", "命中"]);
const noValues = new Set(["no", "false", "0", "否", "无", "没有", "未命中"]);

// The character a record names. Those the game can use come first, as for a claim (getClaimedRole): scripts share
// names, and 「2、3 号里有战车」 is about the 战车 of this script, not the first one in the library.
function createRoleFinder(game, catalog) {
  const pool = getClaimRoleOptions(game, catalog);
  return (name) => findRoleByName(name, pool) || findRoleByName(name, catalog?.roles);
}

function getPlayerRole(player, game, catalog) {
  return getClaimedRole(player, game, catalog) || findRoleByName(player?.claim, catalog?.roles);
}

function describeSeats(seats) {
  const seated = seats.filter((seat) => seat > 0).map((seat) => `${seat}号`);
  return [...seated, ...(seated.length < seats.length ? ["已离场的旅行者"] : [])].join("、");
}

function getRows(player, abilityData = null) {
  return getRoleInfoRows(player?.roleInfo, abilityData);
}

function hasRecordedValue(row) {
  return [...Object.values(row.target || {}), ...Object.values(row.result || {})].some(
    (value) => String(value ?? "").trim(),
  );
}

function firstValue(entry, keys) {
  for (const key of keys) {
    const value = entry?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return value;
    }
  }

  return "";
}

function entryFor(row, source) {
  return source === "target" ? row.target : row.result;
}

function valueFrom(row, spec) {
  return firstValue(entryFor(row, spec?.source || "result"), spec?.keys || []);
}

function numberFrom(row, spec) {
  const value = valueFrom(row, spec);
  if (value === "") {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function booleanFrom(row, spec) {
  const value = normalizeMatchText(valueFrom(row, spec));
  if (!value) {
    return null;
  }

  if (yesValues.has(value)) {
    return true;
  }

  if (noValues.has(value)) {
    return false;
  }

  return null;
}

function roleFrom(row, spec, findRole) {
  return findRole(valueFrom(row, spec));
}

const roleTypeLabels = { townsfolk: "镇民", outsider: "外来者", minion: "爪牙", demon: "恶魔" };

// A recorded character type ("都不是镇民"), or "" when the row has none.
function roleTypeFrom(row, spec) {
  const type = normalizeMatchText(valueFrom(row, spec));
  return Object.hasOwn(roleTypeLabels, type) ? type : "";
}

// Every seat a record names: residents, and the travellers at the table (seating.js seatOf).
function seatsFrom(row, spec, seating) {
  const values = (spec?.keys || []).map((key) => entryFor(row, spec.source || "result")?.[key]);
  return [...new Set(values.map((value) => seating.seatOf(value)).filter(Boolean))];
}

function seatFrom(row, spec, seating) {
  return seating.seatOf(valueFrom(row, spec));
}

function roleLabel(role) {
  return role?.name || "某身份";
}

function boolLabel(value) {
  return value ? "是" : "否";
}

function directionLabel(value) {
  if (value === "clockwise") {
    return "左";
  }

  if (value === "counterclockwise") {
    return "右";
  }

  return "说书人选择";
}

function compactRole(role) {
  if (!role) {
    return null;
  }

  return {
    id: role.id,
    englishName: role.englishName,
    en: role.en,
    name: role.name,
    type: role.type,
  };
}

function baseObservation(source, role, row, template, label, extra = {}) {
  return {
    id: `${source.id}:${role?.id || "unknown"}:${row.index}:${template.type}:${label}`,
    sourceId: source.id,
    sourceSeat: Number(source.seat),
    sourceRoleName: role?.name || source.claim || "未填身份",
    sourceRoleType: role?.type || "",
    rowIndex: row.index + 1,
    phase: phaseOfRow(row),
    kind: template.type,
    templateType: template.type,
    templateLabel: templateLabels[template.type] || template.type,
    label,
    // What the ability did (a shot that killed), not what the storyteller said: never "false information".
    ...(template.information === false ? { information: false } : {}),
    ...extra,
  };
}

function sourceLabel(source, role) {
  return `${source.seat}号${role?.name || source.claim || "信息位"}`;
}

// The living neighbours of `seat`. targetOptions: the groups they may have been, when that is not known
// (a traveller who may not have joined yet, a player whose status is 「?」); targets then lists everybody in them.
function neighbourGroup(seating, seat, phase) {
  const { options, usesCurrentState } = seating.aliveNeighbours(seat, phase);
  return {
    targets: [...new Set(options.flat())],
    ...(options.length > 1 ? { targetOptions: options } : {}),
    usesCurrentState,
  };
}

function groupFromTemplate(template, source, row, seating) {
  const phase = phaseOfRow(row);

  if (template.group === "source_alive_neighbors") {
    return neighbourGroup(seating, seating.seatOf(source.seat), phase);
  }

  if (template.group === "target_alive_neighbors") {
    const targetSeat = seatFrom(row, template.seat, seating);
    return { ...neighbourGroup(seating, targetSeat, phase), targetSeat };
  }

  if (template.group === "clockwise_between_source_and_target") {
    const sourceSeat = seating.seatOf(source.seat);
    const targetSeat = seatFrom(row, template.seat, seating);
    // The long clockwise arc to a counterclockwise neighbour is still distance one.
    if (template.wrongIfTargetEvil) {
      const target = seating.playerAt(targetSeat);
      if (!seating.clockwiseBetween(targetSeat, sourceSeat, phase).length || !target ||
          aliveAt(target, phase) === false) return { targets: [] };
    }
    return {
      targets: seating.clockwiseBetween(sourceSeat, targetSeat, phase),
      targetSeat,
    };
  }

  return {
    targets: seatsFrom(row, template.seats, seating),
  };
}

function numericValue(row, template) {
  if (template.fixedValue !== undefined) {
    return template.fixedValue;
  }

  return numberFrom(row, template.value);
}

function booleanValue(row, template) {
  if (template.fixedValue !== undefined) {
    return template.fixedValue;
  }

  return booleanFrom(row, template.value);
}

// The day a row refers to: an explicit field wins; otherwise phased rows use the day that just ended
// (info learned on night N is about day N - 1), and unphased v2 rows fall back to their position.
function dayNumberFromRow(row, template) {
  const explicitDay =
    numberFrom(row, template.day) ||
    numberFrom(row, { source: "target", keys: ["day", "dayNumber", "phase"] }) ||
    numberFrom(row, { source: "result", keys: ["day", "dayNumber", "phase"] });

  if (explicitDay) {
    return explicitDay;
  }

  if (row.phaseType === "night" && row.phaseNumber > 1) {
    return row.phaseNumber - 1;
  }

  if (row.phaseType === "day") {
    return row.phaseNumber;
  }

  return row.index + 1;
}

function buildRowObservation(template, source, role, row, seating, game, findRole) {
  const sourceText = sourceLabel(source, role);

  if (template.type === "adjacent_evil_pair_count") {
    const value = numericValue(row, template);
    return value === null
      ? null
      : baseObservation(source, role, row, template, `${sourceText}报相邻邪恶对数为${value}`, { value });
  }

  if (template.type === "evil_count_group" || template.type === "clockwise_evil_count") {
    const { targets, targetOptions, targetSeat, usesCurrentState } = groupFromTemplate(template, source, row, seating);
    const value = numericValue(row, template);
    if (value === null || !targets.length) {
      return null;
    }

    const label =
      template.type === "clockwise_evil_count"
        ? `${sourceText}报到${targetSeat}号之间有${value}红`
        : `${sourceText}报${targetOptions ? "存活邻座（可能是" : ""}${describeSeats(targets)}${targetOptions ? "）" : ""}中有${value}红`;

    return baseObservation(source, role, row, template, label, {
      targets,
      ...(targetOptions ? { targetOptions } : {}),
      targetSeat,
      targetMustBeGood: Boolean(template.targetMustBeGood),
      wrongIfTargetEvil: Boolean(template.wrongIfTargetEvil),
      value,
      ...(usesCurrentState === undefined ? {} : { usesCurrentState }),
    });
  }

  if (template.type === "good_player") {
    const targetSeat = seatFrom(row, template.seat, seating);
    const targetRole = roleFrom(row, template.role, findRole);
    return targetSeat
      ? baseObservation(
          source,
          role,
          row,
          template,
          `${sourceText}报${targetSeat}号是善良${targetRole ? roleLabel(targetRole) : "玩家"}`,
          { targetSeat, role: compactRole(targetRole) },
        )
      : null;
  }

  if (template.type === "role_in_group" || template.type === "not_role_type_group") {
    const targets = seatsFrom(row, template.seats, seating);
    const targetRole = roleFrom(row, template.role, findRole);
    // Only an exclusion can be about a whole character type (牧师).
    const roleType = template.type === "not_role_type_group" ? roleTypeFrom(row, template.roleType) : "";
    if (!targets.length || (!targetRole && !roleType)) {
      return null;
    }

    const relationText =
      template.type === "role_in_group"
        ? `${describeSeats(targets)}里有${targetRole.name}`
        : `${describeSeats(targets)}都不是${roleType ? roleTypeLabels[roleType] : targetRole.name}`;

    return baseObservation(source, role, row, template, `${sourceText}报${relationText}`, {
      targets,
      ...(roleType ? { roleType } : { role: compactRole(targetRole) }),
    });
  }

  if (template.type === "role_at_seat") {
    const targetSeat = seatFrom(row, template.seat, seating);
    const targetRole = roleFrom(row, template.role, findRole);
    return targetSeat && targetRole
      ? baseObservation(source, role, row, template, `${sourceText}报${targetSeat}号是${targetRole.name}`, {
          targetSeat,
          role: compactRole(targetRole),
        })
      : null;
  }

  if (template.type === "role_at_day_execution") {
    const targetRole = roleFrom(row, template.role, findRole);
    const dayNumber = dayNumberFromRow(row, template);
    const targetSeat = getDayExecutionDeathSeat(game, dayNumber);
    return targetSeat && targetRole
      ? baseObservation(
          source,
          role,
          row,
          template,
          `${sourceText}报第${dayNumber}天被处决的${targetSeat}号是${targetRole.name}`,
          { dayNumber, targetSeat, role: compactRole(targetRole) },
        )
      : null;
  }

  if (template.type === "demon_in_group") {
    const targets = seatsFrom(row, template.seats, seating);
    const value = booleanValue(row, template);
    return targets.length && value !== null
      ? baseObservation(source, role, row, template, `${sourceText}查${describeSeats(targets)}含恶魔：${boolLabel(value)}`, {
          targets,
          value,
        })
      : null;
  }

  if (template.type === "not_demon_group") {
    const targets = seatsFrom(row, template.seats, seating);
    return targets.length
      ? baseObservation(source, role, row, template, `${sourceText}报${describeSeats(targets)}都不是恶魔`, { targets })
      : null;
  }

  if (template.type === "team_relation") {
    const targets = seatsFrom(row, template.seats, seating);
    const value = booleanValue(row, template);
    return targets.length === 2 && value !== null
      ? baseObservation(source, role, row, template, `${sourceText}报${describeSeats(targets)}同阵营：${boolLabel(value)}`, {
          targets,
          value,
        })
      : null;
  }

  if (template.type === "either_role") {
    // The Dreamer may not choose a traveller: such a row says nothing.
    const targetSeat = seating.residentSeatOf(valueFrom(row, template.seat));
    const goodRole = roleFrom(row, template.goodRole, findRole);
    const evilRole = roleFrom(row, template.evilRole, findRole);
    return targetSeat && (goodRole || evilRole)
      ? baseObservation(source, role, row, template, `${sourceText}给${targetSeat}号筑梦：${roleLabel(goodRole)} / ${roleLabel(evilRole)}`, {
          targetSeat,
          goodRole: compactRole(goodRole),
          evilRole: compactRole(evilRole),
        })
      : null;
  }

  if (template.type === "demon_voted_today") {
    const value = booleanValue(row, template);
    const dayNumber = dayNumberFromRow(row, template);
    const voterSeats = getDayVotingSeats(game, dayNumber);
    if (value === null || !hasDayActionHistory(game, dayNumber, "vote")) {
      return null;
    }

    return baseObservation(
      source,
      role,
      row,
      template,
      `${sourceText}报第${dayNumber}天恶魔是否投票：${boolLabel(value)}`,
      { dayNumber, voterSeats, value },
    );
  }

  if (template.type === "minion_nominated_today") {
    const value = booleanValue(row, template);
    const dayNumber = dayNumberFromRow(row, template);
    const nominatorSeats = getDayNominatorSeats(game, dayNumber);
    if (value === null || !hasDayActionHistory(game, dayNumber, "nomination")) {
      return null;
    }

    return baseObservation(
      source,
      role,
      row,
      template,
      `${sourceText}报第${dayNumber}天爪牙是否提名：${boolLabel(value)}`,
      { dayNumber, nominatorSeats, value },
    );
  }

  if (template.type === "evil_dead_count") {
    const value = numericValue(row, template);
    // checkers.js recounts the dead with the same rule; the flag is for the UI.
    const phase = phaseOfRow(row);
    const usesCurrentState =
      deadSeatsAt(seating.residents, phase).usesCurrentState || seating.deadTravellers(phase).usesCurrentState;
    return value === null
      ? null
      : baseObservation(source, role, row, template, `${sourceText}报死亡邪恶数为${value}`, {
          value,
          usesCurrentState,
        });
  }

  if (template.type === "demon_minion_distance") {
    const value = numericValue(row, template);
    return value === null
      ? null
      : baseObservation(source, role, row, template, `${sourceText}报恶魔到最近爪牙距离为${value}`, { value });
  }

  if (template.type === "role_guess") {
    const targetSeat = seatFrom(row, template.seat, seating);
    const targetRole = roleFrom(row, template.role, findRole);
    const value = booleanValue(row, template);
    return targetSeat && targetRole && value !== null
      ? baseObservation(source, role, row, template, `${sourceText}猜${targetSeat}号是${targetRole.name}：${boolLabel(value)}`, {
          targetSeat,
          role: compactRole(targetRole),
          value,
        })
      : null;
  }

  if (template.type === "nearest_evil_direction") {
    const value = normalizeMatchText(valueFrom(row, template.value));
    return value
      ? baseObservation(source, role, row, template, `${sourceText}报最近邪恶在${directionLabel(value)}`, { value })
      : null;
  }

  return null;
}

function buildAllTargetsObservation(template, source, role, rows, seating, findRole) {
  if (template.type !== "role_guess_count") {
    return null;
  }

  const guesses = rows
    .map((row) => ({
      seat: seatFrom(row, template.guesses.seat, seating),
      role: compactRole(roleFrom(row, template.guesses.role, findRole)),
    }))
    .filter((guess) => guess.seat && guess.role);
  // The count is learnt on a later row (e.g. the night after the guesses): use the first row that has it.
  const value = rows.map((row) => numberFrom(row, template.value)).find((item) => item !== null) ?? null;

  return guesses.length && value !== null
    ? baseObservation(source, role, rows[0] || { index: 0 }, template, `${sourceLabel(source, role)}报${guesses.length}个猜测中猜中${value}个`, {
        guesses,
        value,
      })
    : null;
}

function buildTemplateObservations(template, source, role, rows, seating, game, findRole) {
  if (template.rowMode === "all_targets") {
    return [buildAllTargetsObservation(template, source, role, rows, seating, findRole)].filter(Boolean);
  }

  return rows
    .map((row) => {
      const observation = buildRowObservation(template, source, role, row, seating, game, findRole);
      const chosenSeats = observation ? chosenSeatsOf(row, role, seating) : [];
      return chosenSeats.length ? { ...observation, chosenSeats } : observation;
    })
    .filter(Boolean);
}

// The seats the source picked with its own ability, as opposed to the ones it was told about: a role that
// strikes whoever picks it (莽夫) needs to know.
function chosenSeatsOf(row, role, seating) {
  const fields = role?.abilityData?.interactionSchema?.target?.fields || [];
  const keys = fields.filter((field) => field.type === "seat").map((field) => field.key);
  return seatsFrom(row, { source: "target", keys }, seating);
}

function unsupportedEntry(source, role, row, review) {
  const rowSuffix = row ? describeRowPhase(row) : "已记录";
  return {
    id: `${source.id}:${role?.id || "unknown"}:${row?.index ?? "all"}:unsupported`,
    sourceSeat: Number(source.seat),
    status: review.status,
    label: `${sourceLabel(source, role)}${rowSuffix}：${review.label}`,
  };
}

function extractObservations(game, catalog) {
  const seating = createSeating(game, (player) => getPlayerRole(player, game, catalog));
  const findRole = createRoleFinder(game, catalog);
  // Worlds, and whose information is read: the residents. Travellers are only ever part of what was learnt.
  const players = seating.residents;
  const observations = [];
  const unsupported = [];

  players.forEach((source) => {
    const role = getPlayerRole(source, game, catalog);
    const rows = getRows(source, role?.abilityData).filter(hasRecordedValue);
    if (!rows.length) {
      return;
    }

    if (!role) {
      rows.forEach(row => unsupported.push(unsupportedEntry(source, role, row, {status:"missing", label:"无法识别身份"})));
      return;
    }
    const profile = getRoleDeductionProfile(role);
    const review = getRoleDeductionReview(role);
    if (profile?.status !== "supported" || !profile.templates?.length) {
      rows.forEach((row) => unsupported.push(unsupportedEntry(source, role, row, review)));
      return;
    }

    const matched = new Set();
    profile.templates.forEach((template) => {
      const nextObservations = buildTemplateObservations(template, source, role, rows, seating, game, findRole);
      if (template.rowMode === "all_targets" && nextObservations.length) {
        rows.forEach(row => matched.add(row.index));
      } else {
        nextObservations.forEach(item => matched.add(item.rowIndex - 1));
      }
      observations.push(...nextObservations);
    });

    for (const row of rows) {
      if (!matched.has(row.index)) unsupported.push(unsupportedEntry(source, role, row,
        { status: "incomplete", label: "缺少有效目标或结果" }));
    }
  });

  return { players, seating, observations, unsupported };
}

export {
  createRoleFinder,
  extractObservations,
  getPlayerRole,
};
