// User-facing texts for explain.js: the entries shown for a chosen set of hypotheses, and the
// per-source evil lies.
import { COSTS } from "./costs.js";
import { doubtedSeats, hypothesisCost } from "./explain-problem.js";
import { assignHolders, countSeats, lowestSeat } from "./holders.js";

function seatText(seats) {
  return seats.map((seat) => `${seat}号`).join("、");
}

/** What a poison hypothesis (malfunction-sources.js) says. nights: the nights the entry covers so far. */
function poisonText(hypothesis, nights) {
  const text = effectText(hypothesis, nights);
  const { liars } = hypothesis;
  return liars?.length ? text.replace("假设", `假设${seatText(liars)}其实不是镇民；`) : text;
}

function effectText({ seat, center, effect, sourceName }, nights) {
  const drunk = effect.state === "drunk";
  const state = drunk ? "醉酒" : "中毒";
  if (effect.scope === "every_victim") {
    const victims = effect.victims === "townsfolk_neighbours" ? `${center}号两侧最近的镇民` : "其他所有玩家";
    if (effect.trigger) {
      return `假设${center}号爪牙死亡后，${sourceName}让${victims}都${state}`;
    }
    return `假设${effect.role.type === "demon" ? "恶魔是" : "场上有"}${sourceName}，${victims}都${state}`;
  }

  if (effect.trigger === "source_death") {
    return `假设${sourceName}死后，${seat}号一直${state}`;
  }
  if (effect.trigger) {
    return `假设${center}号爪牙死亡后，${sourceName}让${seat}号${state}`;
  }

  const when = {
    three_nights: `从${nights.join("、")}起三天三夜`,
    while_source_alive: "从某夜起",
    rest_of_game: "整局",
  }[effect.lasts] || `在${nights.join("、")}`;
  return drunk ? `假设${seat}号${when}因${sourceName}醉酒` : `假设${seat}号${when}被${sourceName}下毒`;
}

/**
 * The good sources among `chosen` whose holder claims something else:
 * role id -> { who, cost }, who that is and the charge for it.
 */
function concealedSources(problem, chosen) {
  const characters = new Map();
  chosen.forEach(({ goodRole, holders, hidden, outsider }) => {
    if (goodRole) {
      const earlier = characters.get(goodRole)?.holders ?? problem.goodSeats;
      characters.set(goodRole, { holders: earlier & holders, liars: hidden ? problem.claimedSeats : 0, outsider });
    }
  });

  const seats = assignHolders([...characters.values()], problem.hiddenOutsiders)?.seats || [];
  const concealed = new Map();
  let expected = problem.hiddenOutsiders;
  [...characters].forEach(([role, { holders, liars, outsider }], index) => {
    if (liars & (1 << seats[index])) {
      const isExpected = outsider && expected > 0;
      expected -= isExpected ? 1 : 0;
      concealed.set(role, {
        who: countSeats(holders) === 1 ? `${lowestSeat(holders)}号` : "有善良玩家",
        cost: isExpected ? 0 : COSTS.concealedSource,
      });
    }
  });
  return concealed;
}

function requirementReason(requirement, seat) {
  return requirement.reason.replace(
    "{others}",
    seatText(requirement.seats.filter((other) => other !== seat)) || "其他人",
  );
}

function liarText({ roleName }, count) {
  return `假设另有${count}名善良玩家没有说真身份，外来者人数才和${roleName}在场对得上`;
}

// Groups the chosen hypotheses into the entries shown to the user.
function describeHypotheses(problem, indexes, requirements, context) {
  const entries = new Map();
  const entryOf = new Map();
  const drunkRole = context.effects?.selfMalfunction?.[0]?.role;
  const concealed = concealedSources(problem, indexes.map((index) => problem.hypotheses[index]));
  // The first entry of such a source says who hides it, and has the charge for it.
  const introductions = new Map();
  const textOf = (hypothesis, entryId, nights) => {
    const text = poisonText(hypothesis, nights);
    const who = introductions.get(entryId);
    return who ? text.replace("假设", `假设${who}隐瞒了自己是${hypothesis.sourceName}；`) : text;
  };

  indexes.forEach((index) => {
    const hypothesis = problem.hypotheses[index];
    let entryId = hypothesis.id;
    if (hypothesis.kind === "poison") {
      entryId = hypothesis.shared ? hypothesis.id : `poisoned:${hypothesis.source}:${hypothesis.seat}`;
    } else if (hypothesis.kind === "misregister") {
      entryId = `misregister:${hypothesis.target}`;
    } else if (hypothesis.kind === "liar") {
      entryId = "liar";
    }
    entryOf.set(index, entryId);

    const existing = entries.get(entryId);
    if (existing && hypothesis.kind === "poison") {
      existing.nights.push(hypothesis.slot.label);
      existing.cost += hypothesis.repeats ? COSTS.poisonRepeatNight : hypothesisCost(hypothesis);
      existing.text = textOf(hypothesis, entryId, existing.nights);
      return;
    }

    if (existing && hypothesis.kind === "misregister") {
      existing.count += 1;
      existing.cost += hypothesisCost(hypothesis);
      existing.registeredAs = [...new Set([...existing.registeredAs, hypothesis.modeLabel])];
      existing.text = `假设${hypothesis.target}号${hypothesis.roleName}在${existing.count}条信息中被登记为${existing.registeredAs.join("/")}`;
      return;
    }

    if (existing && hypothesis.kind === "liar") {
      existing.count += 1;
      existing.cost += hypothesisCost(hypothesis);
      existing.text = liarText(hypothesis, existing.count);
      return;
    }

    let entry;
    let extra = 0;
    if (concealed.has(hypothesis.goodRole)) {
      const { who, cost } = concealed.get(hypothesis.goodRole);
      introductions.set(entryId, who);
      concealed.delete(hypothesis.goodRole);
      extra = cost;
    }
    if (hypothesis.kind === "marked") {
      entry = { type: "marked_poison", seat: hypothesis.seat, text: `${hypothesis.seat}号已标记醉/毒，信息可以失真` };
    } else if (hypothesis.kind === "drunk") {
      const reasons = requirements
        .filter((requirement) => requirement.eligible.includes(hypothesis.seat))
        .map((requirement) => `，并解释${requirementReason(requirement, hypothesis.seat)}`)
        .join("");
      entry = {
        type: "drunk",
        seat: hypothesis.seat,
        text: `假设${hypothesis.seat}号是${drunkRole?.name || "酒鬼"}，信息全程不可靠${reasons}`,
      };
    } else if (hypothesis.kind === "malfunction") {
      entry = { type: "possible_poison", seat: hypothesis.seat, text: `需要假设${hypothesis.seat}号当时醉/毒或失能` };
    } else if (hypothesis.kind === "poison") {
      entry = {
        type: "poisoned",
        ...(hypothesis.shared ? {} : { seat: hypothesis.seat }),
        ...(hypothesis.slot.label ? { nights: [hypothesis.slot.label] } : {}),
        source: hypothesis.sourceName,
        text: textOf(hypothesis, entryId, [hypothesis.slot.label]),
      };
    } else if (hypothesis.kind === "misregister") {
      entry = {
        type: "misregister",
        seat: hypothesis.target,
        count: 1,
        registeredAs: [hypothesis.modeLabel],
        text: `假设${hypothesis.target}号${hypothesis.roleName}在1条信息中被登记为${hypothesis.modeLabel}`,
      };
    } else if (hypothesis.kind === "herring") {
      const target = hypothesis.target === hypothesis.seat ? "自己" : `${hypothesis.target}号`;
      entry = {
        type: "red_herring",
        seat: hypothesis.target,
        source: hypothesis.seat,
        text: `假设${hypothesis.seat}号${hypothesis.roleName}的红鲱鱼是${target}，始终被当作${hypothesis.modeLabel}`,
      };
    } else if (hypothesis.kind === "holder") {
      const { seat, role } = hypothesis;
      const text = `假设${seat}号其实是${role.name}，不是自称的${context.seatInfo.get(seat).role.name}`;
      entry = { type: "concealed_character", seat, text };
    } else if (hypothesis.kind === "liar") {
      entry = { type: "concealed_character", count: 1, text: liarText(hypothesis, 1) };
    } else if (hypothesis.kind === "rule") {
      entry = { type: "global_info_rule", text: `若恶魔是${hypothesis.roleName}，镇民信息都为错误` };
    } else if (hypothesis.kind === "setup") {
      entry = {
        type: "setup_modifier",
        text: `假设有${hypothesis.roleName}：外来者${hypothesis.delta > 0 ? "+" : ""}${hypothesis.delta}`,
      };
    } else if (hypothesis.kind === "succession") {
      entry = {
        type: "succession",
        seat: hypothesis.toSeat,
        text: `假设${hypothesis.fromSeat}号恶魔${hypothesis.phaseText}死亡后由${hypothesis.toSeat}号继任（${hypothesis.roleName}）`,
      };
    } else {
      entry = { type: "unexplained", text: hypothesis.text || "暂时没有找到醉/毒、失能、错误登记或邪恶假报解释" };
    }

    entries.set(entryId, {
      id: entryId,
      ...entry,
      cost: hypothesisCost(hypothesis) + extra,
      covers: [],
    });
  });

  // The first entry to doubt a sober mark has the charge for it.
  let doubts = 0;
  indexes.forEach((index) => {
    const doubted = doubtedSeats(problem, index) & ~doubts;
    if (doubted) {
      doubts |= doubted;
      const seats = [...context.seatInfo.keys()].filter((seat) => doubted & (1 << seat));
      const entry = entries.get(entryOf.get(index));
      entry.cost += COSTS.markedSober * seats.length;
      entry.text += `（${seatText(seats)}标了「清」，成本更高）`;
    }
  });

  return { entries, entryOf };
}

function explainSeatLies(failures) {
  const bySeat = new Map();
  failures.forEach((observation) => {
    const seat = Number(observation.sourceSeat);
    const entry = bySeat.get(seat) || {
      id: `evil_lie:${seat}`,
      type: "evil_lie",
      seat,
      cost: COSTS.evilFalseInfo,
      text: `${seat}号在此局势中是邪恶方，可解释为假报信息`,
      covers: [],
    };
    entry.covers.push(observation.id);
    bySeat.set(seat, entry);
  });
  return [...bySeat.values()];
}

export { describeHypotheses, explainSeatLies, requirementReason, seatText };
