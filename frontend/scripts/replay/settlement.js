import { replayDialog } from "./dialog.js";
import { getActiveGame, saveNotesState } from "../notes-state.js";
import { escapeHtml as esc } from "../utils.js";
import { state } from "../state.js";
import { downloadJson, RECORD_ONLY } from "../notes/notes-game-actions.js";
import { buildDeductionInput, actualPhase } from "../notes/notes-replay.js";
import { findOverlayRole, getShownAlignment } from "../notes/notes-overlay-role.js";
import { getRoleByLooseName } from "../notes/notes-storyteller-actions.js";
import { findRoleByName } from "../deduction/role-names.js";
import { announceAchievements } from "../achievements/notify.js";
import { getSettlementDraft, getSettlementLabel } from "./settlement-draft.js";
import { getSettlementPrefill } from "./settlement-prefill.js";

const details = {reason:"怎么赢的", bluffs:"恶魔伪装", storyteller:"说书人备注", reflection:"个人总结"};
const sides = {good:"善良",evil:"邪恶","":"未知"};
// 每一行的阵营也带着 data-side（只为上色），点它是展开那一行。
const SIDE_BUTTONS = ".settle-sides [data-side]";
const fields = {initialRole:"初始身份",initialAlignment:"初始阵营",finalRole:"最终身份",finalAlignment:"最终阵营",
  changes:"变化阶段及身份、阵营变化", impairment:"实际醉毒（阶段及原因）"};
function input(key,label,value = "") {
  if (key.endsWith("Alignment") || key === "winner") {
    return `<label>${label}<select name="${key}">${Object.entries({"":"未知",good:"善良",evil:"邪恶"})
      .map(([v,text]) => `<option value="${v}" ${v === value ? "selected" : ""}>${text}</option>`).join("")}</select></label>`;
  }
  return `<label>${label}<textarea name="${key}" rows="${key === "reason" ? 1 : 2}">${esc(value)}</textarea></label>`;
}
function controls(labels,data) {
  return Object.entries(labels).map(([key,label]) => input(key,label,data[key])).join("");
}
function read(root,labels) {
  return Object.fromEntries(Object.keys(labels).map(k => [k,root.querySelector('[name="' + k + '"]').value.trim()]));
}

export function benchmark(game, settlement, roles) {
  const truth = settlement.players.map(({seat,initialRole,initialAlignment,finalRole,finalAlignment,changes,impairment}) =>
    ({seat,initialRole,initialAlignment,finalRole,finalAlignment,changes,impairment}));
  const final = truth.map(p => ({...p,role:getRoleByLooseName(p.finalRole,game) || findRoleByName(p.finalRole,roles)}));
  const demons = final.filter(p => p.role?.type === "demon");
  return { type:"deduction-benchmark", version:1,
    game:buildDeductionInput(game,{at:actualPhase(game),roles}),
    truth:{players:truth, winner:settlement.winner, bluffs:settlement.bluffs,
      demonSeat:demons.length === 1 ? demons[0].seat : null,
      minionSeats:final.filter(p => p.role?.type === "minion").map(p => p.seat),
      roles:Object.fromEntries(final.filter(p => p.finalRole).map(p => [p.seat,p.finalRole])),
      partial:final.some(p => !p.role || !p.finalAlignment) || demons.length !== 1} };
}

export function openSettlement(game) {
  const root = replayDialog(game,"赛后结算");
  if (root) drawSettlement(root,game);
}

function drawSettlement(root, game) {
  const draft = getSettlementDraft(game);
  // 保存过的以保存的为准，「未知」也是；预填的随表单一起画出来，所以算在基线（cell.base）里，不是没保存的修改。
  const prefill = getSettlementPrefill(game);
  const saved = game.settlement || { winner:prefill.winner };
  const resolveRole = name => getRoleByLooseName(name,game);
  // 有「是X」标记的玩家，真实身份栏写的是他以为的角色：默认填 X 和 X 的阵营。
  const actual = p => ({...prefill.initial.get(p.id),finalRole:findOverlayRole(p,resolveRole)?.name || p.trueRole,
    finalAlignment:getShownAlignment(p,resolveRole)});
  const roster = game.players.map(p => saved.players?.find?.(r => r.id === p.id) || actual(p));
  const {reason,...notes} = details;
  const written = {bluffs:game.storyteller?.bluffs?.join("、"),...saved};
  // 谁赢了用三个按钮选，写进藏着的那一格：没保存的内容、保存和导出都只认那一格。
  root.innerHTML = `<div class="settle-restored" data-restored hidden><p></p><button type="button" data-discard>放弃未保存的内容</button></div>
    ${game.mode === "storyteller" && !game.settlement ? "<p>魔典上能确定的胜方和身份已经填好，请核对。说不准的留空，比如有能力可能改变胜负时的胜方，和中途换过身份、又查不到首夜记录的玩家。</p>" : ""}
    <div class="settle-winner" role="group" aria-label="谁赢了"><span aria-hidden="true">谁赢了</span>
      <div hidden>${input("winner","谁赢了",saved.winner)}</div>
      <div class="settle-sides">${Object.entries(sides).map(([side,text]) =>
        `<button type="button" data-side="${side}">${text}</button>`).join("")}</div></div>
    ${controls({reason},written)}
    <div class="settle-seats"><p>最终身份，点一行可以改</p>
      <p class="settle-columns" aria-hidden="true"><span>座位</span><span>身份</span><span>阵营</span></p>
      ${game.players.map((p,i) => `<details><summary><span class="settle-seat"><b>${esc(p.seat)}<span class="visually-hidden">号</span></b><small>${esc(p.name)}</small></span>
        <span class="settle-role" data-final-role></span><span class="settle-side" data-final-side></span></summary>
        <div class="settle-fields">${controls(fields,roster[i])}</div></details>`).join("")}</div>
    ${controls(notes,written)}
    <p>未知可留空。仅完整备份与私人同步保留结算。基准文件包含真实身份、私人推理输入及醉毒记录，请妥善保管。</p>
    <button type="button" data-export>导出为基准局 JSON</button>
    <div class="settle-end"><p role="status"></p><button type="button" class="is-main" data-save>保存结算</button></div>`;
  const sections = Array.from(root.querySelectorAll("details"));
  function collect() {
    return {...read(root,{winner:1,...details}),players:sections.map((el,i) =>
      ({id:game.players[i].id,seat:game.players[i].seat,...read(el,fields)}))};
  }

  // 没保存的内容按格子留着，只留和对局不一样的：没碰过的格子下次按那时的对局重新填，不会把旧身份写回去。
  const cells = [
    ...Object.entries({winner:"谁赢了",...details}).map(([name,where]) => ({key:"/" + name,where,box:root,name})),
    ...sections.flatMap((box,i) => Object.keys(fields).map(name =>
      ({key:game.players[i].id + "/" + name,where:game.players[i].seat + "号",box,name}))),
  ].map(cell => ({...cell,field:cell.box.querySelector('[name="' + cell.name + '"]')}));
  const valueOf = ({field}) => field.value.trim();
  const settle = () => cells.forEach(cell => { cell.base = valueOf(cell); });
  /** 三个按钮哪个按下，每一行现在填的身份和阵营。 */
  function paint() {
    for (const button of root.querySelectorAll(SIDE_BUTTONS)) button.setAttribute("aria-pressed",String(button.dataset.side === root.querySelector('[name="winner"]').value));
    sections.forEach(box => {
      const {finalRole,finalAlignment} = read(box,{finalRole:1,finalAlignment:1});
      const role = box.querySelector("[data-final-role]"), side = box.querySelector("[data-final-side]");
      role.textContent = finalRole || "未知";
      role.dataset.type = resolveRole(finalRole)?.type || "";
      side.textContent = sides[finalAlignment] || sides[""];
      side.dataset.side = finalAlignment;
    });
  }
  const banner = root.querySelector("[data-restored]");
  settle();
  const restored = cells.filter(({key,base}) => (draft.read()?.[key] ?? base) !== base);
  for (const cell of restored) {
    cell.field.value = draft.read()[cell.key];
    cell.mark = document.createElement("strong");
    cell.mark.textContent = "本机没保存的修改";
    cell.field.before(cell.mark);
    if (cell.box !== root) cell.box.open = true;
  }
  banner.querySelector("p").textContent = `上次填了没保存的内容已经放回来：${
    [...new Set(restored.map(({where}) => where))].join("、")}。点「保存结算」才会写进对局，其余是对局现在的内容。`;
  function keepChanges() {
    paint();
    const changed = cells.filter(cell => valueOf(cell) !== cell.base);
    if (changed.length) draft.keep(Object.fromEntries(changed.map(cell => [cell.key,valueOf(cell)])));
    else draft.drop();
    for (const cell of restored) cell.mark.hidden = !changed.includes(cell);
    banner.hidden = !restored.some(cell => changed.includes(cell));
    for (const button of document.querySelectorAll('[data-notes-action="settlement"]')) button.textContent = getSettlementLabel(game);
  }
  keepChanges();

  root.oninput = keepChanges;
  root.onclick = ({target}) => {
    const button = target.closest?.(SIDE_BUTTONS);
    if (!button) return;
    root.querySelector('[name="winner"]').value = button.dataset.side;
    keepChanges();
  };
  root.querySelector("[data-discard]").onclick = () => {
    if (!window.confirm("放弃没保存的内容，回到对局现在的内容？")) return;
    draft.drop();
    drawSettlement(root,game);
  };
  root.querySelector("[data-save]").onclick = () => {
    const status = root.querySelector("[role=status]");
    if (getActiveGame() !== game) {
      status.textContent = "没有保存：这局刚在别处更新过。请关闭窗口再打开一次，填的内容会留着。";
      return;
    }
    game.settlement = collect();
    if (!saveNotesState({immediate:true})) {
      status.textContent = "保存失败，请保留页面并检查存储空间。";
      return;
    }
    settle();
    keepChanges();
    // 胜负类成就看结算：新解锁的写在状态里，同时弹出提示。
    const fresh = announceAchievements();
    status.textContent = fresh.length ? "结算已保存。解锁成就：" + fresh.map(item => item.title).join("、") : "结算已保存";
  };
  root.querySelector("[data-export]").onclick = () => {
    if (getActiveGame() === game) downloadJson(benchmark(game,collect(),state.roles),"deduction-benchmark.json",RECORD_ONLY);
  };
}
