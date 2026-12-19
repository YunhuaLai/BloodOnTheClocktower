import { escapeHtml as h } from "../utils.js";
import { state } from "../state.js";

const button = (op, label, data="") =>
  `<button class="secondary-link" type="button" data-op="${op}" ${data}>${label}</button>`;
const formal = kind => ["player","host","organizer"].includes(kind);
const pending = kind => ["pending","pending_host"].includes(kind);

export function managementFields(t) {
  const ids = t.candidates || [];
  return `<label>加入方式<select name="review">
    <option value="false">直接加入</option><option value="true" ${t.review?"selected":""}>房主审核</option></select></label>
    <details class="wide" ${ids.length?"open":""}><summary>候选剧本投票 · 选填</summary>
    <p>将上方剧本设为「暂未决定」，选择 2 至 6 个不同剧本。更改候选范围会清空票数。</p>
    <div class="team-ballot">${Array.from({length:6},(_,i)=>`<select name="candidate" aria-label="候选剧本 ${i+1}">
      <option value="">候选剧本 ${i+1}</option>${state.scripts.map(s=>`<option value="${h(s.id)}" ${ids[i]===s.id?"selected":""}>${h(s.name)}</option>`).join("")}</select>`).join("")}</div>
    </details>`;
}

export function teamManagement(t, open, roles) {
  const owner = t.owner && open;
  const member = formal(t.mine);
  const applicants = t.members.filter(m=>pending(m.kind));
  const official = t.members.filter(m=>formal(m.kind));
  const candidates = t.candidates || [];
  const sections = [];
  if (owner || t.announcement) {
    sections.push(`<h2>房主公告</h2>${t.announcement?`<p>${h(t.announcement)}</p>`:""}
      ${owner?`<form data-action="announce"><label>仅成员及候补可见<textarea maxlength="500" name="text" rows="2" placeholder="填写集合须知，留空可清除公告">${h(t.announcement)}</textarea></label>
      <button class="secondary-link">更新公告</button></form>`:""}`);
  }
  if (owner && applicants.length) {
    sections.push(`<h2>待审核 · ${applicants.length}</h2><small>玩家满员后通过的申请将进入候补。</small>${applicants.map(m=>{
      const seat = `data-seat="${m.seat}"`;
      return `<div class="team-row team-member"><span>${h(m.name)} · ${m.kind==="pending_host"?"说书人":"玩家"}</span>
        ${button("approve","通过",seat)}${button("reject","拒绝",seat)}</div>`;
    }).join("")}`);
  }
  if (owner) sections.push(`<div class="team-row"><h2>好友邀请</h2>${button("friends","选择好友")}</div>
    <div data-friend-list></div><small>好友会收到站内邀请，仍需自行报名。</small>`);
  if (candidates.length) {
    sections.push(`<h2>${t.script?"剧本已确定":"剧本投票"}</h2><small>正式成员每人一票，房主确定前可改票。</small>
      ${candidates.map(id=>{
        const data = `data-script="${h(id)}"`;
        const name = state.scripts.find(s=>s.id===id)?.name || id;
        return `<div class="team-row team-member"><a data-link href="/scripts/${encodeURIComponent(id)}">${h(name)} ›</a>
          ${member?`<span>${t.tally?.[id]||0} 票${t.vote===id?" · 我的选择":""}</span>`:""}
          ${id===t.script?"已选定":""}
          ${open&&member&&!t.script&&t.vote!==id?button("vote",t.vote?"改投":"投票",data):""}
          ${owner&&!t.script?button("lock","定为最终剧本",data):""}</div>`;
      }).join("")}`);
  }
  if (member && open) sections.push(`<div class="team-row"><h2>出席确认 · ${official.filter(m=>m.confirmed).length}/${official.length}</h2>
    ${button("confirm",t.confirmed?"撤销确认":"确认参加")}</div><small>时间或地点发生变化后需重新确认。</small>`);
  sections.push(`<h2>成员名单</h2>${["organizer","host","player","wait"].map(k=>t.members.filter(m=>m.kind===k).map((m,i)=>{
    const seat = `data-seat="${m.seat}"`;
    return `<div class="team-row team-member"><span>${roles[k]} ${k==="wait"?i+1:""}　${h(m.name)} ${m.leader?"· 房主":""} ${m.self?"（我）":""}
      ${member&&formal(k)?(m.confirmed?" · 已确认":" · 待确认"):""}</span>
      ${owner&&!m.leader&&formal(k)?button("transfer","转让房主",seat):""}
      ${owner&&!m.leader?button("remove","移除",seat):""}</div>`;
  }).join("")).join("")}`);
  return sections.map(section=>`<section class="profile-card team-panel">${section}</section>`).join("");
}

export function friendChoices(friends) {
  return friends.map(f=>`<div class="team-row team-member"><span>${h(f.name)}</span>
    ${button("invite","邀请",`data-link-id="${h(f.id)}"`)}</div>`).join("") || "<p>暂无可邀请的好友，可在「我的」添加好友。</p>";
}

export function inboxView(messages) {
  return `<section class="profile-card"><div class="team-row"><h2>组队消息</h2>
    ${messages.some(m=>!m.seen)?button("read","全部已读",`data-through="${messages[0].id}"`):""}</div>
    <small>最近 100 条消息</small>
    ${messages.map(m=>`<a data-link class="team-member team-row" href="/teams?id=${encodeURIComponent(m.team)}">
      <span>${m.seen?"":'<strong class="team-tag">未读</strong> '}${h(m.title)} · ${h(m.body)}</span>
      <small>${h(new Date(m.sent).toLocaleString("zh-CN"))} ›</small></a>`).join("") || "<p>还没有组队消息</p>"}</section>`;
}
