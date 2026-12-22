import { getClaimedRole, normalizeMatchText } from "./claims.js";
import { getDayExecutionDeathSeat, getDayNominatorSeats, getDayVotingSeats, hasDayActionHistory } from "./day-records.js";
import { getRoleDeductionProfile, getRoleDeductionReview, templateLabels } from "./profiles.js";
import { describeRowPhase, getRoleInfoRows } from "./role-info-rows.js";
import { aliveAt, aliveAtOrNow, deadSeatsAt, phaseOfRow } from "./timeline.js";

const yesValues = new Set(["yes", "true", "1", "是", "有", "命中"]);
const noValues = new Set(["no", "false", "0", "否", "无", "没有", "未命中"]);

function getAnalysisPlayers(game) {
  return Array.isArray(game?.players)
    ? game.players.filter(
        (player) => !(player?.isTraveller || player?.seatType === "traveller"),
      )
    : [];
}

function getRoleByName(name, catalog) {
  const query = normalizeMatchText(name);
  if (!query) {
    return null;
  }

  return (
    (catalog?.roles || []).find((role) =>
      [role.name, role.en, role.englishName, role.id].some(
        (value) => normalizeMatchText(value) === query,
      ),
    ) || null
  );
}

function getPlayerRole(player, game, catalog) {
  return getClaimedRole(player, game, catalog) || getRoleByName(player?.claim, catalog);
}

function getPlayerBySeat(players, seat) {
  return players.find((player) => Number(player.seat) === Number(seat)) || null;
}

function normalizeSeat(value, playerCount) {
  const seat = Number.parseInt(value, 10);
  if (!Number.isFinite(seat) || seat < 1 || seat > playerCount) {
    return 0;
  }

  return seat;
}

function describeSeats(seats) {
  return seats.map((seat) => `${seat}号`).join("、");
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

function roleFrom(row, spec, catalog) {
  return getRoleByName(valueFrom(row, spec), catalog);
}

const roleTypeLabels = { townsfolk: "镇民", outsider: "外来者", minion: "爪牙", demon: "恶魔" };

// A recorded character type ("都不是镇民"), or "" when the row has none.
function roleTypeFrom(row, spec) {
  const type = normalizeMatchText(valueFrom(row, spec));
  return Object.hasOwn(roleTypeLabels, type) ? type : "";
}

function uniqueSeats(values, playerCount) {
  return [...new Set(values.map((value) => normalizeSeat(value, playerCount)).filter(Boolean))];
}

function seatsFrom(row, spec, playerCount) {
  return uniqueSeats((spec?.keys || []).map((key) => entryFor(row, spec.source || "result")?.[key]), playerCount);
}

function seatFrom(row, spec, playerCount) {
  return normalizeSeat(valueFrom(row, spec), playerCount);
}

// Alive neighbours of `seat` during `phase` (the phase the information was learnt in).
// The centre seat is where the search starts, so its own life or death never matters (a dead
// source, e.g. a Ravenkeeper, still has neighbours). A player whose death phase is unknown, or
// every player when the row has no phase (v2), falls back to the current status;
// usesCurrentState is set when such a player was passed over or picked on the way to a neighbour.
function aliveNeighborSeats(players, seat, playerCount, phase) {
  const currentSeat = normalizeSeat(seat, playerCount);
  if (!currentSeat) {
    return { seats: [], usesCurrentState: false };
  }

  const states = new Map(
    players
      .filter((player) => Number(player.seat) !== currentSeat)
      .map((player) => [Number(player.seat), aliveAtOrNow(player, phase)]),
  );
  let usesCurrentState = false;
  const result = [];
  const walk = (step) => {
    for (let offset = 1; offset < playerCount; offset += 1) {
      const next = ((currentSeat - 1 + step * offset + playerCount * offset) % playerCount) + 1;
      const state = states.get(next);
      if (!state) {
        continue;
      }

      usesCurrentState = usesCurrentState || state.usesCurrentState;
      if (state.alive) {
        result.push(next);
        return;
      }
    }
  };

  walk(-1);
  walk(1);
  return { seats: [...new Set(result)], usesCurrentState };
}

function clockwiseSeatsBetween(startSeat, endSeat, playerCount) {
  const start = normalizeSeat(startSeat, playerCount);
  const end = normalizeSeat(endSeat, playerCount);
  if (!start || !end || start === end) {
    return [];
  }

  const seats = [];
  let seat = start === playerCount ? 1 : start + 1;
  while (seat !== end) {
    seats.push(seat);
    seat = seat === playerCount ? 1 : seat + 1;
  }

  return seats;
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

function groupFromTemplate(template, source, row, players, game) {
  const playerCount = game.playerCount;

  const phase = phaseOfRow(row);

  if (template.group === "source_alive_neighbors") {
    const neighbors = aliveNeighborSeats(players, source.seat, playerCount, phase);
    return {
      targets: neighbors.seats,
      usesCurrentState: neighbors.usesCurrentState,
    };
  }

  if (template.group === "target_alive_neighbors") {
    const targetSeat = seatFrom(row, template.seat, playerCount);
    const neighbors = aliveNeighborSeats(players, targetSeat, playerCount, phase);
    return {
      targets: neighbors.seats,
      targetSeat,
      usesCurrentState: neighbors.usesCurrentState,
    };
  }

  if (template.group === "clockwise_between_source_and_target") {
    const targetSeat = seatFrom(row, template.seat, playerCount);
    const targets = clockwiseSeatsBetween(source.seat, targetSeat, playerCount);
    // The long clockwise arc to a counterclockwise neighbour is still distance one.
    if (template.wrongIfTargetEvil) {
      const target = getPlayerBySeat(players, targetSeat);
      if (targets.length >= playerCount - 2 || !target ||
          (target.status && aliveAt(target, phase) === false)) return { targets: [] };
    }
    return {
      targets,
      targetSeat,
    };
  }

  return {
    targets: seatsFrom(row, template.seats, playerCount),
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

function buildRowObservation(template, source, role, row, players, game, catalog) {
  const sourceText = sourceLabel(source, role);
  const playerCount = game.playerCount;

  if (template.type === "adjacent_evil_pair_count") {
    const value = numericValue(row, template);
    return value === null
      ? null
      : baseObservation(source, role, row, template, `${sourceText}报相邻邪恶对数为${value}`, { value });
  }

  if (template.type === "evil_count_group" || template.type === "clockwise_evil_count") {
    const { targets, targetSeat, usesCurrentState } = groupFromTemplate(template, source, row, players, game);
    const value = numericValue(row, template);
    if (value === null || !targets.length) {
      return null;
    }

    const label =
      template.type === "clockwise_evil_count"
        ? `${sourceText}报到${targetSeat}号之间有${value}红`
        : `${sourceText}报${describeSeats(targets)}中有${value}红`;

    return baseObservation(source, role, row, template, label, {
      targets,
      targetSeat,
      targetMustBeGood: Boolean(template.targetMustBeGood),
      wrongIfTargetEvil: Boolean(template.wrongIfTargetEvil),
      value,
      ...(usesCurrentState === undefined ? {} : { usesCurrentState }),
    });
  }

  if (template.type === "good_player") {
    const targetSeat = seatFrom(row, template.seat, playerCount);
    const targetRole = roleFrom(row, template.role, catalog);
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
    const targets = seatsFrom(row, template.seats, playerCount);
    const targetRole = roleFrom(row, template.role, catalog);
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
    const targetSeat = seatFrom(row, template.seat, playerCount);
    const targetRole = roleFrom(row, template.role, catalog);
    return targetSeat && targetRole
      ? baseObservation(source, role, row, template, `${sourceText}报${targetSeat}号是${targetRole.name}`, {
          targetSeat,
          role: compactRole(targetRole),
        })
      : null;
  }

  if (template.type === "role_at_day_execution") {
    const targetRole = roleFrom(row, template.role, catalog);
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
    const targets = seatsFrom(row, template.seats, playerCount);
    const value = booleanValue(row, template);
    return targets.length && value !== null
      ? baseObservation(source, role, row, template, `${sourceText}查${describeSeats(targets)}含恶魔：${boolLabel(value)}`, {
          targets,
          value,
        })
      : null;
  }

  if (template.type === "not_demon_group") {
    const targets = seatsFrom(row, template.seats, playerCount);
    return targets.length
      ? baseObservation(source, role, row, template, `${sourceText}报${describeSeats(targets)}都不是恶魔`, { targets })
      : null;
  }

  if (template.type === "team_relation") {
    const targets = seatsFrom(row, template.seats, playerCount);
    const value = booleanValue(row, template);
    return targets.length === 2 && value !== null
      ? baseObservation(source, role, row, template, `${sourceText}报${describeSeats(targets)}同阵营：${boolLabel(value)}`, {
          targets,
          value,
        })
      : null;
  }

  if (template.type === "either_role") {
    const targetSeat = seatFrom(row, template.seat, playerCount);
    const goodRole = roleFrom(row, template.goodRole, catalog);
    const evilRole = roleFrom(row, template.evilRole, catalog);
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
    const { usesCurrentState } = deadSeatsAt(players, phaseOfRow(row));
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
    const targetSeat = seatFrom(row, template.seat, playerCount);
    const targetRole = roleFrom(row, template.role, catalog);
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

function buildAllTargetsObservation(template, source, role, rows, game, catalog) {
  if (template.type !== "role_guess_count") {
    return null;
  }

  const playerCount = game.playerCount;
  const guesses = rows
    .map((row) => ({
      seat: seatFrom(row, template.guesses.seat, playerCount),
      role: compactRole(roleFrom(row, template.guesses.role, catalog)),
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

function buildTemplateObservations(template, source, role, rows, players, game, catalog) {
  if (template.rowMode === "all_targets") {
    return [buildAllTargetsObservation(template, source, role, rows, game, catalog)].filter(Boolean);
  }

  return rows
    .map((row) => {
      const observation = buildRowObservation(template, source, role, row, players, game, catalog);
      const chosenSeats = observation ? chosenSeatsOf(row, role, game.playerCount) : [];
      return chosenSeats.length ? { ...observation, chosenSeats } : observation;
    })
    .filter(Boolean);
}

// The seats the source picked with its own ability, as opposed to the ones it was told about: a role that
// strikes whoever picks it (莽夫) needs to know.
function chosenSeatsOf(row, role, playerCount) {
  const fields = role?.abilityData?.interactionSchema?.target?.fields || [];
  const keys = fields.filter((field) => field.type === "seat").map((field) => field.key);
  return seatsFrom(row, { source: "target", keys }, playerCount);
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
  const players = getAnalysisPlayers(game);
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
      const nextObservations = buildTemplateObservations(template, source, role, rows, players, game, catalog);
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

  return { players, observations, unsupported };
}

export {
  extractObservations,
  getPlayerBySeat,
  getPlayerRole,
};
