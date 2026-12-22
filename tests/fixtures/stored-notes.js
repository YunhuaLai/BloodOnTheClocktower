// 测试里读本机存储的对局：索引（外层格式 4）加每局单独的正文，拼回完整的记录。旧的单键格式原样返回。
// 故意不用 notes-storage.js 的读取代码，这样写错了格式测试能发现。
function expand(text) {
  const { pool, value } = typeof text === "string" ? JSON.parse(text) : text;
  const visit = (node) => {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(visit);
    if (pool && Object.hasOwn(node, "$")) return visit(pool[node.$]);
    return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, visit(child)]));
  };
  return visit(value);
}

function readStoredNotes(storage, key = "botc-game-notes-v3:guest") {
  const get = (name) => (storage instanceof Map ? storage.get(name) : storage.getItem(name)) ?? null;
  const record = JSON.parse(get(key));
  if (record?.schemaVersion !== 4) return record;
  const games = record.games.map(({ rev, body }) => {
    const text = body ?? get(`${key}:game:${rev}`);
    if (text === null) throw new Error(`the body of ${rev} is not in localStorage`);
    return expand(text);
  });
  const { conflicts, ...rest } = record;
  return { ...rest, games, sync: { ...rest.sync, ...(conflicts ? { conflicts: expand(conflicts) } : {}) } };
}

module.exports = { readStoredNotes };
