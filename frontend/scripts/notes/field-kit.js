import { escapeHtml } from "../utils.js";
import { addClaim } from "./notes-claim-history.js";
import { updatePlayerField, persistPlayerDraft } from "./notes-player-actions.js";
import { saveNotesState } from "../notes-state.js";

const labels = { claim:"身份声明", extraInfo:"技能信息", notes:"个人判断" };
const judgments = { 好:"good", 好人:"good", 坏:"evil", 坏人:"evil", 邪恶:"evil", 可疑:"suspect", 善良:"good" };

export function parseBrief(raw, seat, field) {
  let value = raw.trim().normalize("NFKC");
  const prefix = value.match(/^#?(\d+)\s*(?:号位?|座)?\s*[:，,]?\s*(跳|声明|认|技能信息|技能|信息|判断|觉得|可疑|好人|坏人)\s*:?\s*/);
  if (prefix) {
    seat = Number(prefix[1]);
    const word = prefix[2];
    field = /^(跳|声明|认)$/.test(word) ? "claim" : /技能|信息/.test(word) ? "extraInfo" : "notes";
    value = (Object.hasOwn(judgments, word) ? word : "") + value.slice(prefix[0].length);
  }
  return { seat:Number(seat), field, value:value.trim() };
}

function seats(game, selected, optional) {
  return `<select aria-label="关联座位">${optional ? '<option value="">不限玩家</option>' : ""}
    ${game.players.map(p => `<option value="${Number(p.seat)}" ${selected === p.id ? "selected" : ""}>${Number(p.seat)}号 ${escapeHtml(p.name || "")}</option>`).join("")}</select>`;
}

export function fieldKit(game) {
  const items = game.checklist || [];
  return `<details class="field-kit" data-details-key="brief">
    <summary>实战速记</summary>
    <div>${seats(game)}<select aria-label="记录类型">${Object.entries(labels).map(([key,label]) => `<option value="${key}">${label}</option>`).join("")}</select>
    <input maxlength="240" aria-label="速记内容" placeholder="例 3跳厨师、2信息查好、5可疑">
    <button class="primary-link" data-notes-action="brief">预览写入</button></div>
    <small>可直接填内容。带座号和关键词时自动识别座位及类型。</small>
  </details>
  <details class="field-kit" data-details-key="checklist">
    <summary>待确认 · ${items.filter(item => !item.done).length}</summary>
    ${[...items, null].map((item,i) => `<div data-index="${i}">
      ${item ? `<input type="checkbox" aria-label="已确认" data-notes-action="task-toggle" ${item.done ? "checked" : ""}>` : ""}
      ${seats(game,item?.playerId,true)}
      <input type="text" maxlength="240" aria-label="待确认内容" placeholder="要核实什么？" value="${escapeHtml(item?.text || "")}">
      <button class="secondary-link" data-notes-action="task-save">${item ? "保存" : "添加"}</button>
      ${item ? '<button class="secondary-link" data-notes-action="task-delete">删除</button>' : ""}
    </div>`).join("")}
  </details>`;
}

export function applyBrief(game, brief) {
  const { seat, field, value } = brief;
  const player = game.players.find(p => p.seat === seat);
  if (!player || !value || !Object.hasOwn(labels, field)) return window.alert("请检查座位和记录内容");
  const alignment = field === "notes" && Object.hasOwn(judgments,value) && judgments[value];
  const change = field === "claim" && player.claim ? "（原声明 " + player.claim + " 将保留在历史中）" :
    alignment ? "（同步更新阵营判断）" : "";
  if (!window.confirm(`${seat}号 ${player.name || ""} · ${labels[field]}${change}\n${value}\n确认写入本局笔记？`)) return false;
  if (field === "claim") addClaim(game,player,value);
  updatePlayerField(player.id,field,field === "claim" ? value :
    [player[field],value].filter(Boolean).join(field === "notes" ? "\n" : "；"));
  if (alignment) updatePlayerField(player.id,"alignment",alignment);
  persistPlayerDraft(player.id);
  return true;
}

export function kitAction(game, button) {
  const action = button.dataset.notesAction;
  const row = button.parentElement;
  const [seat, type] = row.querySelectorAll("select");
  if (action === "brief") return applyBrief(game,parseBrief(row.querySelector("input").value,seat.value,type.value));
  const index = Number(row.dataset.index);
  const items = game.checklist ||= [];
  const item = items[index];
  if (action === "task-delete") {
    if (!window.confirm("删除这条待确认事项？")) return false;
    items.splice(index,1);
  } else if (action === "task-toggle") item.done = button.checked;
  else {
    const text = row.querySelector('input[type=text]').value.trim();
    if (!text) return window.alert("请输入待确认内容");
    const playerId = game.players.find(p => p.seat === Number(seat.value))?.id || "";
    items[index] = { text, playerId, done:Boolean(item?.done) };
  }
  saveNotesState();
  return true;
}
