import { state } from "../state.js";
import { escapeHtml as h } from "../utils.js";
import { createGameFromSetup, saveNotesState, getNotesSpaceId } from "../notes-state.js";
import { captureSummaries } from "../notes/notes-phase-summary.js";
import { savePhase } from "../notes/notes-replay.js";

const button = (op,label,id="") => `<button type="button" class="secondary-link" data-op="${op}" data-ref="${h(id)}">${label}</button>`;
const stamp = value => new Date(value).toLocaleString("zh-CN",{month:"short",day:"numeric",weekday:"short",hour:"2-digit",minute:"2-digit"});
const gameFor = id => state.notes.games.find(game => game.id==="team-"+id);
// 成员在手机上用房间座位表建的自己那一局（rooms/own-game.js）。
const ownGameFor = id => state.notes.games.find(game => game.mode!=="storyteller" && game.id.startsWith("seat-team-"+id));
const winner = {good:"善良胜利",evil:"邪恶胜利",unknown:"未记录胜负"};

export function scheduleFields(crews, selected, rebook) {
  return `<div class="wide team-panel">
    <label>固定车队<select name="crew"><option value="">不关联车队</option>
      ${crews.filter(c=>c.captain).map(c=>`<option value="${c.id}" ${c.id===selected?"selected":""}>${h(c.title)}</option>`).join("")}</select></label>
    <div class="team-row"><label>举办期数<input name="count" type="number" value="1" min="1" max="12" required></label>
      <label>重复间隔<select name="interval"><option value="7">每周</option><option value="14">每两周</option><option value="1">每天</option></select></label></div>
    <small>按本地时间排期，最多 12 期。每期独立报名和管理。车队成员会收到站内邀请。</small>
    ${rebook?'<label class="team-check"><input type="checkbox" name="reinvite" checked>邀请原班正式成员</label>':""}
  </div>`;
}

export function datesFor(data) {
  const shift = (value, days) => {
    const date = new Date(value);
    date.setDate(date.getDate()+days);
    return date.toISOString();
  };
  return Array.from({length:Number(data.count)},(_,i)=>({
    starts:shift(data.starts,i*data.interval), ends:shift(data.ends,i*data.interval)
  }));
}

/** notice：每支车队标题下面要另写的话。 */
export function crewList(crews, notice=()=>"") {
  return `<section class="profile-card team-panel"><h2>固定车队</h2>
    <p>房主可从小队详情邀请原班成员组建车队。加入后会收到新活动邀请，每场单独报名。</p></section>
    ${crews.map(c=>`<section class="profile-card team-panel"><div class="team-row"><h2>${h(c.title)}</h2>
      <span class="team-tag">${c.captain?"我管理的":c.joined?"已加入":"邀请待处理"}</span></div>
      ${notice(c)}
      <p>${c.members.map(m=>h(m.name)+(m.leader?"（队长）":m.joined?"":"（待加入）")).join("、")}</p>
      ${(c.events||[]).map(e=>`<a data-link href="/teams?id=${e.id}">${stamp(e.starts)} · ${h(e.title)} ›</a>`).join("")}
      <div class="team-row">${c.captain?`<a data-link class="primary-link" href="/teams?new&crew=${c.id}">安排活动</a>${button("disband","解散车队",c.id)}`:
        (c.joined?"":button("accept_crew","加入车队",c.id))+button("leave_crew",c.joined?"退出车队":"拒绝",c.id)}</div></section>`).join("")}`;
}

/** 谁进了房间（team-arrivals.js）。座位是各人自己坐下的，没进来的多半是还没打开这一页。 */
const describeArrivals = ({total,absent}) => absent.length
  ? `已进房间 ${total-absent.length}/${total}，还没进：${absent.map(({seat,name})=>seat+" 号"+(name?" · "+h(name):"")).join("、")}`
  : `${total} 人都进房间了`;

function roundCard(r,index,arrivals) {
  const game = r.host && gameFor(r.id);
  const own = ownGameFor(r.id);
  const result = game?.settlement?.winner || r.winner || "unknown";
  return `<article class="team-panel team-member">
    <div class="team-row"><strong>第 ${index+1} 局 · ${stamp(r.started)}</strong>
    <span class="team-tag">${r.finished?winner[r.winner]:"进行中"}</span></div>
    ${r.recap?`<p>${h(r.recap)}</p>`:""}
    ${arrivals&&!r.finished&&r.room?`<p data-arrivals>${describeArrivals(arrivals)}</p>`:""}
    <div class="team-row">
      ${!r.host && r.room?`<a class="primary-link" href="/board#room-${r.room}">进入公共圆桌</a>`:""}
      ${!r.host && !r.finished && !r.room?"房间已关闭，请联系说书人重新开房。":""}
      ${r.host&&!r.finished&&game&&!game.endedAt?button("reconnect","继续主持",r.id):""}
      ${game?`<a class="secondary-link" data-link href="/notes?game=team-${r.id}">我的对局</a>
        <a class="secondary-link" data-link href="/notes?game=team-${r.id}&replay=1">历史回放</a>`:""}
      ${own?`<a class="secondary-link" data-link href="/notes?game=${h(own.id)}">${game?"我的玩家对局":"我的对局"}</a>`:""}
    </div>
    ${r.host&&!game?"<small>本机未找到该局，请先同步原账号的对局笔记，或在原设备继续主持。</small>":""}
    ${r.host?`<details ${!r.finished&&game?.endedAt?"open":""}><summary>${r.finished?"修改复盘":"结束并发布复盘"}</summary>
    <form data-action="finish" class="team-panel">
      <input name="round" type="hidden" value="${r.id}">
      <label>本局战绩<select name="winner">${Object.entries(winner).map(([key,label])=>`<option value="${key}" ${result===key?"selected":""}>${label}</option>`).join("")}</select></label>
      <label>成员可见的复盘<textarea maxlength="1500" rows="4" name="recap" placeholder="记录关键提名、转折或复盘结论">${h(r.recap)}</textarea></label>
      <small>优先带入赛后结算胜方。仅发布上方内容，完整笔记和回放保留在说书人账号中。发布后移除小队圆桌入口，已有链接保留至房间过期。</small>
      <button class="primary-link">发布战绩与复盘</button>
    </form></details>`:""}
  </article>`;
}

export function sessionPanels(t,arrivals=null) {
  const rounds=t.rounds||[];
  const live=rounds.some(r=>!r.finished);
  const canStart=t.mine==="host"&&!t.cancelled&&!live&&Date.parse(t.ends)>Date.now();
  const players=t.members.filter(m=>m.kind==="player");
  const enough=players.length>=Math.max(5,t.minimum)&&players.length<=15;
  const locked=t.script||!t.candidates?.length;
  const statistics = ["good","evil","unknown"].map(k=>rounds.filter(r=>r.winner===k).length);
  return `${canStart||rounds.length?`<section class="profile-card team-panel"><h2>对局与复盘</h2>
    ${rounds.length?`<small>善良胜 ${statistics[0]} · 邪恶胜 ${statistics[1]} · 未记录 ${statistics[2]}</small>`:""}
    ${canStart?`<p>按报名顺序入座 · ${players.filter(p=>p.confirmed).length}/${players.length} 已确认</p>
      ${!enough?"正式玩家需满足最低人数，且为 5 至 15 人。":!locked?"请房主先锁定剧本。":
      `<button data-op="start" class="primary-link">${rounds.length?"再开一局":"一键开局"}</button>`}`:""}
    ${rounds.map((r,i)=>roundCard(r,i,arrivals)).reverse().join("")}</section>`:""}
    ${t.dates?.length>1?`<section class="profile-card team-panel"><h2>系列活动</h2><div class="team-row">
      ${t.dates.map(d=>`<a data-link class="${d.id===t.id?"primary":"secondary"}-link" href="/teams?id=${d.id}">${stamp(d.starts)}${d.cancelled?" · 已取消":""}</a>`).join("")}</div></section>`:""}
    ${t.owner?`<section class="profile-card team-panel"><div class="team-row"><a data-link class="secondary-link" href="/teams?again=${t.id}">原班再约</a>
      <details><summary>组建固定车队</summary><form class="team-row" data-action="new_crew">
      <label>车队名称<input required name="title" maxlength="40" value="${h(t.title.slice(0,40))}"></label>
      <button class="secondary-link">邀请正式成员</button></form></details></div></section>`:""}`;
}

export function launchTeamGame(team,result,navigate,creating) {
  let game=gameFor(result.round);
  if (!game && creating) {
    const roster=team.members.filter(m=>m.kind==="player");
    game=createGameFromSetup({
      title:team.title+" · 第 "+((team.rounds?.length||0)+1)+" 局",
      scriptMode:team.script?"script":"free",scriptId:team.script,mode:"storyteller",playerCount:roster.length
    });
    game.id="team-"+result.round;
    // 标识里带着「这一局名单的第几位」：换座、换设备之后，服务器仍能把队员的账号对到这名玩家（迁移 room_seats）。
    game.players.forEach((p,i)=>{ p.name=roster[i].name; p.id="player-"+result.round+"-"+(i+1); });
    state.notes.games.unshift(game);
    if (!saveNotesState({immediate:true,touch:false})) throw Error("save");
  }
  if(!game) throw Error("sync");
  localStorage.setItem("notes-room:"+getNotesSpaceId()+":"+game.id,result.room);
  state.pendingTeamGame=game;
  navigate("/notes?game="+encodeURIComponent(game.id));
}

export function recordResult(payload) {
  const game=gameFor(payload.round);
  if (!game) return true;
  if (!game.endedAt) {
    savePhase(game,captureSummaries(game));
    game.endedAt=new Date().toISOString();
  }
  game.settlement={...game.settlement,players:game.settlement?.players||[],winner:payload.winner==="unknown"?"":payload.winner};
  game.updatedAt=new Date().toISOString();
  localStorage.removeItem("notes-room:"+getNotesSpaceId()+":"+game.id);
  return saveNotesState({immediate:true,touch:false});
}
