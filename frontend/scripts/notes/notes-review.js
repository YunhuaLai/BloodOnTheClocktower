import { escapeHtml } from "../utils.js";
import { getClaimRoleOptions } from "../deduction/claims.js";
import { findClaimGroups, checkHardConstraints } from "../deduction/constraints.js";
import { buildSeatInfo } from "../deduction/explain-seats.js";
import { collectEffects } from "../deduction/effects.js";
import { getPlayerRole } from "../deduction/observations.js";
import { getDeadVoteConflicts, isExileNomination } from "./notes-day-records.js";
import { isKnownDeadVoterOnDay } from "./notes-death.js";
import { getAbilityPhasePlan, listPlanPhases, isRoleInfoEntryFilled } from "./notes-role-info-records.js";
import { actualPhase, phaseIndex } from "./notes-replay.js";
import { ownsRoleInfo } from "./notes-role-info-owner.js";

const label = p => (p.phaseType === "night" ? "第" + p.phaseNumber + "夜" : "第" + p.phaseNumber + "天");
const filled = row => [...(row.targetEntries || []), ...(row.resultEntries || [])].some(isRoleInfoEntryFilled);

function reviewActions(player,role,game,add) {
  const meta = role?.abilityData?.abilityMeta;
  const records = (player.roleInfo?.records || []).filter(r =>
    r.visibility !== "storyteller" && (game.mode !== "storyteller" || r.visibility) && filled(r));
  const seat = [player.seat];
  const plan = getAbilityPhasePlan(meta);
  const death = player.status === "alive" ? -1 : phaseIndex(player.death);
  const afterDeath = role?.notesRules?.afterDeath || plan.kind === "death";
  const end = phaseIndex(actualPhase(game));
  if (!role || !meta || !ownsRoleInfo(player,role,game)) {
    if (records.length || player.claim) add("unknown",seat,"身份或技能时点资料不足，请人工复核");
    return;
  }
  const seen = new Map();
  for (const row of records) {
    const index = phaseIndex(row);
    if (index < 0) {
      add("unknown-time",seat,"技能发生阶段未知，请人工复核");
      continue;
    }
    if (!afterDeath && death >= 0 && index > death) {
      add("after-death",seat,label(row) + "记录了死后行动，请核对复活、获得能力或死亡时间",true);
    }
    const wrong = index > end || (plan.phaseType && (row.phaseType !== plan.phaseType ||
      row.phaseNumber < plan.firstNumber || (plan.kind === "fixed" && row.phaseNumber !== plan.firstNumber)));
    if (plan.kind === "death" && death >= 0 && index < death) {
      add("timing",seat,label(row) + "早于已记录的死亡阶段，请核对触发时间");
    }
    if (wrong || (plan.kind === "once" && seen.size && !seen.has(index))) {
      add("timing",seat,label(row) + "与通常行动时点不符，请核对角色变化或额外行动");
    }
    const previous = seen.get(index);
    if (previous && JSON.stringify(previous.targetEntries) === JSON.stringify(row.targetEntries) &&
        JSON.stringify(previous.resultEntries) !== JSON.stringify(row.resultEntries)) {
      add("result",seat,label(row) + "同一目标有不同结果，请核对更正、醉酒或中毒",true);
    }
    seen.set(index,row);
  }
  if (player.status !== "alive" && death < 0 && records.length && !afterDeath) {
    add("death-time",seat,"死亡阶段未知，行动先后需人工复核");
  }
  if (meta.recordable && ["recurring","fixed"].includes(plan.kind) && !afterDeath) {
    const missing = listPlanPhases(plan,actualPhase(game)).filter(p => {
      const i = phaseIndex(p);
      return i < end && (player.status === "alive" || i < death) && !seen.has(i);
    });
    if (missing.length) add("missing",seat,missing.map(label).join("、") + "未记录行动，可能尚未获知或未触发");
  }
}

function reviewVotes(game,seatInfo,add) {
  const extra = n => seatInfo.get(Number(n))?.role?.notesRules?.deadVoting;
  for (const {seat} of getDeadVoteConflicts(game)) {
    if (!extra(seat)) add("vote",[Number(seat)],"多次使用死亡票，请核对死亡时间和特殊投票能力",true,true);
  }
  for (const day of game.dayRecords || []) {
    const nominators = new Set();
    const nominees = new Set();
    for (const n of day.nominations || []) {
      if (isExileNomination(game,n)) continue;
      const from = Number(n.nominatorSeat);
      const to = Number(n.nomineeSeat);
      if (!from && !to) continue;
      const prefix = "第" + day.dayNumber + "天";
      if (!from || !to) add("incomplete",[from || to],prefix + "提名双方未填全",false,true);
      if (from && (nominators.has(from) || isKnownDeadVoterOnDay(seatInfo.get(from)?.player,day.dayNumber))) {
        if (!extra(from)) add("nomination",[from],prefix + "重复或死后提名，请复核特殊提名能力",true,true);
      }
      if (to && nominees.has(to)) add("nominee",[to],prefix + "重复被提名，请复核提名是否有效",true,true);
      nominators.add(from);
      nominees.add(to);
    }
  }
}

export function reviewGame(game,catalog) {
  const issues = new Map();
  const add = (kind,seats,message,warning=false,timeline=false) => {
    const players = seats.map(s => game.players.find(p => Number(p.seat) === Number(s))).filter(Boolean);
    const id = [kind,...players.map(p => p.id),message].join("|");
    issues.set(id,{ id,kind,seats,message,warning,timeline,playerId:players[0]?.id });
  };
  const seatInfo = buildSeatInfo(game.players,p => p.claim ? getPlayerRole({claim:p.claim},game,catalog) : null);
  const claimGroups = findClaimGroups(seatInfo);
  const effects = collectEffects(getClaimRoleOptions(game,catalog));
  // A conditional check on the claims, never a conclusion about which seats are evil.
  const constraints = checkHardConstraints({ evilSeatSet:new Set() },{ game,seatInfo,claimGroups,effects });
  for (const check of [...constraints.violations,...constraints.requirements]) {
    if (check.type === "duplicate_claim") {
      add(check.type,check.seats,"重复声明，请复核醉酒、伪装或角色变化");
    } else if (["townsfolk_count","outsider_count"].includes(check.type)) {
      const type = check.type === "outsider_count" ? "外来者" : "镇民";
      add(check.type,check.seats,type + "声明超出标准名额，请复核配置调整和酒鬼等能力");
    }
  }
  if (!effects.countsReliable && game.players.some(p => p.claim)) add("setup",[],"配置变化未完全建模，名额需人工复核");
  for (const {player,role} of seatInfo.values()) {
    const claims = player.claimHistory || [];
    const claimed = claims.map(c => getPlayerRole({claim:c.role},game,catalog)?.id || c.role);
    if (new Set(claimed).size > 1) add("changed",[player.seat],"曾更改声明，请核对改口时间或身份变化");
    reviewActions(player,role,game,add);
  }
  for (const chat of game.conversations || []) {
    if (!chat.variant) continue;
    const seats = game.players.filter(p => [chat.playerId,chat.sourceId].includes(p.id)).map(p => p.seat);
    add("variant",seats,label(chat.occurredPhase) + "转述与原信息不同，请核对私聊来源");
  }
  reviewVotes(game,seatInfo,add);
  return [...issues.values()].sort((a,b) => Number(b.warning) - Number(a.warning));
}

export function markReview(game,id,status) {
  if (!id || !["confirmed","explained","ignored","open"].includes(status)) return;
  const reviews = game.reviews ||= {};
  if (status === "open") delete reviews[id];
  else reviews[id] = { status, at:phaseIndex(actualPhase(game)) };
}

export function renderReview(game,catalog) {
  const issues = reviewGame(game,catalog);
  if (!issues.length) return "";
  const statusOf = issue => {
    const review = game.reviews?.[issue.id];
    return review?.status === "ignored" && review.at !== phaseIndex(actualPhase(game)) ? "" : review?.status;
  };
  const labels = { confirmed:"已确认",explained:"已解释",ignored:"本阶段忽略" };
  const open = issues.filter(issue => !statusOf(issue)).length;
  return `<details class="notes-review" data-details-key="review"><summary>记录复核 · ${open} 条待处理</summary>
    <p>仅用于核对笔记，不能据此判定玩家说谎。暂时忽略的项目会在下一阶段恢复。</p>
    ${issues.map(issue => {
      const status = statusOf(issue);
      const action = (key,name) => `<button type="button" class="secondary-link" data-notes-action="review-mark" data-review="${escapeHtml(issue.id)}" data-status="${key}">${name}</button>`;
      return `<article class="notes-review-item">
        <strong>${status ? escapeHtml(labels[status]) : issue.warning ? "警告" : "提醒"} · ${issue.seats.map(s => Number(s)+"号").join("、")}</strong>
        <p>${escapeHtml(issue.message)}</p>
        <div class="notes-tools">
          ${status ? action("open","重新检查") : action("confirmed","确认") + action("explained","已解释") + action("ignored","暂时忽略")}
          ${issue.timeline ? '<button type="button" class="secondary-link" data-notes-action="switch-tab" data-tab="timeline">核对时间线</button>' :
            issue.playerId ? `<button type="button" class="secondary-link" data-notes-action="open-player" data-player-id="${escapeHtml(issue.playerId)}" data-sheet-trigger="player" aria-haspopup="dialog">纠错</button>` : ""}
        </div></article>`;
    }).join("")}</details>`;
}
