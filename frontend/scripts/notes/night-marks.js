// 夜间向导里点的「夜里死亡」「中毒」等，存在 game.storyteller.marks，点过才有。魔典上的状态仍是玩家自己的 status / condition，
// 这里只记是哪一步标的，好在换目标、到期、来源死亡时把人恢复成原来的样子：
//
//   { kind, playerId, by, night, before?, kept?, off?, lost?, paused?, held? }
//   kind      dead / spared（没有死亡）/ poisoned / drunk / well（没有中毒、没有醉酒）
//   by        哪一步：JSON 的 [来源玩家 id, 角色 id]，和 storyteller.nights 里的步骤键一样
//   night     第几夜标的
//   before    中毒、醉酒前的状态，恢复时用
//   kept      说书人点了「保留，不自动恢复」：角色数据没写多久，只由说书人手动恢复
//   off       第几夜提前结束：来源死亡、醉毒、换角色或失去能力，或普卡的上个目标死亡。同一阶段里收回或改回去，它就继续
//   lost      "night" / "day"：在那一夜还是之后的白天结束的；没有就是夜里（以前向导标的不写）
//   paused    来源只是一时没有能力（醉毒、失去能力）：跨阶段留着，来源恢复时自动继续；到期、来源死亡或换了角色就删
//   held      第几夜轮到来源时他没有能力：普卡的中毒不在那夜之后结束，顺延到他能行动的下一夜
//
// 状态被手动改掉以后，对应的标记就不算数了，不会再动这名玩家（notes-storyteller-guide-marks.js 的 getMarks），
// 保存那次改动时就从存档里删掉（settleMarks）：留着的话，以后又手动改成同一种状态时会被当成它。
// 这名玩家已经结束（off）的标记也一起删，不然来源恢复时又会盖掉手动改的状态。

export const IMPAIRMENTS = ["poisoned", "drunk"];
const KINDS = ["dead", "spared", "well", ...IMPAIRMENTS];
const CONDITIONS = ["unknown", "sober", ...IMPAIRMENTS];

const isNight = (value) => Number.isInteger(value) && value > 0;
const isText = (value) => typeof value === "string" && value !== "";

/** The stored marks as `{ marks }`, or `{}` when there are none: a game never marked has no such field. */
export function normalizeMarks(marks) {
  const valid = (Array.isArray(marks) ? marks : [])
    .filter((mark) => KINDS.includes(mark?.kind) && isText(mark.playerId) && isText(mark.by) && isNight(mark.night))
    .map(({ kind, playerId, by, night, before, kept, off, lost, paused, held }) => ({
      kind, playerId, by, night,
      ...(IMPAIRMENTS.includes(kind) ? { before: CONDITIONS.includes(before) ? before : "sober", ...(kept === true ? { kept } : {}), ...(isNight(held) ? { held } : {}) } : {}),
      ...(isNight(off) ? {
        off, ...(["night", "day"].includes(lost) ? { lost } : {}), ...(paused === true && IMPAIRMENTS.includes(kind) ? { paused } : {}),
      } : {}),
    }));
  return valid.length ? { marks: valid } : {};
}
