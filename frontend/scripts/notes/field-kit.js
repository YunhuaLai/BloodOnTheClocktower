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

/**
 * The quick line of 「记一条信息」. What is written without a seat number goes to `seat`, the one picked under it, as the kind
 * chosen here; with `asksSeat` there is none to pick, and the line asks for it.
 */
export function renderBriefLine(game, { seat = 0, asksSeat = false, text = "", type = "claim", isFocused = false } = {}) {
  const target = asksSeat ? `不带时记到${seats(game)}` : Number(seat) ? `不带时记到 ${Number(seat)} 号` : "";
  return `
    <div class="notes-brief" data-seat="${Number(seat) || ""}">
      <div class="notes-brief-line">
        <input maxlength="240" data-record-draft="text" aria-label="速记内容" placeholder="速记，如 3跳厨师、5可疑" value="${escapeHtml(text)}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done"${isFocused ? " data-sheet-autofocus" : ""}>
        <button type="button" class="secondary-link" data-notes-action="brief">写入</button>
      </div>
      <p>带座号和关键词时自动识别座位及类型。</p>
      ${target && `<div class="notes-brief-target">${target}，算作
        <select data-record-draft="type" aria-label="记录类型">${Object.entries(labels).map(([key,label]) => `<option value="${key}"${key === type ? " selected" : ""}>${label}</option>`).join("")}</select>
      </div>`}
    </div>`;
}

/** How many things are still to be checked. */
export const countOpenTasks = (game) => (game.checklist || []).filter(item => !item.done).length;

/** 待确认: what is to be asked or checked later, each with the seat it is about, and an empty row for the next one. */
export function renderChecklist(game) {
  return [...(game.checklist || []), null].map((item,i) => `
    <div class="notes-checklist-row${item?.done ? " is-done" : ""}" data-index="${i}">
      ${item ? `<label class="notes-checklist-done"><input type="checkbox" aria-label="已确认" data-notes-action="task-toggle" ${item.done ? "checked" : ""}></label>` : ""}
      <input type="text" maxlength="240" aria-label="待确认内容" placeholder="要核实什么？" value="${escapeHtml(item?.text || "")}">
      ${seats(game,item?.playerId,true)}
      <button type="button" class="${item ? "secondary-link" : "primary-link"}" data-notes-action="task-save">${item ? "保存" : "添加"}</button>
      ${item ? '<button type="button" class="notes-text-button" data-notes-action="task-delete">删除</button>' : ""}
    </div>`).join("");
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
  if (action === "brief") {
    const line = button.closest(".notes-brief");
    // The kind, and before it the seat when the line asks for one.
    const selects = [...line.querySelectorAll("select")];
    const seat = selects.length > 1 ? selects[0].value : line.dataset.seat;
    return applyBrief(game,parseBrief(line.querySelector("input").value,seat,selects.at(-1)?.value));
  }
  const row = button.closest?.(".notes-checklist-row") || button.parentElement;
  const [seat] = row.querySelectorAll("select");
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
