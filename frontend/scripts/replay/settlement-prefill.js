import { getLikelyEnding } from "../notes/notes-storyteller-ending.js";
import { getInitialIdentities } from "../notes/notes-storyteller-identity.js";

// 赛后结算里可以从魔典算出来的部分：胜方、每个人开局时的身份和阵营。只读对局，不写任何东西；算不准的留空。
// 玩家模式不填：玩家不知道真相。

/** { winner, initial: Map of player id to { initialRole, initialAlignment } } */
export function getSettlementPrefill(game) {
  if (game.mode !== "storyteller") return { winner: "", initial: new Map() };
  const ending = getLikelyEnding(game);
  const identities = [...getInitialIdentities(game)];
  return {
    winner: ending?.isSure ? ending.winner : "",
    initial: new Map(identities.map(([id, { role, alignment }]) => [id, { initialRole: role, initialAlignment: alignment }])),
  };
}
