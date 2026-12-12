import { actualPhase, phase, phaseIndex } from "./notes-replay.js";
import { escapeHtml } from "../utils.js";

export function phaseAt(index) {
  return phase({ phaseType:index % 2 ? "day" : "night", phaseNumber:Math.floor(index / 2) });
}
export function phaseOptions(game, selected) {
  let html = '<option value="">未知</option>';
  for (let i = 2; i <= phaseIndex(actualPhase(game)); i++) {
    html += `<option value="${i}" ${i === phaseIndex(selected) ? "selected" : ""}>${i % 2 ? "白天" : "夜晚"} ${Math.floor(i / 2)}</option>`;
  }
  return html;
}
export function renderFacts(player,game) {
  const rows = player.roleInfo?.records || [];
  if (!rows.length) return "";
  return `<details><summary>技能信息的获知与公开时间</summary>${rows.map((r,index) => {
    const field = key => `data-fact="${key}" data-owner="${escapeHtml(player.id)}" data-record="${index}"`;
    return `<fieldset><legend>${r.phaseType === "day" ? "白天" : "夜晚"} ${Number(r.phaseNumber)}</legend>
      <label class="note-field">获知阶段${!r.learnedPhase || r.estimated ? "（估算）" : ""}
        <select ${field("learnedPhase")}>${phaseOptions(game,r.learnedPhase || r)}</select></label>
      <label class="note-field">可见范围<select ${field("visibility")}>
        ${Object.entries({private:"私人",storyteller:"仅说书人",public:"公开"}).map(([v,label]) =>
          `<option value="${v}" ${v === r.visibility ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="note-field">首次公开阶段（未知时不分享）<select ${field("publishedPhase")}>${phaseOptions(game,r.publishedPhase)}</select></label>
      <label><input type="checkbox" ${field("includeInDeduction")} ${r.includeInDeduction !== false ? "checked" : ""}>参与推理</label>
    </fieldset>`;
  }).join("")}</details>`;
}
export function editFact(game,target) {
  const {owner, record, fact} = target.dataset;
  const row = game?.players.find(p => p.id === owner)?.roleInfo?.records?.[Number(record)];
  if (!row) return;
  if (fact === "includeInDeduction") row.includeInDeduction = target.checked;
  if (fact === "visibility") {
    row.visibility = target.value;
    if (row.visibility === "public") row.publishedPhase ||= actualPhase(game);
  }
  if (fact === "publishedPhase") row.publishedPhase = phaseAt(Number(target.value));
  if (fact === "learnedPhase") {
    row.learnedPhase = phaseAt(Number(target.value)) || phase(row);
    row.estimated = !target.value;
  }
}
