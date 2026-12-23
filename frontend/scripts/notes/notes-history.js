import { keepSnapshot, keptSnapshot, releaseSnapshots } from "./notes-snapshot-texts.js";

// A step is the JSON of the whole game (without updatedAt and favorite), kept in pieces: one text for each field, and
// one for each phase snapshot and seat record, which hold most of a long game. Pieces that did not change are the same
// string in every step. stepText joins them into exactly what JSON.stringify gives for the game.
const LARGE_FIELDS = new Set(["phaseSnapshots", "seatHistory"]);
const SKIPPED_FIELDS = new Set(["updatedAt", "favorite"]);

const wrap = (names, texts) => (names
  ? `{${texts.map((text, index) => `${JSON.stringify(names[index])}:${text}`).join(",")}}`
  : `[${texts.join(",")}]`);
const wrappedLength = (names, texts) => texts.reduce(
  (sum, text, index) => sum + text.length + (names ? JSON.stringify(names[index]).length + 1 : 0),
  2 + Math.max(0, texts.length - 1),
);
const sameList = (a, b) => a === b || (a?.length === b?.length && Boolean(a) && a.every((item, index) => item === b[index]));

const stepText = ({ names, values }) => wrap(names, values.map((value) =>
  (typeof value === "string" ? value : wrap(value.names, value.texts))));

function sameStep(a, b) {
  return sameList(a.names, b.names) && a.values.every((value, index) => {
    const other = b.values[index];
    if (typeof value === "string" || typeof other === "string") return value === other;
    return sameList(value.names, other.names) && sameList(value.texts, other.texts);
  });
}

// Object identity separates imported and downloaded replacements from sync acknowledgements.
// Count strings conservatively as UTF-16. One live baseline plus the shared stack budget.
export function createHistory(limit = 16 * 1024 * 1024) {
  const rooms = new Map();
  let current, baseline, group, lastEdit;
  // Every change to the live game this history has seen: an edit it recorded, an undo, a redo. Code
  // that offered to undo one particular edit compares it to tell whether that edit is still the newest.
  let changes = 0;
  // The game as a step. Texts equal to those of the step before are taken from there. `typing`: the edit goes on with
  // the one that was just recorded, so the snapshots that are still the same objects are taken as unchanged. Reading
  // them all takes most of the time between two keys in a long game. Snapshots are never changed in place, only
  // replaced (notes-replay.js); every other edit reads them all the same.
  function takeStep(game, before, typing) {
    const names = [];
    const values = [];
    let length = 2;
    for (const name of Object.keys(game)) {
      if (SKIPPED_FIELDS.has(name)) continue;
      const known = before?.values[before.names.indexOf(name)];
      const value = LARGE_FIELDS.has(name) && game[name] && typeof game[name] === "object"
        ? takeParts(game[name], known, typing) : JSON.stringify(game[name]);
      if (value === undefined) continue;
      length += JSON.stringify(name).length + 1 + (values.length ? 1 : 0) +
        (typeof value === "string" ? value.length : wrappedLength(value.names, value.texts));
      names.push(name);
      values.push(value === known ? known : value);
    }
    return { names, values, length };
  }

  function takeParts(field, known, typing) {
    const names = Array.isArray(field) ? null : [];
    const texts = [];
    for (const name of names ? Object.keys(field) : field.keys()) {
      const part = field[name];
      const text = (typing ? keptSnapshot(part) : undefined) ?? keepSnapshot(part, known?.texts?.[texts.length]) ??
        (names ? undefined : "null");
      if (text === undefined) continue;
      names?.push(name);
      texts.push(text);
    }
    return { names, texts };
  }

  function open(game) {
    if (current !== game) {
      current = game;
      releaseSnapshots();
      baseline = game && takeStep(game, rooms.get(game)?.undo.at(-1));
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
    const continues = Boolean(key) && key === group && !(typeof key === "string" && now - lastEdit > 900);
    const next = takeStep(game, baseline, continues);
    if (sameStep(next, baseline)) return;
    changes += 1;
    rooms.set(game, room);
    if (!continues) room.undo.push(baseline);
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
    const restored = JSON.parse(stepText(value));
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
