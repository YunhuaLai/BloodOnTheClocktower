import {daily} from "./daily.js";
import {state} from "../state.js";
import {escapeHtml as h} from "../utils.js";
import {profiles,saveProfiles,removeProfile} from "../notes/notes-roster.js";
import {collectFacts,computeAchievements} from "../achievements/catalog.js";
import {clubKey,localDay,readClub,updateClub} from "../achievements/store.js";
import {renderAchievements} from "../achievements/render.js";
import {showAchievementToast} from "../achievements/notify.js";

// 「我的」页的成长档案：成就墙、每日推理、角色图鉴、本机好友车队。
// 返回 { update(games), reveal() }：档案页每次重画（云同步拉到新对局等）时用最新的对局重算成就；
// reveal 展开全部成就并滚到成就墙（/profile#achievements 和解锁提示里的「查看」）。
export function club(root,space,games){
 const day=localDay();
 const puzzle=daily(day);
 const storage=clubKey(space);
 let data;
 try{data=readClub(storage)}
 catch{root.textContent="无法读取本机成长档案";return null}
 const roles=state.roles.filter(r=>["townsfolk","outsider","minion","demon","traveller"].includes(r.type));
 root.innerHTML=`<h2>成长档案</h2><small>仅保存在当前浏览器和玩家空间</small>
 <div class="club-stats" data-club-stats></div>
 <p role="status" class="club-status"></p>
 <section class="achievements" id="achievements" aria-labelledby="achievements-title" data-achievements></section>
 <details class="club-puzzle"><summary>每日推理 · ${day}</summary>
 <p>六人中只有一名恶魔和一名爪牙。以下信息全部准确，${puzzle.minion} 号不是恶魔。谁是恶魔？</p>
 <ul class="club-clues">${puzzle.clues.map(c=>`<li>${c.pair.join("、")} 号中有 ${c.value} 名邪恶玩家</li>`).join("")}</ul>
 <div class="club-seats">${[1,2,3,4,5,6].map(n=>`<button type="button" class="secondary-link" data-seat="${n}">${n} 号</button>`).join("")}</div>
 <p data-result role="status"></p></details>
 <details><summary>角色图鉴</summary>
 <label>搜索角色 <input type="search"></label>
 <select aria-label="图鉴筛选"><option value="">全部</option><option>玩过</option><option>想玩</option><option>未玩</option></select>
 <div data-list class="club-book"></div></details>
 <details><summary>好友与固定车队</summary>
 <p>好友保存在本机，开局时可从常用玩家中选择。同名保存会更新车队。</p>
 <label>昵称 <input maxlength="80" data-name></label>
 <label>车队 <input maxlength="80" data-team></label>
 <button data-save>保存好友</button> <button data-copy>复制我的昵称</button>
 <div data-friends></div></details>`;
 const el=s=>root.querySelector(s);
 const status=el(".club-status");
 let current=games;
 let filter="all";
 let lastMarkup="";
 // 这次打开档案页时还没看过的新成就：一进来就记为看过，但这一趟页面里一直标着「新」。
 const shownNew=new Set();
 function friendCount(){
  try{return profiles(space).length}catch{return 0}
 }
 // 重算成就：把今天新满足的记下来、新看到的记为看过，再重画统计和成就墙。返回这次新解锁的条目。
 function achievements(){
  let facts,result;
  const compute=(saved,today)=>{
   facts=collectFacts({games:current,club:saved,catalog:state.roles,friends:friendCount()});
   result=computeAchievements(facts,saved,today);
  };
  try{
   data=updateClub(storage,saved=>{
    compute(saved,localDay());
    const unseen=result.items.filter(item=>item.isNew&&!saved.seen.includes(item.id)).map(item=>item.id);
    return result.fresh.length||unseen.length?{...saved,unlocked:result.unlocked,seen:[...saved.seen,...unseen]}:saved;
   });
  }catch{
   // 存不进去（或另一个标签页刚把档案写坏）：照常显示，只是这次不记解锁。
   compute(data,"");
  }
  result.items.forEach(item=>{if(item.isNew)shownNew.add(item.id)});
  const items=result.items.map(item=>({...item,isNew:shownNew.has(item.id)}));
  el("[data-club-stats]").innerHTML=`<span><b>${facts.puzzles}</b>推理天数</span><span><b>${facts.roles}</b>玩过角色</span><span><b>${items.filter(i=>i.unlocked).length}/${items.length}</b>成就</span>`;
  const wall=el("[data-achievements]");
  const open=wall.querySelector("[data-achievement-all]")?.open||false;
  const markup=renderAchievements(items,{filter,open});
  if(markup!==lastMarkup){lastMarkup=markup;wall.innerHTML=markup}
  return result.fresh;
 }
 function reveal(){
  if(!root.isConnected)return false;
  const wall=el("[data-achievements]");
  const all=wall.querySelector("[data-achievement-all]");
  if(all)all.open=true;
  wall.scrollIntoView({block:"start"});
 }
 // 解锁用页面顶部的提示（玩家可能正滚在下面的每日推理或图鉴里），其他结果写在状态行。
 function announce(fresh,done){
  status.textContent=done;
  showAchievementToast(fresh,{onView:reveal});
 }
 function save(change){
  try{data=updateClub(storage,change);return true}
  catch{status.textContent="保存失败，请检查本机存储";return false}
 }
 function solved(){
  if(data.days.includes(day)){
   el("[data-result]").textContent="今日已解开！逐条排除人数不符的组合，只剩 "+[puzzle.demon,puzzle.minion].sort().join("、")+" 号。排除 "+puzzle.minion+" 号后，恶魔是 "+puzzle.demon+" 号。";
   root.querySelectorAll("[data-seat]").forEach(b=>b.disabled=true);
  }
 }
 function list(){
  const filter=el("select").value;
  el("[data-list]").innerHTML=roles.filter(r=>r.name.includes(el("input").value)&&(!filter||filter===(data.book[r.id]||"未玩"))).map(r=>
   `<p><b>${h(r.name)}</b> <select data-id="${h(r.id)}" aria-label="${h(r.name)}">${["未玩","想玩","玩过"].map(v=>`<option ${v===data.book[r.id]?"selected":""}>${v}</option>`).join("")}</select> ${h(r.ability)}</p>`).join("")||"暂无角色";
 }
 function friends(){
  try{el("[data-friends]").innerHTML=profiles(space).sort((a,b)=>a.group.localeCompare(b.group)).map(p=>`<p>${h(p.group||"未分组")} · ${h(p.name)} <button data-delete="${h(p.name)}">移除</button></p>`).join("")}
  catch{status.textContent="无法读取好友"}
 }
 el("input").oninput=list;
 el("select").onchange=list;
 el("[data-list]").onchange=e=>{
  const id=e.target.dataset.id;
  if(id&&save(saved=>({...saved,book:{...saved.book,[id]:e.target.value}}))){
   announce(achievements(),"");
   list();
  }
 };
 root.onclick=async e=>{
  const d=e.target.dataset;
  if(d.achievementFilter){
   filter=d.achievementFilter;
   achievements();
   el(`[data-achievement-filter="${filter}"]`)?.focus();
   return;
  }
  if(d.seat){
   if(+d.seat!==puzzle.demon){el("[data-result]").textContent="再试试，检查每组的邪恶人数。";return}
   if(save(saved=>({...saved,days:[...new Set([...saved.days,day])]}))){
    announce(achievements(),"");
    solved();
   }
  }
  try{
   if(d.save!==undefined){
    const name=el("[data-name]").value.trim();
    if(!name){status.textContent="请输入昵称";return}
    const previous=profiles(space).find(p=>p.name===name);
    saveProfiles(space,[{...previous,name,group:el("[data-team]").value}]);
    el("[data-name]").value="";friends();
    announce(achievements(),"已保存好友。");
   }
   if(d.delete && confirm("从常用玩家移除 "+d.delete+"？")){
    removeProfile(space,d.delete);friends();
   }
   if(d.copy!==undefined){
    await navigator.clipboard.writeText(root.closest(".profile").querySelector("h1").textContent);
    status.textContent="已复制昵称，可交给好友添加";
   }
  }catch{status.textContent="操作失败，请检查浏览器权限"}
 };
 achievements();solved();list();friends();
 return {
  update(next){
   current=next;
   achievements();
  },
  reveal,
 };
}
