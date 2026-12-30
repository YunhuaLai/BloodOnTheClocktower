const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
// A data: address cannot resolve ../deduction/: that import gets its full address.
const code = fs.readFileSync("frontend/scripts/statistics/summary.js","utf8")
  .replaceAll('from "../',`from "${require("node:url").pathToFileURL("frontend/scripts").href}/`);
const source = "data:text/javascript;base64," + Buffer.from(code).toString("base64");
const roles = [{id:"a",name:"甲",type:"demon"},{id:"b",name:"乙",type:"townsfolk"}];
function sample() {
  return { mode:"player", selfSeat:1, scriptName:"测试", endedAt:"2026-01-01", archived:true,
    phaseType:"day", phaseNumber:3,
    players:[{id:"x",seat:1,status:"night-dead",death:{phaseType:"night",phaseNumber:1}},
      {id:"y",seat:2,name:"Y"},{id:"z",seat:3,name:"Z"}],
    settlement:{winner:"evil",players:[
      {id:"x",initialRole:"乙",initialAlignment:"good",finalAlignment:"evil",finalRole:"乙"},
      {id:"y",finalRole:"甲"},{id:"z",finalRole:"乙"}]},
    phaseSnapshots:{7:{players:[{id:"y",seat:3,guessedRole:"a"},{id:"x"},{id:"z"}]}},
    dayRecords:[{nominations:[{nominatorSeat:"1",nomineeSeat:"2",voterSeats:[1,"1",2]},{nomineeSeat:1}]}] };
}
test("known winners only, grouped by perspective, final alignment and initial role", async () => {
  const { summarize } = await import(source);
  const games = [sample(),{...sample(),endedAt:null},{...sample(),settlement:{}},{...sample(),mode:"storyteller"}];
  const s = summarize(games,roles);
  assert.deepEqual([s.count,s.excluded,s.known,s.wins,s.deaths,s.rounds,s.guesses,s.hits],[1,2,1,1,1,0,1,1]);
  assert.deepEqual([s.nominations,s.targets,s.votes],[1,1,1]);
  for (const map of [s.teams,s.scripts,s.characters,s.partners,s.pairs]) assert.equal([...map.values()][0].wins,1);
  const host = summarize(games,roles,true);
  assert.deepEqual([host.count,host.known,host.nominations,host.votes,host.guesses],[1,0,2,2,0]);
});
test("a script that was renamed is one row, under the name it has now", async () => {
  const { summarize } = await import(source);
  const scripts = [{ id:"s1", name:"异数算略", en:"异数略算" }, { id:"s2", name:"瞒天过海v8", en:"Boozling" }, { id:"s3", name:"旧名", en:"旧名" },
    { id:"s4", name:"改了", en:"旧名" }];
  const rows = (...games) => [...summarize(games.map(game => ({ ...sample(), ...game })),roles,false,scripts).scripts.values()]
    .map(({ label, count }) => [label,count]);
  assert.deepEqual(rows({ scriptId:"s1", scriptName:"异数略算" },{ scriptId:"s1", scriptName:"异数算略" },
    { scriptName:"异数略算" }),[["异数算略",3]],"by its id, and without one by the name it had");
  assert.deepEqual(rows({ scriptId:"s1", scriptName:"旧名" }),[["异数算略",1]],"the id goes before the name");
  assert.deepEqual(rows({ scriptName:"旧名" }),[["旧名",1]],"a name some script has now goes before one another had");
  assert.deepEqual(rows({ scriptId:"", scriptName:"瞒天过海" },{ scriptId:"s9", scriptName:"撤下的板子" },{ scriptName:"" }),
    [["瞒天过海",1],["撤下的板子",1],["未选剧本",1]],"what is not known keeps the name in the game");
  assert.deepEqual(rows({ scriptMode:"custom", scriptId:"", scriptName:"异数略算" }),[["异数略算",1]],"own names are left alone");
});
test("ambiguous guesses, missing death phase and unknown teams do not inflate denominators", async () => {
  const { summarize } = await import(source);
  const g = sample();
  g.phaseSnapshots[7].players[1].guessedRole = "恶魔";
  delete g.players[0].death;
  delete g.settlement.players[0].finalAlignment;
  g.players[2].name = "Y";
  const s = summarize([g],roles);
  assert.deepEqual([s.count,s.known,s.guesses,s.survival,s.partners.get("Y").count,s.pairs.size],[1,0,0,0,1,0]);
  g.players[0].status = "alive";
  delete g.phaseSnapshots[7];
  g.players[1].guessedRole = "甲";
  assert.equal(summarize([g],roles).guesses,0);
  assert.equal(summarize([g],roles).rounds,3);
});
