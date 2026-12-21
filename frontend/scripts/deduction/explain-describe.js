// User-facing texts for explain.js: the entries shown for a chosen set of hypotheses, and the
// per-source evil lies.
import { COSTS } from "./costs.js";
import { hypothesisCost } from "./explain-problem.js";

function seatText(seats) {
  return seats.map((seat) => `${seat}号`).join("、");
}

function poisonCost(nights) {
  return COSTS.poisonFirstNight + COSTS.poisonRepeatNight * (nights - 1);
}

function requirementReason(requirement, seat) {
  return requirement.reason.replace(
    "{others}",
    seatText(requirement.seats.filter((other) => other !== seat)) || "其他人",
  );
}

// Groups the chosen hypotheses into the entries shown to the user.
function describeHypotheses(problem, indexes, requirements, context) {
  const entries = new Map();
  const entryOf = new Map();
  const drunkRole = context.effects?.selfMalfunction?.[0]?.role;

  indexes.forEach((index) => {
    const hypothesis = problem.hypotheses[index];
    let entryId = hypothesis.id;
    if (hypothesis.kind === "poison") {
      entryId = `poisoned:${hypothesis.source}:${hypothesis.seat}`;
    } else if (hypothesis.kind === "misregister") {
      entryId = `misregister:${hypothesis.target}`;
    }
    entryOf.set(index, entryId);

    const existing = entries.get(entryId);
    if (existing && hypothesis.kind === "poison") {
      existing.nights.push(hypothesis.slot.label);
      existing.cost = poisonCost(existing.nights.length);
      existing.text = `假设${hypothesis.seat}号在${existing.nights.join("、")}被${hypothesis.sourceName}下毒`;
      return;
    }

    if (existing && hypothesis.kind === "misregister") {
      existing.count += 1;
      existing.cost += hypothesisCost(hypothesis);
      existing.registeredAs = [...new Set([...existing.registeredAs, hypothesis.modeLabel])];
      existing.text = `假设${hypothesis.target}号${hypothesis.roleName}在${existing.count}条信息中被登记为${existing.registeredAs.join("/")}`;
      return;
    }

    let entry;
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
        seat: hypothesis.seat,
        nights: [hypothesis.slot.label],
        source: hypothesis.sourceName,
        text: `假设${hypothesis.seat}号在${hypothesis.slot.label}被${hypothesis.sourceName}下毒`,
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
      entry = { type: "unexplained", text: "暂时没有找到醉/毒、失能、错误登记或邪恶假报解释" };
    }

    entries.set(entryId, {
      id: entryId,
      ...entry,
      cost: hypothesis.kind === "poison" ? poisonCost(1) : hypothesisCost(hypothesis),
      covers: [],
    });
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
