// 「是X」标记：玩家以为自己是别的角色（酒鬼、疯子、提线木偶、绮月 ...）时，魔典里的「真实身份」写的是他以为的角色，
// 真正的角色写在提醒标记里。怎么认标记、阵营算谁的、X 的技能记录放在哪里，只在这里写一次：应给计算、夜间步骤、
// 阵营和结算都用它。
//
// The player's own record (roleInfo) stays that of the role they believe they are; what is recorded for the real
// character goes into overlayRoleInfo, which exists only once something has been written there.

function text(value) {
  return String(value ?? "").trim();
}

/** The storyteller's markers of a seat, as typed or toggled ("是绮月、中毒"). */
export function splitMarkers(value) {
  return text(value)
    .split(/[，,、；;\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function roleKey(role) {
  return text(role?.englishName || role?.en).toLowerCase().replace(/[\s_-]/g, "");
}

export function roleAlignment(role) {
  if (["townsfolk", "outsider"].includes(role?.type)) return "good";
  if (["minion", "demon"].includes(role?.type)) return "evil";
  return "";
}

/** A character whose player believes they are another one (酒鬼, 疯子, 提线木偶, 绮月 …). */
export function isOverlayRole(role) {
  return Boolean(role?.setupMeta?.identityOverlay?.enabled) || ["drunk", "lunatic", "marionette"].includes(roleKey(role));
}

/** The character a "是X" marker says the player really is, or null (none, or 真实身份 itself says X). */
export function findOverlayRole(player, resolveRole) {
  const role = splitMarkers(player?.storytellerNotes)
    .filter((marker) => marker.startsWith("是") && marker.length > 1)
    .map((marker) => resolveRole(marker.slice(1)))
    .find(isOverlayRole);
  return role && role !== resolveRole(player.trueRole) ? role : null;
}

/** Whether an edit of the markers puts on or takes off a "是X" one. */
export function changesOverlayMarker(before, after) {
  const real = (value) => splitMarkers(value).filter((marker) => marker.startsWith("是")).join();
  return real(before) !== real(after);
}

/** Whether a covered player only acts out the ability they believe in (酒鬼), or does have it (毒蛇♦: 「且拥有该角色能力」). */
export function isPretendAbility(overlayRole) {
  return Boolean(overlayRole) && !overlayRole.setupMeta?.identityOverlay?.keepsAbility;
}

/** The alignment that follows from the characters alone: the real one before the believed one. "" when unknown. */
export function getRoleBasedAlignment(player, resolveRole) {
  return roleAlignment(findOverlayRole(player, resolveRole) || resolveRole(player?.trueRole));
}

/**
 * The player's true alignment. One set by hand counts first (trueAlignmentManual). Next to a 是X marker, an
 * alignment that is just that of the believed role was filled in with the role, not chosen: games from before the
 * marker moved it still hold it (绮月 stored as 好).
 */
export function getTrueAlignment(player, resolveRole) {
  const stored = ["good", "evil"].includes(player?.trueAlignment) ? player.trueAlignment : "";
  const overlayRole = findOverlayRole(player, resolveRole);
  if (!overlayRole) {
    return stored || roleAlignment(resolveRole(player?.trueRole));
  }
  const isFilledIn = !player.trueAlignmentManual && stored === roleAlignment(resolveRole(player.trueRole));
  return (isFilledIn ? "" : stored) || roleAlignment(overlayRole);
}

/** 真实阵营 as the storyteller's fields show it: as stored, but next to a 是X marker never the filled-in one. */
export function getShownAlignment(player, resolveRole) {
  return findOverlayRole(player, resolveRole) ? getTrueAlignment(player, resolveRole) : player.trueAlignment;
}

/** The player as their real character, for the code that reads and writes one role's ability record (isOverlay: notes-role-info-owner.js). */
export function asOverlayRole(player, overlayRole) {
  return { ...player, claim: overlayRole.id, trueRole: overlayRole.id, roleInfo: player.overlayRoleInfo, isOverlay: true };
}
