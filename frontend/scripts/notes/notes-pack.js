// 对局正文的紧凑写法，只用在本机存储里；内存、备份文件、分享和云同步仍是完整的对局 JSON。
//
// 每推进一个阶段都会留一份快照，里面的技能记录和日记录绝大部分和上一个阶段一模一样。这里把重复出现的
// 子树只写一次，放进 pool，其余位置写成 {"$":下标}。pool 里的条目只引用排在它前面的条目。
// 无损：unpackJson(packJson(x)) 与 JSON.parse(JSON.stringify(x)) 相同，键的顺序也不变。

import { checkSnapshot } from "./notes-snapshot-texts.js";

const REF = "$";
// 比这更短的子树写成引用省不了多少。
const MIN_SHARED_LENGTH = 24;

/** 连续打包同一局时传给 packJson 的 memory：没变的快照（见 notes-snapshot-texts.js）沿用上次认出的子树。 */
export function createPackMemory() {
  return { nodes: [], known: new Map(), snapshots: new WeakMap() };
}

/**
 * 值 → 紧凑 JSON 文本。verify：写完再还原一遍核对，不一致就原样存（迁移旧数据时用）。
 * memory 只影响快慢，写出来的文本一个字都不差。
 */
export function packJson(value, { verify = false, memory } = {}) {
  const packed = packShared(value, memory);
  if (packed === null) return plainJson(value);
  if (verify && JSON.stringify(unpackJson(packed)) !== JSON.stringify(value)) return plainJson(value);
  return packed;
}

/** 同 packJson 的 verify 写法，只是打包和核对之间会等一次 pause()。value 在这期间不能再改。 */
export async function packJsonPaced(value, pause) {
  const packed = packShared(value);
  if (packed === null) return plainJson(value);
  await pause();
  const restored = JSON.stringify(unpackJson(packed));
  await pause();
  return restored === JSON.stringify(value) ? packed : plainJson(value);
}

const plainJson = (value) => `{"value":${JSON.stringify(value)}}`;

export function unpackJson(text) {
  const { pool, value } = JSON.parse(text);
  if (!pool) return value;
  // 每处引用都展开成独立的对象：对局是就地修改的，不能几处共用一个。
  const expand = (node) => {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(expand);
    if (Object.hasOwn(node, REF)) return expand(pool[node[REF]]);
    return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, expand(child)]));
  };
  return expand(value);
}

// 数据里本来就有名为 "$" 的键时返回 null，由调用方原样存。
function packShared(value, memory = createPackMemory()) {
  const { nodes, known, snapshots } = memory;
  // nodes：每种不同的子树一项 { isArray, parts, length, uses, ref }；known：子树内容（子节点用编号代替）→ nodes 下标；
  // snapshots：快照对象 → { text, id }，原文还是 text 时它就是 nodes[id]。
  const names = new Map(); // 键名 → 它的 JSON 写法；对局里翻来覆去就几十个键
  let clash = false;

  function nameOf(key) {
    let name = names.get(key);
    if (name === undefined) {
      if (key === REF) clash = true;
      name = `${JSON.stringify(key)}:`;
      names.set(key, name);
    }
    return name;
  }

  // 返回基本值的 JSON 文本，或对象 / 数组的编号；JSON 里不存在的值（undefined、函数）返回 null。
  function visit(node) {
    if (node === null || typeof node !== "object") return JSON.stringify(node) ?? null;
    const snapshot = checkSnapshot(node);
    if (snapshot && snapshots.get(node)?.text === snapshot.text) return snapshots.get(node).id;
    const isArray = Array.isArray(node);
    const keys = isArray ? node : Object.keys(node);
    const parts = [];
    let signature = isArray ? "[" : "{";
    let length = 2;
    for (const item of keys) {
      const name = isArray ? "" : nameOf(item);
      const child = visit(isArray ? item : node[item]) ?? (isArray ? "null" : null);
      if (child === null) continue;
      parts.push(name, child);
      if (typeof child === "number") {
        signature += `${name}#${child},`;
        length += name.length + nodes[child].length + 1;
      } else {
        signature += `${name}${child},`;
        length += name.length + child.length + 1;
      }
    }
    let id = known.get(signature);
    if (id === undefined) {
      id = nodes.length;
      known.set(signature, id);
      nodes.push({ isArray, parts, length, uses: 0, ref: -1 });
    }
    if (snapshot) snapshots.set(node, { text: snapshot.text, id });
    return id;
  }

  const root = visit(value);
  if (clash || typeof root !== "number") {
    Object.assign(memory, createPackMemory());
    return null;
  }
  // 只数不同父节点里的出现次数：整个父节点重复时，子节点跟着父节点一起共用。memory 里以前留下、这次没用到的不算。
  const used = new Set([root]);
  for (const id of used) Object.assign(nodes[id], { uses: 0, ref: -1 }).parts.forEach((part) => typeof part === "number" && used.add(part));
  for (const id of used) {
    for (const part of nodes[id].parts) if (typeof part === "number") nodes[part].uses += 1;
  }

  const pool = [];
  function write(id) {
    const node = nodes[id];
    if (node.ref >= 0) return `{"${REF}":${node.ref}}`;
    let text = "";
    for (let index = 0; index < node.parts.length; index += 2) {
      const child = node.parts[index + 1];
      text += (index ? "," : "") + node.parts[index] + (typeof child === "number" ? write(child) : child);
    }
    text = node.isArray ? `[${text}]` : `{${text}}`;
    if (node.uses < 2 || node.length < MIN_SHARED_LENGTH) return text;
    node.ref = pool.length;
    pool.push(text);
    return `{"${REF}":${node.ref}}`;
  }

  const text = write(root);
  // 每改一次都会多出几个不再用的，攒多了就从头来。
  if (nodes.length > used.size * 2) Object.assign(memory, createPackMemory());
  return pool.length ? `{"pool":[${pool.join(",")}],"value":${text}}` : `{"value":${text}}`;
}
