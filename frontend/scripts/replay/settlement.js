import { replayDialog } from "./dialog.js";
import { getActiveGame, saveNotesState } from "../notes-state.js";
import { escapeHtml as esc } from "../utils.js";
import { state } from "../state.js";
import { downloadJson } from "../notes/notes-game-actions.js";
import { buildDeductionInput, actualPhase } from "../notes/notes-replay.js";
import { findOverlayRole, getShownAlignment } from "../notes/notes-overlay-role.js";
import { getRoleByLooseName } from "../notes/notes-storyteller-actions.js";
import { announceAchievements } from "../achievements/notify.js";

const details = {reason:"胜负原因", bluffs:"恶魔伪装", storyteller:"说书人备注", reflection:"个人总结"};
const fields = {initialRole:"初始身份",initialAlignment:"初始阵营",finalRole:"最终身份",finalAlignment:"最终阵营",
  changes:"变化阶段及身份、阵营变化", impairment:"实际醉毒（阶段及原因）"};
function input(key,label,value = "") {
  if (key.endsWith("Alignment") || key === "winner") {
    return `<label>${label}<select name="${key}">${Object.entries({"":"未知",good:"善良",evil:"邪恶"})
      .map(([v,text]) => `<option value="${v}" ${v === value ? "selected" : ""}>${text}</option>`).join("")}</select></label>`;
  }
  return `<label>${label}<textarea name="${key}" rows="2">${esc(value)}</textarea></label>`;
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
  const final = truth.map(p => ({...p,role:roles.find(r => r.name === p.finalRole || r.id === p.finalRole)}));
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
  // 填好没保存就关闭（按钮或 Esc、手机返回键）会丢掉整张表，先问一句。
  let unsaved = false;
  const root = replayDialog(game,"赛后结算",() => !unsaved ||
    window.confirm("结算有修改还没保存。确定放弃这些修改并关闭？"));
  if (!root) return;
  const saved = game.settlement || {};
  const resolveRole = name => getRoleByLooseName(name,game);
  // 有「是X」标记的玩家，真实身份栏写的是他以为的角色：默认填 X 和 X 的阵营。
  const actual = p => ({finalRole:findOverlayRole(p,resolveRole)?.name || p.trueRole,
    finalAlignment:getShownAlignment(p,resolveRole)});
  const roster = game.players.map(p => saved.players?.find?.(r => r.id === p.id) || actual(p));
  root.innerHTML = `<p>未知可留空。仅完整备份与私人同步保留结算。基准文件包含真实身份、私人推理输入及醉毒记录，请妥善保管。</p>
    ${input("winner","胜方",saved.winner)}
    ${controls(details,{bluffs:game.storyteller?.bluffs?.join("、"),...saved})}
    ${game.players.map((p,i) => `<details><summary>${esc(p.seat)}号 ${esc(p.name)}</summary>
      ${controls(fields,roster[i])}</details>`).join("")}
    <button type="button" data-save>保存结算</button>
    <button type="button" data-export>导出为基准局 JSON</button><p role="status"></p>`;
  function collect() {
    return {...read(root,{winner:1,...details}),players:Array.from(root.querySelectorAll("details"),(el,i) =>
      ({id:game.players[i].id,seat:game.players[i].seat,...read(el,fields)}))};
  }
  root.oninput = () => { unsaved = true; };
  root.querySelector("[data-save]").onclick = () => {
    if (getActiveGame() !== game) return;
    game.settlement = collect();
    const status = root.querySelector("[role=status]");
    if (!saveNotesState({immediate:true})) {
      status.textContent = "保存失败，请保留页面并检查存储空间。";
      return;
    }
    unsaved = false;
    // 胜负类成就看结算：新解锁的写在状态里，同时弹出提示。
    const fresh = announceAchievements();
    status.textContent = fresh.length ? "结算已保存。解锁成就：" + fresh.map(item => item.title).join("、") : "结算已保存";
  };
  root.querySelector("[data-export]").onclick = () => {
    if (getActiveGame() === game) downloadJson(benchmark(game,collect(),state.roles),"deduction-benchmark.json");
  };
}
