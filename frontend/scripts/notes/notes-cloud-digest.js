// 云同步比较对局用的内容摘要，按内容缓存：几十局里通常只有正在玩的那局变过，其余的不必每次同步都重新规整、重算。
//
// 对局在内存里是就地修改的，所以缓存不靠谁来通知失效，每次取用都拿现在的内容和当时算摘要的那份比：
// - 普通核对（outline）：阶段快照和换座记录以外的全部内容，加上快照是不是同一批对象。很快。
// - 完整核对（full）：再逐份比较快照的内容（比 128 位指纹）。就地改过快照、又没经过保存流程的，只有这样才看得出来。
// refreshGameDigest 总是完整核对，每次同步都会先对全部对局跑一遍；拿结果去覆盖、上传时也要用 full。
// 对不上就重算，不会把改过的当成没改。

import { normalizeGame } from "../notes-state.js";
import { state } from "../state.js";
import { createContentHash, gameContentChunks, gameContentPieces, partContent } from "./notes-cloud-merge.js";
import { checkSnapshot, readOnce } from "./notes-snapshot-texts.js";
import { outline, sameOutline } from "./notes-storage.js";

// 对局对象 → { roles, snapshots, seats, outline, prints, steps, digest }。prints：每份快照 → 算摘要时它的指纹。不留 JSON
// 原文：几十局的快照加起来有十几 MB，会一直占着内存。steps：每份快照算完时 { before, print, state }，即它前面那段文字和
// 它自己的指纹、摘要算到哪里。摘要是从头到尾一路算下去的，前面都没变就能从那里接着算：改玩家的备注（排在快照后面）
// 不用再把全部快照算一遍。
const cache = new WeakMap();

const rotate = (value, bits) => (value << bits) | (value >>> (32 - bits));

function scramble(value) {
  let mixed = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
  return mixed ^ (mixed >>> 16);
}

/**
 * 文本的 128 位指纹（MurmurHash3 x86-128，每次取 8 个 UTF-16 码元，末尾不足的补 0）。只在内存里比较「还是不是同一份」，
 * 不存下来，所以不必和摘要用同一种算法：那种逐字节算，慢三倍，而正在玩的那局要当场核对完。
 */
export function textFingerprint(text) {
  const { length } = text;
  const word = (index) => text.charCodeAt(index) | (text.charCodeAt(index + 1) << 16);
  let [a, b, c, d] = [0, 0, 0, 0];
  for (let index = 0; index < length; index += 8) {
    a ^= Math.imul(rotate(Math.imul(word(index), 0x239b961b), 15), 0xab0e9789);
    a = (Math.imul(rotate(a, 19) + b, 5) + 0x561ccd1b) | 0;
    b ^= Math.imul(rotate(Math.imul(word(index + 2), 0xab0e9789), 16), 0x38b34ae5);
    b = (Math.imul(rotate(b, 17) + c, 5) + 0x0bcaa747) | 0;
    c ^= Math.imul(rotate(Math.imul(word(index + 4), 0x38b34ae5), 17), 0xa1e38b93);
    c = (Math.imul(rotate(c, 15) + d, 5) + 0x96cd1c35) | 0;
    d ^= Math.imul(rotate(Math.imul(word(index + 6), 0xa1e38b93), 18), 0x239b961b);
    d = (Math.imul(rotate(d, 13) + a, 5) + 0x32ac3b17) | 0;
  }
  const blend = () => {
    a = (a + b + c + d) | 0;
    [b, c, d] = [(b + a) | 0, (c + a) | 0, (d + a) | 0];
  };
  [a, b, c, d] = [a ^ length, b ^ length, c ^ length, d ^ length];
  blend();
  [a, b, c, d] = [a, b, c, d].map(scramble);
  blend();
  return `${a},${b},${c},${d}`;
}

/**
 * 和从本机存储、从云端另一台设备读回来的一样的那份对局。内存里的可能内容相同而写法不同：少了只有 normalizeGame 才补上的键，
 * 或者多了它会去掉的空值。直接拿来比，没人动过的局重新打开页面后就会显得改过：白白上传一次，或者和另一台设备的改动冲突。
 * 所以摘要和上传都用这一份。它和原来的对局共用快照等部分，下一次 await 之前要用完。
 */
export function storedVersion(game) {
  return readOnce("stored", game, () => normalizeGame(game, 0, { share: true }));
}

function lookup(game) {
  const known = cache.get(game);
  // normalizeGame 会按资料库筛掉不认识的角色，资料库重新加载过就不能再用。
  return known && known.roles === state.roles &&
    known.snapshots === game.phaseSnapshots && known.seats === game.seatHistory &&
    sameOutline(known.outline, outline(game)) ? known : null;
}

// 快照不会是 undefined；真有的话 String 让这里不报错，那一局每次都重算。
function partPrint(part) {
  const kept = checkSnapshot(part);
  if (kept) return (kept.print ??= textFingerprint(kept.text));
  return textFingerprint(String(JSON.stringify(part)));
}
const samePart = (known, part) => known.prints.get(part) === partPrint(part);

// 每一步只处理一份快照，步与步之间可以让出主线程。快照的指纹和它进入摘要的内容在同一步里读，所以摘要总是和 prints
// 对应：中途被改过的话，之后核对时指纹对不上，会重算。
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
    outline: outline(game), prints: new Map(), steps: [], digest: "",
  };
  let earlier = cache.get(game)?.steps || [];
  let hash = createContentHash();
  for (const { before, part } of gameContentPieces(storedVersion(game))) {
    if (part === undefined) {
      hash.update(before);
      yield;
      break;
    }
    const step = { before: textFingerprint(before), print: partPrint(part), state: null };
    const known = earlier[entry.steps.length];
    if (known?.before === step.before && known.print === step.print) {
      step.state = known.state;
      hash = createContentHash(known.state);
    } else {
      earlier = [];
      hash.update(before + partContent(part));
      step.state = hash.state();
    }
    entry.prints.set(part, step.print);
    entry.steps.push(step);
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
  for (const text of gameContentChunks(game)) {
    hash.update(text);
    await pause();
  }
  return hash.digest();
}
