import { isSameGameRole } from "../notes-claims.js";
import { createId, escapeHtml } from "../utils.js";
import { phase, phaseIndex, actualPhase } from "./notes-replay.js";
import { phaseOptions, phaseAt } from "./notes-fact-controls.js";
import { addClaim, historyFor } from "./notes-claim-history.js";

const label = p => (p?.phaseType === "day" ? "白天 " : "夜晚 ") + Number(p?.phaseNumber);
function speaker(game,id) {
  const p = game.players.find(item => item.id === id);
  return p ? p.seat + "号 " + (p.name || "") : (game.departures || []).find(d => d.id === id)?.name || "已离场";
}
function facts(game) {
  return game.players.flatMap(p => (p.roleInfo?.records || []).filter(r => r.visibility !== "storyteller")
    .map(record => ({ player:p, record })));
}

export function recordConversation(game,playerId,values) {
  const player = game.players.find(p => p.id === playerId);
  const at = phase(values.at);
  if (!player || !at || phaseIndex(at) > phaseIndex(actualPhase(game))) return "请选择有效的私聊阶段";
  const fact = values.fact === "" || values.fact == null ? null : facts(game)[Number(values.fact)];
  const sourceId = values.sourceId || playerId;
  const source = game.players.find(p => p.id === sourceId);
  if (!source || (fact && fact.player.id !== sourceId)) return "请选择原始来源本人的技能记录";
  if (fact && phaseIndex(fact.record) > phaseIndex(at)) return "私聊不能早于技能发生阶段";
  const relay = sourceId !== playerId;
  const role = values.role?.trim();
  const variant = values.variant?.trim();
  const note = values.note?.trim();
  if (!fact && !role && !variant && !note) return "请至少填写一项私聊内容";
  if (variant && !relay) return "不同版本仅用于转述，请先选择原始来源";
  if (!relay && fact && role && !isSameGameRole(role, player.claim, game)) return "请先在上方录入该身份的技能信息";
  const included = !variant && values.include !== false;
  if (source.claim && !source.claimHistory) source.claimHistory = historyFor(source);
  let claim = historyFor(source).findLast(c => isSameGameRole(c.role, role || source.claim, game) && !c.withdrawnPhase);
  if (role && !claim && !relay) {
    claim = addClaim(game,player,role,{ occurredPhase:at, learnedPhase:at, primary:included, includeInDeduction:included });
    if (included && game.mode !== "storyteller") player.roleInfo = { version:3,roleId:"",records:[] };
  }
  const row = fact?.record;
  if (row) {
    row.id ||= createId("fact");
    if (!relay && !game.conversations?.some(c => c.factId === row.id && c.sourceId === c.playerId)) {
      row.learnedPhase = at;
      row.occurredPhase = phase(row);
      row.estimated = false;
      row.visibility = "private";
      delete row.publishedPhase;
      row.includeInDeduction = included;
      if (claim) row.claimId = claim.id;
    }
  }
  const entry = {
    id:createId("conversation"), playerId, sourceId, occurredPhase:at, learnedPhase:at, visibility:"private",
    role:role || claim?.role || "", claimId:claim?.id || "", factId:row?.id || "",
    credibility:values.credibility || "待核实", note:note || "", variant:variant || "",
    includeInDeduction:included, createdAt:new Date().toISOString(),
  };
  (game.conversations ||= []).unshift(entry);
  return "";
}

export function conversationEntries(game) {
  const indexed = new Map(facts(game).filter(f => f.record.id).map(f => [f.record.id,f]));
  return (game.conversations || []).map(c => {
    const sourceText = c.sourceId === c.playerId ? "直接" : "转述自 " + speaker(game,c.sourceId);
    const fact = indexed.get(c.factId);
    const skill = c.factId ? (fact ? label(fact.record) + "技能" : "原技能已归档或移除") : "";
    return { id:c.id, conversation:true, type:"info", phase:label(c.occurredPhase), createdAt:c.createdAt,
      text:["私聊 " + speaker(game,c.playerId),sourceText,c.role,skill,c.credibility,c.variant && "转述版本：" + c.variant,
        c.note,c.includeInDeduction ? "" : "不参与推理"].filter(Boolean).join(" · ") };
  });
}

export function saveConversation(game,button) {
  const container = button.closest("[data-conversation]");
  const field = key => container.querySelector(`[data-chat="${key}"]`);
  const values = Object.fromEntries(["role","sourceId","credibility","fact","variant","note"].map(k => [k,field(k).value]));
  values.at = phaseAt(Number(field("at").value));
  values.include = field("include").checked;
  return recordConversation(game,button.dataset.owner,values);
}

export function renderConversations(game,player) {
  const history = conversationEntries(game).filter((_,i) => game.conversations[i].playerId === player.id);
  return `<details data-conversation class="notes-detail-section"><summary>记录私聊（${history.length}）</summary>
    <p>先在上方填写技能，再关联原始记录。直接获知的技能会设为私人。转述不会重复计入推理。</p>
    <div class="notes-form-grid">
      <label class="note-field">私聊阶段<select data-chat="at">${phaseOptions(game,actualPhase(game))}</select></label>
      <label class="note-field">原始来源<select data-chat="sourceId"><option value="">本人直接告知</option>
        ${game.players.filter(p => p.id !== player.id).map(p => `<option value="${escapeHtml(p.id)}">转述自 ${escapeHtml(speaker(game,p.id))}</option>`).join("")}</select></label>
      <label class="note-field">自称身份<input data-chat="role" list="roleNameList" placeholder="可留空"></label>
      <label class="note-field">关联技能<select data-chat="fact"><option value="">未关联</option>
        ${facts(game).map(({player:p,record:r},i) => `<option value="${i}">${escapeHtml(speaker(game,p.id))} · ${escapeHtml(p.claim)} · ${label(r)}</option>`).join("")}</select></label>
      <label class="note-field">可信度<select data-chat="credibility"><option>待核实</option><option>可信</option><option>可疑</option></select></label>
      <label class="note-field">转述与原记录不同的内容<input data-chat="variant" placeholder="仅留存，不推理"></label>
      <label class="note-field">私人备注<textarea data-chat="note"></textarea></label>
      <label><input type="checkbox" data-chat="include" checked>直接获知的信息参与推理</label>
    </div>
    <button type="button" class="secondary-link" data-notes-action="save-conversation" data-owner="${escapeHtml(player.id)}">保存私聊</button>
    ${history.map(item => `<p>${escapeHtml(item.phase)} · ${escapeHtml(item.text)}</p>`).join("")}
  </details>`;
}
