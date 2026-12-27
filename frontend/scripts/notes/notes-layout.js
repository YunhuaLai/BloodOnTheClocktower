import { state } from "../state.js";

// A wide window has room for the list, the ring and 时间线 or 推理 next to each other, and for the words of the bar's buttons.
const SPLIT_LAYOUT_QUERY = "(min-width: 1200px)";
export const splitLayoutMedia = typeof window !== "undefined" ? window.matchMedia?.(SPLIT_LAYOUT_QUERY) || null : null;

export const isWideWindow = () => Boolean(splitLayoutMedia?.matches);

/** Whether the game is shown in columns. */
export function isSplitLayout(game) {
  return Boolean(game && isWideWindow());
}

/**
 * Whether a seat is edited as the storyteller's: its true character and what that one can do, not what the player claims.
 * In columns the storyteller's seat is always in sight, also while the column next to it shows 时间线.
 */
export function isStorytellerEditing(game) {
  return game?.mode === "storyteller" && (state.notes.ui.activeTab === "storyteller" || isSplitLayout(game));
}
