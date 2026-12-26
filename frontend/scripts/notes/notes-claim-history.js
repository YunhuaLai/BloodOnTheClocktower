import { isSameGameRole } from "../notes-claims.js";
import { clearPlayerDraft, createEmptyRoleInfo } from "../notes-state.js";
import { createId, escapeHtml } from "../utils.js";
import { actualPhase, phase } from "./notes-replay.js";
import { phaseOptions, phaseAt } from "./notes-fact-controls.js";
import { findTypedRole, isRoleInfoOf, settleRoleInfo } from "./notes-role-info-owner.js";
import { isBlankRoleInfo, joinRoleInfo } from "./notes-role-info-records.js";

export function historyFor(player) {
  if (Array.isArray(player.claimHistory)) return player.claimHistory;
  return player.claim ? [{ id:"legacy-" + player.id, playerId:player.id, role:player.claim, primary:true,
    occurredPhase:null, learnedPhase:null, publishedPhase:null, visibility:"private", createdAt:null }] : [];
}

export function mainClaim(player) {
  return historyFor(player).filter(c => c.primary && !c.withdrawnPhase).at(-1);
}

// In a player's game the records follow the role, whichever claim it was written in. player.roleInfo holds those of the
// role claimed now; those of the others are put away in a claim of theirs (claim.roleInfo) until that role is claimed
// again, so that a record is only ever in one place.
function putAway(game,player,roleInfo,from) {
  const claim = [...player.claimHistory,from].findLast(c => isRoleInfoOf(roleInfo,c?.role,game)) || from;
  if (!claim || isBlankRoleInfo(roleInfo)) return;
  // An earlier version may have left some there already.
  claim.roleInfo = isStoredAs(claim,claim.role,game) && joinRoleInfo(claim.roleInfo,roleInfo) || roleInfo;
}
function takeBack(game,player) {
  for (const claim of [...player.claimHistory].reverse()) {
    const joined = isStoredAs(claim,player.claim,game) && joinRoleInfo(claim.roleInfo,player.roleInfo);
    if (!joined) continue;
    // Not to be taken for those of the claims in between when an earlier phase is replayed.
    claim.roleInfo.records?.forEach(r => { r.claimId ||= claim.id; });
    player.roleInfo = joined;
    delete claim.roleInfo;
  }
}
const isStoredAs = (claim,role,game) => isRoleInfoOf(claim.roleInfo,role,game,claim.role);

// Every change of the claim goes through here. from: the claim it was. A blank or a name that is no role yet moves no
// records (settleRoleInfo). A storyteller's game has the records of the true role only.
function setClaim(game,player,role,from) {
  const before = player.claim;
  const isOwn = game.mode !== "storyteller";
  const held = isOwn && player.roleInfo?.roleId && findTypedRole(before,game);
  if (held) player.roleInfo = { ...player.roleInfo, roleId:held.id }; // the id the role has now: the name is about to go
  const { roleInfo } = player;
  player.claim = role;
  settleRoleInfo(player,"claim",before,game);
  if (!isOwn) return;
  if (player.roleInfo !== roleInfo) putAway(game,player,roleInfo,from);
  takeBack(game,player);
  clearPlayerDraft(player.id); // one left from before would put the old records back
}

export function addClaim(game,player,role,options = {}) {
  const history = player.claimHistory = historyFor(player);
  const previous = mainClaim(player);
  const claim = { id:createId("claim"), playerId:player.id, role, primary:true,
    occurredPhase:phase(game), learnedPhase:actualPhase(game), publishedPhase:null,
    visibility:"private", createdAt:new Date().toISOString(), ...options };
  history.push(claim);
  if (claim.primary) setClaim(game,player,role,previous);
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
  setClaim(game,player,mainClaim(player)?.role || "",previous);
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
    const { roleInfo } = item;
    if (roleInfo && corrected.roleInfo !== roleInfo) {
      item.roleInfo = corrected.roleInfo;
      putAway(game,player,roleInfo); // the role may have been claimed another time
    }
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
  const role = next?.role || "";
  if (before && before !== next && game.mode !== "storyteller" && !isRoleInfoOf(player.roleInfo,role,game)) {
    putAway(game,player,player.roleInfo,before);
    player.roleInfo = createEmptyRoleInfo();
  }
  if (before !== next || role !== player.claim) setClaim(game,player,role);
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
