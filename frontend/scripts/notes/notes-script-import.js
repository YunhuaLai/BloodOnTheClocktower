// 导入剧本 JSON：读官方剧本工具（Script Tool）导出的剧本，把角色对应到本站角色。
// 只有纯函数，不碰 DOM 和全局状态：角色列表由调用方传入，方便测试。
//
// 剧本工具导出的是一个数组，元素可以是角色 id 字符串（"washerwoman"），也可以是对象
// （{ "id": "washerwoman" }，自制角色还会带 name / team / ability 等）；id 为 "_meta" 的那一项
// 是剧本信息（name、author …）。

export const SCRIPT_IMPORT_MAX_BYTES = 2 * 1024 * 1024;
const META_NAME_MAX_LENGTH = 60;

const baseRoleTypes = new Set(["townsfolk", "outsider", "minion", "demon"]);
// 和 notes-claims.js 的 isTravellerRole 一致：traveller2 这类对局里选不到的类型不算旅行者。
const travellerRoleTypes = new Set(["traveller", "traveler"]);

// 比较前统一大小写，并去掉下划线、连字符和空白："Fortune_Teller"、"fortune-teller"、"fortuneteller" 视为同一个。
export function normalizeScriptRoleKey(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

function cleanText(value) {
  return typeof value === "string" ? value.trim() : "";
}

// 解析剧本文本。成功：{ ok: true, meta, entries, skipped }，entries 是去重后的 { id, name }（name 只有对象写法
// 才可能有），skipped 是既不是 id 字符串、也不是带 id 的对象的条目数。
// 失败：{ ok: false, error }，error 是给用户看的简体中文。
export function parseScriptJson(text) {
  // trim() 也会去掉开头的 BOM（U+FEFF）。
  const source = String(text ?? "").trim();
  if (!source) {
    return { ok: false, error: "没有内容：请粘贴剧本 JSON，或选择 .json 文件。" };
  }
  if (source.length > SCRIPT_IMPORT_MAX_BYTES) {
    return { ok: false, error: "内容超过 2 MB，不像是剧本 JSON，没有导入。" };
  }

  let data;
  try {
    data = JSON.parse(source);
  } catch {
    return { ok: false, error: "不是合法的 JSON，请检查是否复制完整。" };
  }

  if (!Array.isArray(data)) {
    return {
      ok: false,
      error: "格式不对：剧本 JSON 应该是一个数组（以 [ 开头），例如剧本工具导出的文件。",
    };
  }

  let meta = null;
  let skipped = 0;
  const entries = [];
  const seen = new Set();
  for (const item of data) {
    let id = "";
    let name = "";
    if (typeof item === "string") {
      id = item.trim();
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      id = cleanText(item.id);
      name = cleanText(item.name);
      if (id === "_meta") {
        meta ||= {
          name: cleanText(item.name).slice(0, META_NAME_MAX_LENGTH),
          author: cleanText(item.author).slice(0, META_NAME_MAX_LENGTH),
        };
        continue;
      }
    }

    const key = normalizeScriptRoleKey(id);
    if (!key || id === "_meta") {
      skipped += 1;
      continue;
    }
    const identity = JSON.stringify([key, name]);
    if (seen.has(identity)) {
      continue;
    }
    seen.add(identity);
    entries.push({ id, name });
  }

  return { ok: true, meta, entries, skipped };
}

function roleNumber(role) {
  const match = /^r(\d+)$/.exec(String(role?.id || ""));
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

// 同一个英文标识可能对应多个本站角色（自制角色撞名）。优先有中文名的，再取编号最小的
// （官方角色收录得早，编号小），结果是确定的。
function preferRole(current, candidate) {
  if (!current) {
    return candidate;
  }
  const currentNamed = Boolean(cleanText(current.name));
  const candidateNamed = Boolean(cleanText(candidate.name));
  if (currentNamed !== candidateNamed) {
    return candidateNamed ? candidate : current;
  }
  return roleNumber(candidate) < roleNumber(current) ? candidate : current;
}

export function buildScriptRoleIndex(roles) {
  const index = new Map();
  for (const role of Array.isArray(roles) ? roles : []) {
    if (!role?.id) {
      continue;
    }
    const key = normalizeScriptRoleKey(role.englishName);
    if (!key) {
      continue;
    }
    index.set(key, preferRole(index.get(key), role));
  }
  return index;
}

export function getScriptRoleCategory(role) {
  const type = String(role?.type || "");
  if (baseRoleTypes.has(type)) {
    return "base";
  }
  if (type === "fabled") {
    return "fabled";
  }
  if (travellerRoleTypes.has(type)) {
    return "traveller";
  }
  return "other";
}

// 把解析出的条目对应到本站角色。返回各类角色（保持剧本里的顺序）和没对上的条目。
export function matchScriptRoles(entries, roles) {
  const index = buildScriptRoleIndex(roles);
  const byId = new Map((Array.isArray(roles) ? roles : []).filter(role => role?.id).map(role => [role.id, role]));
  const named = new Map();
  for (const role of byId.values()) {
    const key = JSON.stringify([normalizeScriptRoleKey(role.englishName), cleanText(role.name)]);
    named.set(key, preferRole(named.get(key), role));
  }
  const result = {
    baseRoles: [],
    fabledRoles: [],
    travellerRoles: [],
    otherRoles: [],
    unknown: [],
  };
  const seenRoleIds = new Set();

  for (const entry of Array.isArray(entries) ? entries : []) {
    const key = normalizeScriptRoleKey(entry?.id);
    const role = byId.get(entry?.id) ||
      (entry?.name && named.get(JSON.stringify([key, cleanText(entry.name)]))) || index.get(key);
    if (!role) {
      result.unknown.push({ id: String(entry?.id || ""), name: String(entry?.name || "") });
      continue;
    }
    if (seenRoleIds.has(role.id)) {
      continue;
    }
    seenRoleIds.add(role.id);
    const category = getScriptRoleCategory(role);
    const bucket = {
      base: result.baseRoles,
      fabled: result.fabledRoles,
      traveller: result.travellerRoles,
      other: result.otherRoles,
    }[category];
    bucket.push(role);
  }

  return result;
}

// 一步完成：解析 + 匹配 + 判定能不能导入。
// 成功：{ ok: true, meta, scriptName, customRoleIds, fabledRoleIds, travellerRoles, otherRoles, unknown }
// 失败：{ ok: false, error }。没有对上任何镇民/外来者/爪牙/恶魔时也算失败（自选角色对局至少要有基础角色）。
export function importScriptJson(text, roles) {
  const parsed = parseScriptJson(text);
  if (!parsed.ok) {
    return parsed;
  }
  if (!parsed.entries.length) {
    return {
      ok: false,
      error: parsed.skipped
        ? `这份剧本里没有可识别的角色 id（${parsed.skipped} 项格式不对）。`
        : "这份剧本里没有任何角色。",
    };
  }

  const matched = matchScriptRoles(parsed.entries, roles);
  const matchedCount =
    matched.baseRoles.length +
    matched.fabledRoles.length +
    matched.travellerRoles.length +
    matched.otherRoles.length;
  if (!matchedCount) {
    return {
      ok: false,
      error: `一个角色都没对上：剧本里的 ${parsed.entries.length} 个角色本站都暂未收录，已选角色没有改动。`,
      unknown: matched.unknown,
      skipped: parsed.skipped,
    };
  }
  if (!matched.baseRoles.length) {
    return {
      ok: false,
      error: "剧本里没有本站收录的镇民、外来者、爪牙或恶魔，无法导入，已选角色没有改动。",
      unknown: matched.unknown,
      skipped: parsed.skipped,
    };
  }

  return {
    ok: true,
    meta: parsed.meta,
    scriptName: parsed.meta?.name || "",
    customRoleIds: matched.baseRoles.map((role) => role.id),
    fabledRoleIds: matched.fabledRoles.map((role) => role.id),
    travellerRoles: matched.travellerRoles.map(({ id, name }) => ({ id, name })),
    otherRoles: matched.otherRoles.map(({ id, name }) => ({ id, name })),
    unknown: matched.unknown,
    skipped: parsed.skipped,
  };
}

// 没对上的条目怎么显示：自制角色带了名字就写 "名字（id）"，否则只写 id。
export function formatUnknownScriptRole(entry) {
  const id = String(entry?.id || "");
  const name = String(entry?.name || "");
  return name && normalizeScriptRoleKey(name) !== normalizeScriptRoleKey(id) ? `${name}（${id}）` : id;
}
