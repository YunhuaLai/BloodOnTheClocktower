import { getTravellerPlayers } from "./notes-core.js";

// What the night guide keeps in game.storyteller.nights (described in notes-storyteller-guide.js), for the code that
// has to know whose steps they are.

/** The key of a step: whose it is and for which role; a fabled role has no player. */
export const getStepKey = ({ player, role }) => JSON.stringify([player?.id, role.id]);

export const MINION_INFO = "minion-info";
export const DEMON_INFO = "demon-info";
const INFO_KEYS = [MINION_INFO, DEMON_INFO].map((id) => getStepKey({ role: { id } }));

// Dealing the characters again leaves only the travellers as they were. A fabled role has not changed either, but its step
// is about the others (唤醒恶魔做选择), so it has to be done again with them.
function createTravellerKeyTest(game) {
  const starts = getTravellerPlayers(game).map((player) => `${JSON.stringify([player.id]).slice(0, -1)},`);
  return (key) => starts.some((start) => String(key).startsWith(start));
}

/** Whether a step that dealing again would forget has been confirmed, skipped or written in, on any night. */
export function hasDealtSteps(game) {
  const isTravellerKey = createTravellerKeyTest(game);
  return Object.values(game.storyteller?.nights || {}).some((night) =>
    Object.entries(night?.steps || {}).some(([key, step]) =>
      !isTravellerKey(key) && [step?.status, step?.message, step?.target].some((value) => String(value ?? "").trim())));
}

/** What the two steps keep (notes-storyteller-evil-info.js), as it should be; everything else in `nights` is left alone. */
export function normalizeNights(nights) {
  const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  if (!isRecord(nights)) return {};
  return {
    nights: Object.fromEntries(Object.entries(nights).map(([number, night]) => {
      if (!isRecord(night)) return [number, night];
      const { evilInfo, ...rest } = night;
      const steps = isRecord(rest.steps) && INFO_KEYS.some((key) => isRecord(rest.steps[key])) ? { ...rest.steps } : null;
      for (const key of steps ? INFO_KEYS.filter((item) => isRecord(steps[item])) : []) {
        const { told, alone, ...step } = steps[key];
        steps[key] = { ...step, ...(typeof told === "string" ? { told } : {}), ...(alone === true ? { alone } : {}) };
      }
      const impaired = isRecord(evilInfo?.impaired)
        ? Object.entries(evilInfo.impaired).filter(([, condition]) => ["poisoned", "drunk"].includes(condition)) : null;
      return [number, { ...rest, ...(steps ? { steps } : {}), ...(impaired ? { evilInfo: { impaired: Object.fromEntries(impaired) } } : {}) }];
    })),
  };
}

/** 真实身份 have been emptied: 爪牙信息 and 恶魔信息 were about them, and wait to be done with the next ones. */
export function clearInfoSteps(game) {
  const { nights = {} } = game.storyteller || {};
  for (const [number, night] of Object.entries(nights)) {
    const steps = Object.fromEntries(Object.entries(night?.steps || {}).filter(([key]) => !INFO_KEYS.includes(key)));
    if (!night?.evilInfo && Object.keys(steps).length === Object.keys(night?.steps || {}).length) continue;
    if (Object.keys(steps).length) nights[number] = { steps };
    else delete nights[number];
  }
  if (game.storyteller?.nights && !Object.keys(nights).length) delete game.storyteller.nights;
}

/** Forgets the steps that belong to the characters dealt before: all but the travellers'. */
export function clearDealtSteps(game) {
  const isTravellerKey = createTravellerKeyTest(game);
  const nights = Object.entries(game.storyteller?.nights || {}).flatMap(([number, night]) => {
    const steps = Object.entries(night?.steps || {}).filter(([key]) => isTravellerKey(key));
    // The night has new steps to walk through: it starts again from the first one that waits, and has not ended.
    return steps.length ? [[number, { steps: Object.fromEntries(steps) }]] : [];
  });
  if (nights.length) game.storyteller.nights = Object.fromEntries(nights);
  else delete game.storyteller?.nights;
}
