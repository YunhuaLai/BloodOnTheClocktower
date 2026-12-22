import { getResidentPlayers } from "./notes-core.js";

// What the night guide keeps in game.storyteller.nights (described in notes-storyteller-guide.js), for the code that
// has to know whose steps they are.

/** The key of a step: whose it is and for which role; a fabled role has no player. */
export const getStepKey = ({ player, role }) => JSON.stringify([player?.id, role.id]);

function createResidentKeyTest(game) {
  const starts = getResidentPlayers(game).map((player) => `${JSON.stringify([player.id]).slice(0, -1)},`);
  return (key) => starts.some((start) => String(key).startsWith(start));
}

/** Whether a step of a resident player has been confirmed, skipped or written in, on any night. */
export function hasResidentSteps(game) {
  const isResidentKey = createResidentKeyTest(game);
  return Object.values(game.storyteller?.nights || {}).some((night) =>
    Object.entries(night?.steps || {}).some(([key, step]) =>
      isResidentKey(key) && [step?.status, step?.message, step?.target].some((value) => String(value ?? "").trim())));
}

/** Forgets the steps of the resident players, whose characters have changed; travellers and fabled roles keep theirs. */
export function clearResidentSteps(game) {
  const isResidentKey = createResidentKeyTest(game);
  const nights = Object.entries(game.storyteller?.nights || {}).flatMap(([number, night]) => {
    const steps = Object.entries(night?.steps || {}).filter(([key]) => !isResidentKey(key));
    // The night has new steps to walk through: it starts again from the first one that waits, and has not ended.
    return steps.length ? [[number, { steps: Object.fromEntries(steps) }]] : [];
  });
  if (nights.length) game.storyteller.nights = Object.fromEntries(nights);
  else delete game.storyteller?.nights;
}
