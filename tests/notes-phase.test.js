const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync("frontend/scripts/notes/notes-replay.js");
const replay = import("data:text/javascript;base64," + source.toString("base64"));
const day = phaseNumber => ({ phaseType:"day", phaseNumber });
const night = phaseNumber => ({ phaseType:"night", phaseNumber });
const roles = [{id:"a", abilityData:{ interactionSchema:{ target:{ fields:[{key:"seat",type:"seat"},{key:"memo",type:"text"}] } } }}];
function fixture() {
  const fact = { ...night(1), learnedPhase:day(1), visibility:"public", publishedPhase:day(3),
    targetEntries:[{seat:"2",memo:"SECRET"}],resultEntries:[] };
  return { ...day(2), title:"周五", storyteller:{bluffs:["SECRET"]}, inference:{summary:"SECRET"},
    players:[{id:"a",seat:1,name:"SECRET",claim:"SECRET",notes:"SECRET",trueRole:"SECRET",alignment:"good",status:"alive",
      roleInfo:{ version:3, roleId:"a", records:[fact,{ ...fact, learnedPhase:day(3), visibility:"private" }] }}],
    dayRecords:[{dayNumber:1,nominations:[{ note:"SECRET",nomineeSeat:"1" }]},{dayNumber:3}] };
}
test("facts respect occurrence, knowledge, publication and participation independently", async () => {
  const { restorePhase, advance, buildDeductionInput } = await replay;
  const game = fixture();
  advance(game,day(3));
  const at = day(2);
  const player = restorePhase(game,{at,roles});
  assert.equal(player.players[0].roleInfo.records.length,1);
  assert.equal(player.players[0].claim,"");
  assert.equal(player.dayRecords.length,1);
  assert.equal(restorePhase(game,{at,view:"public",roles}).players[0].roleInfo,undefined);
  const shared = restorePhase(game,{view:"public",roles});
  assert.doesNotMatch(JSON.stringify(shared),/SECRET/);
  assert.deepEqual(shared.players[0].roleInfo.records[0].targetEntries,[{seat:"2"}]);
  assert.doesNotMatch(JSON.stringify(buildDeductionInput(game,{at,roles})),/SECRET/);
  game.players[0].roleInfo.records[0].includeInDeduction = false;
  assert.equal(buildDeductionInput(game,{at,roles}).players[0].roleInfo,undefined);
  delete game.players[0].roleInfo.records[0].publishedPhase;
  assert.equal(restorePhase(game,{view:"public",roles}).players[0].roleInfo,undefined);
});
test("jumps, corrections, final snapshot and seat changes preserve historical decisions", async () => {
  const { advance, restorePhase, savePhase, rememberSeats } = await replay;
  const game = fixture();
  advance(game,day(4),{count:3});
  assert.ok(restorePhase(game,{at:day(3)}).unavailable);
  advance(game,day(2));
  game.players[0].alignment = "evil";
  assert.equal(restorePhase(game).players[0].alignment,"good");
  savePhase(game,null,true);
  assert.equal(restorePhase(game).players[0].alignment,"evil");
  assert.equal(restorePhase(game).summary.count,3);
  advance(game,day(4));
  rememberSeats(game,game.players[0]);
  game.players[0].seat = 2;
  game.players[0].status = "night-dead";
  savePhase(game);
  assert.equal(game.departures[0].seats[0].seat,1);
  assert.equal(restorePhase(game,{at:day(2)}).players[0].status,"alive");
  assert.deepEqual(Object.keys(game.phaseSnapshots),["5","9"]);
});

test("unlabelled legacy storyteller evidence does not identify the true role to the solver",async () => {
  const {buildDeductionInput} = await replay;
  const game = fixture();
  game.mode = "storyteller";
  game.players[0].claim = "";
  game.players[0].roleInfo = {version:3,roleId:"SECRET",records:[{...night(1),resultEntries:[{role:"SECRET"}]}]};
  assert.doesNotMatch(JSON.stringify(buildDeductionInput(game)),/SECRET/);
});

test("结算和说书人真相不会进入推理或公开快照", async () => {
  const {buildDeductionInput,restorePhase} = await replay;
  const game = fixture();
  const base = buildDeductionInput(game,{roles});
  game.settlement = {winner:"evil",players:[{seat:1,finalRole:"SECRET"}]};
  Object.assign(game.players[0],{trueRole:"小恶魔",trueAlignment:"evil"});
  assert.deepEqual(buildDeductionInput(game,{roles}),base);
  assert.doesNotMatch(JSON.stringify(restorePhase(game,{view:"public",roles})),/SECRET|settlement|trueRole/);
});

const report = import("data:text/javascript;base64," + fs.readFileSync("frontend/scripts/replay/report-data.js").toString("base64"));
test("公开报告从分享过滤器取值，不含姓名、私聊、判断、真相、内部标识或私人摘要", async () => {
  const {publicPhase,savePhase} = await replay;
  const {publicRow} = await report;
  const game = fixture();
  game.title = "SECRET";
  game.settlement = {players:[{id:"a",finalRole:"SECRET"}]};
  game.conversations = [{...day(1),text:"SECRET"}];
  savePhase(game,{player:{view:"player",engine:"SECRET"}});
  game.endedAt = "2026-12-13";
  const row = publicRow(publicPhase(game,roles),{feasibleCount:2,seatSummary:{1:{evilShare:.5,demonShare:.5}},audit:["SECRET"]});
  assert.equal(row.seats[0].evil,.5);
  assert.doesNotMatch(JSON.stringify(row),/SECRET|summary|audit|settlement|notes|playerId/);
});

test("真相按玩家 ID 比对，缺失时不下结论，局势冲突保留原因", async () => {
  const {matchTruth,turningPoints} = await report;
  const game = {players:[{id:"d",seat:3,status:"alive"},{id:"a",seat:2,status:"alive"}]};
  const roles = [{name:"魔",type:"demon"},{name:"民",type:"townsfolk"}];
  const actual = {players:[{id:"a",initialRole:"民",finalRole:"民",initialAlignment:"good",finalAlignment:"good"},
    {id:"d",seat:1,initialRole:"魔",finalRole:"魔",initialAlignment:"evil",finalAlignment:"evil"}]};
  const audit = [{initial:3,demon:3,evil:[3],feasible:false,reasons:["座位冲突"]}];
  assert.equal(matchTruth(game,actual,roles,audit).reasons[0],"座位冲突");
  actual.players.pop();
  assert.equal(matchTruth(game,actual,roles,audit),null);
  assert.equal(turningPoints([{count:3},{count:0}])[0].conflict,"出现冲突");
});

test("推理输入带上旅行者的加入阶段，以及已离场旅行者当时的座位和状态", async () => {
  const {buildDeductionInput,rememberSeats,advance} = await replay;
  const player = (id,seat) => ({id,seat,status:"alive",claim:"",alignment:"unknown"});
  const traveller = (id,seat,joinedDay,joinedPhase,extra) => ({...player(id,seat),isTraveller:true,seatType:"traveller",joinedDay,joinedPhase,...extra});
  const game = {...night(1),furthestPhase:night(1),playerCount:2,dayRecords:[],players:[player("a",1),player("b",2)]};
  assert.equal("departures" in buildDeductionInput(game),false);
  assert.equal("joinedPhase" in buildDeductionInput(game).players[0],false);

  game.players.push(traveller("A",3,1,night(1),{alignment:"evil",name:"SECRET"}),traveller("B",4,1,day(1)),traveller("C",5,1,night(1)));
  const leave = id => {
    const gone = game.players.find(p => p.id === id);
    rememberSeats(game,gone);
    game.players = game.players.filter(p => p !== gone);
    game.players.filter(p => p.isTraveller).forEach((p,index) => { p.seat = index + 3; });
  };
  advance(game,day(1));
  advance(game,night(2));
  Object.assign(game.players.find(p => p.id === "B"),{status:"night-dead",death:{...day(1),cause:"exile"}});
  leave("B");
  advance(game,day(2));
  leave("A");
  game.players.push(traveller("D",4,2,day(2)));

  const input = buildDeductionInput(game);
  assert.deepEqual(input.players.slice(2).map(p => [p.seat,p.joinedPhase]),[[3,night(1)],[4,day(2)]]);
  assert.deepEqual(input.departures,[
    {before:0,joinedDay:1,joinedPhase:night(1),leftPhase:day(2),status:"alive",alignment:"evil"},
    {before:0,joinedDay:1,joinedPhase:day(1),leftPhase:night(2),status:"night-dead",death:{...day(1),cause:"exile"},alignment:"unknown"},
  ]);
  const shared = buildDeductionInput(game,{view:"public"});
  assert.doesNotMatch(JSON.stringify(shared),/evil|SECRET/);
  assert.equal(shared.departures.length,2);
  // Replaying day 1: nobody had left yet, and their joined phases come from where they are kept now.
  const early = buildDeductionInput(game,{at:day(1)});
  assert.equal("departures" in early,false);
  assert.deepEqual(early.players.slice(2).map(p => [p.seat,p.joinedPhase]),[[3,night(1)],[4,day(1)],[5,night(1)]]);
  const {MAX_DEPARTURES} = await import("../frontend/scripts/deduction/validation.js");
  game.departures = Array.from({length:MAX_DEPARTURES + 5},(_,index) => ({...game.departures[0],id:`x${index}`}));
  assert.equal(buildDeductionInput(game).departures.length,MAX_DEPARTURES);
});
