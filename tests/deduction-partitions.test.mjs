import test from "node:test";
import assert from "node:assert/strict";
import { partition, candidateCounts } from "../frontend/scripts/deduction/partitions.js";

test("50/50 划分的最坏剩余数优于 96/4", () => {
  const worlds = Array.from({length:100},(_,i) => i);
  assert.equal(partition(worlds,i => [i < 50]).worst,50);
  assert.equal(partition(worlds,i => [i < 96]).worst,96);
});

test("红鲱鱼允许重叠分组，猎手只选存活目标，排除不可行局势", () => {
  const players = [1,2,3,4].map(seat => ({seat,status:seat === 1 ? "executed" : "alive"}));
  const world = {demonSeat:4,evilSeats:[3,4]};
  const result = candidateCounts(players,[{world,feasible:true},{world,feasible:false}]);
  assert.equal(result.total,1);
  assert.deepEqual(result.slayer.map(r => r.seat),[2,3,4]);
  assert.deepEqual(result.fortune.find(r => r.seat === "1、2").counts,{是:1,否:1});
  assert.deepEqual(result.fortune.find(r => r.seat === "2、4").counts,{是:1});
  assert.equal(candidateCounts(players,[]).alignment[0].worst,0);
});
