import test from "node:test";
import assert from "node:assert/strict";
import { relations } from "../frontend/scripts/notes/evidence-map.js";
test("重跳和技能目标独立呈现，不重复或关联不存在的座位",()=>{
  const players = [1,2,3].map(seat=>({seat,claim:seat===3?"":"同一身份"}));
  const links = relations(players,[{sourceSeat:1,targetSeat:2,targets:[2,3,4]}]);
  assert.deepEqual(links.map(l=>[l.from,l.to,!!l.warning]),[[1,2,true],[1,2,false],[1,3,false]]);
});
