// Per-seat facts for explain.js, computed once per analysis.
import { normalizeMatchText } from "./claims.js";
import { misregistrationOf } from "./effects.js";

const poisonKeywords = ["醉", "毒", "错误信息", "中毒", "酒鬼", "失去能力"];

function isMarkedMalfunction(player) {
  return player?.condition === "poisoned" || player?.condition === "drunk";
}

function hasPoisonHint(player) {
  const text = normalizeMatchText(
    [player?.claim, player?.extraInfo, player?.notes].filter(Boolean).join(" "),
  );
  return poisonKeywords.some((keyword) => text.includes(keyword));
}

/**
 * Per-seat facts the solver needs, computed once per analysis:
 * Map seat -> { seat, player, role, marked, sober, canBeDrunk, hinted, misregistration }.
 * canBeDrunk: claims a townsfolk (a drunk believes they are one) and is not marked sober; the pool
 * must still have a drunk-type role. hinted: the notes mention drunkenness/poison.
 * misregistration: the claimed good role's misregistration effect (e.g. a Recluse claim).
 */
function buildSeatInfo(players, roleOf) {
  const seatInfo = new Map();
  players.forEach((player) => {
    const seat = Number(player.seat);
    const role = roleOf(player);
    const sober = player?.condition === "sober";
    seatInfo.set(seat, {
      seat,
      player,
      role,
      marked: isMarkedMalfunction(player),
      sober,
      canBeDrunk: !sober && role?.type === "townsfolk",
      hinted: !sober && hasPoisonHint(player),
      misregistration: role && role.type !== "minion" && role.type !== "demon" ? misregistrationOf(role) : null,
    });
  });
  return seatInfo;
}

export { buildSeatInfo };
