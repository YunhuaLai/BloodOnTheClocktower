import { isDeadStatus } from "../deduction/deaths.js";
import { getRoomFabledRoleOptions } from "../notes-claims.js";
import { getHandover, isMistakenDeath, mayChangeEnding } from "./night-effects.js";
import { getResidentPlayers } from "./notes-core.js";
import { getHeldRoles, getRealRole, judgeSuccessor } from "./notes-storyteller-guide-marks.js";
import { getFormerRoles } from "./notes-storyteller-identity.js";

const diedAt = ({ player: { death } }) => (Number(death?.phaseNumber) || 0) * 2 + Number(death?.phaseType === "day");

/**
 * The demon last to die, if his own death may have made somebody else the demon and the grimoire does not say whom:
 * 方古 dies in the night and there is no other 方古 yet. Once it does say so, that one is alive, or was the last to die.
 */
function findHandover(demons, living, game) {
  const last = Math.max(...demons.map(diedAt));
  return demons.filter((demon) => diedAt(demon) === last).map(({ player, role }) => {
    const handover = getHandover(role);
    const isOpen = handover?.status === player.status &&
      !(handover.isOnce && demons.filter((other) => other.role.id === role.id).length > 1) &&
      (!handover.type || living.some((other) => judgeSuccessor(other.player, handover.type, game)));
    return isOpen ? role.name : "";
  }).find(Boolean) || "";
}

/**
 * Whether the grimoire looks like the end of the game: { winner, key, title, note, successorOf, isSure }, or null. Only ever a hint:
 * somebody may take the demon's place, and some abilities change who wins.
 *
 * - No demon is alive: 善良. Not when there never was one (无神论者).
 * - A demon is alive with at most one other resident: 邪恶. Travellers do not count.
 *
 * `key` tells one such state from the next, for 忽略. `isSure` is false when with a role in play somebody may be alive or
 * dead other than the grimoire shows (僵怖, 画皮), or the other side may have won (异端分子, 主谋); `note` names the role.
 * It counts whether its player is dead, drunk or poisoned: whether the ability still works is the storyteller's to say.
 * Nor is it sure while the demon may have handed himself on (`successorOf`: 方古).
 */
export function getLikelyEnding(game) {
  if (game?.mode !== "storyteller") return null;
  const residents = getResidentPlayers(game).map((player) => ({ player, role: getRealRole(player, game) }));
  if (!residents.length || residents.some(({ player }) => !String(player.trueRole || "").trim())) return null;

  const isDemon = ({ role }) => role?.type === "demon";
  // 不明 (from the player's side of the notes) is not dead.
  const living = residents.filter(({ player }) => !isDeadStatus(player.status));
  const demons = residents.filter(isDemon);
  // Travellers, fabled roles and gained abilities as well.
  const inPlay = [...game.players.flatMap((player) => getHeldRoles(player, game)), ...getRoomFabledRoleOptions(game)];
  const nameAll = (test) => [...new Set(inPlay.filter(test).map(({ name }) => name))].join("、");
  const mistaken = nameAll(isMistakenDeath);
  const changing = nameAll(mayChangeEnding);
  const describe = (winner, who, title, successorOf = "") => ({
    winner,
    key: JSON.stringify([game.id, winner, who.map(({ player }) => player.id)]),
    title,
    note: [
      mistaken && `${mistaken}在场：魔典上的存活和死亡不一定是真的。`,
      changing && `${changing}在场：能力可能改变胜负。`,
    ].filter(Boolean).join(""),
    successorOf,
    isSure: !mistaken && !changing && !successorOf,
  });

  if (living.some(isDemon)) {
    return living.length > 2 ? null : describe("evil", living, `恶魔存活，只剩 ${living.length} 名玩家存活：邪恶阵营可能获胜`);
  }
  // Somebody alive whose character is not a known one may be the demon.
  if (living.some(({ role }) => !role)) return null;
  const hadDemon = demons.length || getFormerRoles(game).some((role) => role.type === "demon");
  return hadDemon ? describe("good", demons, "没有恶魔存活：善良阵营可能获胜", findHandover(demons, living, game)) : null;
}
