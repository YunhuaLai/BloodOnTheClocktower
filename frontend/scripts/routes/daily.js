// Generate truthful pair counts and retain enough clues to isolate one team.
export function daily(day){
 let seed=Number(day.replaceAll("-",""));
 function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
 const seats=[1,2,3,4,5,6];
 const pairs=seats.flatMap(a=>seats.filter(b=>b>a).map(b=>[a,b]));
 const team=pairs[Math.floor(random()*pairs.length)];
 const demon=team[Math.floor(random()*2)];
 let possible=pairs;
 const clues=[];
 const pool=pairs.filter(p=>p!==team);
 while(possible.length>1 && pool.length){
  const pair=pool.splice(Math.floor(random()*pool.length),1)[0];
  const count=t=>pair.filter(n=>t.includes(n)).length;
  const next=possible.filter(t=>count(t)===count(team));
  if(next.length<possible.length) clues.push({pair,value:count(team)});
  possible=next;
 }
 return {clues,demon,minion:team.find(n=>n!==demon)};
}
