import {escapeHtml as h} from "./utils.js";
import {importScriptJson,SCRIPT_IMPORT_MAX_BYTES} from "./notes/notes-script-import.js";

export function sheet(roles,jinxes,scripts){
 const ids=new Set(roles.map(r=>r.id));
 const groups={townsfolk:"镇民",outsider:"外来者",minion:"爪牙",demon:"恶魔",traveller:"旅行者",fabled:"传奇角色"};
 const base=scripts.filter(s=>s.nightOrder).sort((a,b)=>score(b)-score(a))[0];
 function score(s){return (s.roleIds||[]).filter(id=>ids.has(id)).length}
 const order=k=>(base?.nightOrder?.[k]||[]).flatMap(id=>roles.filter(r=>r.id===id).map(r=>h(r.name))).join(" → ")||"—";
 return Object.entries(groups).map(([type,name])=>{
   const list=roles.filter(r=>r.type===type);
   return `<h4>${name} · ${list.length}</h4>`+list.map(r=>`<p draggable="true" data-role="${h(r.id)}"><button data-remove="${h(r.id)}" aria-label="移除${h(r.name)}">×</button> <b>${h(r.name)}</b> ${h(r.ability)}</p>`).join("");
 }).join("") + (!roles.some(r=>r.type==="demon")?"<strong>缺少恶魔，请检查配置</strong>":"")+
 "<h4>相克核对</h4>"+(jinxes.filter(j=>j.roleIds?.length>=2&&j.roleIds.every(id=>ids.has(id))).map(j=>"<p>"+h(j.name)+" · "+h(j.rule)+"</p>").join("")||"未匹配到已收录相克")+
 "<h4>夜序参考 · "+h(base?.name)+"</h4>仅列该板子所含角色，跨剧本角色请手动核对。<p>首夜 "+order("first")+"</p><p>其他夜 "+order("other")+"</p>";
}

export function mountStudio(root,state){
 const roles=state.roles.filter(r=>r.englishName && ["townsfolk","outsider","minion","demon","traveller","fabled"].includes(r.type));
 const lookup=new Map(roles.map(r=>[r.id,r]));
 const key="clock-studio-v1";
 let selected=[],versions=[];
 try{const v=JSON.parse(localStorage.getItem(key));if(Array.isArray(v)) versions=v}catch{}
 root.innerHTML=`<div class="studio-tools">
 <label>剧本名 <input maxlength="60" value="我的剧本"></label>
 <label>搜索 <input type="search" placeholder="角色名或英文名"></label>
 <div class="studio-results"></div>
 <p>点击添加，拖动已选角色可调整同类顺序。版本保存在本浏览器，所有账号共用。</p>
 <button data-save>保存版本</button><select aria-label="恢复版本"></select>
 <label>导入 JSON<input type="file" accept=".json"></label>
 <button data-export>导出 JSON</button><button data-share>复制分享链接</button><button data-print>打印 / PDF</button>
 <p role="status"></p></div><article></article>`;
 const [name,q,file]=root.querySelectorAll("input"), history=root.querySelector("select");
 const out=root.querySelector("article"), status=root.querySelector("[role=status]");
 const find=s=>root.querySelector(s);
 function search(){
  find(".studio-results").innerHTML=roles.filter(r=>!selected.includes(r.id)&&(r.name+r.englishName).toLowerCase().includes(q.value.trim().toLowerCase()))
   .map(r=>`<button data-add="${h(r.id)}">＋ ${h(r.name)}</button>`).join("");
 }
 function render(){
  search();
  history.innerHTML='<option value="">恢复版本</option>'+versions.map((v,i)=>`<option value="${i}">${h(v.name)} · ${h(v.time)}</option>`).join("");
  out.innerHTML="<h3>"+h(name.value)+" · "+selected.length+" 个角色</h3>"+sheet(selected.map(id=>lookup.get(id)),state.jinxes,state.scripts);
 }
 function restore(v){
  if(!Array.isArray(v.ids)||!v.ids.every(id=>lookup.has(id))){status.textContent="包含未收录角色，未载入";return}
  selected=[...new Set(v.ids)];name.value=String(v.name||"我的剧本").slice(0,60);render();
 }
 q.oninput=search;
 // A blur-triggered render removes the role button between pointerdown and click.
 name.oninput=()=>{
  out.querySelector("h3").textContent=name.value+" · "+selected.length+" 个角色";
 };
 history.onchange=()=>{if(history.value!=="")restore(versions[history.value])};
 root.onclick=e=>{
  const {add,remove}=e.target.dataset;
  if(add||remove){selected=add?[...selected,add]:selected.filter(id=>id!==remove);render()}
 };
 out.ondragstart=e=>e.dataTransfer.setData("text/plain",e.target.dataset.role);
 out.ondragover=e=>e.preventDefault();
 out.ondrop=e=>{
  e.preventDefault();
  const a=selected.indexOf(e.dataTransfer.getData("text/plain")),b=selected.indexOf(e.target.closest("[data-role]")?.dataset.role);
  if(a>=0&&b>=0){selected.splice(b,0,...selected.splice(a,1));render()}
 };
 find("[data-save]").onclick=()=>{
  const next=[{name:name.value,ids:[...selected],time:new Date().toLocaleString()},...versions].slice(0,50);
  try{localStorage.setItem(key,JSON.stringify(next));versions=next;render();status.textContent="已保存，保留最近 50 版"}catch{status.textContent="保存失败，请导出备份"}
 };
 file.onchange=async()=>{
  const f=file.files[0];if(!f)return;
  file.value="";
  try{
   if(f.size>SCRIPT_IMPORT_MAX_BYTES)throw Error("文件过大");
   const v=importScriptJson(await f.text(),roles);
   if(!v.ok||v.unknown.length)throw Error(v.error||"存在未知角色，未替换当前版本");
   restore({name:v.scriptName,ids:[...v.customRoleIds,...v.fabledRoleIds,...v.travellerRoles.map(r=>r.id)]});
   status.textContent="已载入，忽略条目 "+v.skipped;
  }catch(err){status.textContent=err.message}
 };
 find("[data-export]").onclick=()=>{
  const data=[{id:"_meta",name:name.value},...selected.map(id=>lookup.get(id).englishName)];
  const a=document.createElement("a");a.download=name.value+".json";
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:"application/json"}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
 };
 find("[data-share]").onclick=async()=>{
  const url=location.origin+location.pathname+"#studio="+new URLSearchParams({name:name.value,ids:selected.join(",")});
  try{await navigator.clipboard.writeText(url);status.textContent="链接已复制"}catch{window.prompt("复制剧本链接",url)}
 };
 find("[data-print]").onclick=()=>{
  const w=window.open("","_blank");if(!w){status.textContent="请允许打印窗口";return}
  const {body}=w.document;
  w.document.title=name.value;body.innerHTML=out.innerHTML;
  // The blank window inherits this page's CSP, which blocks a <style> element, so the print styles go through the CSSOM.
  body.style.font="12pt sans-serif";
  body.querySelectorAll("button").forEach(b=>b.remove());
  body.querySelectorAll("p").forEach(p=>{p.style.breakInside="avoid";p.style.margin="4px"});
  w.print();
 };
 render();
 if(location.hash.startsWith("#studio=")){
  const p=new URLSearchParams(location.hash.slice(8));
  restore({name:p.get("name"),ids:(p.get("ids")||"").split(",").filter(Boolean)});
  root.parentElement.open=true;
 }
}
