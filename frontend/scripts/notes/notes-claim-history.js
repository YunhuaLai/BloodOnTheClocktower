import { isSameGameRole } from "../notes-claims.js";
import { createId, escapeHtml } from "../utils.js";
import { actualPhase, phase } from "./notes-replay.js";
import { phaseOptions, phaseAt } from "./notes-fact-controls.js";
import { settleRoleInfo } from "./notes-role-info-owner.js";

export function historyFor(player) {
  if (Array.isArray(player.claimHistory)) return player.claimHistory;
  return player.claim ? [{ id:"legacy-" + player.id, playerId:player.id, role:player.claim, primary:true,
    occurredPhase:null, learnedPhase:null, publishedPhase:null, visibility:"private", createdAt:null }] : [];
}

export function mainClaim(player) {
  return historyFor(player).filter(c => c.primary && !c.withdrawnPhase).at(-1);
}

// Every change of the claim goes through here: its records go with it only as long as it is the same role.
function setClaim(game,player,role) {
  const before = player.claim;
  player.claim = role;
  settleRoleInfo(player,"claim",before,game);
}

export function addClaim(game,player,role,options = {}) {
  const history = player.claimHistory = historyFor(player);
  const previous = mainClaim(player);
  if (previous && player.roleInfo?.roleId && game.mode !== "storyteller") {
    previous.roleInfo = structuredClone(player.roleInfo);
  }
  const claim = { id:createId("claim"), playerId:player.id, role, primary:true,
    occurredPhase:phase(game), learnedPhase:actualPhase(game), publishedPhase:null,
    visibility:"private", createdAt:new Date().toISOString(), ...options };
  history.push(claim);
  if (claim.primary) setClaim(game,player,role);
  return claim;
}

// One record per input session, even for multiple IME events.
const sessions = new WeakMap();
export function commitClaim(game,player,input,finished,name = input.value) {
  const role = name.trim();
  const pending = sessions.get(input);
  if (finished) sessions.delete(input);
  if (role === player.claim) return;
  if (pending && player.claimHistory?.includes(pending)) {
    if (role) {
      pending.role = role;
      setClaim(game,player,role);
      return;
    }
    if (!finished) return;
    player.claimHistory.splice(player.claimHistory.indexOf(pending),1);
    setClaim(game,player,mainClaim(player)?.role || "");
    return;
  }
  const current = mainClaim(player);
  if (role && current && isSameGameRole(current.role,role,game)) {
    // Another way to write the same role (imp): still this claim. The records point to it by its id.
    player.claimHistory = historyFor(player);
    mainClaim(player).role = role;
    setClaim(game,player,role);
    return;
  }
  if (role) {
    const claim = addClaim(game,player,role);
    if (!finished) sessions.set(input,claim);
    return;
  }
  if (!finished) return;
  player.claimHistory = historyFor(player);
  const previous = mainClaim(player);
  if (previous) previous.withdrawnPhase = actualPhase(game);
  setClaim(game,player,mainClaim(player)?.role || "");
}

export function editClaim(game, target, name = target.value) {
  const { owner, claimKey, claimField } = target.dataset;
  const player = game.players.find(p => p.id === owner);
  if (!player) return;
  if (claimField === "guess") {
    player.guessedRole = target.value.trim();
    return player;
  }
  const history = player.claimHistory = historyFor(player);
  const item = history.find(c => c.id === claimKey);
  if (!item) return;
  const before = mainClaim(player);
  if (claimField === "role" && name.trim()) {
    const corrected = { claim:name.trim(), roleInfo:item.roleInfo, isTraveller:player.isTraveller };
    settleRoleInfo(corrected,"claim",item.role,game);
    item.role = corrected.claim;
    if (item.roleInfo) item.roleInfo = corrected.roleInfo;
  }
  if (claimField === "publish") {
    item.visibility = "public";
    item.publishedPhase ||= actualPhase(game);
    item.occurredPhase ||= item.publishedPhase;
  }
  if (claimField === "private") item.visibility = "private";
  if (claimField === "withdraw") item.withdrawnPhase = actualPhase(game);
  if (claimField === "primary") {
    item.primary = true;
    item.primaryPhase = actualPhase(game);
    delete item.withdrawnPhase;
    history.push(...history.splice(history.indexOf(item),1));
  }
  if (["learnedPhase","occurredPhase","publishedPhase","withdrawnPhase"].includes(claimField)) {
    item[claimField] = phaseAt(Number(target.value));
  }
  const next = mainClaim(player);
  if (before !== next && game.mode !== "storyteller") {
    if (before) before.roleInfo = structuredClone(player.roleInfo);
    player.roleInfo = structuredClone(next?.roleInfo || { version:3,roleId:"",records:[] });
    player.claim = next?.role || "";
  } else {
    setClaim(game,player,next?.role || "");
  }
  return player;
}

export function renderClaims(player,game) {
  const rows = historyFor(player);
  const owner = escapeHtml(player.id);
  const repeated = game.players.filter(p => p.id !== player.id && player.claim && isSameGameRole(p.claim, player.claim, game));
  return `<label class="note-field">我的推测<input list="roleNameList" data-owner="${owner}" data-claim-field="guess" value="${escapeHtml(player.guessedRole || "")}"></label>
    <details class="note-field--wide"><summary>声明历史（${rows.length}）${repeated.length ? " · 重复声明：" + repeated.map(p => Number(p.seat)+"号").join("、") : ""}</summary>
    <p>修改上方自称会新增声明。录入有误时，在下方纠正原条目。公开声明不会公开关联技能。</p>
    ${rows.map(c => {
      const attrs = key => `data-owner="${owner}" data-claim-key="${escapeHtml(c.id)}" data-claim-field="${key}"`;
      const action = (key,text) => `<button type="button" class="secondary-link" data-notes-action="claim-edit" ${attrs(key)}>${text}</button>`;
      const select = (key,label) => `<label class="note-field">${label}<select ${attrs(key)}>${phaseOptions(game,c[key])}</select></label>`;
      return `<fieldset><legend>${escapeHtml(c.role)} · ${c.withdrawnPhase ? "已撤回" : mainClaim(player)?.id === c.id ? "主要声明" : "其他声明"} · ${c.visibility === "public" ? "公开" : "私人"}</legend>
        <label class="note-field">纠正角色<input list="roleNameList" ${attrs("role")} value="${escapeHtml(c.role)}"></label>
        ${select("occurredPhase","发生")}${select("learnedPhase","获知")}${select("publishedPhase","首次公开")}${select("withdrawnPhase","撤回")}
        ${action("primary","设为主要")}${c.withdrawnPhase ? "" : action("withdraw","撤回")}
        ${c.visibility === "public" ? action("private","改为私人") : action("publish","仅公开这条声明")}
      </fieldset>`;
    }).join("")}</details>`;
}
