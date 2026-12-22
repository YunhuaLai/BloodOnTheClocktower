// Object identity separates imported and downloaded replacements from sync acknowledgements.
// Count strings conservatively as UTF-16. One live baseline plus the shared stack budget.
export function createHistory(limit = 16 * 1024 * 1024) {
  const rooms = new Map();
  let current, baseline, group, lastEdit;
  // Every change to the live game this history has seen: an edit it recorded, an undo, a redo. Code
  // that offered to undo one particular edit compares it to tell whether that edit is still the newest.
  let changes = 0;
  // 隐私遮罩 is no edit of the game: were it a step, an 撤销 while the phone is in other hands would lift it.
  const snapshot = ({ updatedAt, favorite, storyteller, ...game }) =>
    JSON.stringify({ ...game, storyteller: storyteller && { ...storyteller, privacyShield: undefined } });

  function open(game) {
    if (current !== game) {
      current = game;
      baseline = game && snapshot(game);
      group = null;
    }
    const room = rooms.get(game);
    if (room) {
      rooms.delete(game);
      rooms.set(game, room);
    }
    return room;
  }

  function prune(games) {
    const live = new Set(games);
    for (const game of rooms.keys()) if (!live.has(game)) rooms.delete(game);
    if (!live.has(current)) open(null);
  }

  function trim() {
    let bytes = 0;
    for (const { undo, redo } of rooms.values()) {
      for (const value of [...undo, ...redo]) bytes += value.length * 2;
    }
    for (const [game, { undo, redo }] of rooms) {
      while (undo.length + redo.length > 50 || (bytes > limit && (undo.length || redo.length))) {
        bytes -= (undo.length ? undo : redo).shift().length * 2;
      }
      if (!undo.length && !redo.length) rooms.delete(game);
    }
  }

  function record(game, key, now = Date.now()) {
    const room = open(game) || { undo: [], redo: [] };
    const next = snapshot(game);
    if (next === baseline) return;
    changes += 1;
    rooms.set(game, room);
    if (!key || key !== group || (typeof key === "string" && now - lastEdit > 900)) {
      room.undo.push(baseline);
    }
    room.redo.length = 0;
    group = key;
    lastEdit = now;
    baseline = next;
    trim();
  }

  function move(game, direction) {
    const room = open(game);
    const value = room?.[direction].pop();
    if (!value) return false;
    changes += 1;
    room[direction === "undo" ? "redo" : "undo"].push(baseline);
    baseline = value;
    group = null;
    const restored = JSON.parse(value);
    if (game.storyteller) (restored.storyteller ||= {}).privacyShield = Boolean(game.storyteller.privacyShield);
    for (const key of Object.keys(game)) {
      if (key !== "updatedAt" && key !== "favorite" && !(key in restored)) delete game[key];
    }
    Object.assign(game, restored);
    trim();
    return true;
  }

  return { open, record, move, prune, changes: () => changes };
}

export const history = createHistory();

export function renderHistory() {
  return `<div class="notes-history" role="group" aria-label="本页对局历史">
    <button type="button" class="secondary-link" data-notes-action="undo">↶ 撤销</button>
    <button type="button" class="secondary-link" data-notes-action="redo">↷ 重做</button>
  </div>`;
}
