import {daily} from "./daily.js";
import {state} from "../state.js";
import {escapeHtml as h} from "../utils.js";
import {profiles,saveProfiles,removeProfile} from "../notes/notes-roster.js";

export function club(root,key,space,games){
 const day=new Date().toLocaleDateString("sv-SE");
 const puzzle=daily(day);
 const storage=key+":club";
 let data;
 try{
  data=JSON.parse(localStorage.getItem(storage)||'{"days":[],"book":{}}');
  if(!Array.isArray(data.days)||!data.book)throw Error();
 }catch{root.textContent="无法读取本机成长档案";return}
 const roles=state.roles.filter(r=>["townsfolk","outsider","minion","demon","traveller"].includes(r.type));
 root.innerHTML=`<h2>成长档案</h2><small>仅保存在当前浏览器和玩家空间</small>
 <p role="status"></p><p data-badges></p>
 <details><summary>每日推理 · ${day}</summary>
 <p>六人中只有一名恶魔和一名爪牙。以下信息全部准确，${puzzle.minion} 号不是恶魔。谁是恶魔？</p>
 ${puzzle.clues.map(c=>`<p>${c.pair.join("、")} 号中有 ${c.value} 名邪恶玩家</p>`).join("")}
 ${[1,2,3,4,5,6].map(n=>`<button data-seat="${n}">${n} 号</button>`).join(" ")}
 <p data-result></p></details>
 <details><summary>角色图鉴</summary>
 <label>搜索角色 <input type="search"></label>
 <select aria-label="图鉴筛选"><option value="">全部</option><option>玩过</option><option>想玩</option><option>未玩</option></select>
 <div data-list style="max-height:24rem;overflow:auto"></div></details>
 <details><summary>好友与固定车队</summary>
 <p>好友保存在本机，开局时可从常用玩家中选择。同名保存会更新车队。</p>
 <label>昵称 <input maxlength="80" data-name></label>
 <label>车队 <input maxlength="80" data-team></label>
 <button data-save>保存好友</button> <button data-copy>复制我的昵称</button>
 <div data-friends></div></details>`;
 const el=s=>root.querySelector(s);
 const status=el("[role=status]");
 function badges(){
  const played=roles.filter(r=>data.book[r.id]==="玩过").length;
  const unlocked=[games.length&&"初次记录",games.some(g=>g.mode==="storyteller")&&"执掌夜幕",data.days.length&&"初破谜题",data.days.length>=7&&"七日侦探",played>=5&&"千面玩家"].filter(Boolean);
  el("[data-badges]").textContent="答对 "+data.days.length+" 天 · 玩过 "+played+"/"+roles.length+" · 成就 "+(unlocked.join(" / ")||"尚未解锁");
 }
 function save(next){
  try{localStorage.setItem(storage,JSON.stringify(next));data=next;badges();status.textContent=""}
  catch{status.textContent="保存失败，请检查本机存储"}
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
  save({...data,book:{...data.book,[e.target.dataset.id]:e.target.value}});list();
 };
 root.onclick=async e=>{
  const d=e.target.dataset;
  if(d.seat){
   if(+d.seat!==puzzle.demon){el("[data-result]").textContent="再试试，检查每组的邪恶人数。";return}
   save({...data,days:[...new Set([...data.days,day])]});solved();
  }
  try{
   if(d.save!==undefined){
    const name=el("[data-name]").value.trim();
    if(!name){status.textContent="请输入昵称";return}
    const previous=profiles(space).find(p=>p.name===name);
    saveProfiles(space,[{...previous,name,group:el("[data-team]").value}]);
    el("[data-name]").value="";status.textContent="已保存好友";friends();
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
 badges();solved();list();friends();
}
