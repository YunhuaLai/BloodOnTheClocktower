export function nightReview(items,keys,steps={}) {
  return items.flatMap(({role,player,name=role.name,note,dormantReason,missingTarget,missingResult,missingMark,problems=[],isResting},i)=>{
    if(isResting) return [];
    const key=keys[i], step=steps[key] || {};
    const reasons=[];
    if(step.status!=="done") reasons.push(step.status==="skip"?"已跳过":"尚未确认");
    if(step.status==="done" && dormantReason) reasons.push("已行动，请核对"+dormantReason);
    if(step.status==="done" && missingTarget) reasons.push("没有记录目标");
    if(step.status==="done" && missingResult) reasons.push(missingResult==="part"?"结果没有填齐":"没有记录结果");
    if(step.status==="done" && missingMark) reasons.push(missingMark);
    reasons.push(...problems);
    if(player?.condition==="drunk") reasons.push("醉酒，核对实际告知");
    if(player?.condition==="poisoned") reasons.push("中毒，核对技能是否生效");
    if(step.target && /^\d+$/.test(step.target.trim()) && Number(step.target)===0) reasons.push("座位号无效");
    return reasons.length ? [{key,label:(player?player.seat+"号 ":"")+name+(note?"（"+note+"）":"")+" · "+reasons.join("、")}] : [];
  });
}
