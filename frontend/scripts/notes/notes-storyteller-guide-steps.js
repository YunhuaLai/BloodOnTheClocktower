import { normalizeMarks } from "./night-marks.js";
import { getTravellerPlayers } from "./notes-core.js";

// What the night guide keeps in game.storyteller.nights (described in notes-storyteller-guide.js), for the code that
// has to know whose steps they are.

/** The key of a step: whose it is and for which role; a fabled role has no player. */
export const getStepKey = ({ player, role }) => JSON.stringify([player?.id, role.id]);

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

/**
 * Forgets the steps that belong to the characters dealt before: all but the travellers'. A traveller stays as they were,
 * poisoned or dead, so what was marked on them (night-marks.js) stays too, or the poison would never wear off.
 */
export function clearDealtSteps(game) {
  const isTravellerKey = createTravellerKeyTest(game);
  const nights = Object.entries(game.storyteller?.nights || {}).flatMap(([number, night]) => {
    const steps = Object.entries(night?.steps || {}).filter(([key]) => isTravellerKey(key));
    // The night has new steps to walk through: it starts again from the first one that waits, and has not ended.
    return steps.length ? [[number, { steps: Object.fromEntries(steps) }]] : [];
  });
  if (nights.length) game.storyteller.nights = Object.fromEntries(nights);
  else delete game.storyteller?.nights;

  const { marks = [] } = normalizeMarks(game.storyteller?.marks);
  const left = normalizeMarks(marks.filter((mark) => getTravellerPlayers(game).some((player) => player.id === mark.playerId)));
  if (left.marks) game.storyteller.marks = left.marks;
  else delete game.storyteller?.marks;
}
