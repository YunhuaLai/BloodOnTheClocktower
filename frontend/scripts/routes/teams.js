import { watchLobby, patchDetail } from "./team-live.js";
import { createArrivals } from "./team-arrivals.js";
import { scheduleFields, datesFor, crewList, sessionPanels, launchTeamGame, recordResult } from "./team-sessions.js";
import { managementFields, teamManagement, inboxView, friendChoices } from "./team-management.js";
import { crewLeaving, teamLeaving } from "../account-leaving.js";
import { state } from "../state.js";
import { escapeHtml as h } from "../utils.js";
import { getNotesSpaceId, onNotesSpaceChange } from "../notes-state.js";
import { getCloudState, cloudRequest, authedCloudRequest, loadLeaving } from "../notes/notes-cloud.js";
import qr from "../rooms/qr.js";
import { downloadCalendar, overlappingTeams } from "./team-calendar.js";
import { recruitText, copyText } from "./team-share.js";
import { submitErrorText } from "./team-errors.js";

const roles = { pending:"玩家待审核", pending_host:"说书人待审核", player: "玩家", host: "说书人", organizer: "仅组织", wait: "候补", removed: "已移出" };
// 登录在「我的」页顶部；登录后回到当前这一页（列表或某个小队）。
const login = () => `<a class="primary-link" href="/profile?return=${encodeURIComponent(location.pathname + location.search)}#account" data-link data-keyboard>登录后组队</a>`;
const local = value => {
  const d = new Date(value);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0,16);
};
const option = (value, label, current) => `<option value="${h(value)}" ${current===value?"selected":""}>${h(label)}</option>`;
const scriptName = t => state.scripts.find(s => s.id===t.script)?.name || "剧本待定";
const link = id => "/teams?id=" + encodeURIComponent(id);
const status = t => t.cancelled ? "已取消" : t.played ? "已开局" : Date.parse(t.ends)<=Date.now() ? "已结束"
  : Date.parse(t.starts)<=Date.now() ? "报名结束" : !t.host ? "招募说书人"
  : t.players>=t.capacity ? "已满员" : t.players>=t.minimum ? "已成团" : "招募中";

function nickname(previous) {
  let name = "";
  try { name = JSON.parse(localStorage.getItem("player-profile:v1:" + getNotesSpaceId()))?.name; } catch {}
  return `<label>公开昵称<input name="nickname" required maxlength="30" value="${h(previous||name)}" placeholder="其他人会看到这个名字"></label>`;
}

function editor(t = {}, crews=[], selected, again=false) {
  const start = Math.ceil((Date.now()+3600000)/1800000)*1800000;
  const field = (key,label,max,required=false) => `<label>${label}<input name="${key}" maxlength="${max}" value="${h(t[key])}" ${required?"required":""}></label>`;
  return `<form class="profile-card team-form">
    <h2>${t.id?"编辑":"创建"}小队</h2>
    ${field("title","小队名称",60,true)}
    <label>游戏形式<select name="mode">${["线下","线上"].map(m=>option(m,m,t.mode)).join("")}</select></label>
    <label>开始时间<input type="datetime-local" name="starts" required value="${local(t.starts||start)}"></label>
    <label>预计结束<input type="datetime-local" name="ends" required value="${local(t.ends||start+14400000)}"></label>
    ${field("area","公开区域或线上平台",80,true)}
    ${field("fee","费用（选填，如免费、AA）",40)}
    <div class="wide">${field("details","详细地址或会议链接（仅房主与正式成员可见）",300)}</div>
    <label class="wide">剧本<select name="script"><option value="">暂未决定</option>
      ${state.scripts.map(s=>option(s.id,s.name,t.script)).join("")}</select></label>
    ${managementFields(t)}
    ${t.id?'':scheduleFields(crews,selected,again)}
    <div class="wide team-counts">${[["minimum","最低",7],["goal","目标",10],["capacity","上限",12]].map(([key,label,n])=>
      `<label>${label}人数<input type="number" required min="1" max="50" name="${key}" value="${t[key]??n}"></label>`).join("")}</div>
    <small class="wide">人数仅统计玩家。满员后开放候补，空位按顺序递补。</small>
    ${t.id?"":nickname(t.leader)+`<label>我的身份<select name="kind">${["host","player","organizer"].map(k=>option(k,roles[k],t.mine)).join("")}</select></label>`}
    <label class="wide">公开介绍（选填）<textarea name="intro" maxlength="500" rows="3">${h(t.intro)}</textarea></label>
    <div class="wide team-row"><button class="primary-link">${t.id?"保存修改":"发布小队"}</button>
      <a class="secondary-link" data-link href="${t.id?link(t.id):"/teams"}">返回</a></div>
  </form>`;
}

const notices = lines => lines.map(line=>`<p class="account-leaving">${h(line)}</p>`).join("");

// leaving：谁的账号在冷静期里（account_leaving 的回答），只写给同队的人看。
function summary(t, leaving, detail=false) {
  const start = local(t.starts), end = local(t.ends);
  return `<div class="team-row"><strong class="team-tag">${status(t)}</strong>
    <small>${t.owner?"房主 · ":""}${h(roles[t.mine])}</small></div>
    <h2>${h(t.title)}</h2>
    ${notices(teamLeaving(t,leaving))}
    <strong>${start.replace("T"," ")} – ${start.slice(0,10)===end.slice(0,10)?end.slice(11):end.replace("T"," ")}</strong>
    <p>${h(t.mode)} · ${h(t.area)} · ${h(t.fee||"费用待定")}</p>
    <p>${detail && t.script?`<a class="team-script-link" data-link href="/scripts/${encodeURIComponent(t.script)}">${h(scriptName(t))} ›</a>`:h(scriptName(t))}</p>
    <p>${t.review?"需审核 · ":""}房主 ${h(t.leader)}　说书人 ${h(t.host||"招募中")}</p>
    <progress value="${t.players}" max="${t.capacity}" aria-label="玩家人数"></progress>
    <small>玩家 ${t.players}/${t.capacity}　最低 ${t.minimum} · 目标 ${t.goal}　候补 ${t.waiting}</small>`;
}

function detailView(t, signed, arrivals, leaving) {
  const open = !t.played && !t.cancelled && Date.parse(t.starts)>Date.now();
  const full = t.players>=t.capacity;
  const manage = t.owner && open;
  const url = location.origin+link(t.id);
  const code = qr(0,"M");
  code.addData(url);
  code.make();
  return `<article class="profile-card team-card">${summary(t,leaving,true)}
    <p>${h(t.intro)}</p>${t.details?`<strong>集合信息 · ${h(t.details)}</strong>`:""}
    ${!open?"":manage?`<div class="team-row"><a class="primary-link" data-link href="${link(t.id)}&edit">编辑小队</a>
      <button data-op="cancel" class="secondary-link">取消活动</button></div>`:!signed?login():t.mine?
      (t.mine==="removed"?"":`<button class="secondary-link" data-op="leave">${t.mine.startsWith("pending")?"撤回申请":"退出小队"}</button>`):
      `<form class="team-row">${nickname()}<button class="primary-link" value="${full?"wait":"player"}">${full?"申请候补":t.review?"申请加入":"加入玩家"}</button>
      ${t.host?"":'<button class="secondary-link" value="host">报名说书人</button>'}</form>`}
    </article>
    ${open ? `<section class="profile-card team-row">
      <button class="secondary-link" data-op="recruit">复制招募文案</button>
      <button class="secondary-link" data-op="calendar">导出日历</button>
      <small>文案和日历只含公开信息与小队链接，不含集合信息。时间变更后请重新导入日历。</small></section>` : ""}
    ${sessionPanels(t,arrivals)}
    ${teamManagement(t,open,roles)}
    <details class="profile-card"><summary>分享链接与二维码</summary>
      <img alt="小队二维码" src="${code.createDataURL(4)}"><p>${h(url)}</p>
      <button class="secondary-link" data-op="copy">复制链接</button></details>`;
}

function listing(root, teams, mine, leaving) {
  root.innerHTML = `<div class="team-filters">
    <input type="search" aria-label="搜索小队" placeholder="小队、剧本、房主或地点">
    <select aria-label="形式"><option value="">全部形式</option><option>线上</option><option>线下</option></select>
    <input type="date" aria-label="活动日期">
    <select aria-label="报名情况">${(mine?["全部身份","我创建的","我加入的","候补中","历史活动"]:["全部需求","有玩家空位","缺说书人"]).map(v=>option(v,v)).join("")}</select>
    </div><div class="team-grid"></div>`;
  const [query,mode,date,filter] = root.querySelectorAll("input,select");
  function render() {
    const list = teams.filter(t=>{
      const history = t.cancelled || Date.parse(t.ends)<=Date.now();
      return (!mode.value||mode.value===t.mode) && (!date.value||local(t.starts).startsWith(date.value))
        && [t.title,t.area,t.leader,scriptName(t)].join(" ").toLowerCase().includes(query.value.trim().toLowerCase())
        && (mine?[true,t.owner,!t.owner&&t.mine!=="wait",t.mine==="wait",history]:[true,t.players<t.capacity,!t.host])[filter.selectedIndex];
    });
    root.querySelector(".team-grid").innerHTML = list.map(t=>`<a data-link class="profile-card team-card" href="${link(t.id)}">
      ${summary(t,leaving)}<strong>查看详情 ›</strong></a>`).join("") || '<p class="profile-card wide">暂无符合条件的小队</p>';
  }
  root.querySelector(".team-filters").oninput = render;
  render();
  return (next,near) => { teams=next; leaving=near; render(); };
}

export function mountTeams(app, navigate) {
  const params = new URLSearchParams(location.search);
  const id = params.get("id");
  const mine = params.has("mine");
  const inbox = params.has("inbox");
  const crews = params.has("crews");
  const again = params.get("again");
  const signed = getCloudState().signedIn;
  const rpc = (op,payload={}) => (signed?authedCloudRequest:cloudRequest)("/rest/v1/rpc/team_lobby",{
    method:"POST",body:{op,target:op==="schedule"?(payload.reinvite?again:null):id,payload}
  });
  app.innerHTML = `<section class="profile teams">
    <header class="team-row"><h1>组队大厅</h1>
      ${signed?'<a class="primary-link" data-link href="/teams?new">＋ 创建小队</a>':login()}</header>
    <nav class="team-row"><a data-link href="/teams" class="${mine||inbox||crews?"secondary":"primary"}-link">全部小队</a>
      <a data-link href="/teams?mine" class="${mine?"primary":"secondary"}-link">我的小队</a>
      ${signed?`<a data-link href="/teams?inbox" class="${inbox?"primary":"secondary"}-link">消息<span data-unread></span></a>`:""}
      ${signed?`<a data-link href="/teams?crews" class="${crews?"primary":"secondary"}-link">车队</a>`:""}
      <button class="secondary-link" data-op="reload">刷新</button></nav>
    <small data-live aria-live="polite">正在连接…</small>
    <div class="team-body">正在加载…</div><div role="status"></div></section>`;
  const page = app.querySelector(".teams");
  const root = page.querySelector(".team-body");
  const msg = page.querySelector("[role=status]");
  const reload = () => navigate(location.pathname+location.search);
  let active = true, busy = false;
  let currentTeam, live, updateList, boundary;
  let revision=0, snapshot="", messageSnapshot="", initialized=false;
  const indicator=page.querySelector("[data-live]");
  let mode="正在连接…", failed=false;
  let leaving={}, draw=null;
  const setMode=value=>{
    mode=value;
    indicator.textContent=failed?"同步延迟，正在重试":mode;
  };
  const off = onNotesSpaceChange(()=>{ if(active) reload(); });
  const creating=(params.has("new")||again)&&!id;
  // 进行中的那一局谁进了房间：变了只重画这一页，不用再问一遍小队。
  const arrivals=createArrivals(()=>{
    if(!active||busy||!currentTeam||root.querySelector(".team-form")) return;
    patchDetail(root,detailView(currentTeam,signed,arrivals.of(currentTeam),leaving));
  });
  // 不等它：晚到了只把那几句话补上。
  if(signed) loadLeaving({fresh:true}).then(answer=>{
    leaving=answer;
    if(busy) snapshot=""; // 正在提交：下一次同步时再画
    else if(active) draw?.();
  });
  async function updateInbox(valid) {
    if(!signed) return;
    const messages=await rpc("inbox");
    if(!valid()||!Array.isArray(messages)) return;
    const stamp=JSON.stringify(messages);
    if(stamp===messageSnapshot) return;
    messageSnapshot=stamp;
    const unread=messages.filter(m=>!m.seen).length;
    page.querySelector("[data-unread]").textContent=unread?" "+unread:"";
    if(inbox) root.innerHTML=inboxView(messages);
  }

  async function updateBody(valid) {
    if(inbox) return;
    if(creating) {
      if(initialized) return;
      const groups=await rpc("crews");
      let template={};
      if (again) {
        const [old]=await authedCloudRequest("/rest/v1/rpc/team_lobby",{method:"POST",body:{op:"detail",target:again}});
        if(!valid()) return;
        if(!old?.owner) { root.textContent="仅原房主可再约"; return; }
        const next=new Date(old.starts);
        next.setDate(next.getDate()+7*Math.max(1,Math.ceil((Date.now()+3600000-next)/604800000)));
        template={...old,id:null,starts:+next,ends:+next+Date.parse(old.ends)-Date.parse(old.starts)};
      }
      if(valid()) root.innerHTML=editor(template,groups,params.get("crew"),!!again);
      return;
    }
    const data=await rpc(crews?"crews":id?"detail":mine?"mine":"list");
    if(!valid()) return;
    if(!Array.isArray(data)) throw Error("invalid lobby response");
    const now=Date.now();
    const times=data.flatMap(t=>[Date.parse(t.starts),Date.parse(t.ends)]).filter(Number.isFinite);
    const arrived=id&&!crews?arrivals.of(data[0]):null;
    const stamp=JSON.stringify([data,arrived])+"|"+times.filter(t=>t<=now).length;
    clearTimeout(boundary);
    const next=times.reduce((min,t)=>t>now?Math.min(min,t):min,Infinity);
    if(next-now<2147483000) boundary=setTimeout(()=>live?.request(),next-now+100);
    if(snapshot===stamp) return;
    draw=()=>drawBody(data);
    draw();
    snapshot=stamp;
  }

  function drawBody(data) {
    if(crews) root.innerHTML=crewList(data,c=>notices(crewLeaving(c,leaving)));
    else if(!id) {
      if(updateList) updateList(data,leaving);
      else updateList=listing(root,data,mine,leaving);
    } else if(!data.length) {
      currentTeam=null;
      root.textContent="找不到该小队";
    } else {
      currentTeam=data[0];
      if(params.has("edit")&&currentTeam.owner&&!currentTeam.played&&!currentTeam.cancelled&&Date.parse(currentTeam.starts)>Date.now()) {
        if(!root.querySelector(".team-form")) root.innerHTML=editor(currentTeam);
      } else patchDetail(root,detailView(currentTeam,signed,arrivals.of(currentTeam),leaving));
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
      if(!initialized) root.textContent=error?.status===404?"组队服务尚未启用":"加载失败，正在重试";
    } else initialized=true;
  }

  async function load() {
    if(!signed && (mine||inbox||crews||again||params.has("round")||params.has("new"))) {
      indicator.textContent="";
      root.innerHTML=login();
      return;
    }
    if(params.has("round")) {
      try {
        const match=await rpc("lookup",{round:params.get("round")});
        if(active && match?.id) return navigate(link(match.id));
      } catch {}
      root.textContent="未找到关联小队";
      return;
    }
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
              local(t.starts).replace("T"," ") + " 至 " + local(t.ends).replace("T"," ") +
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
        navigate(op==="read"?"/teams?inbox":link(result.id));
      }
    } catch(error) {
      msg.textContent=submitErrorText(error);
    } finally { busy=false; }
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
    if(e.target.classList.contains("team-form")) {
      data.candidates = new FormData(e.target).getAll("candidate").filter(Boolean);
      delete data.candidate;
      if(data.candidates.length===1||new Set(data.candidates).size!==data.candidates.length) {
        msg.textContent="请选 2 至 6 个不同剧本，或清空候选项";
        return;
      }
      if(data.candidates.length && data.script && !data.candidates.includes(data.script)) {
        msg.textContent="发起投票请将剧本设为暂未决定，或指定候选范围内的最终剧本";
        return;
      }
      if(Date.parse(data.starts)<=Date.now()||Date.parse(data.ends)<=Date.parse(data.starts)) {
        msg.textContent="请选择未来的开始时间，结束时间须晚于开始时间";
        return;
      }
      if(+data.minimum>+data.goal||+data.goal>+data.capacity) {
        msg.textContent="人数应满足最低 ≤ 目标 ≤ 上限";
        return;
      }
      for(const k of ["starts","ends"]) data[k]=new Date(data[k]).toISOString();
      if (!id && (data.crew || data.reinvite || Number(data.count)>1)) {
        if(!data.crew) delete data.crew;
        data.dates=datesFor(data);
        if (data.dates.some((d,i)=>d.ends<=d.starts || (i && d.starts<data.dates[i-1].ends))) {
          msg.textContent="活动时长超过重复间隔，请调整时间";return;
        }
        if(confirm("发布 "+data.count+" 期活动"+(data.reinvite||data.crew?"并向成员发送邀请":"")+"？")) save("schedule",data);
      } else save(id?"edit":"create",data);
    } else save("join",{...data,kind:e.submitter?.value||"player"});
  };
  page.onclick = async e=>{
    const button=e.target.closest("[data-op]");
    if(!button||busy) return;
    const {op,seat}=button.dataset;
    const ref=button.dataset.ref;
    if (op==="start") {
      const players=currentTeam.members.filter(m=>m.kind==="player");
      const waiting=players.filter(m=>!m.confirmed).length;
      if(currentTeam.script&&!state.scripts.some(s=>s.id===currentTeam.script)) {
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
      button.textContent = await copyText(location.origin+link(id)) ? "已复制" : "请手动复制上方链接";
      return;
    }
    if(op==="recruit" && currentTeam) {
      const text=recruitText(currentTeam,location.origin+link(id),scriptName(currentTeam));
      if(await copyText(text)) {
        button.textContent="已复制";
        msg.textContent="招募文案已复制，可直接粘贴到群聊";
      } else {
        msg.innerHTML=`<label>复制失败，请长按全选后手动复制<textarea readonly rows="9">${h(text)}</textarea></label>`;
        msg.querySelector("textarea").select();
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
    page.remove();
  };
}
