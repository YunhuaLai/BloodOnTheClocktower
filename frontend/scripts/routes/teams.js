import { watchLobby, patchDetail } from "./team-live.js";
import { createArrivals } from "./team-arrivals.js";
import { datesFor, crewList, launchTeamGame, recordResult } from "./team-sessions.js";
import { inboxView, friendChoices } from "./team-management.js";
import { detailView, renderNotices, shareView } from "./team-detail.js";
import { editorView, readEditor, wireEditor } from "./team-editor.js";
import { openSearchLater, renderTeamList } from "./team-list.js";
import { clockText, dayValue, findScript, isOpen, scriptName, teamPath } from "./team-format.js";
import { crewLeaving } from "../account-leaving.js";
import { icon } from "../icons.js";
import { TEAM_TABS, getTeamView } from "../page-routes.js";
import { escapeHtml as h } from "../utils.js";
import { getNotesSpaceId, onNotesSpaceChange } from "../notes-state.js";
import { getCloudState, cloudRequest, authedCloudRequest, loadLeaving } from "../notes/notes-cloud.js";
import { downloadCalendar, overlappingTeams } from "./team-calendar.js";
import { copyText } from "../copy-text.js";
import { recruitText } from "./team-share.js";
import { submitErrorText } from "./team-errors.js";

const DAY_MS = 86400000;
const TABS = [["all", "/teams", "全部小队"], ["mine", "/teams?mine", "我的小队"], ["inbox", "/teams?inbox", "消息"], ["crews", "/teams?crews", "车队"]];

// 登录在「我的」页顶部；登录后回到当前这一页（列表或某个小队）。
const login = () => `<a class="primary-link" href="/profile?return=${encodeURIComponent(location.pathname + location.search)}#account" data-link data-keyboard>登录后组队</a>`;
const renderNote = (text) => `<p class="team-empty">${text}</p>`;
const SAID = '<div class="team-said-place"><div class="team-said" role="status"></div></div>';
const RELOAD = '<button type="button" class="team-text-button" data-op="reload">刷新</button>';
const localTime = (value) => `${dayValue(value)} ${clockText(value)}`;
// 按着这些键点链接，是在别的标签页或窗口里打开，这一页不动。
const opensElsewhere = (event) => event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;

function nickname(previous) {
  let name = "";
  try { name = JSON.parse(localStorage.getItem("player-profile:v1:" + getNotesSpaceId()))?.name; } catch {}
  return `<label>公开昵称<input name="nickname" required maxlength="30" value="${h(previous||name)}" placeholder="其他人会看到这个名字"></label>`;
}

/**
 * 左上角的「返回」写着去哪里、真的去哪里：[网址, 名字]。from：从哪个标签点进来的；"page" 是从一个小队的详情点进来的，teamId 是那个小队。
 * 直接打开的链接去大厅。
 */
function backFrom(from, teamId) {
  if (from === "page") return [teamPath(teamId), "返回小队"];
  const [, href, label] = TABS.find(([name]) => name !== "all" && name === from) || [];
  return href ? [href, "返回" + label] : ["/teams", "返回组队大厅"];
}

// 名单页最上面是「组队」和四个标签；详情和表单自己有返回，没有标签。
function renderFrame(view, signed, [backHref, backName] = []) {
  const live = '<small class="team-live" data-live aria-live="polite">正在连接…</small>';
  const back = `<a class="team-icon" data-link data-op="back" href="${h(backHref)}" aria-label="${backName}">${icon("back")}</a>`;
  if (!TEAM_TABS.includes(view)) {
    const isForm = view === "new" || view === "edit";
    return `<header class="team-head">${back}${isForm ? `<h1>${view === "edit" ? "编辑" : "创建"}小队</h1>` : ""}${live}
      <button type="button" class="team-icon" data-op="share" aria-label="分享、导出日历" hidden>${icon("more")}</button></header>
      <div class="team-body">${renderNote("正在加载…")}</div>${SAID}<dialog class="team-share" aria-labelledby="team-share-title"></dialog>`;
  }
  const create = (className) => `<a class="${className}" data-link href="/teams?new">${icon("create")}<span>创建小队</span></a>`;
  return `<header class="team-head"><h1>组队</h1>${live}
      <button type="button" class="team-icon team-search-toggle" data-op="search" aria-label="搜索小队">${icon("search")}</button>
      ${signed ? create("team-icon team-create") : login()}</header>
    <nav class="team-tabs" aria-label="组队">${TABS.map(([name, href, label]) =>
      `<a data-link href="${href}" ${name === view ? 'aria-current="page"' : ""}>${label}${name === "inbox" ? "<span data-unread></span>" : ""}</a>`).join("")}</nav>
    <div class="team-body">${renderNote("正在加载…")}</div>
    <div class="team-foot">${signed && (view === "all" || view === "mine") ? create("secondary-link") : ""}${RELOAD}</div>
    ${SAID}`;
}

// 名单最近一次的样子，只在内存里：从详情回来时先照这个画，位置才放得回去；问到新的马上换掉，换了账号就不用。
const recent = new Map();
// 正要从组队的哪种页面点到下一页：名单是哪个标签（"all"、"mine"……），别的是 "page"。
let comingFrom = "";

export function mountTeams(app, navigate) {
  const params = new URLSearchParams(location.search);
  const id = params.get("id");
  const again = params.get("again");
  const view = getTeamView(location.search);
  const isList = TEAM_TABS.includes(view);
  const inbox = view === "inbox";
  const signed = getCloudState().signedIn;
  const rpc = (op,payload={}) => (signed?authedCloudRequest:cloudRequest)("/rest/v1/rpc/team_lobby",{
    method:"POST",body:{op,target:op==="schedule"?(payload.reinvite?again:null):id,payload}
  });
  // 从名单点进去再返回：名单还在原来的位置。历史里只记滚到哪里、前一页是哪种页面，不记是哪个小队。
  if(comingFrom && !isList) window.history.replaceState({...window.history.state,teamsFrom:comingFrom},"");
  comingFrom="";
  // 详情从别的小队页面来时照常去大厅：退回去可能是刚交过的表单。
  const cameFrom=[...TEAM_TABS, view!=="detail" && (id||again) ? "page" : ""].find(name=>name && name===window.history?.state?.teamsFrom) || "";
  app.innerHTML = `<section class="teams ${isList ? "is-list " : ""}is-${view}">${renderFrame(view, signed, backFrom(cameFrom, id||again))}</section>`;
  const page = app.querySelector(".teams");
  const root = page.querySelector(".team-body");
  const msg = page.querySelector(".team-said");
  const share = isList ? null : page.querySelector(".team-share");
  const reload = () => navigate(location.pathname+location.search);
  let active = true, busy = false;
  let currentTeam, live, list, boundary;
  let revision=0, snapshot="", messageSnapshot="", initialized=false, isListDrawn=false;
  const indicator=page.querySelector("[data-live]");
  let mode="正在连接…", failed=false;
  let leaving={}, draw=null;
  const setMode=value=>{
    mode=value;
    indicator.textContent=failed?"同步延迟，正在重试":mode;
  };
  const off = onNotesSpaceChange(()=>{ if(active) reload(); });
  // 名单底下有「刷新」，小队详情的在 ⋯ 里；小队没读到就没有 ⋯，写在这句话下面。
  const say = text => { root.innerHTML = renderNote(isList ? text : text + RELOAD); };
  const drawDetail = () => {
    page.className="teams is-detail"; // 打开的是编辑，小队却已经不能编辑了：也照详情画
    page.querySelector(".team-head h1")?.remove();
    page.querySelector("[data-op=share]").hidden=false;
    patchDetail(root,detailView(currentTeam,{signed,arrivals:arrivals.of(currentTeam),leaving,login:login(),nickname:nickname()}));
  };
  // 进行中的那一局谁进了房间：变了只重画这一页，不用再问一遍小队。
  const arrivals=createArrivals(()=>{
    if(!active||busy||!currentTeam||root.querySelector(".team-form")) return;
    drawDetail();
  });
  // 不等它：晚到了只把那几句话补上。
  if(signed) loadLeaving({fresh:true}).then(answer=>{
    leaving=answer;
    if(busy) snapshot=""; // 正在提交：下一次同步时再画
    else if(active) draw?.();
  });

  const place = isList ? window.history?.state?.teamsScroll : undefined;
  let isPlaced = place === undefined;
  function putBack() {
    if(isPlaced) return;
    isPlaced=true;
    window.scrollTo({top:place,behavior:"instant"});
  }

  async function updateInbox(valid) {
    if(!signed) return;
    const messages=await rpc("inbox");
    if(!valid()||!Array.isArray(messages)) return;
    const stamp=JSON.stringify(messages);
    if(stamp===messageSnapshot) return;
    messageSnapshot=stamp;
    const unread=messages.filter(m=>!m.seen).length;
    const badge=page.querySelector("[data-unread]");
    if(badge) badge.textContent=unread?" "+unread:"";
    if(inbox) drawList(messages);
  }

  async function updateBody(valid) {
    if(inbox) return;
    if(view==="new") {
      if(initialized) return;
      const groups=await rpc("crews");
      let template={};
      if (again) {
        const [old]=await authedCloudRequest("/rest/v1/rpc/team_lobby",{method:"POST",body:{op:"detail",target:again}});
        if(!valid()) return;
        if(!old?.owner) { say("仅原房主可再约"); return; }
        const next=new Date(old.starts);
        next.setDate(next.getDate()+7*Math.max(1,Math.ceil((Date.now()+3600000-next)/(7*DAY_MS))));
        template={...old,id:null,starts:+next,ends:+next+Date.parse(old.ends)-Date.parse(old.starts)};
      }
      if(valid()) drawEditor(template,{crews:groups,selected:params.get("crew"),isRebooking:!!again,nickname:nickname(template.leader)});
      return;
    }
    const data=await rpc(view==="crews"?"crews":id?"detail":view==="mine"?"mine":"list");
    if(!valid()) return;
    if(!Array.isArray(data)) throw Error("invalid lobby response");
    const now=Date.now();
    const times=data.flatMap(t=>[Date.parse(t.starts),Date.parse(t.ends)]).filter(Number.isFinite);
    const arrived=id?arrivals.of(data[0]):null;
    const stamp=JSON.stringify([data,arrived])+"|"+times.filter(t=>t<=now).length;
    clearTimeout(boundary);
    const next=times.reduce((min,t)=>t>now?Math.min(min,t):min,Infinity);
    if(next-now<2147483000) boundary=setTimeout(()=>live?.request(),next-now+100);
    if(snapshot===stamp) return;
    draw=()=>drawBody(data);
    draw();
    snapshot=stamp;
  }

  function drawEditor(template,options) {
    root.innerHTML=editorView(template,options);
    wireEditor(root.querySelector(".team-form"));
  }

  function drawList(data) {
    if(inbox) root.innerHTML=inboxView(data);
    else if(view==="crews") root.innerHTML=crewList(data,crew=>renderNotices(crewLeaving(crew,leaving)));
    else if(list) list.update(data,leaving);
    else list=renderTeamList(root,{kind:view,teams:data,leaving,toggle:page.querySelector("[data-op=search]")});
    isListDrawn=true;
    recent.set(view,{space:getNotesSpaceId(),data});
    putBack();
  }

  function drawBody(data) {
    if(isList) drawList(data);
    else if(!data.length) {
      currentTeam=null;
      say("找不到该小队");
    } else {
      currentTeam=data[0];
      if(view==="edit"&&currentTeam.owner&&isOpen(currentTeam)) {
        if(!root.querySelector(".team-form")) drawEditor(currentTeam);
      } else drawDetail();
    }
  }

  async function sync(afterWrite=false) {
    if(!active || (busy && !afterWrite)) { if(active) live?.request(); return; }
    const version=revision;
    const valid=()=>active && version===revision && (!busy || afterWrite);
    const [body,mail]=await Promise.allSettled([updateBody(valid),updateInbox(valid)]);
    if(!valid()) return;
    const error=body.reason || mail.reason;
    failed=!!error;
    setMode(mode);
    if(body.status==="rejected" || (inbox && mail.status==="rejected")) {
      // 从详情返回时先照内存里的画了名单：没读到也留着它，读到了照常更新。
      if(!initialized && !isListDrawn) say(error?.status===404?"组队服务尚未启用":"加载失败，正在重试");
    } else initialized=true;
    return !error;
  }

  async function load() {
    if(!signed && ["mine","inbox","crews","new","round"].includes(view)) {
      indicator.textContent="";
      root.innerHTML=`<div class="team-empty">${login()}</div>`;
      return;
    }
    if(view==="round") {
      try {
        const match=await rpc("lookup",{round:params.get("round")});
        if(active && match?.id) {
          window.history.replaceState(window.history.state,"",teamPath(match.id)); // 换掉这一条，返回时不会又被送过来
          return reload();
        }
      } catch {}
      say("未找到关联小队");
      return;
    }
    const last=recent.get(view);
    if(!isPlaced && last?.space===getNotesSpaceId()) drawList(last.data);
    await sync();
    if(active) live=watchLobby(sync,setMode);
  }

  async function save(op, payload) {
    if(busy||!active) return;
    revision++;
    busy=true;
    try {
      if (["create","edit","join","schedule"].includes(op)) {
        msg.textContent = "正在核对活动时间…";
        const candidate = op === "join" ? currentTeam : { ...payload, id };
        let warning = "";
        try {
          const mineList = await rpc("mine");
          const conflicts = [...new Set((payload.dates||[candidate]).flatMap(date=>overlappingTeams(date,mineList)))];
          if (conflicts.length) {
            const lines = conflicts.map(t =>
              localTime(t.starts) + " 至 " + localTime(t.ends) +
              " · " + t.title.replace(/[\r\n]/g," ") + (t.mine === "wait" ? "（候补）" : ""));
            warning = "以下小队与你选择的时间重叠\n" + lines.join("\n");
          }
        } catch {
          warning = "暂时无法核对其他小队的时间。";
        }
        if (!active) return;
        if (warning && !confirm(warning + "\n\n仍要继续" + ({create:"发布",schedule:"发布",edit:"修改",join:"报名"})[op] + "吗？")) {
          msg.textContent = "未提交，已保留填写的内容";
          return;
        }
      }
      msg.textContent="正在提交…";
      const result = await rpc(op,payload);
      if(!active) return;
      if(result.error) {
        msg.textContent=result.error;
        live?.request();
      } else if(["approve","reject","vote","confirm","remove","lock","read"].includes(op)) {
        msg.textContent="";
        await sync(true);
      }
      else if(op==="start"||op==="reconnect") {
        try { launchTeamGame(currentTeam,result,navigate,op==="start"); }
        catch { msg.textContent="房间已创建，但无法打开笔记，请检查本机存储并刷新小队"; }
      } else if(["new_crew","accept_crew","leave_crew","disband"].includes(op)) navigate("/teams?crews");
      else {
        if(op==="finish"&&!recordResult(payload)) alert("复盘已发布，但本机战绩保存失败，请检查存储空间。");
        navigate(op==="read"?"/teams?inbox":teamPath(result.id));
      }
    } catch(error) {
      msg.textContent=submitErrorText(error);
    } finally { busy=false; }
  }

  function submitEditor(form) {
    const { data, error } = readEditor(form);
    if(error) {
      msg.textContent=error;
      return;
    }
    if (!id && (data.crew || data.reinvite || Number(data.count)>1)) {
      if(!data.crew) delete data.crew;
      data.dates=datesFor(data);
      if (data.dates.some((d,i)=>d.ends<=d.starts || (i && d.starts<data.dates[i-1].ends))) {
        form.querySelector(".team-more").open=true;
        msg.textContent="活动时长超过重复间隔，请调整时间";return;
      }
      if(confirm("发布 "+data.count+" 期活动"+(data.reinvite||data.crew?"并向成员发送邀请":"")+"？")) save("schedule",data);
    } else save(id?"edit":"create",data);
  }

  page.onsubmit = e=>{
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    if(e.target.dataset.action==="finish") {
      if(confirm("发布胜负和复盘给正式成员，并移除本局圆桌入口？已持有链接的人仍可访问至过期。")) save("finish",data);
      return;
    }
    if(e.target.dataset.action==="new_crew") return save("new_crew",data);
    if(e.target.dataset.action==="announce") return save("announce",data);
    if(e.target.classList.contains("team-form")) submitEditor(e.target);
    else save("join",{...data,kind:e.submitter?.value||"player"});
  };

  // 点了站内的链接，正要离开这一页：名单记下滚到哪里；去的也是组队的页面，就让它知道前一页是什么。
  function leaveBy(link) {
    if(!link?.pathname) return;
    if(isList) window.history.replaceState({...window.history.state,teamsScroll:Math.round(window.scrollY)},"");
    if(link.pathname==="/teams") comingFrom=isList?view:"page";
  }

  // 左上角的「返回」：前一页就是要回的那一页时退回去，和手机的返回键一样；直接打开的链接就照常去大厅。
  function goBack(e) {
    if(!cameFrom || opensElsewhere(e)) return;
    e.preventDefault();
    e.stopPropagation();
    window.history.back();
  }

  // 说明浮在内容上面：接着填或者点了别的，就收起来。
  const hideMessage=()=>{ if(!busy) msg.textContent=""; };
  page.oninput=hideMessage;

  page.onclick = async e=>{
    hideMessage();
    if(!opensElsewhere(e)) leaveBy(e.target.closest("a[data-link]:not([data-op])"));
    if(share && e.target===share) return share.close(); // 点在框外面
    const button=e.target.closest("[data-op]");
    if(!button||busy) return;
    const {op,seat}=button.dataset;
    const ref=button.dataset.ref;
    if(op==="back") return goBack(e);
    if(op==="search") {
      if(list) list.toggleSearch();
      else if(view==="all" || (view==="mine" && signed)) openSearchLater(view); // 名单还没读到：留在这一页，读到了就展开
      else { openSearchLater("all"); navigate("/teams"); }
      return;
    }
    if(op==="share") {
      if(!currentTeam) return;
      share.innerHTML=shareView(currentTeam,location.origin+teamPath(currentTeam.id));
      share.showModal();
      return;
    }
    if(op==="close-share") return share.close();
    if (op==="start") {
      const players=currentTeam.members.filter(m=>m.kind==="player");
      const waiting=players.filter(m=>!m.confirmed).length;
      if(currentTeam.script&&!findScript(currentTeam.script)) {
        msg.textContent="剧本不可用，请房主重新选择";return;
      }
      if(confirm("导入 "+players.length+" 名玩家（"+waiting+" 人未确认），锁定名单并开启公共圆桌？未选剧本时使用自由模式。")) {
        save("start",{seats:players.map(m=>m.seat),script:currentTeam.script});
      }
      return;
    }
    if(op==="reconnect") return save(op,{round:ref});
    if(["accept_crew","leave_crew","disband"].includes(op)) {
      if(op==="accept_crew"||confirm(op==="disband"?"解散固定车队？已发布的活动将保留。":"确定离开或拒绝加入车队？")) save(op,{crew:ref});
      return;
    }
    if (op==="friends" || op==="invite") {
      busy=true;
      try {
        const result=await rpc(op,{link:button.dataset.linkId});
        if(!active) return;
        if(result.error) msg.textContent=result.error;
        else if(op==="friends") page.querySelector("[data-friend-list]").innerHTML=friendChoices(result);
        else { button.disabled=true; button.textContent="已邀请"; }
      } catch { msg.textContent="好友操作失败，请重试"; }
      finally {busy=false;}
      return;
    }
    if(op==="read") return save(op,{through:button.dataset.through});
    if(op==="confirm") return save(op,{value:!currentTeam.confirmed});
    if(op==="vote" || op==="lock") {
      if(op==="vote"||confirm("确定锁定该剧本并结束投票？")) save(op,{script:button.dataset.script});
      return;
    }
    if(op==="approve"||op==="reject"||op==="transfer") {
      const member = currentTeam.members.find(m=>String(m.seat)===seat);
      const prompt = op==="transfer" ? "将房主转让给 "+member.name+"？你将失去管理权限。"+(currentTeam.mine==="organizer"?"仅组织者将退出小队。":"") :
        (op==="approve"?"通过":"拒绝")+member.name+" 的报名申请？";
      if(confirm(prompt)) save(op,{seat});
      return;
    }
    if(op==="reload") return reload();
    if(op==="calendar" && currentTeam) return downloadCalendar(currentTeam);
    if(op==="copy") {
      button.textContent = await copyText(location.origin+teamPath(id)) ? "已复制" : "请手动复制上方链接";
      return;
    }
    if(op==="recruit" && currentTeam) {
      const text=recruitText(currentTeam,location.origin+teamPath(id),scriptName(currentTeam));
      const result=share.querySelector("[data-share-result]");
      if(await copyText(text)) {
        button.textContent="已复制";
        result.textContent="招募文案已复制，可直接粘贴到群聊";
      } else {
        result.innerHTML=`<label>复制失败，请长按全选后手动复制<textarea readonly rows="9">${h(text)}</textarea></label>`;
        result.querySelector("textarea").select();
      }
      return;
    }
    if(confirm({cancel:"确定取消活动？取消后无法恢复。",leave:"确定退出小队？空位将自动递补。",remove:"移除后该成员无法再次加入，确定移除？"}[op])) save(op,{seat});
  };
  load();
  return () => {
    active = false;
    off();
    clearTimeout(boundary);
    live?.stop();
    arrivals.stop();
    // The router awaits module loading even on a same-URL refresh. Retire the
    // old controls now so edits cannot land in a form about to be replaced.
    page.onsubmit = null;
    page.onclick = null;
    page.oninput = null;
    page.remove();
  };
}
