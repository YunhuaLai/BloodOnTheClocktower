// 按名字认角色。对局里存的是名字（自称、真实身份、记录里写的角色），不是编号，所以这里管两件事：
//   - 角色改过名字的，旧名字写在资料的 formerNames 里，仍要认得出来（旧对局、旧备份里存的是旧名字）；
//   - 同一份名单里现名优先，旧名字排在后面。
// 不同的板子有同名的角色，所以调用的人要先给本局能用的角色，找不到再给全库。
// 旧页面缓存的资料里没有 formerNames，按没有旧名字处理。

const NAME_FIELDS = ["name", "en", "id", "englishName"];

export function normalizeMatchText(value) {
  return String(value || "").trim().toLowerCase();
}

const formerNamesOf = (role) => (Array.isArray(role?.formerNames) ? role.formerNames : []);
const isNamed = (role, query) => NAME_FIELDS.some((field) => normalizeMatchText(role?.[field]) === query);
const wasNamed = (role, query) => formerNamesOf(role).some((name) => normalizeMatchText(name) === query);

/** 能用来认出这个角色的全部名字，现名和旧名字，都是比较用的写法（normalizeMatchText）。 */
export function roleNamesOf(role) {
  return [...NAME_FIELDS.map((field) => role?.[field]), ...formerNamesOf(role)].map(normalizeMatchText).filter(Boolean);
}

/** 这个名字（现名、英文名、编号或旧名字）是不是说的这个角色。空的名字谁都不是。 */
export function isRoleNamed(role, value) {
  const query = normalizeMatchText(value);
  return Boolean(query) && (isNamed(role, query) || wasNamed(role, query));
}

/** roles 里叫这个名字的第一个角色；没有现在叫这个名字的，才看以前叫过的。找不到是 null。 */
export function findRoleByName(value, roles) {
  const query = normalizeMatchText(value);
  if (!query) {
    return null;
  }

  let former = null;
  for (const role of roles || []) {
    if (isNamed(role, query)) {
      return role;
    }
    if (!former && wasNamed(role, query)) {
      former = role;
    }
  }
  return former;
}

/** 编号、名字、旧名字 → 角色，给同一份名单要查很多次的地方用（统计、成就）。先后和 findRoleByName 一样。 */
export function indexRolesByName(roles) {
  const index = new Map();
  const add = (name, role) => {
    if (name && !index.has(name)) {
      index.set(name, role);
    }
  };
  const known = (roles || []).filter((role) => role?.id);
  known.forEach((role) => add(role.id, role));
  known.forEach((role) => add(role.name, role));
  known.forEach((role) => formerNamesOf(role).forEach((name) => add(name, role)));
  return index;
}
