import { isRoleNamed } from "../deduction/role-names.js";
import { findGameRole, isSameGameRole } from "../notes-claims.js";
import { createEmptyRoleInfo } from "../notes-state.js";
import { state } from "../state.js";

// 技能记录（player.roleInfo）是谁的，什么时候清空。
//
// 记录里存着角色编号，对局里写着名字。两边对不上有两种原因，光看存着的东西分不出来：用户把身份改成了别的角色；或者名字没动，
// 是资料变了（改名、换编号、本局多了一个同名的角色），再不然是这台设备还在用旧资料。所以不在读的时候猜：
//
//   只有用户改名字的那一刻才会清空（settleRoleInfo），改名字的地方都要调用它；
//   其余时候，读出来的照样是他的记录，编号换成现在认出来的那个；名字认不出来时原样留着。
//
// 说书人的对局里，自称和真实身份共用这一份，它跟着真实身份走。按自称去看时，编号对不上就是别人的。

const getStoredRole = (roleInfo) => state.roles.find((role) => role.id === roleInfo?.roleId) || null;

/** 存着的编号就是 role，或者是另一个也叫这个名字的角色。 */
function isRecordOf(roleInfo, role, name) {
  const stored = getStoredRole(roleInfo);
  return !roleInfo?.roleId || roleInfo.roleId === role.id || isRoleNamed(stored, name) || isRoleNamed(stored, role.name);
}

/**
 * subject（`claim` 是要看的那个身份，见 getRoleInfoSubject 和 asOverlayRole）存着的记录，是不是 role 的。
 * 「是X」标记的那一份（overlayRoleInfo）换了标记也留着，换回来还能接着用，所以认得出是另一个角色的就不算。
 */
export function ownsRoleInfo(subject, role, game) {
  if (isRecordOf(subject.roleInfo, role, subject.claim)) return true;
  if (subject.isOverlay) return !getStoredRole(subject.roleInfo);
  return game?.mode !== "storyteller" || (Boolean(subject.trueRole) && subject.claim === subject.trueRole);
}

/**
 * 用户刚把 player 的 field（claim 或 trueRole）从 before 改成现在的值：换成了另一个角色，原来的记录就不是他的了，从空的开始。
 * 清空了、打到一半、还不是哪个角色的名字时先留着，下一次改动再看。
 */
export function settleRoleInfo(player, field, before, game) {
  const name = player[field];
  if (name === before || (game?.mode === "storyteller" ? field === "claim" && player.trueRole : field !== "claim")) return;
  // 旅行者不在板子里，座位上写着他才算本局的，而这时座位上多半还是改之前的名字：加一个写着新名字的旅行者座位再认。
  // 普通座位上只有字母的名字不算：多半是打字途中的拼音，而有的旅行者英文名就是一个 f（r3920）。
  const isLetters = !player.isTraveller && /^[\x20-\x7e]*$/.test(name);
  const after = game && !isLetters ? { ...game, players: [...(game.players || []), { isTraveller: true, trueRole: name }] } : game;
  const role = findGameRole(name, after);
  // 新旧两个名字是不是同一个角色，照原来的对局看：前面那几个字母当时没算数，不能因为它也是这个旅行者的英文名就不清空。
  if (role && !isRecordOf(player.roleInfo, role, name) && !isSameGameRole(before, name, game)) {
    player.roleInfo = createEmptyRoleInfo(role.id);
  }
}
