// 板子的夜序里漏掉的角色：漏了的，夜间向导不给他步骤，说书人记不了他选了谁，也标不了死亡和中毒。
// 只查恶魔：原文写了「每个夜晚*」的，不管怎么选、谁来选，夜里都有事要做，漏掉的后果也最大。别的角色有被动触发的
// （莽夫、管理员），要人看。「每个夜晚限一次」是被动的。

const ACTS_EVERY_NIGHT = /每个夜晚(\*)?(?!限)/g;

/** The demons of a script who do something every night and have no place in its night order: [{ role, night }]. */
function findDemonsWithoutStep(script, roleById) {
  const { first = [], other = [] } = script.nightOrder || {};
  // Without any night order the guide goes by the roles themselves.
  if (!first?.length && !other?.length) return [];
  return (script.roleIds || []).flatMap((id) => {
    const role = roleById.get(id);
    const text = String(role?.ability || "").replace(/\s+/g, "").replace(/＊/g, "*");
    const found = role?.type === "demon" ? [...text.matchAll(ACTS_EVERY_NIGHT)] : [];
    if (!found.length) return [];
    // 「每个夜晚*」 is not the first one.
    const isFirstToo = found.some(([, star]) => !star);
    return [["first", first], ["other", other]]
      .filter(([night, order]) => (night === "other" || isFirstToo) && !(order || []).includes(id))
      .map(([night]) => ({ role, night }));
  });
}

module.exports = { findDemonsWithoutStep };
