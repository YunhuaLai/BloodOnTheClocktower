import { isDeadStatus } from "../deduction/deaths.js";
import { isMistakenDeath } from "./night-effects.js";
import { getResidentPlayers } from "./notes-core.js";
import { getRealRole } from "./notes-storyteller-guide-marks.js";
import { getFormerRoles } from "./notes-storyteller-identity.js";

/**
 * Whether the grimoire looks like the end of the game: { winner, key, title, note, isSure }, or null. Only ever a hint:
 * somebody may take the demon's place, and some abilities change who wins (主谋, 圣徒).
 *
 * - No demon is alive: 善良. Not when there never was one (无神论者).
 * - A demon is alive with at most one other resident: 邪恶. Travellers do not count.
 *
 * `key` tells one such state from the next, for 忽略. `isSure` is false when somebody in play may be alive or dead other
 * than the grimoire shows (僵怖, 画皮).
 */
export function getLikelyEnding(game) {
  if (game?.mode !== "storyteller") return null;
  const residents = getResidentPlayers(game).map((player) => ({ player, role: getRealRole(player, game) }));
  if (!residents.length || residents.some(({ player }) => !String(player.trueRole || "").trim())) return null;

  const isDemon = ({ role }) => role?.type === "demon";
  // 不明 (from the player's side of the notes) is not dead.
  const living = residents.filter(({ player }) => !isDeadStatus(player.status));
  const demons = residents.filter(isDemon);
  const doubtful = [...new Set(residents.filter(({ role }) => isMistakenDeath(role)).map(({ role }) => role.name))];
  const describe = (winner, who, title) => ({
    winner,
    key: JSON.stringify([game.id, winner, who.map(({ player }) => player.id)]),
    title,
    note: doubtful.length ? `${doubtful.join("、")}在场：魔典上的存活和死亡不一定是真的。` : "",
    isSure: !doubtful.length,
  });

  if (living.some(isDemon)) {
    return living.length > 2 ? null : describe("evil", living, `恶魔存活，只剩 ${living.length} 名玩家存活：邪恶阵营可能获胜`);
  }
  // Somebody alive whose character is not a known one may be the demon.
  if (living.some(({ role }) => !role)) return null;
  const hadDemon = demons.length || getFormerRoles(game).some((role) => role.type === "demon");
  return hadDemon ? describe("good", demons, "没有恶魔存活：善良阵营可能获胜") : null;
}
