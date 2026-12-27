import { state } from "../state.js";
import { escapeHtml as h } from "../utils.js";
import { createGameFromSetup, saveNotesState, getNotesSpaceId } from "../notes-state.js";
import { captureSummaries } from "../notes/notes-phase-summary.js";
import { savePhase } from "../notes/notes-replay.js";
import { icon } from "../icons.js";
import { clockText, dayText, teamPath } from "./team-format.js";

const stamp = (value) => `${dayText(value)} ${clockText(value)}`;
const gameFor = id => state.notes.games.find(game => game.id==="team-"+id);
// 成员在手机上用房间座位表建的自己那一局（rooms/own-game.js）。
const ownGameFor = id => state.notes.games.find(game => game.mode!=="storyteller" && game.id.startsWith("seat-team-"+id));
const winner = {good:"善良胜利",evil:"邪恶胜利",unknown:"未记录胜负"};

/** 每一期的开始和结束时间：同一个钟点，隔几天一期。 */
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

const crewState = (crew) => crew.captain ? "我是队长" : crew.joined ? "已加入" : "邀请你加入";
const crewButton = (op, label, crew, className = "secondary-link") => `<button type="button" class="${className}" data-op="${op}" data-ref="${h(crew.id)}">${label}</button>`;

/** 车队一页。notice：每支车队标题下面要另写的话。 */
export function crewList(crews, notice = () => "") {
  const isInvited = (crew) => !crew.captain && !crew.joined;
  const actions = (crew) => crew.captain
    ? `${crewButton("disband", "解散车队", crew)}<a data-link class="primary-link" href="/teams?new&crew=${encodeURIComponent(crew.id)}">安排活动</a>`
    : isInvited(crew) ? crewButton("leave_crew", "拒绝", crew) + crewButton("accept_crew", "加入车队", crew, "primary-link") : crewButton("leave_crew", "退出车队", crew);
  const nameOf = (member) => h(member.name) + (member.leader ? "（队长）" : member.joined ? "" : "（待加入）");
  return `<div class="team-crews">${crews.map((crew) => `
    <section class="team-crew ${isInvited(crew) ? "is-invited" : ""}">
      <div class="team-heading"><h2>${h(crew.title)}</h2><span class="team-crew-state">${crewState(crew)}</span></div>
      ${notice(crew)}
      <p>${crew.members.map(nameOf).join("、")}</p>
      ${(crew.events || []).map((event) => `<a data-link class="team-more-link" href="${teamPath(event.id)}"><span>${stamp(event.starts)}，${h(event.title)}</span>${icon("next")}</a>`).join("")}
      <div class="team-actions">${actions(crew)}</div>
    </section>`).join("")}</div>
    <p class="team-hint">房主可从小队详情邀请原班成员组建车队。加入后会收到新活动邀请，每场单独报名。</p>`;
}

/** 谁进了房间（team-arrivals.js）。座位是各人自己坐下的，没进来的多半是还没打开这一页。 */
const describeArrivals = ({total,absent}) => absent.length
  ? `已进房间 ${total-absent.length}/${total}，还没进：${absent.map(({seat,name})=>seat+" 号"+(name?" · "+h(name):"")).join("、")}`
  : `${total} 人都进房间了`;

const playersOf = (team) => team.members.filter((member) => member.kind === "player");

/** 说书人能不能开一局：{ canStart, isReady, problem }。没有进行中的一局才能开，人数和剧本都定了才有按钮。 */
export function startOf(team) {
  const canStart = team.mine === "host" && !team.cancelled && !(team.rounds || []).some((round) => !round.finished) && Date.parse(team.ends) > Date.now();
  const { length } = playersOf(team);
  const problem = length < Math.max(5, team.minimum) || length > 15 ? "正式玩家需满足最低人数，且为 5 至 15 人。"
    : !team.script && team.candidates?.length ? "请房主先锁定剧本。" : "";
  return { canStart, isReady: canStart && !problem, problem };
}

/** 进行中的那一局现在能做什么，写成贴在屏幕底部的那个按钮；没有就是空的。 */
export function renderLiveAction(team) {
  const round = team.rounds?.find((each) => !each.finished);
  if (round && !round.host) return round.room ? `<a class="primary-link" href="/board#room-${h(round.room)}">进入公共圆桌</a>` : "";
  if (round) {
    const game = gameFor(round.id);
    return game && !game.endedAt ? `<button type="button" class="primary-link" data-op="reconnect" data-ref="${h(round.id)}">继续主持</button>` : "";
  }
  return startOf(team).isReady ? `<button type="button" class="primary-link" data-op="start">${team.rounds?.length ? "再开一局" : "一键开局"}</button>` : "";
}

function renderRound(round, index, arrivals) {
  const game = round.host && gameFor(round.id);
  const own = ownGameFor(round.id);
  const result = game?.settlement?.winner || round.winner || "unknown";
  const links = [
    game && [`/notes?game=team-${round.id}`, "我的对局"],
    game && [`/notes?game=team-${round.id}&replay=1`, "历史回放"],
    own && [`/notes?game=${own.id}`, game ? "我的玩家对局" : "我的对局"],
  ].filter(Boolean);
  return `<article class="team-round">
    <div class="team-heading"><h3>第 ${index+1} 局<small>${stamp(round.started)}</small></h3>
      <strong data-tone="${round.finished ? "closed" : "playing"}">${round.finished ? winner[round.winner] : "进行中"}</strong></div>
    ${round.recap?`<p class="team-text">${h(round.recap)}</p>`:""}
    ${arrivals&&!round.finished&&round.room?`<p data-arrivals>${describeArrivals(arrivals)}</p>`:""}
    ${!round.host&&!round.finished&&!round.room?"<p>房间已关闭，请联系说书人重新开房。</p>":""}
    ${links.length?`<div class="team-actions">${links.map(([href, label]) => `<a class="secondary-link" data-link href="${h(href)}">${label}</a>`).join("")}</div>`:""}
    ${round.host&&!game?"<small>本机未找到该局，请先同步原账号的对局笔记，或在原设备继续主持。</small>":""}
    ${round.host?`<details class="team-fold" data-keep="finish-${h(round.id)}" ${!round.finished&&game?.endedAt?"open":""}><summary>${round.finished?"修改复盘":"结束并发布复盘"}${icon("next")}</summary>
    <form data-action="finish" class="team-fields">
      <input name="round" type="hidden" value="${h(round.id)}">
      <label>本局战绩<select name="winner">${Object.entries(winner).map(([key,label])=>`<option value="${key}" ${result===key?"selected":""}>${label}</option>`).join("")}</select></label>
      <label>成员可见的复盘<textarea maxlength="1500" rows="4" name="recap" placeholder="记录关键提名、转折或复盘结论">${h(round.recap)}</textarea></label>
      <small>优先带入赛后结算胜方。仅发布上方内容，完整笔记和回放保留在说书人账号中。发布后移除小队圆桌入口，已有链接保留至房间过期。</small>
      <button class="primary-link">发布战绩与复盘</button>
    </form></details>`:""}
  </article>`;
}

/** 对局与复盘：开过的每一局，最近的在前面；还没开局时写着为什么开不了。 */
export function sessionPanels(team, arrivals = null) {
  const rounds = team.rounds || [];
  const { canStart, problem } = startOf(team);
  if (!canStart && !rounds.length) return "";
  const [good, evil, unknown] = ["good","evil","unknown"].map((side) => rounds.filter((round) => round.winner === side).length);
  const players = playersOf(team);
  return `<section class="team-section"><h2>对局与复盘</h2>
    ${rounds.length ? `<small>善良胜 ${good} · 邪恶胜 ${evil} · 未记录 ${unknown}</small>` : ""}
    ${canStart ? `<p>按报名顺序入座 · ${players.filter((player) => player.confirmed).length}/${players.length} 已确认</p>${problem ? `<p>${problem}</p>` : ""}` : ""}
    ${rounds.map((round, index) => renderRound(round, index, arrivals)).reverse().join("")}</section>`;
}

/** 周期活动的其他几期。 */
export function renderDates(team) {
  if (!(team.dates?.length > 1)) return "";
  return `<section class="team-section"><h2>系列活动</h2><div class="team-chips">
    ${team.dates.map((date) => `<a data-link class="team-chip" ${date.id===team.id?'aria-current="page"':""} href="${teamPath(date.id)}">${stamp(date.starts)}${date.cancelled?" · 已取消":""}</a>`).join("")}</div></section>`;
}

/** 房主对整个小队做的事。编辑在屏幕底部，待审核、邀请、公告和名单各有各的一块。 */
export function renderOwnerTools(team, open) {
  if (!team.owner) return "";
  return `<section class="team-section"><h2>管理小队</h2><div class="team-rows">
    <a data-link href="/teams?again=${encodeURIComponent(team.id)}"><span>原班再约</span>${icon("next")}</a>
    <details class="team-fold" data-keep="new-crew"><summary>组建固定车队${icon("next")}</summary><form class="team-fields" data-action="new_crew">
      <label>车队名称<input required name="title" maxlength="40" value="${h(team.title.slice(0,40))}"></label>
      <button class="secondary-link">邀请正式成员</button></form></details>
    ${open ? '<button type="button" class="is-danger" data-op="cancel">取消活动</button>' : ""}</div></section>`;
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
