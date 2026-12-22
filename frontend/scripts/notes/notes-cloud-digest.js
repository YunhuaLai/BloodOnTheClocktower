// 云同步比较对局用的内容摘要，按内容缓存：几十局里通常只有正在玩的那局变过，其余的不必每次同步都重新规整、重算。
//
// 对局在内存里是就地修改的，所以缓存不靠谁来通知失效，每次取用都拿现在的内容和当时算摘要的那份比：
// - 普通核对（outline）：阶段快照和换座记录以外的全部内容，加上快照是不是同一批对象。很快。
// - 完整核对（full）：再逐份比较快照的内容。就地改过快照、又没经过保存流程的，只有这样才看得出来。
// refreshGameDigest 总是完整核对，每次同步都会先对全部对局跑一遍；拿结果去覆盖、上传时也要用 full。
// 对不上就重算，不会把改过的当成没改。

import { normalizeGame } from "../notes-state.js";
import { state } from "../state.js";
import { createContentHash, gameContentChunks } from "./notes-cloud-merge.js";
import { outline, sameOutline } from "./notes-storage.js";

// 对局对象 → { roles, snapshots, seats, outline, texts, digest }。texts：每份快照 → 算摘要时它的 JSON。
const cache = new WeakMap();

function lookup(game) {
  const known = cache.get(game);
  // normalizeGame 会按资料库筛掉不认识的角色，资料库重新加载过就不能再用。
  return known && known.roles === state.roles &&
    known.snapshots === game.phaseSnapshots && known.seats === game.seatHistory &&
    sameOutline(known.outline, outline(game)) ? known : null;
}

const samePart = (known, part) => known.texts.get(part) === JSON.stringify(part);

// 每一步只处理一份快照，步与步之间可以让出主线程。快照的文本和它进入摘要的内容在同一步里读，所以摘要总是和 texts
// 对应：中途被改过的话，之后核对时文本对不上，会重算。
function* digestSteps(game) {
  const known = lookup(game);
  if (known) {
    let same = true;
    for (const part of known.outline.parts) {
      same = samePart(known, part);
      if (!same) break;
      yield;
    }
    if (same) return known.digest;
  }

  const entry = {
    roles: state.roles, snapshots: game.phaseSnapshots, seats: game.seatHistory,
    outline: outline(game), texts: new Map(), digest: "",
  };
  const hash = createContentHash();
  // 和存储里读回来的一样，见 notes-cloud.js 的 storedVersion。
  for (const { text, part } of gameContentChunks(normalizeGame(game, 0, { share: true }))) {
    if (part !== undefined) entry.texts.set(part, JSON.stringify(part));
    hash.update(text);
    yield;
  }
  entry.digest = hash.digest();
  cache.set(game, entry);
  return entry.digest;
}

/** 这局现在的摘要；没有这局时为 null。缓存里没有就当场算完。 */
export function localGameDigest(game, { full = false } = {}) {
  if (!game) return null;
  const known = lookup(game);
  if (known && (!full || known.outline.parts.every((part) => samePart(known, part)))) return known.digest;
  const steps = digestSteps(game);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** 缓存里的摘要是不是还对得上（普通核对）。 */
export function hasGameDigest(game) {
  return !game || lookup(game) !== null;
}

/** 完整核对这一局，变过就重算。pause 在每一小步之后调用，由它决定要不要让出主线程。 */
export async function refreshGameDigest(game, pause) {
  for (const _ of digestSteps(game)) await pause();
}

/** 已经规整过、不会再变的对局（云端下载的正文）的摘要，分步算。 */
export async function contentDigest(game, pause) {
  const hash = createContentHash();
  for (const { text } of gameContentChunks(game)) {
    hash.update(text);
    await pause();
  }
  return hash.digest();
}
