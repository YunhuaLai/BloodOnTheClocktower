// Per-seat facts for explain.js, computed once per analysis.
import { normalizeMatchText } from "./claims.js";
import { misregistrationOf, redHerringOf } from "./effects.js";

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
 * Map seat -> { seat, player, role, marked, sober, canBeDrunk, hinted, misregistration, redHerring }.
 * sober: marked so by the user, which makes it dearer to suppose they were drunk or poisoned
 * (COSTS.markedSober) but rules nothing out. canBeDrunk: claims a townsfolk (a drunk believes they are
 * one); the pool must still have a drunk-type role. hinted: the notes mention drunkenness/poison.
 * misregistration: the claimed good role's misregistration effect (e.g. a Recluse claim).
 * redHerring: what one good player always registers as to the claimed role's ability (Fortune Teller).
 */
function buildSeatInfo(players, roleOf) {
  const seatInfo = new Map();
  players.forEach((player) => {
    const seat = Number(player.seat);
    const role = roleOf(player);
    seatInfo.set(seat, {
      seat,
      player,
      role,
      marked: isMarkedMalfunction(player),
      sober: player?.condition === "sober",
      canBeDrunk: role?.type === "townsfolk",
      hinted: hasPoisonHint(player),
      misregistration: role && role.type !== "minion" && role.type !== "demon" ? misregistrationOf(role) : null,
      redHerring: role ? redHerringOf(role) : null,
    });
  });
  return seatInfo;
}

export { buildSeatInfo };
