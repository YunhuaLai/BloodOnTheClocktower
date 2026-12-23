// 正在玩的那局里，每份阶段快照和换座记录的 JSON 原文。它们占一局的九成，而打字、点按几乎从不改到它们：
// 撤销（notes-history.js）、存盘打包（notes-pack.js）和同步算摘要（notes-cloud-digest.js）都靠「原文和上次一样」
// 沿用上次的结果。只留打开着的这一局的，其他对局不留，免得占内存。

let kept = new WeakMap(); // 快照对象 → { text, print }。print 留给 notes-cloud-digest.js 记这段原文的指纹。

// readGamesOnce 进行中时：读什么 → 对象 → 读到的结果。
let readings = null;

/**
 * 一口气做完的一段（没有 await，也不改对局）里，存盘、算摘要会把同样的内容各读一遍；包在这里面只读一次。
 * 返回 work() 的结果。
 */
export function readGamesOnce(work) {
  if (readings) return work();
  readings = new Map();
  try {
    return work();
  } finally {
    readings = null;
  }
}

export function readOnce(what, object, read) {
  if (!readings) return read(object);
  if (!readings.has(what)) readings.set(what, new Map());
  const done = readings.get(what);
  if (!done.has(object)) done.set(object, read(object));
  return done.get(object);
}

/** 换一局时清空。 */
export function releaseSnapshots() {
  kept = new WeakMap();
}

/** 读出快照现在的原文并留着。和上次读到的、或和 like 相同时，返回原来那个字符串，不多占一份内存。 */
export function keepSnapshot(part, like) {
  const text = JSON.stringify(part);
  if (!part || typeof part !== "object") return text;
  if (kept.get(part)?.text !== text) kept.set(part, { text: like === text ? like : text, print: null });
  return kept.get(part).text;
}

/** 上次读到的原文，不再读一遍。没读过时为 undefined。 */
export function keptSnapshot(part) {
  return kept.get(part)?.text;
}

/** 重新读一遍并核对，返回 { text, print }；不是留着原文的快照时返回 null。 */
export function checkSnapshot(part) {
  if (!kept.has(part)) return null;
  readOnce("snapshot", part, keepSnapshot);
  return kept.get(part);
}

const stringifyObject = (object, read) => `{${Object.keys(object).flatMap((name) => {
  const text = read(object[name], name);
  return text === undefined ? [] : [`${JSON.stringify(name)}:${text}`];
}).join(",")}}`;

/** 和 JSON.stringify(game) 一字不差；留着原文的快照核对过就直接用，不再写一遍。 */
export function stringifyGame(game) {
  const part = (value) => checkSnapshot(value)?.text ?? JSON.stringify(value);
  return stringifyObject(game, (value, name) => {
    if (name === "phaseSnapshots" && value && typeof value === "object" && !Array.isArray(value)) return stringifyObject(value, part);
    if (name === "seatHistory" && Array.isArray(value)) return `[${value.map((item) => part(item) ?? "null").join(",")}]`;
    return JSON.stringify(value);
  });
}
