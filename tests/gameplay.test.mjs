import test from "node:test";
import {daily} from "../frontend/scripts/routes/daily.js";
test("每日谜题逐一枚举验证唯一解",()=>{
 for(let i=0;i<366;i++){
  const day=new Date(Date.UTC(2028,0,1+i)).toISOString().slice(0,10);
  const {clues,demon,minion}=daily(day);
  const answers=[];
  for(let a=1;a<=6;a++)for(let b=1;b<=6;b++){
   if(a!==b&&a!==minion&&clues.every(c=>c.pair.filter(n=>n===a||n===b).length===c.value)) answers.push([a,b]);
  }
  assert.deepEqual(answers,[[demon,minion]]);
 }
});
import {sheet} from "../frontend/scripts/studio.js";
test("打印剧本只列所选相克与夜序，转义角色名",()=>{
 const roles=[{name:"<甲>",type:"demon",id:"a"},{name:"乙",type:"townsfolk",id:"b"}];
 const out=sheet(roles,[{roleIds:["a","b"],rule:"已选"},{roleIds:["a","c"],rule:"未选"}],[{roleIds:["a","b"],nightOrder:{first:["b","a"]}}]);
 assert.match(out,/乙 → &lt;甲&gt;/);assert.match(out,/已选/);assert.doesNotMatch(out,/未选|<甲>/);
});
import {nightReview} from "../frontend/scripts/notes/night-review.js";
test("夜间复核保留跳过和醉毒提示",()=>{
 const role={name:"测试"};
 const rows=nightReview([{role},{role,player:{seat:3,condition:"drunk"}},{role}],["a","b","c"],{a:{status:"skip"},b:{status:"done"},c:{status:"done"}});
 assert.deepEqual(rows.map(r=>r.key),["a","b"]);
 assert.match(rows[1].label,/3号.*醉酒/);
});
import assert from "node:assert/strict";
import { relations } from "../frontend/scripts/notes/evidence-map.js";
test("重跳和技能目标独立呈现，不重复或关联不存在的座位",()=>{
  const players = [1,2,3].map(seat=>({seat,claim:seat===3?"":"同一身份"}));
  const links = relations(players,[{sourceSeat:1,targetSeat:2,targets:[2,3,4]}]);
  assert.deepEqual(links.map(l=>[l.from,l.to,!!l.warning]),[[1,2,true],[1,2,false],[1,3,false]]);
});
