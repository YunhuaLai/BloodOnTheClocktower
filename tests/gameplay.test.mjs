import test from "node:test";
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
